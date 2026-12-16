"""File access for the Video and Store art tools.

Those two work on folders on this computer (a game project, a photo folder), so
they need a little help from the local server: list a folder, read a file, save
an export, save and load projects, and convert video with ffmpeg.

Everything stays inside folders the user has added. The list lives in
media-folders.json next to serve.py (not part of the download, never uploaded).
Saved projects go in <folder>/.editor/<tool>/<name>.json.

Standard library only.
"""
import json
import mimetypes
import os
import re
import shutil
import subprocess
import tempfile
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG = os.path.join(ROOT, 'media-folders.json')
DEFAULT_FOLDER = os.path.join(os.path.expanduser('~'), 'BG Studio files')

IMAGE = {'.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp', '.ico'}
VIDEO = {'.mp4', '.webm', '.mov', '.avi', '.mkv', '.ogv'}
SOUNDS = os.path.join(ROOT, 'sounds', 'not-redistributable')   # git-ignored: the user's own meme sounds
AUDIO = {'.wav', '.mp3', '.ogg', '.flac', '.aac', '.m4a'}
TOOLS = ('video', 'capsule')          # 'capsule' is Store art; the name keeps old saves opening
MAX_BODY = 4 * 1024 ** 3
CONVERT_TIMEOUT = 1800

CONVERT = {
    # The browser's recording has no length or index; a straight copy adds both.
    'webm': ['-c', 'copy'],
    'mkv': ['-c', 'copy'],
    'mp4': ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
            '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'],
    'ogv': ['-c:v', 'libtheora', '-q:v', '7', '-c:a', 'libvorbis', '-q:a', '5'],
}


class ApiError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


# ---------- folders ----------
def load_folders():
    try:
        with open(CONFIG, encoding='utf-8') as f:
            rows = json.load(f)
        rows = [r for r in rows if isinstance(r, dict) and r.get('id') and r.get('path')]
    except (OSError, ValueError):
        rows = []
    return rows or [{'id': 'files', 'name': 'BG Studio files', 'path': DEFAULT_FOLDER}]


def save_folders(rows):
    tmp = CONFIG + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(rows, f, indent=2)
    os.replace(tmp, CONFIG)


def add_folder(path):
    path = os.path.abspath(os.path.expanduser(str(path).strip().strip('"')))
    if not os.path.isdir(path):
        raise ApiError(400, 'That folder does not exist')
    rows = load_folders()
    for r in rows:
        if os.path.normcase(os.path.abspath(r['path'])) == os.path.normcase(path):
            return r
    name = os.path.basename(path.rstrip('\\/')) or path
    base = re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-') or 'folder'
    used, fid, n = {r['id'] for r in rows}, base, 2
    while fid in used:
        fid, n = f'{base}-{n}', n + 1
    row = {'id': fid, 'name': name, 'path': path}
    save_folders(rows + [row])
    return row


def folder_path(fid):
    for r in load_folders():
        if r['id'] == fid:
            if r['path'] == DEFAULT_FOLDER:
                os.makedirs(DEFAULT_FOLDER, exist_ok=True)
            if not os.path.isdir(r['path']):
                raise ApiError(404, 'That folder is missing')
            return os.path.realpath(r['path'])
    raise ApiError(400, 'Pick a folder first')


def inside(root, sub):
    """Absolute path of `sub` under `root`, refusing anything that escapes it."""
    full = os.path.realpath(os.path.join(root, str(sub).replace('\\', '/').strip('/')))
    try:
        ok = os.path.normcase(os.path.commonpath([root, full])) == os.path.normcase(root)
    except ValueError:                # a different drive
        ok = False
    if not ok:
        raise ApiError(403, 'Outside the folder')
    return full


def safe_name(name):
    name = re.sub(r'[^\w\-. ]+', '_', str(name)).strip(' .')
    if not name:
        raise ApiError(400, 'Enter a name')
    return name


def human(n):
    for unit in ('B', 'KB', 'MB', 'GB'):
        if n < 1024 or unit == 'GB':
            return f'{n:.0f} {unit}' if unit == 'B' else f'{n:.1f} {unit}'
        n /= 1024


# ---------- actions ----------
def browse(q):
    root = folder_path(q.get('project', ''))
    sub = q.get('path', '').strip('/')
    here = inside(root, sub)
    if not os.path.isdir(here):
        raise ApiError(404, 'Folder not found')
    want = {'.' + e.strip().lower() for e in q.get('filter', '').split(',') if e.strip()}
    out = {'folders': [], 'images': [], 'videos': [], 'audio': []}
    with os.scandir(here) as it:
        entries = sorted(it, key=lambda e: e.name.lower())
    for e in entries:
        if e.name.startswith('.'):
            continue
        rel = f'{sub}/{e.name}' if sub else e.name
        try:
            if e.is_dir():
                out['folders'].append({'type': 'folder', 'name': e.name, 'path': rel})
                continue
            size = e.stat().st_size
        except OSError:
            continue
        ext = os.path.splitext(e.name)[1].lower()
        kind = 'images' if ext in IMAGE else 'videos' if ext in VIDEO else 'audio' if ext in AUDIO else None
        if kind and (not want or ext in want):
            out[kind].append({'type': kind.rstrip('s'), 'name': e.name, 'path': rel, 'size': human(size)})
    out['items'] = out['folders'] + out['images'] + out['audio'] + out['videos']
    return out


def media_file(q):
    full = inside(folder_path(q.get('project', '')), q.get('path', ''))
    ext = os.path.splitext(full)[1].lower()
    if ext not in IMAGE | VIDEO | AUDIO:
        raise ApiError(403, 'Not a media file')
    if not os.path.isfile(full):
        raise ApiError(404, 'File not found')
    return full, mimetypes.guess_type(full)[0] or 'application/octet-stream'


def editor_dir(fid, tool):
    if tool not in TOOLS:
        raise ApiError(400, 'Unknown tool')
    return os.path.join(folder_path(fid), '.editor', tool)


def list_projects(q):
    d, rows = editor_dir(q.get('project', ''), q.get('editor', '')), []
    if os.path.isdir(d):
        for f in os.listdir(d):
            if f.endswith('.json'):
                rows.append({'name': f[:-5], 'modified': os.path.getmtime(os.path.join(d, f))})
    return {'files': sorted(rows, key=lambda r: -r['modified'])}


def load_project(q):
    name = safe_name(q.get('name', ''))
    p = os.path.join(editor_dir(q.get('project', ''), q.get('editor', '')), name + '.json')
    if not os.path.isfile(p):
        raise ApiError(404, 'Project not found')
    with open(p, encoding='utf-8') as f:
        return {'ok': True, 'name': name, 'data': json.load(f)}


def save_project(body):
    d, name = editor_dir(body.get('project', ''), body.get('editor', '')), safe_name(body.get('name', ''))
    if body.get('data') is None:
        raise ApiError(400, 'Nothing to save')
    os.makedirs(d, exist_ok=True)
    tmp = os.path.join(d, name + '.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(body['data'], f, indent=2)
    os.replace(tmp, tmp[:-4])
    return {'ok': True}


def delete_project(body):
    p = os.path.join(editor_dir(body.get('project', ''), body.get('editor', '')), safe_name(body.get('name', '')) + '.json')
    if not os.path.isfile(p):
        raise ApiError(404, 'Project not found')
    os.remove(p)
    return {'ok': True}


def make_folder(body):
    os.makedirs(inside(folder_path(body.get('project', '')), body.get('path', '')), exist_ok=True)
    return {'ok': True}


def save_image(q, data):
    """Write a finished PNG or JPEG the page rendered."""
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        ext = '.png'
    elif data[:3] == b'\xff\xd8\xff':
        ext = '.jpg'
    else:
        raise ApiError(400, 'Not a PNG or JPEG')
    root, sub = folder_path(q.get('project', '')), q.get('dir', '').strip('/')
    out = inside(root, sub)
    os.makedirs(out, exist_ok=True)
    name = safe_name(q.get('name', '')) + ext
    with open(os.path.join(out, name), 'wb') as f:
        f.write(data)
    return {'ok': True, 'file': f'{sub}/{name}' if sub else name}


def list_sounds():
    if not os.path.isdir(SOUNDS):
        return []
    return sorted((f for f in os.listdir(SOUNDS) if os.path.splitext(f)[1].lower() in AUDIO), key=str.lower)


def sound_file(q):
    name = q.get('name', '')
    if name not in list_sounds():
        raise ApiError(404, 'No sound by that name')
    return os.path.join(SOUNDS, name), mimetypes.guess_type(name)[0] or 'application/octet-stream'


def save_sound(q, data):
    base, ext = os.path.splitext(q.get('name', ''))
    if ext.lower() not in AUDIO:
        raise ApiError(400, 'Not a sound file')
    os.makedirs(SOUNDS, exist_ok=True)
    name = safe_name(base) + ext.lower()
    with open(os.path.join(SOUNDS, name), 'wb') as f:
        f.write(data)
    return {'ok': True, 'file': name}


def convert(fmt, src, fps):
    """Run ffmpeg on a recorded file and return the output path."""
    if fmt not in CONVERT:
        raise ApiError(400, 'Unknown format')
    exe = shutil.which('ffmpeg')
    if not exe:
        raise ApiError(501, 'ffmpeg is not installed')
    out = os.path.join(os.path.dirname(src), 'out.' + fmt)
    # A recording's timestamps read as 1000 fps, so a re-encode must be told the real rate.
    rate = [] if 'copy' in CONVERT[fmt] else ['-r', str(max(1, min(120, fps)))]
    flags = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
    try:
        r = subprocess.run([exe, '-y', '-loglevel', 'error', '-i', src, *CONVERT[fmt], *rate, out], stdin=subprocess.DEVNULL,
                           capture_output=True, timeout=CONVERT_TIMEOUT, creationflags=flags)
    except subprocess.TimeoutExpired:
        raise ApiError(500, 'The conversion took too long')
    if r.returncode or not os.path.isfile(out):
        raise ApiError(500, 'ffmpeg failed: ' + r.stderr.decode('utf-8', 'replace')[-300:].strip())
    return out


# ---------- HTTP glue (called from serve.py) ----------
def _json(h, code, payload):
    body = json.dumps(payload).encode('utf-8')
    h.send_response(code)
    h.send_header('Content-Type', 'application/json')
    h.send_header('Content-Length', str(len(body)))
    h.end_headers()
    h.wfile.write(body)


def _send_file(h, path, ctype):
    """Send a file, honouring Range so video and audio can seek."""
    size = os.path.getsize(path)
    start, end, code = 0, size - 1, 200
    m = re.fullmatch(r'bytes=(\d*)-(\d*)', h.headers.get('Range', '').strip())
    if m and (m.group(1) or m.group(2)):
        if m.group(1):
            start = int(m.group(1))
            end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
        else:
            start = max(0, size - int(m.group(2)))
        if start >= size or start > end:
            h.send_response(416)
            h.send_header('Content-Range', f'bytes */{size}')
            h.send_header('Content-Length', '0')
            h.end_headers()
            return
        code = 206
    h.send_response(code)
    h.send_header('Content-Type', ctype)
    h.send_header('Accept-Ranges', 'bytes')
    h.send_header('X-Content-Type-Options', 'nosniff')
    if ctype == 'image/svg+xml':      # an SVG opened on its own must not run scripts as this site
        h.send_header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
    h.send_header('Content-Length', str(end - start + 1))
    if code == 206:
        h.send_header('Content-Range', f'bytes {start}-{end}/{size}')
    h.end_headers()
    left = end - start + 1
    with open(path, 'rb') as f:
        f.seek(start)
        while left > 0:
            chunk = f.read(min(1 << 18, left))
            if not chunk:
                break
            try:
                h.wfile.write(chunk)
            except (ConnectionError, OSError):   # the player moved on
                return
            left -= len(chunk)


def _split(h):
    u = urllib.parse.urlparse(h.path)
    return u.path, {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}


def _convert_request(h, q, length):
    work = tempfile.mkdtemp(prefix='bgstudio-')
    try:
        src = os.path.join(work, 'in.webm')
        with open(src, 'wb') as f:
            left = length
            while left > 0:
                chunk = h.rfile.read(min(1 << 18, left))
                if not chunk:
                    raise ApiError(400, 'The upload was cut short')
                f.write(chunk)
                left -= len(chunk)
        fmt = q.get('format', '')
        _send_file(h, convert(fmt, src, int(q.get('fps') or 30)), mimetypes.guess_type('a.' + fmt)[0] or 'application/octet-stream')
    finally:
        shutil.rmtree(work, ignore_errors=True)


def handle_get(h):
    path, q = _split(h)
    try:
        if path == '/api/media/folders':
            rows = [{'id': r['id'], 'name': r['name']} for r in load_folders()]
            return _json(h, 200, {'folders': rows, 'ffmpeg': bool(shutil.which('ffmpeg'))})
        if path == '/api/media/browse':
            return _json(h, 200, browse(q))
        if path == '/api/media/file':
            return _send_file(h, *media_file(q))
        if path == '/api/media/sounds':
            return _json(h, 200, {'sounds': list_sounds()})
        if path == '/api/media/sound':
            return _send_file(h, *sound_file(q))
        if path == '/api/media/projects':
            return _json(h, 200, list_projects(q))
        if path == '/api/media/project':
            return _json(h, 200, load_project(q))
        _json(h, 404, {'error': 'not found'})
    except ApiError as e:
        _json(h, e.code, {'error': str(e)})
    except (OSError, ValueError) as e:
        _json(h, 500, {'error': str(e)})


def handle_post(h):
    path, q = _split(h)
    try:
        length = int(h.headers.get('Content-Length') or 0)
        if not 0 < length <= MAX_BODY:
            raise ApiError(413, 'Nothing sent, or too big')
        if path == '/api/media/convert':
            return _convert_request(h, q, length)
        if length > 512 * 1024 ** 2:
            raise ApiError(413, 'Too big')
        data = h.rfile.read(length)
        if path == '/api/media/image':
            return _json(h, 200, save_image(q, data))
        if path == '/api/media/sound':
            return _json(h, 200, save_sound(q, data))
        body = json.loads(data)
        if path == '/api/media/folders':
            row = add_folder(body.get('path', ''))
            return _json(h, 200, {'ok': True, 'id': row['id'], 'name': row['name']})
        if path == '/api/media/folders/remove':      # forgets the folder, never deletes files
            save_folders([r for r in load_folders() if r['id'] != body.get('id')])
            return _json(h, 200, {'ok': True})
        actions = {'/api/media/mkdir': make_folder, '/api/media/project/save': save_project,
                   '/api/media/project/delete': delete_project}
        if path in actions:
            return _json(h, 200, actions[path](body))
        _json(h, 404, {'error': 'not found'})
    except ApiError as e:
        h.close_connection = True
        _json(h, e.code, {'error': str(e)})
    except (OSError, ValueError) as e:
        h.close_connection = True
        _json(h, 500, {'error': str(e)})

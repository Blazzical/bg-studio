// ---------- Folders on this computer ----------
// Talks to tools/media_api.py (through serve.py) for the Video and Store art
// tools. Without that server (the Android app, a plain file host) `folders()`
// returns none, and the pages still work with files you open or drop in.
const API = '/api/media/';

async function call(path, opts) {
  const r = await fetch(API + path, opts);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `The local server said ${r.status}`);
  return d;
}
const q = o => new URLSearchParams(o).toString();
const post = (path, body) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function folders() {
  try { return await call('folders'); }
  catch { return { folders: [], ffmpeg: false, offline: true }; }
}
export const addFolder = path => post('folders', { path });
export const forgetFolder = id => post('folders/remove', { id });
export const browse = (project, path, filter = '') => call('browse?' + q({ project, path, filter }));
export const fileURL = (project, path) => API + 'file?' + q({ project, path });
export const makeFolder = (project, path) => post('mkdir', { project, path });
export const listProjects = (project, editor) => call('projects?' + q({ project, editor }));
export const loadProject = (project, editor, name) => call('project?' + q({ project, editor, name }));
export const saveProject = (project, editor, name, data) => post('project/save', { project, editor, name, data });
export const deleteProject = (project, editor, name) => post('project/delete', { project, editor, name });
export const saveImage = (project, dir, name, blob) => call('image?' + q({ project, dir, name }), { method: 'POST', body: blob });

// The user's own meme sounds (sounds/not-redistributable, which git ignores).
export const sounds = () => call('sounds').then(d => d.sounds, () => []);
export const soundURL = name => API + 'sound?' + q({ name });
export const saveSound = file => call('sound?' + q({ name: file.name }), { method: 'POST', body: file });

// Turn a browser recording into a finished file with ffmpeg.
export async function convert(blob, format, fps) {
  const r = await fetch(API + 'convert?' + q({ format, fps }), { method: 'POST', body: blob });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Conversion failed');
  return r.blob();
}

// Fill a <select> with the folders, and keep "Add a folder…" as its last entry.
export async function fillFolders(select, remember) {
  const info = await folders();
  const last = localStorage.getItem(remember);
  select.replaceChildren(...info.folders.map(f => new Option(f.name, f.id)));
  if (info.offline) select.add(new Option('Needs the desktop app', ''));
  else {
    select.add(new Option('＋ Add a folder…', '+'));
    if (info.folders.length > 1) select.add(new Option('－ Remove this folder from the list', '-'));
  }
  if (info.folders.some(f => f.id === last)) select.value = last;
  let prev = select.value;
  if (!select.dataset.wired) {
    select.dataset.wired = '1';
    // Capture phase, so the page's own change handlers never see the last entries.
    select.addEventListener('change', async e => {
      const pick = select.value;
      if (pick !== '+' && pick !== '-') { prev = select.value; localStorage.setItem(remember, prev); return; }
      e.stopImmediatePropagation();
      select.value = prev;
      try {
        if (pick === '-') {
          if (!confirm('Remove this folder from the list? Its files stay where they are.')) return;
          await forgetFolder(prev);
        } else {
          const path = prompt('Folder to use (paste its full path):');
          if (!path) return;
          localStorage.setItem(remember, (await addFolder(path)).id);
        }
        await fillFolders(select, remember);
        prev = select.value;
        select.dispatchEvent(new Event('change'));
      } catch (err) { alert(err.message); }
    }, true);
  }
  return info;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---------- Shared bits of UI ----------
// Rows are built as elements, not HTML, because file names can hold anything.
export function fileRow(text, size, onClick) {
  const d = document.createElement('div'), t = document.createElement('span');
  d.className = 'browse-row'; t.className = 'browse-name';
  t.textContent = text; d.title = text;
  d.append(t);
  if (size) { const s = document.createElement('small'); s.textContent = size; d.append(s); }
  d.addEventListener('click', onClick);
  return d;
}

// The saved projects in a folder: click to open, ✕ to delete.
export async function projectList(box, project, editor, open) {
  if (!project) { box.textContent = 'Pick a folder first'; return; }
  try {
    const { files } = await listProjects(project, editor);
    box.replaceChildren(...files.map(f => {
      const row = fileRow(f.name, new Date(f.modified * 1000).toLocaleDateString(), () => open(f.name));
      const del = document.createElement('button');
      del.className = 'small-btn'; del.textContent = '✕'; del.title = 'Delete this saved project';
      del.addEventListener('click', async e => {
        e.stopPropagation();
        if (!confirm(`Delete the saved project "${f.name}"?`)) return;
        try { await deleteProject(project, editor, f.name); } catch (err) { alert(err.message); }
        projectList(box, project, editor, open);
      });
      row.append(del);
      return row;
    }));
    if (!files.length) box.textContent = 'Nothing saved here yet';
  } catch (e) { box.textContent = e.message; }
}

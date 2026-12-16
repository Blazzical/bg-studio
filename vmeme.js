// ---------- Video meme ----------
// Pick a template (or your own picture or clip), type, save. Captions land one at a
// time, one per beat, and the last is the punchline. Everything on screen comes from
// plan() (when things happen) and paint() (what that looks like at time t), so the
// preview, the MP4 and the GIF always match.
import { boxLayers } from './engine/meme-boxes.js';
import { measureText } from './engine/text.js';
import { drawLayerRaw } from './engine/render.js';
import { computeAnim, EASINGS } from './engine/anim.js';
import { findPanels } from './engine/panels.js';
import { encodeGif, recordCanvas, canRecordMp4 } from './engine/record.js';
import { SOUNDS, mix, tidy, wav } from './engine/sfx.js';
import { loadImage } from './engine/image.js';
import { initNav, sendTo } from './engine/nav.js';
import * as media from './engine/media.js';

const $ = id => document.getElementById(id);
const cv = $('cv'), g = cv.getContext('2d');
const FPS = 30, GIF_FPS = 12, GIF_WIDE = 480, MAX_CLIP = 60;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const even = n => 2 * Math.round(n / 2);
const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const say = text => { $('status').textContent = text; };

// base: { img | video, w, h, name, boxes, spots, panels, blob, sound (a clip's AudioBuffer) }
// caps: [{ box, text, sound }] in beat order. Two with the same box take turns in it.
const st = { base: null, caps: [], typed: [], focus: [0.5, 0.42], busy: null };
let scene = null;                  // what plan() worked out; rebuilt on every change
let audioCtx = null;
const ctx = () => (audioCtx ??= new AudioContext());

// ---------- 1. Pick ----------
let library = [];
const PAGE = 60;
let shown = PAGE;
function grid() {
  const q = $('q').value.trim().toLowerCase();
  const hits = library.filter(m => !q || m.find.includes(q));
  $('grid').replaceChildren(...hits.slice(0, shown).map(m => {
    const b = document.createElement('button');
    b.className = 'vm-cell'; b.title = m.name; b.setAttribute('aria-pressed', st.base?.file === m.file);
    const im = new Image(); im.loading = 'lazy'; im.alt = ''; im.src = 'memes/img/' + m.file;
    const s = document.createElement('span'); s.textContent = m.name;
    b.append(im, s);
    b.addEventListener('click', () => pickTemplate(m, true));
    return b;
  }));
  if (!hits.length) $('grid').textContent = 'Nothing by that name.';
}
$('q').addEventListener('input', () => { shown = PAGE; $('grid').scrollTo(0, 0); grid(); });
$('grid').addEventListener('scroll', e => {
  const b = e.target, left = b.scrollHeight - b.clientHeight - b.scrollTop, across = b.scrollWidth - b.clientWidth - b.scrollLeft;
  const more = b.scrollHeight > b.clientHeight + 1 ? left < 300 : across < 300;    // a column, or a strip on phones
  if (more && shown < library.length) { shown += PAGE; grid(); }
});

let picking = 0;                   // the last pick wins if two load at once
async function pickTemplate(m, focus) {
  const turn = ++picking, blob = await (await fetch('memes/img/' + m.file)).blob();
  if (turn !== picking) return;
  await usePicture(blob, m.name, m.boxes, m.file);
  if (focus && matchMedia('(min-width: 901px)').matches) $('caps').querySelector('textarea').focus();
}
async function usePicture(blob, name, boxes, file = '') {
  const img = await loadImage(URL.createObjectURL(blob));
  use({ img, w: img.naturalWidth, h: img.naturalHeight, name, boxes, blob, file });
}
async function useClip(file) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = URL.createObjectURL(file);
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('This browser cannot play that clip.')); });
  if (!isFinite(v.duration)) {     // browser recordings don't state their length until you seek past it
    await new Promise(r => { v.ondurationchange = () => isFinite(v.duration) && r(); v.currentTime = 1e7; });
    v.currentTime = 0;
  }
  let sound = null;
  try { sound = await ctx().decodeAudioData(await file.arrayBuffer()); } catch { /* a silent clip */ }
  use({ video: v, w: v.videoWidth, h: v.videoHeight, name: file.name.replace(/\.[^.]+$/, ''), blob: file, sound, len: Math.min(MAX_CLIP, v.duration) });
  if (v.duration > MAX_CLIP) say(`Only the first ${MAX_CLIP} seconds are used.`);
}
function use(base) {
  stopSound();
  if (st.base?.video) { st.base.video.pause(); st.base.video.removeAttribute('src'); }
  // Where the captions go, as fractions (classic top and bottom when there are no boxes).
  base.spots = boxLayers(base.boxes, { w: 1, h: 1, scale: 1, cx: 0.5, cy: 0.5 }).map(l => ({ x: l.cx - l.w / 2, y: l.cy - l.h / 2, w: l.w, h: l.h }));
  base.panels = base.img ? findPanels(base.img, base.w, base.h, base.spots) : [];
  // Wide captions along the top and bottom sit over the picture; anything else belongs to a spot in it.
  base.floating = !base.panels.length && base.spots.every(b => b.w > 0.8 && (b.y < 0.1 || b.y + b.h > 0.9));
  // Keep what was typed, and any extra beats, when trying another picture.
  const n = base.spots.length, extra = st.base ? st.caps.length - st.base.spots.length : 0;
  st.caps.forEach((c, i) => { st.typed[i] = { text: c.text, sound: c.sound }; });
  st.base = base;
  st.caps = Array.from({ length: n + Math.max(0, extra) }, (_, i) => ({ box: Math.min(i, n - 1), text: st.typed[i]?.text || '', sound: st.typed[i]?.sound }));
  st.focus = [0.5, 0.42];
  $('style').options[2].disabled = !base.panels.length;
  $('style').value = base.panels.length ? 'reveal' : base.img && base.floating ? 'zoom' : 'pop';
  say(''); rows(); change();
  for (const b of $('grid').children) b.setAttribute?.('aria-pressed', !!base.file && b.title === base.name);
}
async function openFile(f) {
  picking++;
  try {
    if (f.type.startsWith('video/')) await useClip(f);
    else if (f.type.startsWith('image/')) await usePicture(f, f.name.replace(/\.[^.]+$/, ''));
    else say('That is not a picture or a clip.');
  } catch (e) { console.error(e); say(e.message || 'Could not open that file.'); }
}
$('own').addEventListener('change', e => { if (e.target.files[0]) openFile(e.target.files[0]); e.target.value = ''; });
document.querySelector('.vm-file').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('own').click(); } });
const drop = f => { if (f && !st.busy) openFile(f); };
addEventListener('dragover', e => { e.preventDefault(); $('stage').classList.add('dropping'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('stage').classList.remove('dropping'); });
addEventListener('drop', e => { e.preventDefault(); $('stage').classList.remove('dropping'); drop(e.dataTransfer.files[0]); });
addEventListener('paste', e => { const f = e.clipboardData.files[0]; if (f) { e.preventDefault(); drop(f); } });

// ---------- 2. Type ----------
function rows() {
  $('caps').replaceChildren(...st.caps.map((c, i) => {
    const row = document.createElement('div'); row.className = 'vm-cap';
    const n = document.createElement('i'); n.textContent = i + 1;
    const ta = document.createElement('textarea');
    ta.rows = 1; ta.value = c.text; ta.placeholder = i && i === st.caps.length - 1 ? 'Punchline' : `Caption ${i + 1}`;
    ta.setAttribute('aria-label', ta.placeholder);
    ta.addEventListener('input', () => { c.text = ta.value; change(); });
    const box = document.createElement('div'); box.append(ta, soundMenu(c, i));
    row.append(n, box);
    const btn = (text, tip, fn) => {
      const b = document.createElement('button'); b.className = 'ghost small'; b.textContent = text; b.title = tip; b.setAttribute('aria-label', tip);
      b.addEventListener('click', () => { fn(); rows(); change(); }); row.append(b);
    };
    if (i) btn('↑', 'Make it land earlier', () => { st.caps.splice(i - 1, 2, c, st.caps[i - 1]); });
    if (st.caps.some((o, k) => k !== i && o.box === c.box)) btn('✕', 'Remove this beat', () => { st.caps.splice(i, 1); });
    return row;
  }));
}
// A new beat takes over the last caption's spot.
$('addCap').addEventListener('click', () => {
  if (!st.base) return;
  st.caps.push({ box: st.caps.at(-1).box, text: '' });
  rows(); change(); $('caps').lastChild.querySelector('textarea').focus();
});

// ---------- Sounds ----------
// Any beat can have one. Left alone, beats pop and the punchline booms. `sound` is a
// SOUNDS name, 'my:<file>' from the user's own folder, or '' for silence.
const PUNCH = 'vmeme_punch';
let mine = [];                     // file names in sounds/not-redistributable
const loaded = new Map();          // 'my:<file>' -> AudioBuffer, or null while it loads
const soundOf = (c, i) => c.sound ?? (i === st.caps.length - 1 ? localStorage.getItem(PUNCH) || 'boom' : 'pop');
const bare = f => f.replace(/\.[^.]+$/, '');
function soundMenu(c, i) {
  const sel = document.createElement('select'), now = soundOf(c, i);
  sel.setAttribute('aria-label', `Sound ${i + 1}`);
  for (const [k, s] of Object.entries(SOUNDS)) sel.add(new Option(s.label, k));
  sel.add(new Option('🔇 No sound', ''));
  if (mine.length) {
    const g = document.createElement('optgroup'); g.label = 'Mine';
    g.append(...mine.map(f => new Option('🎵 ' + bare(f), 'my:' + f)));
    sel.add(g);
  }
  sel.add(new Option('＋ Add a sound…', '+'));
  sel.value = now;
  if (sel.selectedIndex < 0) sel.value = 'boom';     // a file that has since gone
  sel.addEventListener('change', () => {
    if (sel.value === '+') { sel.value = now; adding = c; $('ownSound').click(); return; }
    setSound(c, sel.value);
  });
  return sel;
}
function setSound(c, sound) {
  c.sound = sound;
  if (c === st.caps.at(-1)) localStorage.setItem(PUNCH, sound);   // next time's punchline
  rows(); change();
}
let adding = null;
$('ownSound').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let name = f.name;
  try { loaded.set('my:' + name, tidy(await ctx().decodeAudioData(await f.arrayBuffer()))); }
  catch { say('This browser cannot play that sound.'); return; }
  try {                            // keep it for next time, when the local server is there
    const kept = (await media.saveSound(f)).file;
    loaded.set('my:' + kept, loaded.get('my:' + name)); name = kept;
  } catch (err) { console.warn(err); }
  if (!mine.includes(name)) mine = [...mine, name].sort((a, b) => a.localeCompare(b));
  setSound(st.caps.includes(adding) ? adding : st.caps.at(-1), 'my:' + name);
});
// What to play: a name, a buffer, or null while a file is still loading.
function playable(key) {
  if (!key.startsWith('my:')) return key;
  if (!loaded.has(key)) {
    loaded.set(key, null);
    fetch(media.soundURL(key.slice(3))).then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status)))
      .then(b => ctx().decodeAudioData(b)).then(b => { loaded.set(key, tidy(b)); change(); })
      .catch(err => { console.warn(err); loaded.set(key, ''); });
  }
  return loaded.get(key);
}
const soundLen = s => s instanceof AudioBuffer ? s.duration : SOUNDS[s]?.len || 0;
for (const id of ['style', 'pace', 'shape']) $(id).addEventListener('change', change);
cv.addEventListener('click', e => {
  if (!scene || st.busy || $('focusHint').hidden) return;
  const r = cv.getBoundingClientRect(), p = scene.pic;
  st.focus = [clamp(((e.clientX - r.left) / r.width * cv.width - p.x) / p.w, 0, 1), clamp(((e.clientY - r.top) / r.height * cv.height - p.y) / p.h, 0, 1)];
  change();
});

// ---------- Timing (milliseconds) ----------
const START = 300, REVEAL = 180;
const WAIT = 2.5;                  // seconds a beat will hold for its sound before the next one cuts in
const readTime = text => clamp(700 + text.length * 45, 1100, 3500);
function plan() {
  const { base } = st, style = $('style').value;
  const [W, H] = $('shape').value ? $('shape').value.split('x').map(Number) : fit(base.w, base.h);
  const s = Math.min(W / base.w, H / base.h), pic = { w: base.w * s, h: base.h * s };
  pic.x = (W - pic.w) / 2; pic.y = (H - pic.h) / 2;
  const layers = boxLayers(base.boxes, { w: base.w, h: base.h, scale: s, cx: W / 2, cy: H / 2 });

  // Nothing typed yet? Show where the captions go.
  const typed = st.caps.some(c => c.text.trim());
  const caps = st.caps.filter(c => !typed || c.text.trim()).map(c => {
    const l = { ...layers[c.box], box: c.box, sound: playable(soundOf(c, st.caps.indexOf(c))) };
    if (typed) l.text = c.text.trim();
    measureText(l);
    return l;
  });
  let end;
  if (base.video) {                // a clip sets the length; the captions share it out
    end = base.len * 1000;
    caps.forEach((l, i) => { l.timeIn = i ? end * i / caps.length : Math.min(START, end / 4); });
  } else {
    end = START;
    for (const l of caps) { l.timeIn = end; end += Math.max(readTime(l.text) * $('pace').value, 1000 * Math.min(soundLen(l.sound), WAIT)); }
    end = Math.max(end + 800, caps.at(-1).timeIn + 1000 * Math.min(soundLen(caps.at(-1).sound), 15) + 100);   // let the last sound finish
  }
  caps.forEach((l, i) => {
    const next = caps.slice(i + 1).find(o => o.box === l.box);
    l.timeOut = next ? next.timeIn : end + 1000;
    Object.assign(l, { entryType: 'pop', entryEasing: 'easeOut', entryDuration: 220 });
  });
  // Panels stay dark until their first caption. One with no caption shows from the start.
  const covers = style !== 'reveal' ? [] : base.panels.flatMap(p => {
    const until = Math.min(...caps.filter(l => p.boxes.includes(l.box)).map(l => l.timeIn));
    return isFinite(until) && until > START ? [{ ...p, until }] : [];
  });
  const last = caps.at(-1), b = base.spots[last.box];
  return { W, H, pic, caps, covers, end, style, typed, hit: last.timeIn,
    focus: base.floating ? st.focus : [b.x + b.w / 2, b.y + b.h / 2] };
}
// The picture's own shape, big enough for crisp text and small enough to post.
function fit(w, h) {
  const s = Math.min(1280 / Math.max(w, h), 1080 / Math.min(w, h));
  return [even(w * s), even(h * s)];
}

// ---------- Drawing ----------
const tiny = canvasOf(24, 24);
function zoomAt(sc, t) {
  const since = t - sc.hit, lone = sc.caps.length < 2;      // one caption: no punchline to save up for
  if (sc.style === 'zoom') {
    const creep = 1 + 0.12 * clamp(t / (lone ? sc.end : sc.hit), 0, 1);
    const far = st.base.floating ? 1.4 : 1.15;
    return lone || since < 0 ? creep : creep + (far - creep) * EASINGS.easeOutCubic(clamp(since / 160, 0, 1));
  }
  // A quick thump on the punchline.
  return lone || since < 0 || since > 320 ? 1 : 1 + 0.07 * Math.sin(Math.PI * since / 320);
}
function paint(c, sc, t) {          // at the scene's own size
  const { pic, W, H } = sc, src = st.base.img || st.base.video;
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  if (pic.w < W - 2 || pic.h < H - 2) {   // fill the bars with a soft copy of the picture
    const k = Math.max(W / pic.w, H / pic.h), tc = tiny.getContext('2d');
    tc.fillStyle = '#fff'; tc.fillRect(0, 0, 24, 24); tc.drawImage(src, 0, 0, 24, 24);
    c.imageSmoothingQuality = 'high';
    c.drawImage(tiny, (W - pic.w * k) / 2, (H - pic.h * k) / 2, pic.w * k, pic.h * k);
    c.fillStyle = 'rgba(0,0,0,.45)'; c.fillRect(0, 0, W, H);
  }
  const z = zoomAt(sc, t), fx = pic.x + sc.focus[0] * pic.w, fy = pic.y + sc.focus[1] * pic.h;
  const texts = () => {
    for (const l of sc.caps) if (t >= l.timeIn && t < l.timeOut) drawLayerRaw(c, l, computeAnim(l, t, W, H));
  };
  c.save();
  c.beginPath(); c.rect(pic.x, pic.y, pic.w, pic.h); c.clip();
  c.translate(fx, fy); c.scale(z, z); c.translate(-fx, -fy);
  c.fillStyle = '#fff'; c.fillRect(pic.x, pic.y, pic.w, pic.h);   // see-through templates read as white
  c.drawImage(src, pic.x, pic.y, pic.w, pic.h);
  if (!st.base.floating) texts();
  for (const p of sc.covers) {
    const a = 1 - clamp((t - p.until) / REVEAL, 0, 1);
    if (!a) continue;
    c.fillStyle = `rgba(10,11,16,${a})`;
    c.fillRect(pic.x + p.x * pic.w, pic.y + p.y * pic.h, p.w * pic.w, p.h * pic.h);
  }
  c.restore();
  if (st.base.floating) texts();
}

// ---------- Preview ----------
// Loops silently; the button plays it once with sound.
let t0 = performance.now(), playing = null, turns = 0;
function change() {
  if (!st.base) return;
  stopSound();
  scene = plan();
  cv.width = scene.W; cv.height = scene.H;
  $('len').textContent = `${(scene.end / 1000).toFixed(1)} s`;
  $('focusHint').hidden = !(scene.style === 'zoom' && st.base.floating);
  restart();
}
function restart() {
  t0 = performance.now();
  const v = st.base?.video;
  if (v) { v.currentTime = 0; v.play().catch(() => {}); }
}
function loop() {
  requestAnimationFrame(loop);
  if (!scene || st.busy) return;
  if (performance.now() - t0 >= scene.end) { stopSound(); restart(); }
  paint(g, scene, Math.max(0, performance.now() - t0));
}
requestAnimationFrame(loop);
function stopSound() {
  turns++;
  if (playing) { playing.stop(); playing = null; }
  $('play').textContent = '▶ Play with sound';
}
async function soundtrack(sc, clip = st.base.sound) {
  if (!clip && !sc.caps.some(l => l.sound)) return null;
  return mix({ duration: sc.end / 1000, beats: sc.caps.map(l => ({ t: l.timeIn / 1000, sound: l.sound })), clip });
}
$('play').addEventListener('click', async () => {
  if (!scene || st.busy) return;
  if (playing) return stopSound();
  stopSound();
  const turn = turns, buf = await soundtrack(scene);
  await ctx().resume();
  if (turn !== turns) return;       // something changed while it was being mixed
  restart();
  if (!buf) return;
  playing = ctx().createBufferSource(); playing.buffer = buf; playing.connect(ctx().destination); playing.start();
  $('play').textContent = '■ Stop sound';
});

// ---------- 3. Save ----------
const fileName = () => (st.base.name || 'meme').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'meme';
const buttons = { mp4: $('saveMp4'), gif: $('saveGif'), webm: $('saveWebm') };
let ffmpeg = false;

async function save(fmt) {
  if (st.busy) { st.busy.cancel = true; return; }
  if (!st.base) return say('Pick a picture first.');
  if (!scene.typed) { say('Type a caption first.'); $('caps').querySelector('textarea').focus(); return; }
  stopSound();
  const job = st.busy = { cancel: false }, btn = buttons[fmt], label = btn.textContent;
  for (const el of document.querySelectorAll('.vm button, .vm select, .vm input, .vm textarea')) if (el !== btn) { el.dataset.was = el.disabled; el.disabled = true; }
  btn.textContent = 'Stop'; $('barWrap').hidden = false;
  const onProgress = p => { $('bar').style.width = Math.round(p * 100) + '%'; };
  onProgress(0);
  try {
    const { blob, ext, note = '' } = fmt === 'gif' ? await makeGif(job, onProgress) : await makeVideo(fmt, job, onProgress);
    media.download(blob, `${fileName()}.${ext}`);
    const mb = blob.size / 1048576;
    say(`Saved ${fileName()}.${ext} (${mb < 0.1 ? Math.round(blob.size / 1024) + ' KB' : mb.toFixed(1) + ' MB'})${note}`);
  } catch (e) {
    if (e.message !== 'stopped') console.error(e);
    say(e.message === 'stopped' ? 'Stopped.' : 'Could not save: ' + e.message);
  } finally {
    st.busy = null; btn.textContent = label; $('barWrap').hidden = true;
    for (const el of document.querySelectorAll('.vm [data-was]')) { el.disabled = el.dataset.was === 'true'; delete el.dataset.was; }
    restart();
  }
}
for (const f in buttons) buttons[f].addEventListener('click', () => save(f));

async function seek(v, t) {
  if (!v.seeking && Math.abs(v.currentTime - t) < 0.001) return;
  const done = new Promise(r => v.addEventListener('seeked', r, { once: true }));
  v.currentTime = t; await done;
}
async function makeGif(job, onProgress) {
  say('Making the GIF…');
  const sc = scene, v = st.base.video, s = Math.min(1, GIF_WIDE / sc.W);
  const w = Math.round(sc.W * s), h = Math.round(sc.H * s), out = canvasOf(w, h), o = out.getContext('2d', { willReadFrequently: true });
  o.imageSmoothingQuality = 'high';
  v?.pause();
  const blob = await encodeGif({ w, h, fps: GIF_FPS, duration: sc.end / 1000, job, onProgress, frame: async t => {
    if (v) await seek(v, t);
    paint(g, sc, t * 1000);
    o.drawImage(cv, 0, 0, w, h);
    return out;
  } });
  return { blob, ext: 'gif' };
}
async function makeVideo(fmt, job, onProgress) {
  say('Recording. Keep this tab open.');
  const sc = scene, v = st.base.video, native = fmt === 'mp4' && !ffmpeg && canRecordMp4();
  if (v) { v.pause(); await seek(v, 0); }
  const raw = await recordCanvas({
    canvas: cv, fps: FPS, duration: sc.end / 1000, audio: await soundtrack(sc), ctx: ctx(), mp4: native, job, onProgress,
    draw: t => paint(g, sc, t * 1000), begin: async () => { if (v) await v.play(); },
  });
  if (native) return { blob: raw, ext: 'mp4' };
  if (!ffmpeg) return { blob: raw, ext: 'webm', note: fmt === 'mp4' ? '. MP4 needs ffmpeg on this computer.' : '' };
  say('Finishing…');
  try { return { blob: await media.convert(raw, fmt, FPS), ext: fmt }; }
  catch (e) { console.warn(e); return { blob: raw, ext: 'webm', note: fmt === 'webm' ? '' : `. Saved as WebM instead: ${e.message}` }; }
}

// ---------- Open in Video ----------
// The same meme as ordinary timeline layers. Clips keep their own shape there.
$('toVideo').addEventListener('click', async () => {
  if (!st.base) return say('Pick a picture first.');
  if (st.base.video && $('shape').value) { $('shape').value = ''; change(); }
  const sc = scene, sec = ms => Math.round(ms) / 1000, end = sec(sc.end), files = {}, layers = [];
  const add = l => {
    layers.push({ id: layers.length + 1, entryType: 'none', entryDuration: 0.4, entryEasing: 'easeOut', exitType: 'none', exitDuration: 0.3, exitEasing: 'easeIn',
      scale: 1, rotation: 0, scaleAnimOn: false, scaleFrom: 1, scaleTo: 1, scaleEasing: 'easeInOut', timeIn: 0, timeOut: end, ...l });
    return layers.length;
  };
  if (st.base.img) files[add({ type: 'image', name: st.base.name, x: 0.5, y: 0.5, opacity: 1, fitMode: 'contain', scaleAnimOn: sc.style === 'zoom', scaleTo: 1.12 })] = st.base.blob;
  for (const l of sc.caps) {
    const tall = l._lines.length * l.fontSize * 1.3, spare = Math.max(0, l.h - tall) / 2;
    const dy = l.vAlign === 'top' ? -spare : l.vAlign === 'bottom' ? spare : 0, dx = l.align === 'left' ? -l.w / 2 : l.align === 'right' ? l.w / 2 : 0;
    add({ type: 'text', name: l.text.slice(0, 20), text: l._lines.map(ln => ln.map(ch => ch.ch).join('')).join('\n'),
      fontFamily: l.font.split(',')[0].replace(/['"]/g, ''), fontSize: Math.round(l.fontSize * 1920 / sc.W), bold: l.bold, italic: false, underline: false, strikethrough: false,
      color: l.color, align: l.align, x: (l.cx + dx) / sc.W, y: (l.cy + dy) / sc.H, curve: 0,
      outlineOn: l.strokeW > 0, outlineColor: l.stroke, outlineWidth: Math.round(l.strokeW * 1920 / sc.W), shadowOn: false, shadowColor: '#000000', shadowBlur: 4, shadowOffsetX: 2, shadowOffsetY: 2,
      bgOn: false, bgColor: '#000000', bgPadding: 8, revealKeyframes: [], rotation: l.rotation * 180 / Math.PI,
      timeIn: sec(l.timeIn), timeOut: Math.min(end, sec(l.timeOut)), entryType: 'pop', entryDuration: 0.22 });
  }
  for (const p of sc.covers) add({ type: 'color', name: 'Hidden panel', color: '#0a0b10', opacity: 1,
    x: (sc.pic.x + (p.x + p.w / 2) * sc.pic.w) / sc.W, y: (sc.pic.y + (p.y + p.h / 2) * sc.pic.h) / sc.H, width: p.w * sc.pic.w / sc.W, height: p.h * sc.pic.h / sc.H,
    timeOut: sec(p.until + REVEAL), exitType: 'fade', exitDuration: REVEAL / 1000 });
  const sound = await soundtrack(sc, null);      // a clip brings its own
  if (sound) files[add({ type: 'audio', name: 'Sounds', volume: 1, loop: false, fadeIn: 0, fadeOut: 0 })] = wav(sound);
  await sendTo('video', { project: { compW: sc.W, compH: sc.H, compBg: '#000000', compDuration: end, compFps: FPS, layers }, files, clip: st.base.video ? st.base.blob : null, name: st.base.name });
});

// ---------- Start ----------
const still = () => { paint(g, scene, scene.end - 1); return new Promise(r => cv.toBlob(r, 'image/png')); };
const sent = new URLSearchParams(location.search).has('from');
initNav('vmeme', { get: () => scene && still(), add: (blob, name) => usePicture(blob, name) });
media.folders().then(i => { ffmpeg = i.ffmpeg; });
mine = await media.sounds();
library = (await (await fetch('memes/manifest.json')).json()).map(m => ({ ...m, find: [m.name, ...(m.aliases || [])].join('\n').toLowerCase() }));
grid();
if (!sent && !st.base) await pickTemplate(library.find(m => /^Drake Hotline/.test(m.name)) || library[0]);

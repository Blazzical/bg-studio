// ---------- Tool switcher ----------
// One list of BG Studio's tools, shown in every page's top bar, plus "Send to":
// hand the current picture straight to another tool without saving a file.
//
//   initNav('video', { get: () => Promise<Blob>, add: (blob, name) => ... })
//
// `get` returns the page's current image (omit it if there's nothing to send);
// `add` receives one. The picture travels through IndexedDB, so it works between
// tabs and offline.
export const TOOLS = [
  { id: 'editor', href: '/index.html', icon: '🪄', label: 'Memes', tip: 'Image and meme editor' },
  { id: 'vmeme', href: '/vmeme.html', icon: '⚡', label: 'Video meme', tip: 'Pick, type, save: a meme that plays out beat by beat' },
  { id: 'gif', href: '/gif.html', icon: '🎞', label: 'GIF', tip: 'Animated GIFs: frames, timed layers, entry/exit motion' },
  { id: 'video', href: '/video.html', icon: '🎬', label: 'Video', tip: 'Video and trailers: timeline, animated text, music' },
  { id: 'storeart', href: '/storeart.html', icon: '🎮', label: 'Store art', tip: 'Crop and title art to Steam and social sizes' },
  { id: 'combiner', href: '/combiner.html', icon: '🧵', label: 'Combiner', tip: 'Stitch multiple images into one' },
  { id: 'graphs', href: '/graphs.html', icon: '📊', label: 'Graphs', tip: 'Venn diagrams, bar, line and pie charts' },
];
const TAKES_IMAGE = new Set(['editor', 'vmeme', 'gif', 'video', 'storeart', 'combiner']);

function store(mode, fn) {
  return new Promise((res, rej) => {
    const open = indexedDB.open('bgstudio-send', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('items', { autoIncrement: true });
    open.onerror = () => rej(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('items', mode);
      const req = fn(tx.objectStore('items'));
      tx.oncomplete = () => { open.result.close(); res(req.result); };
      tx.onerror = () => { open.result.close(); rej(tx.error); };
    };
  });
}

async function send(tool, get) {
  const blob = await get();
  if (blob) await sendTo(tool.id, { blob, name: 'From BG Studio' });
}
// Hand over a picture ({ blob, name }) or, to Video, a whole project ({ project, files, ... }).
export async function sendTo(id, item) {
  const key = await store('readwrite', s => s.add(item));
  window.open(`${TOOLS.find(t => t.id === id).href}?from=${key}`, '_blank', 'noopener');
}

async function receive(add, openProject) {
  const id = Number(new URLSearchParams(location.search).get('from'));
  if (!id) return;
  history.replaceState(null, '', location.pathname);
  const item = await store('readonly', s => s.get(id));
  if (!item) return;
  await store('readwrite', s => s.delete(id));
  if (item.project) await openProject?.(item);
  else await add(item.blob, item.name);
}

export function initNav(current, { get, add, openProject } = {}) {
  const bar = document.querySelector('.top-actions');
  const at = bar.querySelector('#btn-update');    // keep Update last
  const put = el => bar.insertBefore(el, at);
  if (get) {
    const sel = document.createElement('select');
    sel.className = 'nav-send'; sel.title = 'Open this picture in another tool';
    sel.setAttribute('aria-label', 'Send this picture to another tool');
    sel.add(new Option('➜ Send to…', ''));
    for (const t of TOOLS) if (t.id !== current && TAKES_IMAGE.has(t.id)) sel.add(new Option(`${t.icon} ${t.label}`, t.id));
    sel.addEventListener('change', async () => {
      const t = TOOLS.find(x => x.id === sel.value);
      sel.value = '';
      try { if (t) await send(t, get); }
      catch (e) { console.error(e); alert('Could not send that picture: ' + e.message); }
    });
    put(sel);
  }
  for (const t of TOOLS) {
    if (t.id === current) continue;
    const a = document.createElement('a');
    a.className = 'btn-link'; a.href = t.href; a.title = t.tip; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = `${t.icon} ${t.label}`;
    put(a);
  }
  if (add) receive(add, openProject).catch(e => console.error(e));
}

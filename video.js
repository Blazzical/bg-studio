// ---------- Video editor ----------
// A timeline of text, image, colour and sound layers over an optional source
// video, exported as MP4, WebM, MKV, OGV or GIF. Grew up in DetritaDev; projects
// saved there still open here.
import * as media from './engine/media.js';
import { initNav } from './engine/nav.js';
const { esc } = media;

// =====================================================================
// FONTS & CONSTANTS
// =====================================================================
const FONTS = [
  'Arial','Helvetica','Verdana','Tahoma','Trebuchet MS','Segoe UI','Roboto',
  'Times New Roman','Georgia','Garamond','Impact','Comic Sans MS','Arial Black',
  'Courier New','Consolas','Franklin Gothic Medium',
];

const EASINGS = {
  linear:    t => t,
  easeIn:    t => t * t,
  easeOut:   t => t * (2 - t),
  easeInOut: t => t < 0.5 ? 2*t*t : -1+(4-2*t)*t,
  easeInCubic:  t => t*t*t,
  easeOutCubic: t => (--t)*t*t+1,
  easeInOutCubic: t => t<0.5 ? 4*t*t*t : (t-1)*(2*t-2)*(2*t-2)+1,
  backIn:    t => t*t*(2.7*t-1.7),
  backOut:   t => { t--; return t*t*(2.7*t+1.7)+1; },
  elasticOut: t => t===0?0:t===1?1: Math.pow(2,-10*t)*Math.sin((t-0.075)*2*Math.PI/0.3)+1,
  bounceOut: t => {
    if(t<1/2.75) return 7.5625*t*t;
    if(t<2/2.75) return 7.5625*(t-=1.5/2.75)*t+0.75;
    if(t<2.5/2.75) return 7.5625*(t-=2.25/2.75)*t+0.9375;
    return 7.5625*(t-=2.625/2.75)*t+0.984375;
  },
};

const ANIM_TYPES = [
  { value: 'none',       label: 'None' },
  { value: 'fade',       label: 'Fade' },
  { value: 'slideLeft',  label: 'Slide L' },
  { value: 'slideRight', label: 'Slide R' },
  { value: 'slideUp',    label: 'Slide Up' },
  { value: 'slideDown',  label: 'Slide Dn' },
  { value: 'zoom',       label: 'Zoom' },
  { value: 'zoomRotate', label: 'Zoom+Rot' },
  { value: 'typewriter', label: 'Typewrite' },
  { value: 'pop',        label: 'Pop' },
  { value: 'drop',       label: 'Drop' },
];

const EASING_LIST = Object.keys(EASINGS).map(k => ({ value: k, label: k.replace(/([A-Z])/g, ' $1').trim() }));

// =====================================================================
// STATE
// =====================================================================
let nextLayerId = 1;
const state = {
  compW: 1920,
  compH: 1080,
  compBg: '#000000',
  compDuration: 10,
  compFps: 30,
  videoLoaded: false,
  videoDuration: 0,
  currentTime: 0,
  playing: false,
  layers: [],       // text, image, audio layers
  selectedLayerId: null,
};

// Loaded media cache
const imageCache = {};  // layerId -> HTMLImageElement
const audioElements = {}; // layerId -> HTMLAudioElement
const waveformCache = {}; // layerId -> Float32Array (normalized peaks)

// One audio graph for the page. A media element can only ever be wired up once,
// so each keeps its gain node for life, and an export just taps the same nodes.
let mixer = null;
const gainNodes = new WeakMap();   // audio or video element -> GainNode
function gainFor(el) {
  if (!mixer) mixer = new AudioContext();
  if (mixer.state === 'suspended') mixer.resume().catch(() => {});
  let g = gainNodes.get(el);
  if (!g) {
    g = mixer.createGain();
    mixer.createMediaElementSource(el).connect(g);
    g.connect(mixer.destination);
    gainNodes.set(el, g);
  }
  return g;
}
function setAudioVolume(layerId, vol) {
  const a = audioElements[layerId];
  if (!a) return;
  if (vol <= 1 && !gainNodes.has(a)) { a.volume = Math.max(0, vol); return; }
  a.volume = 1;                    // above 100% needs the gain node
  gainFor(a).gain.value = Math.max(0, vol);
}
// Where in its file a layer's sound should be at time t (looping wraps round).
function audioPos(l, a, t) {
  const p = Math.max(0, t - l.timeIn);
  a.loop = !!l.loop;
  return l.loop && isFinite(a.duration) && a.duration > 0 ? p % a.duration : p;
}
function audioLevel(l, t) {
  let vol = l.volume;
  if (l.fadeIn > 0) vol *= Math.min(1, (t - l.timeIn) / l.fadeIn);
  if (l.fadeOut > 0) vol *= Math.min(1, (l.timeOut - t) / l.fadeOut);
  return Math.max(0, vol);
}
// Start, stop and level every sound for time t while playing or recording.
function runAudio(t) {
  for (const l of state.layers) {
    const a = l.type === 'audio' && audioElements[l.id];
    if (!a) continue;
    const ended = !l.loop && isFinite(a.duration) && t - l.timeIn >= a.duration;
    if (t >= l.timeIn && t <= l.timeOut && !ended) {
      if (a.paused) { a.currentTime = audioPos(l, a, t); a.play().catch(() => {}); }
      setAudioVolume(l.id, audioLevel(l, t));
    } else if (!a.paused) a.pause();
  }
}

function getDuration() {
  if (state.videoLoaded) return state.videoDuration;
  return state.compDuration;
}

// =====================================================================
// LAYER FACTORIES
// =====================================================================
function makeTextLayer() {
  return {
    id: nextLayerId++, type: 'text',
    name: 'Text ' + (nextLayerId - 1),
    text: 'Title', fontFamily: 'Arial', fontSize: 48,
    bold: false, italic: false, underline: false, strikethrough: false,
    color: '#ffffff', align: 'center',
    x: 0.5, y: 0.5,
    scale: 1.0, rotation: 0, curve: 0,
    outlineOn: true, outlineColor: '#000000', outlineWidth: 3,
    shadowOn: false, shadowColor: '#000000', shadowBlur: 4, shadowOffsetX: 2, shadowOffsetY: 2,
    bgOn: false, bgColor: '#000000', bgPadding: 8,
    timeIn: Math.max(0, state.currentTime), timeOut: Math.min(getDuration(), state.currentTime + 3),
    entryType: 'none', entryDuration: 0.4, entryEasing: 'easeOut',
    exitType: 'none', exitDuration: 0.3, exitEasing: 'easeIn',
    scaleAnimOn: false, scaleFrom: 1.0, scaleTo: 1.0, scaleEasing: 'easeInOut',
    revealKeyframes: [], // [{time: 0.5, clip: 0.2}, {time: 1.0, clip: 0.4}, ...] — time is seconds from timeIn, clip is 0..1
  };
}

function makeImageLayer(img, name) {
  return {
    id: nextLayerId++, type: 'image',
    name: name || 'Image',
    imgElement: null, // set after load
    x: 0.5, y: 0.5,
    scale: 1.0, rotation: 0, opacity: 1.0,
    fitMode: 'contain', // contain, cover, stretch, original
    timeIn: Math.max(0, state.currentTime), timeOut: getDuration(),
    entryType: 'none', entryDuration: 0.4, entryEasing: 'easeOut',
    exitType: 'none', exitDuration: 0.3, exitEasing: 'easeIn',
    scaleAnimOn: false, scaleFrom: 1.0, scaleTo: 1.0, scaleEasing: 'easeInOut',
  };
}

function makeAudioLayer(name) {
  return {
    id: nextLayerId++, type: 'audio',
    name: name || 'Audio',
    volume: 1.0,
    timeIn: Math.max(0, state.currentTime),
    timeOut: getDuration(),
    loop: false,
    fadeIn: 0, fadeOut: 0,
  };
}

function makeColorLayer() {
  return {
    id: nextLayerId++, type: 'color',
    name: 'Color ' + (nextLayerId - 1),
    color: '#000000', opacity: 1.0,
    x: 0.5, y: 0.5,
    width: 1.0, height: 1.0, // Normalized 0-1 of comp size
    rotation: 0,
    timeIn: Math.max(0, state.currentTime), timeOut: Math.min(getDuration(), state.currentTime + 3),
    entryType: 'none', entryDuration: 0.4, entryEasing: 'easeOut',
    exitType: 'none', exitDuration: 0.3, exitEasing: 'easeIn',
  };
}

// =====================================================================
// DOM HELPERS
// =====================================================================
const $ = id => document.getElementById(id);
const video = $('srcVideo');
const vidProjSel = $('vidProjSelect');
const pvCanvas = $('previewCanvas');
const pvCtx = pvCanvas.getContext('2d');

function fmtTime(s) {
  if (!isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  const sec = (s % 60).toFixed(s < 10 ? 2 : 1);
  return `${m}:${sec.padStart(s < 10 ? 5 : 4, '0')}`;
}

// =====================================================================
// COMPOSITION SETUP
// =====================================================================
function initCanvas() {
  pvCanvas.width = state.compW;
  pvCanvas.height = state.compH;
  pvCanvas.style.display = '';
  $('noVideoMsg').style.display = 'none';
  drawFrame();
}

// Initialize immediately with default composition
initCanvas();

// Show the composition's settings in the Setup tab.
function syncSetup() {
  const size = `${state.compW}x${state.compH}`, preset = $('compPreset');
  preset.value = [...preset.options].some(o => o.value === size) ? size : 'custom';
  $('customSizeRow').style.display = preset.value === 'custom' ? '' : 'none';
  $('compW').value = state.compW; $('compH').value = state.compH;
  $('compBg').value = state.compBg === 'transparent' ? '#000000' : state.compBg;
  if ([...$('compBgPreset').options].some(o => o.value === state.compBg)) $('compBgPreset').value = state.compBg;
  $('compDuration').value = state.compDuration; $('compFps').value = state.compFps;
}

$('compPreset').addEventListener('change', (e) => {
  const v = e.target.value;
  $('customSizeRow').style.display = v === 'custom' ? '' : 'none';
  if (v !== 'custom') {
    const [w, h] = v.split('x').map(Number);
    state.compW = w; state.compH = h;
    $('compW').value = w; $('compH').value = h;
    if (!state.videoLoaded) initCanvas();
  }
});
$('compW').addEventListener('change', () => { state.compW = parseInt($('compW').value) || 1920; if (!state.videoLoaded) initCanvas(); });
$('compH').addEventListener('change', () => { state.compH = parseInt($('compH').value) || 1080; if (!state.videoLoaded) initCanvas(); });
$('compBg').addEventListener('input', (e) => { state.compBg = e.target.value; drawFrame(); });
$('compBgPreset').addEventListener('change', (e) => {
  state.compBg = e.target.value;
  $('compBg').value = e.target.value === 'transparent' ? '#000000' : e.target.value;
  drawFrame();
});
$('compDuration').addEventListener('change', (e) => {
  state.compDuration = parseFloat(e.target.value) || 10;
  updateTimeDisplay(); updateTimeline();
});
$('compFps').addEventListener('change', (e) => { state.compFps = parseInt(e.target.value); });

// =====================================================================
// TAB SWITCHING
// =====================================================================
document.querySelectorAll('.left-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.left-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.left-content').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    $('ltab-' + tab.dataset.tab).classList.add('active');
  });
});

// =====================================================================
// VIDEO LOADING (optional)
// =====================================================================
function loadVideo(source, name, filePath = null) {
  if (typeof source !== 'string') { name = source.name; source = URL.createObjectURL(source); }
  state._videoFilePath = filePath;   // only files from a folder can come back with a saved project
  $('videoInfo').textContent = name;
  video.src = source;
  video.load();
}
video.addEventListener('error', () => { if (video.getAttribute('src')) $('videoInfo').textContent = 'This browser cannot play that video'; });
video.addEventListener('seeked', () => { if (!state.playing) drawFrame(); });
video.addEventListener('loadeddata', () => drawFrame());

video.addEventListener('loadedmetadata', () => {
  state.videoLoaded = true;
  state.videoDuration = video.duration;
  state.compW = video.videoWidth;
  state.compH = video.videoHeight;
  state.compDuration = video.duration;
  syncSetup();
  $('compDuration').value = video.duration.toFixed(1);

  pvCanvas.width = video.videoWidth;
  pvCanvas.height = video.videoHeight;
  pvCanvas.style.display = '';

  updateTimeDisplay(); updateTimeline(); drawFrame();
  $('videoInfo').textContent += ` · ${video.videoWidth}x${video.videoHeight} · ${fmtTime(video.duration)}`;
});

$('fileInputVideo').addEventListener('change', (e) => {
  if (e.target.files[0]) loadVideo(e.target.files[0]);
});

// =====================================================================
// DRAG & DROP (video, images, audio)
// =====================================================================
const pc = $('previewContainer');
pc.addEventListener('dragenter', (e) => { e.preventDefault(); $('dropOverlay').classList.add('visible'); });
pc.addEventListener('dragover', (e) => { e.preventDefault(); });
pc.addEventListener('dragleave', (e) => { if (!pc.contains(e.relatedTarget)) $('dropOverlay').classList.remove('visible'); });
pc.addEventListener('drop', (e) => {
  e.preventDefault(); $('dropOverlay').classList.remove('visible');
  for (const file of e.dataTransfer.files) {
    if (file.type.startsWith('video/')) loadVideo(file);
    else if (file.type.startsWith('image/')) addImageFile(file);
    else if (file.type.startsWith('audio/')) addAudioFile(file);
  }
});

// =====================================================================
// IMAGE LAYER
// =====================================================================
function addImageFile(file) {
  const layer = makeImageLayer(null, file.name.replace(/\.[^.]+$/, ''));
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    imageCache[layer.id] = img;
    drawFrame(); refreshProps(layer);
  };
  img.src = url;
  state.layers.push(layer);
  state.selectedLayerId = layer.id;
  renderLayerList(); showLayerProps(); drawFrame(); updateTimeline();
}

$('fileInputImage').addEventListener('change', (e) => {
  if (e.target.files[0]) addImageFile(e.target.files[0]);
});
document.querySelectorAll('.addImageInput').forEach(el => {
  el.addEventListener('change', (e) => { if (e.target.files[0]) addImageFile(e.target.files[0]); });
});

// =====================================================================
// AUDIO LAYER
// =====================================================================
function addAudioFile(file) {
  const layer = makeAudioLayer(file.name.replace(/\.[^.]+$/, ''));
  const audio = new Audio();
  audio.src = URL.createObjectURL(file);
  audio.preload = 'auto';
  audio.addEventListener('loadedmetadata', () => {
    layer.timeOut = Math.min(getDuration(), layer.timeIn + audio.duration);
    renderLayerList(); updateTimeline();
  });
  audioElements[layer.id] = audio;
  // Generate waveform from the audio file
  generateWaveform(file, layer.id);
  state.layers.push(layer);
  state.selectedLayerId = layer.id;
  renderLayerList(); showLayerProps();
  $('audioIndicator').style.display = '';
  updateAudioCount();
}

function updateAudioCount() {
  const n = state.layers.filter(l => l.type === 'audio').length;
  $('audioCount').textContent = n;
  $('audioIndicator').style.display = n > 0 ? '' : 'none';
}

async function generateWaveform(source, layerId) {
  try {
    const buf = await (typeof source === 'string' ? await fetch(source) : source).arrayBuffer();
    const raw = (await new OfflineAudioContext(1, 1, 44100).decodeAudioData(buf)).getChannelData(0);
    const n = 200, step = Math.max(1, Math.floor(raw.length / n)), peaks = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      for (let j = i * step; j < Math.min((i + 1) * step, raw.length); j++) peaks[i] = Math.max(peaks[i], Math.abs(raw[j]));
    }
    waveformCache[layerId] = peaks;
    updateTimeline();
  } catch (e) { console.warn('Waveform failed for layer', layerId, e); }
}

function drawWaveformOnCanvas(canvas, peaks) {
  let cw = canvas.offsetWidth;
  let ch = canvas.offsetHeight;
  if (cw < 2 || ch < 2) {
    const bar = canvas.parentElement;
    if (bar) { cw = bar.offsetWidth || 100; ch = bar.offsetHeight || tlAudioH(); }
  }
  const w = canvas.width = cw * 2;
  const h = canvas.height = ch * 2;
  if (w < 2 || h < 2) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#000';
  const barW = Math.max(1, w / peaks.length);
  const mid = h / 2;
  for (let i = 0; i < peaks.length; i++) {
    const amp = peaks[i] * mid * 0.9;
    ctx.fillRect(i * barW, mid - amp, Math.max(1, barW - 0.5), amp * 2);
  }
}

$('fileInputAudio').addEventListener('change', (e) => {
  if (e.target.files[0]) addAudioFile(e.target.files[0]);
});
document.querySelectorAll('.addAudioInput').forEach(el => {
  el.addEventListener('change', (e) => { if (e.target.files[0]) addAudioFile(e.target.files[0]); });
});

// =====================================================================
// FOLDER BROWSER (add media from a folder on this computer)
// =====================================================================
const EXTS = {
  audio: 'wav,mp3,ogg,flac,aac,m4a',
  image: 'png,jpg,jpeg,gif,svg,webp,bmp',
  video: 'mp4,webm,avi,mov,mkv,ogv',
};
const ICONS = { folder: '📁', audio: '🎵', image: '🖼', video: '🎬' };
let browseMode = 'audio';
let reimportTarget = null;         // layer waiting for a replacement file

async function openProjectBrowser(mode, target = null) {
  if (!vidProjSel.value) { alert('Pick a folder first, in the Save / open tab.'); return; }
  browseMode = mode; reimportTarget = target;
  document.querySelector('.left-tab[data-tab="source"]').click();
  await showFolder('');
}

async function showFolder(path) {
  const panel = $('projBrowsePanel'), proj = vidProjSel.value;
  panel.style.display = '';
  panel.textContent = 'Loading…';
  try {
    const { items } = await media.browse(proj, path, EXTS[browseMode]);
    panel.replaceChildren();
    if (path) panel.append(media.fileRow('← Back', '', () => showFolder(path.split('/').slice(0, -1).join('/'))));
    for (const it of items) {
      panel.append(media.fileRow(`${ICONS[it.type]} ${it.name}`, it.size,
        () => it.type === 'folder' ? showFolder(it.path) : addProjectFile(proj, it.path)));
    }
    if (!items.length) panel.append('Nothing to use here');
  } catch (e) { panel.textContent = e.message; }
}

// Load a layer's media from its remembered file path.
function attachMedia(layer, proj, onReady = () => {}) {
  const url = media.fileURL(proj, layer._filePath);
  delete layer._localOnly;
  if (layer.type === 'audio') {
    if (audioElements[layer.id]) audioElements[layer.id].pause();
    const audio = new Audio();
    audio.preload = 'auto';
    audio.addEventListener('loadedmetadata', () => { onReady(audio); renderLayerList(); updateTimeline(); refreshProps(layer); });
    audio.src = url;
    audioElements[layer.id] = audio;
    generateWaveform(url, layer.id);
  } else {
    const img = new Image();
    img.onload = () => { imageCache[layer.id] = img; onReady(img); drawFrame(); updateTimeline(); refreshProps(layer); };
    img.onerror = () => say('Could not load ' + layer._filePath, 'error');
    img.src = url;
  }
}

const refreshProps = layer => { if (state.selectedLayerId === layer.id) showLayerProps(); };

function reimportMedia(layer) {
  if (!vidProjSel.value) { alert('Pick a folder first, in the Save / open tab.'); return; }
  if (!layer._filePath) { alert('Enter a file path first'); return; }
  attachMedia(layer, vidProjSel.value);
}

function addProjectFile(proj, filePath) {
  $('projBrowsePanel').style.display = 'none';
  if (reimportTarget) {
    reimportTarget._filePath = filePath;
    reimportMedia(reimportTarget);
    reimportTarget = null;
    return;
  }
  const file = filePath.split('/').pop();
  if (browseMode === 'video') { loadVideo(media.fileURL(proj, filePath), file, filePath); return; }
  const name = file.replace(/\.[^.]+$/, '');
  const layer = browseMode === 'audio' ? makeAudioLayer(name) : makeImageLayer(null, name);
  layer._filePath = filePath;
  attachMedia(layer, proj, el => {
    if (layer.type === 'audio') layer.timeOut = Math.min(getDuration(), layer.timeIn + el.duration);
  });
  state.layers.push(layer);
  state.selectedLayerId = layer.id;
  renderLayerList(); showLayerProps(); updateTimeline(); updateAudioCount();
}

$('btnBrowseAudio').addEventListener('click', () => openProjectBrowser('audio'));
$('btnBrowseImage').addEventListener('click', () => openProjectBrowser('image'));
$('btnBrowseVideo').addEventListener('click', () => openProjectBrowser('video'));

// =====================================================================
// TEXT LAYER
// =====================================================================
function addTextLayer() {
  const layer = makeTextLayer();
  state.layers.push(layer);
  state.selectedLayerId = layer.id;
  renderLayerList(); showLayerProps(); drawFrame(); updateTimeline();
}
$('btnAddText').addEventListener('click', addTextLayer);
$('btnAddText2').addEventListener('click', addTextLayer);

function addColorLayer() {
  const layer = makeColorLayer();
  state.layers.push(layer);
  state.selectedLayerId = layer.id;
  renderLayerList(); showLayerProps(); updateTimeline(); drawFrame();
}
$('btnAddColor').addEventListener('click', addColorLayer);
$('btnAddColor2').addEventListener('click', addColorLayer);

// =====================================================================
// LAYER LIST
// =====================================================================
$('btnDelLayer').addEventListener('click', () => {
  const id = state.selectedLayerId;
  if (id == null) return;
  if (audioElements[id]) { audioElements[id].pause(); delete audioElements[id]; }
  if (imageCache[id]) delete imageCache[id];
  state.layers = state.layers.filter(l => l.id !== id);
  state.selectedLayerId = state.layers.length ? state.layers[0].id : null;
  renderLayerList(); showLayerProps(); drawFrame(); updateAudioCount(); updateTimeline();
});

$('btnMoveUp').addEventListener('click', () => {
  const idx = state.layers.findIndex(l => l.id === state.selectedLayerId);
  if (idx > 0) { [state.layers[idx-1], state.layers[idx]] = [state.layers[idx], state.layers[idx-1]]; renderLayerList(); drawFrame(); }
});
$('btnMoveDown').addEventListener('click', () => {
  const idx = state.layers.findIndex(l => l.id === state.selectedLayerId);
  if (idx >= 0 && idx < state.layers.length - 1) { [state.layers[idx], state.layers[idx+1]] = [state.layers[idx+1], state.layers[idx]]; renderLayerList(); drawFrame(); }
});

function renderLayerList() {
  const list = $('layerList');
  if (!state.layers.length) { list.innerHTML = '<div class="fb-empty">No layers yet</div>'; return; }
  let html = '';
  for (const l of state.layers) {
    const active = l.id === state.selectedLayerId ? ' active' : '';
    const icon = { text: 'T', image: '&#128444;', color: '&#9632;', audio: '&#9835;' }[l.type];
    html += `<div class="layer-item${active}" data-id="${l.id}">
      <span class="ov-icon">${icon}</span>
      <span class="ov-name">${esc(l.name)}</span>
      <span class="ov-time">${fmtTime(l.timeIn)}-${fmtTime(l.timeOut)}</span>
    </div>`;
  }
  list.innerHTML = html;
  list.querySelectorAll('.layer-item').forEach(el => {
    el.addEventListener('click', () => {
      state.selectedLayerId = parseInt(el.dataset.id);
      renderLayerList(); showLayerProps();
    });
  });
}

// =====================================================================
// PLAYBACK
// =====================================================================
$('btnPlay').addEventListener('click', togglePlay);

function togglePlay() {
  if (state.playing) {
    stopPlayback();
  } else {
    if (state.currentTime >= getDuration()) state.currentTime = 0;
    state.playing = true;
    $('btnPlay').innerHTML = '&#9646;&#9646;';
    if (state.videoLoaded) {
      video.currentTime = state.currentTime;
      video.playbackRate = parseFloat($('speedSelect').value);
      video.play();
    }
    // Start audio layers
    syncAudio();
    state._playSpeed = parseFloat($('speedSelect').value);
    state._playStart = performance.now() - state.currentTime * 1000 / state._playSpeed;
    requestAnimationFrame(playLoop);
  }
}

function stopPlayback() {
  state.playing = false;
  $('btnPlay').innerHTML = '&#9654;';
  if (state.videoLoaded) video.pause();
  Object.values(audioElements).forEach(a => a.pause());
}

function syncAudio() {
  const t = state.currentTime;
  for (const l of state.layers) {
    const a = l.type === 'audio' && audioElements[l.id];
    if (!a) continue;
    if (t >= l.timeIn && t <= l.timeOut) a.currentTime = audioPos(l, a, t);
    if (!state.playing) a.pause();
  }
  if (state.playing) runAudio(t);
}

function playLoop() {
  if (!state.playing) return;
  const elapsed = (performance.now() - state._playStart) * state._playSpeed / 1000;
  state.currentTime = Math.min(elapsed, getDuration());

  if (state.videoLoaded) {
    // Let the video element drive its own time, we read from it
    state.currentTime = video.currentTime;
  }

  runAudio(state.currentTime);

  if (state.currentTime >= getDuration()) {
    stopPlayback();
    state.currentTime = getDuration();
  }

  drawFrame(); updateTimeDisplay(); updateTimeline();
  if (state.playing) requestAnimationFrame(playLoop);
}

$('btnPrev').addEventListener('click', () => {
  state.currentTime = Math.max(0, state.currentTime - 1/state.compFps);
  if (state.videoLoaded) video.currentTime = state.currentTime;
  drawFrame(); updateTimeDisplay(); updateTimeline();
});
$('btnNext').addEventListener('click', () => {
  state.currentTime = Math.min(getDuration(), state.currentTime + 1/state.compFps);
  if (state.videoLoaded) video.currentTime = state.currentTime;
  drawFrame(); updateTimeDisplay(); updateTimeline();
});

$('speedSelect').addEventListener('change', (e) => {
  const speed = parseFloat(e.target.value);
  if (state.videoLoaded) video.playbackRate = speed;
  if (state.playing) {
    state._playSpeed = speed;
    state._playStart = performance.now() - state.currentTime * 1000 / speed;
  }
});

// =====================================================================
// ANIMATION
// =====================================================================
function computeAnim(ov, t) {
  const result = { opacity: 1, offsetX: 0, offsetY: 0, scale: ov.scale || 1, rotation: ov.rotation || 0, textClip: 1 };
  const dur = ov.timeOut - ov.timeIn;
  const localT = t - ov.timeIn;
  const exitT = ov.timeOut - t;

  if (ov.entryType !== 'none' && localT < ov.entryDuration && ov.entryDuration > 0) {
    const raw = Math.max(0, Math.min(1, localT / ov.entryDuration));
    const p = EASINGS[ov.entryEasing](raw);
    applyAnimType(ov.entryType, p, result, false);
  }
  if (ov.exitType !== 'none' && exitT < ov.exitDuration && ov.exitDuration > 0) {
    const raw = Math.max(0, Math.min(1, exitT / ov.exitDuration));
    const p = EASINGS[ov.exitEasing](raw);
    applyAnimType(ov.exitType, p, result, true);
  }
  if (ov.scaleAnimOn && dur > 0) {
    const raw = Math.max(0, Math.min(1, localT / dur));
    const p = EASINGS[ov.scaleEasing](raw);
    result.scale *= ov.scaleFrom + (ov.scaleTo - ov.scaleFrom) * p;
  }
  // Reveal keyframes override textClip
  if (ov.revealKeyframes && ov.revealKeyframes.length > 0) {
    const kfs = ov.revealKeyframes;
    if (localT <= kfs[0].time) {
      result.textClip = kfs[0].clip;
    } else if (localT >= kfs[kfs.length - 1].time) {
      result.textClip = kfs[kfs.length - 1].clip;
    } else {
      for (let k = 0; k < kfs.length - 1; k++) {
        if (localT >= kfs[k].time && localT < kfs[k+1].time) {
          const segT = (localT - kfs[k].time) / (kfs[k+1].time - kfs[k].time);
          result.textClip = kfs[k].clip + (kfs[k+1].clip - kfs[k].clip) * segT;
          break;
        }
      }
    }
  }
  return result;
}

function applyAnimType(type, progress, result, isExit) {
  switch (type) {
    case 'fade': result.opacity *= progress; break;
    case 'slideLeft': result.offsetX += (1 - progress) * -0.4; break;
    case 'slideRight': result.offsetX += (1 - progress) * 0.4; break;
    case 'slideUp': result.offsetY += (1 - progress) * -0.3; break;
    case 'slideDown': result.offsetY += (1 - progress) * 0.3; break;
    case 'zoom': result.scale *= progress; result.opacity *= progress; break;
    case 'zoomRotate': result.scale *= progress; result.rotation += (1 - progress) * (isExit ? -15 : 15); result.opacity *= progress; break;
    case 'typewriter': result.textClip = Math.min(result.textClip, progress); break;
    case 'pop': {
      const p = progress < 0.6 ? (progress/0.6)*1.15 : 1.15 - (progress-0.6)/0.4*0.15;
      result.scale *= Math.max(0.01, p); result.opacity *= Math.min(1, progress * 3); break;
    }
    case 'drop': {
      const b = EASINGS.bounceOut(progress);
      result.offsetY += (1 - b) * -0.3; result.opacity *= Math.min(1, progress * 4); break;
    }
  }
}

// =====================================================================
// DRAW FRAME
// =====================================================================
function drawFrame() {
  paint(pvCtx, true);
}
// Paint the current time. `checker` shows transparency on screen; exports go without.
function paint(ctx, checker = false) {
  const w = pvCanvas.width, h = pvCanvas.height;
  const t = state.currentTime;
  if (state.compBg === 'transparent') {
    ctx.clearRect(0, 0, w, h);
    const sz = 16;
    if (checker) for (let y = 0; y < h; y += sz) for (let x = 0; x < w; x += sz) {
      ctx.fillStyle = ((x / sz + y / sz) % 2 === 0) ? '#2a2a2a' : '#1a1a1a';
      ctx.fillRect(x, y, sz, sz);
    }
  } else {
    ctx.fillStyle = state.compBg;
    ctx.fillRect(0, 0, w, h);
  }

  // Video frame (if loaded, draws on top of bg)
  if (state.videoLoaded) {
    ctx.drawImage(video, 0, 0, w, h);
  }

  // Draw visual layers in order
  for (const layer of state.layers) {
    if (layer.type === 'audio') continue;
    if (t < layer.timeIn || t > layer.timeOut) continue;
    const anim = computeAnim(layer, t);
    if (layer.type === 'text') drawTextOverlay(ctx, layer, w, h, anim);
    else if (layer.type === 'image') drawImageLayer(ctx, layer, w, h, anim);
    else if (layer.type === 'color') drawColorLayer(ctx, layer, w, h, anim);
  }
}

function drawColorLayer(c, layer, w, h, anim) {
  if (!anim) anim = { opacity: 1, offsetX: 0, offsetY: 0, scale: 1, rotation: 0 };
  if (anim.opacity <= 0.001) return;
  c.save();
  c.globalAlpha = anim.opacity * (layer.opacity ?? 1);
  const rw = (layer.width || 1) * w;
  const rh = (layer.height || 1) * h;
  const rx = (layer.x + (anim.offsetX || 0)) * w - rw / 2;
  const ry = (layer.y + (anim.offsetY || 0)) * h - rh / 2;
  if (anim.rotation) {
    c.translate(rx + rw/2, ry + rh/2);
    c.rotate(anim.rotation * Math.PI / 180);
    c.fillStyle = layer.color;
    c.fillRect(-rw/2, -rh/2, rw, rh);
  } else {
    c.fillStyle = layer.color;
    c.fillRect(rx, ry, rw, rh);
  }
  c.restore();
}

function drawImageLayer(c, layer, w, h, anim) {
  const img = imageCache[layer.id];
  if (!img) return;
  if (anim.opacity <= 0.001) return;

  c.save();
  c.globalAlpha = anim.opacity * (layer.opacity ?? 1);

  const px = (layer.x + (anim.offsetX || 0)) * w;
  const py = (layer.y + (anim.offsetY || 0)) * h;

  c.translate(px, py);
  if (anim.scale !== 1) c.scale(anim.scale, anim.scale);
  if (anim.rotation !== 0) c.rotate(anim.rotation * Math.PI / 180);

  let dw, dh;
  const mode = layer.fitMode || 'contain';
  if (mode === 'original') {
    dw = img.naturalWidth; dh = img.naturalHeight;
  } else if (mode === 'stretch') {
    dw = w; dh = h;
  } else if (mode === 'cover') {
    const ratio = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    dw = img.naturalWidth * ratio; dh = img.naturalHeight * ratio;
  } else { // contain
    const ratio = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    dw = img.naturalWidth * ratio; dh = img.naturalHeight * ratio;
  }

  c.drawImage(img, -dw/2, -dh/2, dw, dh);
  c.restore();
}

function drawTextOverlay(c, ov, w, h, anim) {
  if (!anim) anim = { opacity: 1, offsetX: 0, offsetY: 0, scale: ov.scale || 1, rotation: ov.rotation || 0, textClip: 1 };
  if (anim.opacity <= 0.001) return;

  const baseScale = w / 1920;
  const fontSize = ov.fontSize * baseScale;
  let font = '';
  if (ov.italic) font += 'italic ';
  if (ov.bold) font += 'bold ';
  font += fontSize + 'px "' + ov.fontFamily + '", sans-serif';

  const px = (ov.x + anim.offsetX) * w;
  const py = (ov.y + anim.offsetY) * h;

  c.save();
  c.globalAlpha = anim.opacity;

  if (anim.scale !== 1 || anim.rotation !== 0) {
    c.translate(px, py);
    if (anim.scale !== 1) c.scale(anim.scale, anim.scale);
    if (anim.rotation !== 0) c.rotate(anim.rotation * Math.PI / 180);
    c.translate(-px, -py);
  }

  c.font = font;
  c.textAlign = ov.align;
  c.textBaseline = 'middle';

  const lines = ov.text.split('\n');
  const lineH = fontSize * 1.3;
  const startY = py - (lines.length - 1) * lineH / 2;
  const curveVal = ov.curve || 0;
  const visibleChars = anim.textClip < 1 ? Math.floor(ov.text.length * anim.textClip) : ov.text.length;

  if (curveVal !== 0) {
    // Canva-style curved text (matches capsule editor implementation)
    c.textAlign = 'center';
    const text = lines.join(' ');
    const chars = [...text];
    const widths = chars.map(ch => c.measureText(ch).width);
    const totalW = widths.reduce((a, b) => a + b, 0);
    if (totalW > 0) {
      const spanDeg = Math.min(Math.max(Math.abs(curveVal), 1), 360);
      const spanRad = spanDeg * Math.PI / 180;
      const sign = curveVal > 0 ? 1 : -1;
      const r = totalW / spanRad;
      const centerX = px;
      const centerY = sign > 0 ? py + r : py - r;
      const midAngle = sign > 0 ? -Math.PI / 2 : Math.PI / 2;
      const arcStart = midAngle - (sign * spanRad / 2);
      let currentAngle = arcStart;
      // Count visible chars in the flattened text (for reveal keyframes)
      let flatIdx = 0;
      for (let i = 0; i < chars.length; i++) {
        const halfArc = (widths[i] / 2) / r;
        currentAngle += sign * halfArc;
        const cpx = centerX + Math.cos(currentAngle) * r;
        const cpy = centerY + Math.sin(currentAngle) * r;
        const rot = currentAngle + (sign > 0 ? Math.PI / 2 : -Math.PI / 2);
        const charVisible = flatIdx < visibleChars;
        c.save();
        c.translate(cpx, cpy);
        c.rotate(rot);
        c.globalAlpha = charVisible ? anim.opacity : 0;
        if (charVisible && ov.shadowOn) {
          c.shadowColor = ov.shadowColor; c.shadowBlur = ov.shadowBlur * baseScale;
          c.shadowOffsetX = ov.shadowOffsetX * baseScale; c.shadowOffsetY = ov.shadowOffsetY * baseScale;
        }
        if (charVisible && ov.outlineOn) {
          c.strokeStyle = ov.outlineColor; c.lineWidth = ov.outlineWidth * baseScale;
          c.lineJoin = 'round'; c.strokeText(chars[i], 0, 0);
        }
        c.fillStyle = ov.color; c.fillText(chars[i], 0, 0);
        c.restore();
        currentAngle += sign * halfArc;
        flatIdx++;
      }
    }
    c.restore();
    return;
  }

  // Flat text rendering — hidden chars rendered at opacity 0 to preserve layout
  if (ov.bgOn) {
    c.font = font;
    let maxW = 0;
    for (const line of lines) maxW = Math.max(maxW, c.measureText(line).width);
    const pad = ov.bgPadding * baseScale;
    const totalH = lineH * lines.length;
    let bgX = ov.align === 'center' ? px - maxW/2 : ov.align === 'right' ? px - maxW : px;
    const prevAlpha = c.globalAlpha;
    c.globalAlpha = prevAlpha * 0.7;
    c.fillStyle = ov.bgColor;
    c.fillRect(bgX - pad, startY - lineH/2 - pad, maxW + pad*2, totalH + pad*2);
    c.globalAlpha = prevAlpha;
  }

  // Track which character index we're at across all lines
  let charIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    const ty = startY + i * lineH;
    const lineText = lines[i];

    if (anim.textClip >= 1) {
      // All visible — fast path (no per-char rendering needed)
      if (ov.shadowOn) {
        c.save();
        c.shadowColor = ov.shadowColor; c.shadowBlur = ov.shadowBlur * baseScale;
        c.shadowOffsetX = ov.shadowOffsetX * baseScale; c.shadowOffsetY = ov.shadowOffsetY * baseScale;
        c.fillStyle = ov.color; c.fillText(lineText, px, ty);
        c.restore(); c.globalAlpha = anim.opacity;
      }
      if (ov.outlineOn) {
        c.strokeStyle = ov.outlineColor; c.lineWidth = ov.outlineWidth * baseScale;
        c.lineJoin = 'round'; c.strokeText(lineText, px, ty);
      }
      c.fillStyle = ov.color; c.fillText(lineText, px, ty);
    } else {
      // Per-character rendering for partial reveal
      const chars = [...lineText];
      const widths = chars.map(ch => c.measureText(ch).width);
      const totalW = widths.reduce((a,b) => a+b, 0);
      // Calculate starting X based on alignment
      let lineX = px;
      if (ov.align === 'center') lineX = px - totalW / 2;
      else if (ov.align === 'right') lineX = px - totalW;
      let cx = lineX;
      for (let ci = 0; ci < chars.length; ci++) {
        const charVisible = charIdx < visibleChars;
        c.save();
        c.globalAlpha = charVisible ? anim.opacity : 0;
        if (charVisible && ov.shadowOn) {
          c.shadowColor = ov.shadowColor; c.shadowBlur = ov.shadowBlur * baseScale;
          c.shadowOffsetX = ov.shadowOffsetX * baseScale; c.shadowOffsetY = ov.shadowOffsetY * baseScale;
        }
        if (charVisible && ov.outlineOn) {
          c.strokeStyle = ov.outlineColor; c.lineWidth = ov.outlineWidth * baseScale;
          c.lineJoin = 'round'; c.strokeText(chars[ci], cx, ty);
        }
        c.fillStyle = ov.color; c.fillText(chars[ci], cx, ty);
        c.restore();
        cx += widths[ci];
        charIdx++;
      }
    }

    // Underline/strikethrough (always use full line width for layout stability)
    if (ov.underline || ov.strikethrough) {
      const m = c.measureText(lineText);
      let dx = ov.align === 'center' ? px - m.width/2 : ov.align === 'right' ? px - m.width : px;
      if (ov.underline) {
        c.strokeStyle = ov.color; c.lineWidth = Math.max(1, 2*baseScale);
        c.beginPath(); c.moveTo(dx, ty + fontSize*0.35); c.lineTo(dx + m.width, ty + fontSize*0.35); c.stroke();
      }
      if (ov.strikethrough) {
        c.strokeStyle = ov.color; c.lineWidth = Math.max(1, 2*baseScale);
        c.beginPath(); c.moveTo(dx, ty); c.lineTo(dx + m.width, ty); c.stroke();
      }
    }

    // Count the newline character for charIdx tracking
    charIdx++;
  }
  c.restore();
}

// =====================================================================
// TIMELINE
// =====================================================================
const timeline = $('timeline');
let tlDrag = null;

const TL_BASE_H = 16;        // Base height for visual layers
const TL_AUDIO_BASE_H = 48;  // Base height for audio layers (3x visual)
const TL_BASE_GAP = 2;
let tlTrackZoom = 1.0;
let tlBarDrag = null; // {layerId, mode:'move'|'resizeL'|'resizeR', startX, origIn, origOut}

function tlBarH() { return Math.round(TL_BASE_H * tlTrackZoom); }
function tlAudioH() { return Math.round(TL_AUDIO_BASE_H * tlTrackZoom); }
function tlGap() { return Math.round(TL_BASE_GAP * tlTrackZoom); }

$('tlZoom').addEventListener('input', (e) => {
  tlTrackZoom = parseFloat(e.target.value);
  $('tlZoomVal').textContent = tlTrackZoom.toFixed(1) + 'x';
  updateTimeline();
});

function updateTimeline() {
  const dur = getDuration();
  if (dur <= 0) return;
  const pct = state.currentTime / dur;
  $('tlPlayhead').style.left = (pct * 100) + '%';
  $('tlProgress').style.width = (pct * 100) + '%';
  $('timePos').textContent = fmtTime(state.currentTime);
  $('durationDisplay').textContent = fmtTime(dur);

  const barH = tlBarH(), audioH = tlAudioH(), gap = tlGap();

  // Remove old bars
  timeline.querySelectorAll('.tl-overlay-bar, .tl-audio-bar').forEach(b => b.remove());

  const colors = ['#fbbf24', '#60a5fa', '#fb923c', '#4ade80', '#f87171', '#a78bfa'];
  const visualLayers = state.layers.filter(l => l.type !== 'audio');
  const audioLayers = state.layers.filter(l => l.type === 'audio');

  visualLayers.forEach((l, idx) => {
    const left = (l.timeIn / dur * 100);
    const width = Math.max(0.5, (l.timeOut - l.timeIn) / dur * 100);
    const bar = document.createElement('div');
    bar.className = 'tl-overlay-bar' + (l.id === state.selectedLayerId ? ' selected' : '');
    bar.dataset.layerId = l.id;
    bar.style.left = left + '%';
    bar.style.width = width + '%';
    bar.style.height = barH + 'px';
    bar.style.background = colors[idx % colors.length];
    bar.style.top = (2 + idx * (barH + gap)) + 'px';
    bar.textContent = l.name;
    const handleL = document.createElement('div');
    handleL.style.cssText = 'position:absolute;left:0;top:0;bottom:0;width:6px;cursor:ew-resize';
    handleL.dataset.edge = 'left';
    bar.appendChild(handleL);
    const handleR = document.createElement('div');
    handleR.style.cssText = 'position:absolute;right:0;top:0;bottom:0;width:6px;cursor:ew-resize';
    handleR.dataset.edge = 'right';
    bar.appendChild(handleR);
    timeline.appendChild(bar);
  });

  const audioYStart = visualLayers.length * (barH + gap) + 2;

  audioLayers.forEach((l, idx) => {
    const left = (l.timeIn / dur * 100);
    const width = Math.max(0.5, (l.timeOut - l.timeIn) / dur * 100);
    const bar = document.createElement('div');
    bar.className = 'tl-audio-bar' + (l.id === state.selectedLayerId ? ' selected' : '');
    bar.dataset.layerId = l.id;
    bar.style.left = left + '%';
    bar.style.width = width + '%';
    bar.style.height = audioH + 'px';
    bar.style.top = (audioYStart + idx * (audioH + gap)) + 'px';
    // Waveform canvas + name
    const wfCanvas = document.createElement('canvas');
    bar.appendChild(wfCanvas);
    const nameSpan = document.createElement('span');
    nameSpan.textContent = l.name;
    bar.appendChild(nameSpan);
    if (waveformCache[l.id]) {
      const lid = l.id;
      setTimeout(() => {
        if (waveformCache[lid]) drawWaveformOnCanvas(wfCanvas, waveformCache[lid]);
      }, 50);
    }
    timeline.appendChild(bar);
  });

  // Resize timeline track to fit all bars
  const visualH = visualLayers.length * (barH + gap);
  const audioTotalH = audioLayers.length * (audioH + gap);
  const neededH = Math.max(40, visualH + audioTotalH + 6);
  timeline.style.height = neededH + 'px';
}

// Timeline bar interaction: click to select, drag to move, edge-drag to resize
timeline.addEventListener('mousedown', (e) => {
  const bar = e.target.closest('[data-layer-id]');
  if (bar) {
    const layerId = parseInt(bar.dataset.layerId);
    const layer = state.layers.find(l => l.id === layerId);
    if (!layer) return;

    // Select the layer
    state.selectedLayerId = layerId;
    renderLayerList(); showLayerProps();

    const rect = timeline.getBoundingClientRect();
    const edge = e.target.dataset.edge;
    if (edge === 'left') {
      tlBarDrag = { layerId, mode: 'resizeL', startX: e.clientX, origIn: layer.timeIn, origOut: layer.timeOut };
    } else if (edge === 'right') {
      tlBarDrag = { layerId, mode: 'resizeR', startX: e.clientX, origIn: layer.timeIn, origOut: layer.timeOut };
    } else {
      tlBarDrag = { layerId, mode: 'move', startX: e.clientX, origIn: layer.timeIn, origOut: layer.timeOut };
    }
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  // Fallback: seek
  const rect = timeline.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  tlDrag = 'seek'; seekTo(x);
  e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
  // Bar drag (move/resize)
  if (tlBarDrag) {
    const rect = timeline.getBoundingClientRect();
    const dur = getDuration();
    const dx = (e.clientX - tlBarDrag.startX) / rect.width * dur;
    const layer = state.layers.find(l => l.id === tlBarDrag.layerId);
    if (!layer) return;
    if (tlBarDrag.mode === 'move') {
      const layerDur = tlBarDrag.origOut - tlBarDrag.origIn;
      let newIn = tlBarDrag.origIn + dx;
      newIn = Math.max(0, Math.min(dur - layerDur, newIn));
      layer.timeIn = newIn;
      layer.timeOut = newIn + layerDur;
    } else if (tlBarDrag.mode === 'resizeL') {
      layer.timeIn = Math.max(0, Math.min(tlBarDrag.origOut - 0.05, tlBarDrag.origIn + dx));
    } else if (tlBarDrag.mode === 'resizeR') {
      layer.timeOut = Math.max(tlBarDrag.origIn + 0.05, Math.min(dur, tlBarDrag.origOut + dx));
    }
    updateTimeline(); showLayerProps();
    return;
  }
  if (!tlDrag) return;
  const rect = timeline.getBoundingClientRect();
  const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  if (tlDrag === 'seek') seekTo(x);
});

window.addEventListener('mouseup', () => { tlDrag = null; tlBarDrag = null; });
$('propsPanel').addEventListener('click', e => {
  const h = e.target.closest('.prop-group-hdr');
  if (h) h.classList.toggle('collapsed');
});

function seekTo(pct) {
  state.currentTime = pct * getDuration();
  if (state.videoLoaded) video.currentTime = state.currentTime;
  syncAudio();
  updateTimeDisplay(); updateTimeline(); drawFrame();
}

function updateTimeDisplay() {
  $('timeDisplay').textContent = `${fmtTime(state.currentTime)} / ${fmtTime(getDuration())}`;
}

// =====================================================================
// LAYER PROPERTIES (compact, collapsible)
// =====================================================================
function showLayerProps() {
  const panel = $('propsPanel');
  const layer = state.layers.find(l => l.id === state.selectedLayerId);
  if (!layer) { panel.innerHTML = '<div class="fb-empty">Select a layer to edit</div>'; return; }

  if (layer.type === 'text') showTextProps(panel, layer);
  else if (layer.type === 'image') showImageProps(panel, layer);
  else if (layer.type === 'audio') showAudioProps(panel, layer);
  else if (layer.type === 'color') showColorProps(panel, layer);
}

function propGroup(label, id, collapsed) {
  return `<div class="prop-group">
    <div class="prop-group-hdr${collapsed ? ' collapsed' : ''}">
      <span class="chevron">&#9660;</span> ${label}
    </div>
    <div class="prop-group-body" id="${id}">`;
}
function propGroupEnd() { return '</div></div>'; }

function showTextProps(panel, ov) {
  const fontOpts = FONTS.map(f => `<option value="${f}" ${ov.fontFamily===f?'selected':''}>${f}</option>`).join('');
  const animOpts = type => ANIM_TYPES.map(a => `<option value="${a.value}" ${type===a.value?'selected':''}>${a.label}</option>`).join('');
  const easeOpts = ease => EASING_LIST.map(e => `<option value="${e.value}" ${ease===e.value?'selected':''}>${e.label}</option>`).join('');

  panel.innerHTML = `
    <div class="prop-row"><label>Name:</label><input type="text" id="ov-name" value="${esc(ov.name)}"></div>
    <div class="prop-row"><label>Text:</label><textarea id="ov-text" rows="2" style="font-size:0.72rem">${esc(ov.text)}</textarea></div>
    <div class="prop-row"><label>Font:</label><select id="ov-font">${fontOpts}</select></div>
    <div class="prop-row"><label>Size:</label><input type="range" id="ov-fontSize" min="8" max="200" value="${ov.fontSize}"><input type="number" class="val-input" id="ov-fontSize-v" value="${ov.fontSize}" min="8" max="200" step="1"></div>
    <div class="prop-row"><label>Color:</label><input type="color" id="ov-color" value="${ov.color}">
      <select id="ov-align" style="flex:0 0 55px"><option value="left" ${ov.align==='left'?'selected':''}>L</option><option value="center" ${ov.align==='center'?'selected':''}>C</option><option value="right" ${ov.align==='right'?'selected':''}>R</option></select>
    </div>
    <div class="toggle-row">
      <button class="toggle-btn${ov.bold?' on':''}" id="ov-bold"><b>B</b></button>
      <button class="toggle-btn${ov.italic?' on':''}" id="ov-italic"><i>I</i></button>
      <button class="toggle-btn${ov.underline?' on':''}" id="ov-underline"><u>U</u></button>
      <button class="toggle-btn${ov.strikethrough?' on':''}" id="ov-strike"><s>S</s></button>
    </div>
    <div class="prop-row"><label>X:</label><input type="range" id="ov-x" min="0" max="1" step="0.01" value="${ov.x}"><input type="number" class="val-input" id="ov-x-v" value="${Math.round(ov.x*100)}" min="0" max="100" step="1" title="% from left"></div>
    <div class="prop-row"><label>Y:</label><input type="range" id="ov-y" min="0" max="1" step="0.01" value="${ov.y}"><input type="number" class="val-input" id="ov-y-v" value="${Math.round(ov.y*100)}" min="0" max="100" step="1" title="% from top"></div>
    <div class="prop-row"><label>Scale:</label><input type="range" id="ov-scale" min="0.1" max="5" step="0.05" value="${ov.scale}"><input type="number" class="val-input" id="ov-scale-v" value="${ov.scale.toFixed(2)}" min="0.1" max="5" step="0.05"></div>
    <div class="prop-row"><label>Rot:</label><input type="range" id="ov-rotation" min="-180" max="180" step="1" value="${ov.rotation}"><input type="number" class="val-input" id="ov-rotation-v" value="${ov.rotation}" min="-180" max="180" step="1"></div>
    <div class="prop-row"><label>Curve:</label><input type="range" id="ov-curve" min="-360" max="360" step="1" value="${ov.curve||0}"><input type="number" class="val-input" id="ov-curve-v" value="${ov.curve||0}" min="-360" max="360" step="1" title="Arc degrees"></div>
    ${propGroup('Timing', 'pg-timing', false)}
      <div class="prop-row"><label>In:</label><input type="number" id="ov-timeIn" value="${ov.timeIn.toFixed(2)}" step="0.1" min="0" style="width:55px">
        <label style="min-width:18px">Out:</label><input type="number" id="ov-timeOut" value="${ov.timeOut.toFixed(2)}" step="0.1" min="0" style="width:55px">
        <button class="small-btn" id="ov-setCurrent" title="Set In to now" style="font-size:0.65rem">Now</button></div>
    ${propGroupEnd()}
    ${propGroup('Entry', 'pg-entry', true)}
      <div class="prop-row"><label>Type:</label><select id="ov-entryType">${animOpts(ov.entryType)}</select></div>
      <div class="prop-row"><label>Dur:</label><input type="range" id="ov-entryDur" min="0" max="3" step="0.05" value="${ov.entryDuration}"><span class="val-display" id="ov-entryDur-v">${ov.entryDuration.toFixed(1)}s</span></div>
      <div class="prop-row"><label>Ease:</label><select id="ov-entryEase">${easeOpts(ov.entryEasing)}</select></div>
    ${propGroupEnd()}
    ${propGroup('Exit', 'pg-exit', true)}
      <div class="prop-row"><label>Type:</label><select id="ov-exitType">${animOpts(ov.exitType)}</select></div>
      <div class="prop-row"><label>Dur:</label><input type="range" id="ov-exitDur" min="0" max="3" step="0.05" value="${ov.exitDuration}"><span class="val-display" id="ov-exitDur-v">${ov.exitDuration.toFixed(1)}s</span></div>
      <div class="prop-row"><label>Ease:</label><select id="ov-exitEase">${easeOpts(ov.exitEasing)}</select></div>
    ${propGroupEnd()}
    ${propGroup('Scale Tween', 'pg-stween', true)}
      <div class="prop-row"><input type="checkbox" id="ov-scaleAnimOn" ${ov.scaleAnimOn?'checked':''}><label style="min-width:0">Enable</label></div>
      <div class="prop-row"><label>From:</label><input type="range" id="ov-scaleFrom" min="0" max="5" step="0.05" value="${ov.scaleFrom}"><span class="val-display" id="ov-scaleFrom-v">${ov.scaleFrom.toFixed(1)}</span></div>
      <div class="prop-row"><label>To:</label><input type="range" id="ov-scaleTo" min="0" max="5" step="0.05" value="${ov.scaleTo}"><span class="val-display" id="ov-scaleTo-v">${ov.scaleTo.toFixed(1)}</span></div>
      <div class="prop-row"><label>Ease:</label><select id="ov-scaleEase">${easeOpts(ov.scaleEasing)}</select></div>
    ${propGroupEnd()}
    ${propGroup('Reveal Keyframes', 'pg-reveal', true)}
      <div style="font-size:0.68rem;color:var(--text-muted);padding:0 0 0.3rem 0">
        Each keyframe sets how much text is visible (0-100%) at a time offset from layer start.
        Without keyframes, all text shows instantly (or uses entry animation).
      </div>
      <div id="revealKfList"></div>
      <button class="small-btn" id="btnAddRevealKf" style="margin:0.3rem 0">+ Add Keyframe</button>
    ${propGroupEnd()}
    ${propGroup('Outline', 'pg-outline', true)}
      <div class="prop-row"><input type="checkbox" id="ov-outlineOn" ${ov.outlineOn?'checked':''}><label style="min-width:0">On</label>
        <input type="color" id="ov-outlineColor" value="${ov.outlineColor}">
        <label style="min-width:12px">W:</label><input type="number" id="ov-outlineW" value="${ov.outlineWidth}" min="0" max="50" style="width:38px"></div>
    ${propGroupEnd()}
    ${propGroup('Shadow', 'pg-shadow', true)}
      <div class="prop-row"><input type="checkbox" id="ov-shadowOn" ${ov.shadowOn?'checked':''}><label style="min-width:0">On</label>
        <input type="color" id="ov-shadowColor" value="${ov.shadowColor}"></div>
      <div class="prop-row"><label>Blur:</label><input type="range" id="ov-shadowBlur" min="0" max="30" value="${ov.shadowBlur}"><span class="val-display" id="ov-shadowBlur-v">${ov.shadowBlur}</span></div>
      <div class="prop-row"><label>Ofs:</label><input type="number" id="ov-shadowOX" value="${ov.shadowOffsetX}" style="width:38px"><input type="number" id="ov-shadowOY" value="${ov.shadowOffsetY}" style="width:38px"></div>
    ${propGroupEnd()}
    ${propGroup('Background', 'pg-bg', true)}
      <div class="prop-row"><input type="checkbox" id="ov-bgOn" ${ov.bgOn?'checked':''}><label style="min-width:0">On</label>
        <input type="color" id="ov-bgColor" value="${ov.bgColor}">
        <label style="min-width:18px">Pad:</label><input type="number" id="ov-bgPad" value="${ov.bgPadding}" min="0" style="width:38px"></div>
    ${propGroupEnd()}`;

  // Bind
  const bind = (id, prop, parse) => {
    const el = $(id); if (!el) return;
    const evt = el.type === 'checkbox' ? 'change' : el.type === 'color' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      ov[prop] = parse ? parse(el.type === 'checkbox' ? el.checked : el.value) : (el.type === 'checkbox' ? el.checked : el.value);
      drawFrame();
    });
  };
  const bindR = (id, prop, dispId, fmt) => {
    const el = $(id); if (!el) return;
    el.addEventListener('input', () => {
      ov[prop] = parseFloat(el.value);
      if (dispId) $(dispId).textContent = fmt ? fmt(el.value) : el.value;
      drawFrame();
    });
  };

  // Two-way binding: slider <-> editable number input
  const bindRE = (sliderId, numId, prop, toSlider, fromSlider) => {
    const slider = $(sliderId), num = $(numId);
    if (!slider || !num) return;
    slider.addEventListener('input', () => {
      ov[prop] = parseFloat(slider.value);
      num.value = fromSlider ? fromSlider(slider.value) : slider.value;
      drawFrame();
    });
    num.addEventListener('change', () => {
      const v = parseFloat(num.value);
      ov[prop] = toSlider ? toSlider(v) : v;
      slider.value = toSlider ? toSlider(v) : v;
      drawFrame();
    });
  };

  bind('ov-name', 'name', v => { renderLayerList(); return v; });
  $('ov-text').addEventListener('input', e => { ov.text = e.target.value; drawFrame(); });
  bind('ov-font', 'fontFamily');
  bindRE('ov-fontSize', 'ov-fontSize-v', 'fontSize');
  bind('ov-color', 'color');
  bind('ov-align', 'align');
  bindRE('ov-x', 'ov-x-v', 'x', v => v / 100, v => Math.round(v * 100));
  bindRE('ov-y', 'ov-y-v', 'y', v => v / 100, v => Math.round(v * 100));
  bind('ov-timeIn', 'timeIn', parseFloat);
  bind('ov-timeOut', 'timeOut', parseFloat);
  $('ov-setCurrent').addEventListener('click', () => {
    ov.timeIn = state.currentTime;
    $('ov-timeIn').value = ov.timeIn.toFixed(2);
    renderLayerList();
  });

  ['bold','italic','underline','strikethrough'].forEach((p, i) => {
    const ids = ['ov-bold','ov-italic','ov-underline','ov-strike'];
    $(ids[i]).addEventListener('click', () => { ov[p] = !ov[p]; $(ids[i]).classList.toggle('on', ov[p]); drawFrame(); });
  });

  bind('ov-outlineOn', 'outlineOn'); bind('ov-outlineColor', 'outlineColor');
  bind('ov-outlineW', 'outlineWidth', v => parseInt(v)||0);
  bind('ov-shadowOn', 'shadowOn'); bind('ov-shadowColor', 'shadowColor');
  bindR('ov-shadowBlur', 'shadowBlur', 'ov-shadowBlur-v');
  bind('ov-shadowOX', 'shadowOffsetX', v => parseInt(v)||0);
  bind('ov-shadowOY', 'shadowOffsetY', v => parseInt(v)||0);
  bind('ov-bgOn', 'bgOn'); bind('ov-bgColor', 'bgColor');
  bind('ov-bgPad', 'bgPadding', v => parseInt(v)||0);

  bindRE('ov-scale', 'ov-scale-v', 'scale', null, v => parseFloat(v).toFixed(2));
  bindRE('ov-rotation', 'ov-rotation-v', 'rotation');
  bindRE('ov-curve', 'ov-curve-v', 'curve');

  // Reveal keyframes
  function renderRevealKfs() {
    const list = $('revealKfList');
    if (!list) return;
    if (!ov.revealKeyframes) ov.revealKeyframes = [];
    if (ov.revealKeyframes.length === 0) {
      list.innerHTML = '<div style="font-size:0.68rem;color:#666">No keyframes (full text visible)</div>';
      return;
    }
    list.innerHTML = ov.revealKeyframes.map((kf, i) =>
      `<div class="prop-row" style="margin:2px 0;gap:3px">
        <label style="min-width:16px;font-size:0.65rem">${i+1}.</label>
        <label style="min-width:10px;font-size:0.65rem">T:</label>
        <input type="number" class="rkf-time" data-idx="${i}" value="${kf.time.toFixed(2)}" step="0.1" min="0" style="width:48px;font-size:0.68rem">
        <label style="min-width:10px;font-size:0.65rem">%:</label>
        <input type="number" class="rkf-clip" data-idx="${i}" value="${Math.round(kf.clip*100)}" min="0" max="100" step="1" style="width:40px;font-size:0.68rem">
        <button class="rkf-del" data-idx="${i}" style="background:#522;border:1px solid #833;color:#c88;border-radius:3px;padding:0 4px;cursor:pointer;font-size:0.65rem">X</button>
      </div>`
    ).join('');
    list.querySelectorAll('.rkf-time').forEach(el => {
      el.addEventListener('change', () => {
        ov.revealKeyframes[parseInt(el.dataset.idx)].time = parseFloat(el.value) || 0;
        ov.revealKeyframes.sort((a,b) => a.time - b.time);
        renderRevealKfs(); drawFrame();
      });
    });
    list.querySelectorAll('.rkf-clip').forEach(el => {
      el.addEventListener('change', () => {
        ov.revealKeyframes[parseInt(el.dataset.idx)].clip = Math.max(0, Math.min(1, (parseFloat(el.value)||0) / 100));
        drawFrame();
      });
    });
    list.querySelectorAll('.rkf-del').forEach(el => {
      el.addEventListener('click', () => {
        ov.revealKeyframes.splice(parseInt(el.dataset.idx), 1);
        renderRevealKfs(); drawFrame();
      });
    });
  }
  renderRevealKfs();
  const addKfBtn = $('btnAddRevealKf');
  if (addKfBtn) addKfBtn.addEventListener('click', () => {
    if (!ov.revealKeyframes) ov.revealKeyframes = [];
    const lastClip = ov.revealKeyframes.length > 0 ? ov.revealKeyframes[ov.revealKeyframes.length - 1].clip : 0;
    const lastTime = ov.revealKeyframes.length > 0 ? ov.revealKeyframes[ov.revealKeyframes.length - 1].time : 0;
    const step = 1 / Math.max(1, ov.text.length);
    ov.revealKeyframes.push({ time: lastTime + 0.3, clip: Math.min(1, lastClip + step * 3) });
    ov.revealKeyframes.sort((a,b) => a.time - b.time);
    renderRevealKfs(); drawFrame();
  });

  bind('ov-entryType', 'entryType');
  bindR('ov-entryDur', 'entryDuration', 'ov-entryDur-v', v => parseFloat(v).toFixed(1)+'s');
  bind('ov-entryEase', 'entryEasing');
  bind('ov-exitType', 'exitType');
  bindR('ov-exitDur', 'exitDuration', 'ov-exitDur-v', v => parseFloat(v).toFixed(1)+'s');
  bind('ov-exitEase', 'exitEasing');

  bind('ov-scaleAnimOn', 'scaleAnimOn');
  bindR('ov-scaleFrom', 'scaleFrom', 'ov-scaleFrom-v', v => parseFloat(v).toFixed(1));
  bindR('ov-scaleTo', 'scaleTo', 'ov-scaleTo-v', v => parseFloat(v).toFixed(1));
  bind('ov-scaleEase', 'scaleEasing');
}

function showImageProps(panel, layer) {
  const hasMedia = !!imageCache[layer.id];
  const fileStatus = hasMedia ? '(loaded)' : '<span style="color:#f66">(missing)</span>';
  panel.innerHTML = `
    <div class="prop-row"><label>Name:</label><input type="text" id="ov-name" value="${esc(layer.name)}"></div>
    ${propGroup('Source File', 'pg-source', !hasMedia ? false : true)}
      <div style="font-size:0.68rem;color:var(--text-muted);margin-bottom:0.3rem">Status: ${fileStatus}</div>
      <div class="prop-row"><label>Path:</label><input type="text" id="ov-filePath" value="${esc(layer._filePath || '')}" placeholder="e.g. images/logo.png" style="flex:1;font-size:0.68rem"></div>
      <div style="display:flex;gap:0.3rem;margin:0.3rem 0">
        <button class="small-btn" id="ov-reimport" style="flex:1">${hasMedia ? 'Re-import' : 'Import'}</button>
        <button class="small-btn" id="ov-browseFile">Browse</button>
      </div>
    ${propGroupEnd()}
    <div class="prop-row"><label>Fit:</label>
      <select id="ov-fitMode">
        <option value="contain" ${layer.fitMode==='contain'?'selected':''}>Contain</option>
        <option value="cover" ${layer.fitMode==='cover'?'selected':''}>Cover</option>
        <option value="stretch" ${layer.fitMode==='stretch'?'selected':''}>Stretch</option>
        <option value="original" ${layer.fitMode==='original'?'selected':''}>Original</option>
      </select>
    </div>
    <div class="prop-row"><label>X:</label><input type="range" id="ov-x" min="0" max="1" step="0.01" value="${layer.x}"><input type="number" class="val-input" id="ov-x-v" value="${Math.round(layer.x*100)}" min="0" max="100" step="1"></div>
    <div class="prop-row"><label>Y:</label><input type="range" id="ov-y" min="0" max="1" step="0.01" value="${layer.y}"><input type="number" class="val-input" id="ov-y-v" value="${Math.round(layer.y*100)}" min="0" max="100" step="1"></div>
    <div class="prop-row"><label>Scale:</label><input type="range" id="ov-scale" min="0.05" max="5" step="0.05" value="${layer.scale}"><input type="number" class="val-input" id="ov-scale-v" value="${layer.scale.toFixed(2)}" min="0.05" max="5" step="0.05"></div>
    <div class="prop-row"><label>Rot:</label><input type="range" id="ov-rotation" min="-180" max="180" step="1" value="${layer.rotation}"><input type="number" class="val-input" id="ov-rotation-v" value="${layer.rotation}" min="-180" max="180" step="1"></div>
    <div class="prop-row"><label>Opacity:</label><input type="range" id="ov-opacity" min="0" max="1" step="0.05" value="${layer.opacity}"><input type="number" class="val-input" id="ov-opacity-v" value="${Math.round(layer.opacity*100)}" min="0" max="100" step="5"></div>
    ${propGroup('Timing', 'pg-timing', false)}
      <div class="prop-row"><label>In:</label><input type="number" id="ov-timeIn" value="${layer.timeIn.toFixed(2)}" step="0.1" min="0" style="width:55px">
        <label style="min-width:18px">Out:</label><input type="number" id="ov-timeOut" value="${layer.timeOut.toFixed(2)}" step="0.1" min="0" style="width:55px"></div>
    ${propGroupEnd()}
    ${propGroup('Entry', 'pg-entry', true)}
      <div class="prop-row"><label>Type:</label><select id="ov-entryType">${ANIM_TYPES.map(a => `<option value="${a.value}" ${layer.entryType===a.value?'selected':''}>${a.label}</option>`).join('')}</select></div>
      <div class="prop-row"><label>Dur:</label><input type="range" id="ov-entryDur" min="0" max="3" step="0.05" value="${layer.entryDuration}"><span class="val-display" id="ov-entryDur-v">${layer.entryDuration.toFixed(1)}s</span></div>
    ${propGroupEnd()}
    ${propGroup('Exit', 'pg-exit', true)}
      <div class="prop-row"><label>Type:</label><select id="ov-exitType">${ANIM_TYPES.map(a => `<option value="${a.value}" ${layer.exitType===a.value?'selected':''}>${a.label}</option>`).join('')}</select></div>
      <div class="prop-row"><label>Dur:</label><input type="range" id="ov-exitDur" min="0" max="3" step="0.05" value="${layer.exitDuration}"><span class="val-display" id="ov-exitDur-v">${layer.exitDuration.toFixed(1)}s</span></div>
    ${propGroupEnd()}`;

  const bind = (id, prop, parse) => {
    const el = $(id); if (!el) return;
    const evt = el.type === 'checkbox' ? 'change' : el.type === 'color' ? 'change' : 'input';
    el.addEventListener(evt, () => { layer[prop] = parse ? parse(el.value) : el.value; drawFrame(); });
  };
  const bindR = (id, prop, dispId, fmt) => {
    const el = $(id); if (!el) return;
    el.addEventListener('input', () => { layer[prop] = parseFloat(el.value); if (dispId) $(dispId).textContent = fmt ? fmt(el.value) : el.value; drawFrame(); });
  };

  const bindRE = (sliderId, numId, prop, toSlider, fromSlider) => {
    const slider = $(sliderId), num = $(numId);
    if (!slider || !num) return;
    slider.addEventListener('input', () => { layer[prop] = parseFloat(slider.value); num.value = fromSlider ? fromSlider(slider.value) : slider.value; drawFrame(); });
    num.addEventListener('change', () => { const v = parseFloat(num.value); layer[prop] = toSlider ? toSlider(v) : v; slider.value = toSlider ? toSlider(v) : v; drawFrame(); });
  };
  bind('ov-name', 'name', v => { renderLayerList(); return v; });
  // File path + re-import
  $('ov-filePath').addEventListener('change', (e) => {
    layer._filePath = e.target.value.trim();
    delete layer._localOnly;
  });
  $('ov-reimport').addEventListener('click', () => reimportMedia(layer));
  $('ov-browseFile').addEventListener('click', () => openProjectBrowser('image', layer));
  bind('ov-fitMode', 'fitMode');
  bindRE('ov-x', 'ov-x-v', 'x', v => v/100, v => Math.round(v*100));
  bindRE('ov-y', 'ov-y-v', 'y', v => v/100, v => Math.round(v*100));
  bindRE('ov-scale', 'ov-scale-v', 'scale', null, v => parseFloat(v).toFixed(2));
  bindRE('ov-rotation', 'ov-rotation-v', 'rotation');
  bindRE('ov-opacity', 'ov-opacity-v', 'opacity', v => v/100, v => Math.round(v*100));
  bind('ov-timeIn', 'timeIn', parseFloat);
  bind('ov-timeOut', 'timeOut', parseFloat);
  bind('ov-entryType', 'entryType');
  bindR('ov-entryDur', 'entryDuration', 'ov-entryDur-v', v => parseFloat(v).toFixed(1)+'s');
  bind('ov-exitType', 'exitType');
  bindR('ov-exitDur', 'exitDuration', 'ov-exitDur-v', v => parseFloat(v).toFixed(1)+'s');
}

function showAudioProps(panel, layer) {
  const a = audioElements[layer.id];
  const audioDur = a && isFinite(a.duration) ? fmtTime(a.duration) : '?';
  const hasMedia = !!a;
  const fileStatus = hasMedia ? '(loaded)' : '<span style="color:#f66">(missing)</span>';
  panel.innerHTML = `
    <div class="prop-row"><label>Name:</label><input type="text" id="ov-name" value="${esc(layer.name)}"></div>
    ${propGroup('Source File', 'pg-source', hasMedia)}
      <div style="font-size:0.68rem;color:var(--text-muted);margin-bottom:0.3rem">Status: ${fileStatus} &nbsp; Duration: ${audioDur}</div>
      <div class="prop-row"><label>Path:</label><input type="text" id="ov-filePath" value="${esc(layer._filePath || '')}" placeholder="e.g. music/track.mp3" style="flex:1;font-size:0.68rem"></div>
      <div style="display:flex;gap:0.3rem;margin:0.3rem 0">
        <button class="small-btn" id="ov-reimport" style="flex:1">${hasMedia ? 'Re-import' : 'Import'}</button>
        <button class="small-btn" id="ov-browseFile">Browse</button>
      </div>
    ${propGroupEnd()}
    <div class="prop-row"><label>Volume:</label><input type="range" id="ov-volume" min="0" max="5" step="0.05" value="${layer.volume}"><input type="number" class="val-input" id="ov-volume-v" value="${Math.round(layer.volume*100)}" min="0" max="500" step="5" title="% volume"></div>
    ${propGroup('Timing', 'pg-timing', false)}
      <div class="prop-row"><label>In:</label><input type="number" id="ov-timeIn" value="${layer.timeIn.toFixed(2)}" step="0.1" min="0" style="width:55px">
        <label style="min-width:18px">Out:</label><input type="number" id="ov-timeOut" value="${layer.timeOut.toFixed(2)}" step="0.1" min="0" style="width:55px"></div>
    ${propGroupEnd()}
    ${propGroup('Fades', 'pg-fades', false)}
      <div class="prop-row"><label>Fade In:</label><input type="range" id="ov-fadeIn" min="0" max="5" step="0.1" value="${layer.fadeIn}"><span class="val-display" id="ov-fadeIn-v">${layer.fadeIn.toFixed(1)}s</span></div>
      <div class="prop-row"><label>Fade Out:</label><input type="range" id="ov-fadeOut" min="0" max="5" step="0.1" value="${layer.fadeOut}"><span class="val-display" id="ov-fadeOut-v">${layer.fadeOut.toFixed(1)}s</span></div>
    ${propGroupEnd()}
    <div class="prop-row"><input type="checkbox" id="ov-loop" ${layer.loop?'checked':''}><label style="min-width:0">Loop</label></div>
    <div class="prop-row"><button class="small-btn" id="ov-preview" style="width:100%">Preview Audio</button></div>`;

  const bind = (id, prop, parse) => {
    const el = $(id); if (!el) return;
    const evt = el.type === 'checkbox' ? 'change' : 'input';
    el.addEventListener(evt, () => { layer[prop] = parse ? parse(el.type === 'checkbox' ? el.checked : el.value) : (el.type === 'checkbox' ? el.checked : el.value); });
  };
  const bindR = (id, prop, dispId, fmt) => {
    const el = $(id); if (!el) return;
    el.addEventListener('input', () => { layer[prop] = parseFloat(el.value); if (dispId) $(dispId).textContent = fmt ? fmt(el.value) : el.value; });
  };

  bind('ov-name', 'name', v => { renderLayerList(); return v; });
  // File path + re-import
  $('ov-filePath').addEventListener('change', (e) => {
    layer._filePath = e.target.value.trim();
    delete layer._localOnly;
  });
  $('ov-reimport').addEventListener('click', () => reimportMedia(layer));
  $('ov-browseFile').addEventListener('click', () => openProjectBrowser('audio', layer));
  // Two-way volume: slider (0-5) <-> number input (0-500%)
  {
    const slider = $('ov-volume'), num = $('ov-volume-v');
    slider.addEventListener('input', () => { layer.volume = parseFloat(slider.value); num.value = Math.round(layer.volume * 100); });
    num.addEventListener('change', () => { layer.volume = Math.max(0, (parseFloat(num.value) || 0) / 100); slider.value = layer.volume; });
  }
  bind('ov-timeIn', 'timeIn', parseFloat);
  bind('ov-timeOut', 'timeOut', parseFloat);
  bindR('ov-fadeIn', 'fadeIn', 'ov-fadeIn-v', v => parseFloat(v).toFixed(1)+'s');
  bindR('ov-fadeOut', 'fadeOut', 'ov-fadeOut-v', v => parseFloat(v).toFixed(1)+'s');
  bind('ov-loop', 'loop');

  $('ov-preview').addEventListener('click', () => {
    if (a) { a.currentTime = 0; setAudioVolume(layer.id, layer.volume); a.play().catch(() => {}); }
  });
}

function showColorProps(panel, layer) {
  const animOpts = type => ANIM_TYPES.map(a => `<option value="${a.value}" ${type===a.value?'selected':''}>${a.label}</option>`).join('');
  const easeOpts = ease => EASING_LIST.map(e => `<option value="${e.value}" ${ease===e.value?'selected':''}>${e.label}</option>`).join('');
  panel.innerHTML = `
    <div class="prop-row"><label>Name:</label><input type="text" id="ov-name" value="${esc(layer.name)}"></div>
    <div class="prop-row"><label>Color:</label><input type="color" id="ov-color" value="${layer.color}"></div>
    <div class="prop-row"><label>Opacity:</label><input type="range" id="ov-opacity" min="0" max="1" step="0.05" value="${layer.opacity}"><span class="val-display" id="ov-opacity-v">${Math.round(layer.opacity*100)}%</span></div>
    <div class="prop-row"><label>X:</label><input type="range" id="ov-x" min="0" max="1" step="0.01" value="${layer.x}"><input type="number" class="val-input" id="ov-x-v" value="${Math.round(layer.x*100)}" min="0" max="100" step="1"></div>
    <div class="prop-row"><label>Y:</label><input type="range" id="ov-y" min="0" max="1" step="0.01" value="${layer.y}"><input type="number" class="val-input" id="ov-y-v" value="${Math.round(layer.y*100)}" min="0" max="100" step="1"></div>
    <div class="prop-row"><label>Width:</label><input type="range" id="ov-width" min="0.01" max="2" step="0.01" value="${layer.width}"><input type="number" class="val-input" id="ov-width-v" value="${Math.round(layer.width*100)}" min="1" max="200" step="1"></div>
    <div class="prop-row"><label>Height:</label><input type="range" id="ov-height" min="0.01" max="2" step="0.01" value="${layer.height}"><input type="number" class="val-input" id="ov-height-v" value="${Math.round(layer.height*100)}" min="1" max="200" step="1"></div>
    <div class="prop-row"><label>Rot:</label><input type="range" id="ov-rotation" min="-180" max="180" step="1" value="${layer.rotation}"><input type="number" class="val-input" id="ov-rotation-v" value="${layer.rotation}" min="-180" max="180" step="1"></div>
    ${propGroup('Timing', 'pg-timing', false)}
      <div class="prop-row"><label>In:</label><input type="number" id="ov-timeIn" value="${layer.timeIn.toFixed(2)}" step="0.1" min="0" style="width:55px">
        <label style="min-width:18px">Out:</label><input type="number" id="ov-timeOut" value="${layer.timeOut.toFixed(2)}" step="0.1" min="0" style="width:55px">
        <button class="small-btn" id="ov-setCurrent" title="Set In to now" style="font-size:0.65rem">Now</button></div>
    ${propGroupEnd()}
    ${propGroup('Entry', 'pg-entry', false)}
      <div class="prop-row"><label>Type:</label><select id="ov-entryType">${animOpts(layer.entryType)}</select></div>
      <div class="prop-row"><label>Dur:</label><input type="range" id="ov-entryDur" min="0" max="3" step="0.05" value="${layer.entryDuration}"><span class="val-display" id="ov-entryDur-v">${layer.entryDuration.toFixed(1)}s</span></div>
      <div class="prop-row"><label>Ease:</label><select id="ov-entryEase">${easeOpts(layer.entryEasing)}</select></div>
    ${propGroupEnd()}
    ${propGroup('Exit', 'pg-exit', true)}
      <div class="prop-row"><label>Type:</label><select id="ov-exitType">${animOpts(layer.exitType)}</select></div>
      <div class="prop-row"><label>Dur:</label><input type="range" id="ov-exitDur" min="0" max="3" step="0.05" value="${layer.exitDuration}"><span class="val-display" id="ov-exitDur-v">${layer.exitDuration.toFixed(1)}s</span></div>
      <div class="prop-row"><label>Ease:</label><select id="ov-exitEase">${easeOpts(layer.exitEasing)}</select></div>
    ${propGroupEnd()}`;

  const bind = (id, prop, parse) => {
    const el = $(id); if (!el) return;
    const evt = el.type === 'checkbox' ? 'change' : el.type === 'color' ? 'change' : 'input';
    el.addEventListener(evt, () => { layer[prop] = parse ? parse(el.value) : el.value; drawFrame(); });
  };
  const bindR = (id, prop, dispId, fmt) => {
    const el = $(id); if (!el) return;
    el.addEventListener('input', () => { layer[prop] = parseFloat(el.value); if (dispId) $(dispId).textContent = fmt ? fmt(el.value) : el.value; drawFrame(); });
  };
  const bindRE = (sliderId, numId, prop, toSlider, fromSlider) => {
    const slider = $(sliderId), num = $(numId);
    if (!slider || !num) return;
    slider.addEventListener('input', () => { layer[prop] = parseFloat(slider.value); num.value = fromSlider ? fromSlider(slider.value) : slider.value; drawFrame(); });
    num.addEventListener('change', () => { const v = parseFloat(num.value); layer[prop] = toSlider ? toSlider(v) : v; slider.value = toSlider ? toSlider(v) : v; drawFrame(); });
  };

  bind('ov-name', 'name', v => { renderLayerList(); return v; });
  bind('ov-color', 'color');
  bindR('ov-opacity', 'opacity', 'ov-opacity-v', v => Math.round(v*100)+'%');
  bindRE('ov-x', 'ov-x-v', 'x', v => v/100, v => Math.round(v*100));
  bindRE('ov-y', 'ov-y-v', 'y', v => v/100, v => Math.round(v*100));
  bindRE('ov-width', 'ov-width-v', 'width', v => v/100, v => Math.round(v*100));
  bindRE('ov-height', 'ov-height-v', 'height', v => v/100, v => Math.round(v*100));
  bindRE('ov-rotation', 'ov-rotation-v', 'rotation');
  bind('ov-timeIn', 'timeIn', parseFloat);
  bind('ov-timeOut', 'timeOut', parseFloat);
  $('ov-setCurrent').addEventListener('click', () => {
    layer.timeIn = state.currentTime;
    $('ov-timeIn').value = layer.timeIn.toFixed(2);
    renderLayerList();
  });
  bind('ov-entryType', 'entryType');
  bindR('ov-entryDur', 'entryDuration', 'ov-entryDur-v', v => parseFloat(v).toFixed(1)+'s');
  bind('ov-entryEase', 'entryEasing');
  bind('ov-exitType', 'exitType');
  bindR('ov-exitDur', 'exitDuration', 'ov-exitDur-v', v => parseFloat(v).toFixed(1)+'s');
  bind('ov-exitEase', 'exitEasing');
}

// =====================================================================
// EXPORT
// =====================================================================
$('exportFmt').addEventListener('change', () => {
  $('gifFpsRow').style.display = $('exportFmt').value === 'gif' ? '' : 'none';
});

function say(text, kind = '') {
  $('exportStatus').textContent = text;
  $('exportStatus').className = 'export-status ' + kind;
}
const exportName = () => ($('vidProjSaveName').value.trim() || 'video').replace(/[^\w\-. ]+/g, '_');
const exportScale = () => parseFloat($('exportScale').value) || 1;
const newCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });

// The current frame, without the transparency checkerboard.
function frameCanvas(scale = exportScale()) {
  const full = newCanvas(pvCanvas.width, pvCanvas.height);
  paint(full.getContext('2d'));
  const out = newCanvas(full.width * scale, full.height * scale);
  out.getContext('2d').drawImage(full, 0, 0, out.width, out.height);
  return out;
}
const frameBlob = scale => new Promise(res => frameCanvas(scale).toBlob(res, 'image/png'));
async function saveFrame() {
  const name = `${exportName()}_${fmtTime(state.currentTime).replace(/[:.]/g, '-')}.png`;
  media.download(await frameBlob(), name);
  say('Downloaded ' + name, 'success');
}
$('btnScreenshot').addEventListener('click', saveFrame);

async function seekVideo(t) {
  if (Math.abs(video.currentTime - t) < 0.001) return;
  const seeked = new Promise(r => video.addEventListener('seeked', r, { once: true }));
  video.currentTime = t;
  await seeked;
}

let exporting = null;              // { cancel } while an export runs
$('btnExport').addEventListener('click', async () => {
  if (exporting) { exporting.cancel = true; return; }
  const fmt = $('exportFmt').value;
  if (fmt === 'frame') return saveFrame();
  stopPlayback();
  const back = state.currentTime;
  exporting = { cancel: false };
  $('btnExport').textContent = 'Stop';
  $('exportProgress').style.display = 'block'; $('exportBar').style.width = '0%';
  try {
    const { blob, ext, note } = fmt === 'gif' ? await renderGif(exporting) : await renderVideo(fmt, exporting);
    media.download(blob, `${exportName()}.${ext}`);
    say(`Downloaded ${exportName()}.${ext} (${(blob.size / 1048576).toFixed(1)} MB)${note || ''}`, 'success');
  } catch (e) {
    const stopped = e.message === 'stopped';
    if (!stopped) console.error(e);
    say(stopped ? 'Export stopped' : 'Export failed: ' + e.message, stopped ? '' : 'error');
  } finally {
    exporting = null;
    $('btnExport').textContent = 'Export';
    $('exportProgress').style.display = 'none';
    state.currentTime = Math.min(back, getDuration());
    if (state.videoLoaded) video.currentTime = state.currentTime;
    drawFrame(); updateTimeDisplay(); updateTimeline();
  }
});

// Records in real time, so sound and picture stay together. The tab has to stay
// visible: browsers stop drawing hidden ones.
async function renderVideo(fmt, job) {
  const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
  if (!mimeType) throw new Error('this browser cannot record video');
  const scale = exportScale(), dur = getDuration();
  const full = newCanvas(pvCanvas.width, pvCanvas.height), out = newCanvas(full.width * scale, full.height * scale);
  const fc = full.getContext('2d'), oc = out.getContext('2d');
  const stream = out.captureStream(state.compFps);

  // Tap every sound, and the source video's own, into one track.
  const sounds = state.layers.filter(l => l.type === 'audio' && audioElements[l.id]).map(l => audioElements[l.id]);
  if (state.videoLoaded) sounds.push(video);
  let tap = null;
  if (sounds.length) {
    sounds.forEach(gainFor);
    await mixer.resume();
    tap = mixer.createMediaStreamDestination();
    sounds.forEach(el => gainNodes.get(el).connect(tap));
    stream.addTrack(tap.stream.getAudioTracks()[0]);
  }

  const recorder = new MediaRecorder(stream, {
    mimeType, videoBitsPerSecond: Math.min(40e6, Math.max(4e6, out.width * out.height * state.compFps * 0.15)),
  });
  const chunks = [];
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise(res => { recorder.onstop = res; });
  const draw = () => {
    paint(fc);
    oc.clearRect(0, 0, out.width, out.height);
    oc.drawImage(full, 0, 0, out.width, out.height);
  };
  try {
    state.currentTime = 0;
    if (state.videoLoaded) { video.playbackRate = 1; await seekVideo(0); }
    draw();
    recorder.start(1000);
    state.playing = true;
    if (state.videoLoaded) await video.play();
    syncAudio();
    const t0 = performance.now();
    await new Promise((res, rej) => {
      recorder.onerror = e => rej(e.error || new Error('recording failed'));
      const step = () => {
        if (job.cancel) return rej(new Error('stopped'));
        state.currentTime = state.videoLoaded ? video.currentTime : Math.min(dur, (performance.now() - t0) / 1000);
        draw(); drawFrame(); runAudio(state.currentTime); updateTimeline();
        const pct = Math.round(state.currentTime / dur * 100);
        $('exportBar').style.width = pct + '%';
        say(`Recording ${pct}%. Keep this tab open.`);
        if (state.currentTime >= dur || (state.videoLoaded && video.ended)) return res();
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  } finally {
    stopPlayback();
    if (recorder.state !== 'inactive') { recorder.stop(); await stopped; }
    if (tap) sounds.forEach(el => gainNodes.get(el).disconnect(tap));
    stream.getTracks().forEach(t => t.stop());
  }
  const raw = new Blob(chunks, { type: mimeType });
  say('Finishing…');
  try { return { blob: await media.convert(raw, fmt, state.compFps), ext: fmt }; }
  catch (e) {
    console.warn(e);
    return { blob: raw, ext: 'webm', note: fmt === 'webm' ? '' : `. Saved as WebM instead: ${e.message}` };
  }
}

async function renderGif(job) {
  const fps = parseInt($('gifFps').value), scale = exportScale();
  const w = Math.round(pvCanvas.width * scale), h = Math.round(pvCanvas.height * scale);
  const total = Math.max(1, Math.round(getDuration() * fps));
  const worker = new Worker('engine/gif-worker.js', { type: 'module' });
  let reply = null;                // settles the message we are waiting on
  worker.onmessage = e => e.data.type === 'error' ? reply.rej(new Error(e.data.message)) : reply.res(e.data);
  worker.onerror = e => reply && reply.rej(new Error(e.message || 'the GIF encoder failed'));
  const ask = (msg, move = []) => new Promise((res, rej) => { reply = { res, rej }; worker.postMessage(msg, move); });
  try {
    worker.postMessage({ type: 'begin', w, h, total, loop: 0, alphaThreshold: state.compBg === 'transparent' ? 128 : null });
    for (let i = 0; i < total; i++) {
      if (job.cancel) throw new Error('stopped');
      state.currentTime = i / fps;
      if (state.videoLoaded) await seekVideo(state.currentTime);
      const { data } = frameCanvas(scale).getContext('2d').getImageData(0, 0, w, h);
      // Whole centiseconds that add up to the right length, since GIF has no finer unit.
      const delay = 10 * (Math.round((i + 1) * 100 / fps) - Math.round(i * 100 / fps));
      await ask({ type: 'frame', buf: data.buffer, delay }, [data.buffer]);
      $('exportBar').style.width = Math.round((i + 1) / total * 100) + '%';
      say(`Making GIF, frame ${i + 1} of ${total}`);
    }
    return { blob: new Blob([(await ask({ type: 'finish' })).buf], { type: 'image/gif' }), ext: 'gif' };
  } finally { worker.terminate(); }
}

// =====================================================================
// TIMELINE RESIZE HANDLE
// =====================================================================
{
  const handle = $('tlResizeHandle');
  const panel = $('timelinePanel');
  let resizing = false, startY = 0, startH = 0;
  handle.addEventListener('mousedown', (e) => {
    resizing = true; startY = e.clientY; startH = panel.offsetHeight;
    handle.classList.add('active');
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!resizing) return;
    const dy = startY - e.clientY; // dragging up = larger
    panel.style.height = Math.max(60, startH + dy) + 'px';
  });
  window.addEventListener('mouseup', () => {
    if (resizing) { resizing = false; handle.classList.remove('active'); }
  });
}

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
  if (e.key === ' ') { togglePlay(); e.preventDefault(); }
  if (e.key === 'ArrowLeft') $('btnPrev').click();
  if (e.key === 'ArrowRight') $('btnNext').click();
  if (e.key === 'Delete' && state.selectedLayerId) $('btnDelLayer').click();
});

// Initial state
updateTimeDisplay();
updateTimeline();

// =====================================================================
// SAVE / OPEN
// =====================================================================
function collectVideoState() {
  return {
    version: 2,
    editor: 'video',
    project: vidProjSel.value,
    compW: state.compW, compH: state.compH,
    compBg: state.compBg,
    compDuration: state.compDuration,
    compFps: state.compFps,
    videoFile: state._videoFilePath || null,
    layers: state.layers.map(l => {
      const copy = { ...l };
      delete copy.imgElement;
      if ((l.type === 'image' || l.type === 'audio') && !l._filePath) copy._localOnly = true;
      return copy;
    }),
  };
}

// Returns a note about anything that could not come back with the project.
function applyVideoState(data) {
  stopPlayback();
  for (const c of [audioElements, imageCache, waveformCache]) for (const k in c) delete c[k];
  if (state.videoLoaded) { video.removeAttribute('src'); video.load(); }
  Object.assign(state, {
    videoLoaded: false, _videoFilePath: null, currentTime: 0, selectedLayerId: null, layers: data.layers || [],
    compW: data.compW || 1920, compH: data.compH || 1080, compBg: data.compBg || '#000000',
    compDuration: data.compDuration || 10, compFps: data.compFps || 30,
  });
  nextLayerId = state.layers.reduce((m, l) => Math.max(m, l.id || 0), 0) + 1;
  syncSetup();
  const proj = vidProjSel.value;
  for (const l of state.layers) if (l._filePath && (l.type === 'audio' || l.type === 'image')) attachMedia(l, proj);
  if (data.videoFile) loadVideo(media.fileURL(proj, data.videoFile), data.videoFile.split('/').pop(), data.videoFile);
  initCanvas(); renderLayerList(); updateAudioCount(); updateTimeDisplay(); updateTimeline(); showLayerProps();
  const lost = state.layers.filter(l => l._localOnly).length;
  return lost ? `. ${lost} dropped-in file${lost === 1 ? '' : 's'} must be added again` : '';
}

const LAST = 'vidEditor_lastFile';
let lastSaveJSON = '';             // what is on disk, to know when there is something new
const status = text => { $('vidProjSaveStatus').textContent = text; };

async function saveVideo(auto = false) {
  const proj = vidProjSel.value, name = $('vidProjSaveName').value.trim();
  if (!proj || !name) { if (!auto) status(proj ? 'Enter a name' : 'Pick a folder first'); return; }
  const data = collectVideoState(), json = JSON.stringify(data);
  if (auto && (json === lastSaveJSON || !lastSaveJSON)) return;   // only autosave what was saved or opened by hand
  try {
    await media.saveProject(proj, 'video', name, data);
    lastSaveJSON = json;
    localStorage.setItem(LAST, name);
    status((auto ? 'Autosaved ' : 'Saved ') + new Date().toLocaleTimeString());
    if (!auto) refreshVidProjectList();
  } catch (e) { status(e.message); }
}
$('btnVidProjSave').addEventListener('click', () => saveVideo());
$('vidProjSaveName').addEventListener('input', () => { lastSaveJSON = ''; });

async function openVideoProject(name) {
  try {
    const d = await media.loadProject(vidProjSel.value, 'video', name);
    $('vidProjSaveName').value = d.name;
    const note = applyVideoState(d.data);
    localStorage.setItem(LAST, d.name);
    lastSaveJSON = JSON.stringify(collectVideoState());
    status(`Opened ${d.name}${note}`);
  } catch (e) { status(e.message); }
}
const refreshVidProjectList = () => media.projectList($('vidProjFileList'), vidProjSel.value, 'video', openVideoProject);

vidProjSel.addEventListener('change', () => {
  // Autosave must never write this video over a same-named one in another folder.
  $('vidProjSaveName').value = ''; lastSaveJSON = '';
  refreshVidProjectList();
});
document.querySelector('.left-tab[data-tab="projects"]').addEventListener('click', refreshVidProjectList);

(async () => {
  const sent = new URLSearchParams(location.search).has('from');
  const info = await media.fillFolders(vidProjSel, 'vidEditor_lastProject');
  if (!info.ffmpeg) {
    for (const o of $('exportFmt').options) {
      if (['mp4', 'mkv', 'ogv'].includes(o.value)) { o.disabled = true; o.textContent += ' (needs ffmpeg)'; }
    }
    $('exportFmt').value = 'webm';
  }
  const last = localStorage.getItem(LAST);
  if (last && !sent && vidProjSel.value) await openVideoProject(last);
  initNav('video', {
    get: () => frameBlob(1),
    add: (blob, name) => addImageFile(new File([blob], name + '.png', { type: blob.type })),
  });
})();
setInterval(() => saveVideo(true), 60000);

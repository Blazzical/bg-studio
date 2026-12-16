// ---------- Store art ----------
// Crop one picture to every size a Steam page (or a social post) needs, with
// titles, fills and gradients on top. Grew up in DetritaDev as the Capsule Art
// Maker; projects saved there still open here.
import * as media from './engine/media.js';
import { initNav } from './engine/nav.js';
const { esc } = media;

// =====================================================================
// STATE
// =====================================================================
const SYSTEM_FONTS = [
  'Arial','Helvetica','Verdana','Tahoma','Trebuchet MS','Segoe UI','Roboto',
  'Times New Roman','Georgia','Garamond','Palatino',
  'Courier New','Consolas','Monaco','Lucida Console',
  'Impact','Comic Sans MS','Arial Black','Franklin Gothic Medium',
];

let nextLayerId = 1;
const state = {
  project: '',
  browsePath: '',
  imageUrl: null,
  imagePath: null,
  img: null,
  imgW: 0, imgH: 0,
  zoom: 1,
  panX: 0, panY: 0,
  cropX: 0, cropY: 0, cropW: 0, cropH: 0,
  targetW: 920, targetH: 430,
  targetFmt: 'jpg',
  targetName: 'header_capsule',
  safeArea: null,
  mode: 'pan',
  dragging: false,
  dragStart: null,
  cropDragEdge: null,
  // Layers (rendered bottom-to-top, on top of cropped image)
  layers: [],
  selectedLayerId: null,
  layerDrag: null, // for dragging text layers in viewport
};

const IMAGE_LAYER_ID = -1; // sentinel ID for the source image layer

function makeImageLayer(name) {
  return {
    id: IMAGE_LAYER_ID,
    type: 'image',
    name: name || 'Source Image',
    visible: true,
    opacity: 1,
  };
}

function ensureImageLayer(displayName) {
  const existing = state.layers.find(l => l.id === IMAGE_LAYER_ID);
  if (existing) {
    existing.name = displayName || 'Source Image';
  } else {
    // Insert at the bottom
    state.layers.unshift(makeImageLayer(displayName));
  }
}

function makeColorLayer() {
  return {
    id: nextLayerId++,
    type: 'color',
    name: 'Color Fill',
    visible: true,
    opacity: 1,
    fillType: 'solid', // 'solid' or 'gradient'
    color: '#000000',
    gradType: 'linear', // 'linear' or 'radial'
    gradColor1: '#000000',
    gradColor2: '#7c6ff7',
    gradAngle: 0,
  };
}

function makeTextLayer() {
  return {
    id: nextLayerId++,
    type: 'text',
    name: 'Text',
    visible: true,
    opacity: 1,
    text: 'Title',
    fontFamily: 'Arial',
    fontSize: 64,
    bold: false,
    italic: false,
    underline: false,
    strikethrough: false,
    color: '#ffffff',
    align: 'center',
    // position in target-image pixels
    x: Math.round(state.targetW / 2),
    y: Math.round(state.targetH / 2),
    // freeform transform
    scaleX: 1,
    scaleY: 1,
    skewX: 0,  // degrees
    skewY: 0,  // degrees
    curve: 0,  // Canva-style curve: degrees of arc (-360..+360, 0=flat, +=smile, -=frown)
    outlineOn: false,
    outlineColor: '#000000',
    outlineWidth: 3,
    shadowOn: false,
    shadowColor: '#000000',
    shadowBlur: 6,
    shadowOffsetX: 3,
    shadowOffsetY: 3,
    bgOn: false,
    bgColor: '#000000',
    bgPadding: 8,
  };
}

// =====================================================================
// DOM REFS
// =====================================================================
const $ = id => document.getElementById(id);
const canvas = $('mainCanvas');
const ctx = canvas.getContext('2d');
const viewport = $('viewport');
const projectSelect = $('projectSelect');
const fileBrowser = $('fileBrowser');

// =====================================================================
// TAB SWITCHING
// =====================================================================
document.querySelectorAll('.right-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.right-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    $('tab-' + tab.dataset.tab).classList.add('active');
  });
});

// =====================================================================
// FILE BROWSER (unchanged from previous)
// =====================================================================
function loadBrowser() {
  state.project = projectSelect.value;
  refreshProjectList();
  if (state.project) fetchBrowser(state.project, state.browsePath);
  else fileBrowser.textContent = 'Drop a picture on the canvas, or press Open…';
}

async function fetchBrowser(project, path) {
  state.browsePath = path;
  $('pathDisplay').textContent = '/' + (path || '');
  try { renderBrowser(await media.browse(project, path, 'png,jpg,jpeg,gif,svg,webp,bmp,ico')); }
  catch (e) { fileBrowser.textContent = e.message; }
}

function renderBrowser(data) {
  fileBrowser.replaceChildren();
  for (const f of data.folders) fileBrowser.append(media.fileRow('📁 ' + f.name, '', () => fetchBrowser(state.project, f.path)));
  for (const i of data.images) {
    const el = media.fileRow(i.name, i.size, () => selectImage(i.path, el));
    const thumb = document.createElement('img');
    thumb.className = 'fb-thumb'; thumb.loading = 'lazy'; thumb.alt = '';
    thumb.src = media.fileURL(state.project, i.path);
    el.prepend(thumb);
    fileBrowser.append(el);
  }
  if (!fileBrowser.childElementCount) fileBrowser.textContent = 'No pictures or folders here';
}

$('btnUp').addEventListener('click', () => {
  const parts = state.browsePath.split('/').filter(Boolean);
  parts.pop();
  fetchBrowser(state.project, parts.join('/'));
});
projectSelect.addEventListener('change', () => { $('projSaveName').value = ''; state.browsePath = ''; loadBrowser(); });

// =====================================================================
// IMAGE LOADING
// =====================================================================
function selectImage(path, el) {
  document.querySelectorAll('.fb-item.selected').forEach(e => e.classList.remove('selected'));
  if (el) el.classList.add('selected');
  state.imagePath = path;
  loadImage(media.fileURL(state.project, path), path);
}

function loadImage(url, displayPath) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    state.img = img;
    state.imgW = img.naturalWidth;
    state.imgH = img.naturalHeight;
    state.imageUrl = url;
    const fname = displayPath ? displayPath.split('/').pop() : 'Dropped image';
    ensureImageLayer(fname);
    renderLayerList();
    resetCrop();
    $('infoFile').textContent = displayPath || 'Dropped image';
    $('infoDims').textContent = `${state.imgW} x ${state.imgH}`;
    $('infoFormat').textContent = '';
    fitToViewport();
    $('dropPlaceholder').style.display = 'none';
    $('btnExport').disabled = $('btnDownload').disabled = false;
  };
  img.onerror = () => { $('infoFile').textContent = 'Failed to load image'; };
  img.src = url;
}

function resetCrop() {
  const aspect = state.targetW / state.targetH;
  let cw, ch;
  if (state.imgW / state.imgH > aspect) { ch = state.imgH; cw = Math.round(ch * aspect); }
  else { cw = state.imgW; ch = Math.round(cw / aspect); }
  state.cropX = Math.round((state.imgW - cw) / 2);
  state.cropY = Math.round((state.imgH - ch) / 2);
  state.cropW = cw;
  state.cropH = ch;
  updateCropInfo();
  draw();
}

function adjustCropAspect() {
  const newAspect = state.targetW / state.targetH;
  const centerX = state.cropX + state.cropW / 2;
  const centerY = state.cropY + state.cropH / 2;
  let cw, ch;
  if (state.cropW / state.cropH > newAspect) { ch = state.cropH; cw = Math.round(ch * newAspect); }
  else { cw = state.cropW; ch = Math.round(cw / newAspect); }
  let cx = Math.round(centerX - cw / 2);
  let cy = Math.round(centerY - ch / 2);
  cx = Math.max(0, Math.min(cx, state.imgW - cw));
  cy = Math.max(0, Math.min(cy, state.imgH - ch));
  state.cropX = cx; state.cropY = cy; state.cropW = cw; state.cropH = ch;
  updateCropInfo();
  draw();
}

// =====================================================================
// DRAW — image + crop overlay + layers
// =====================================================================
function fitToViewport() {
  const vw = viewport.clientWidth, vh = viewport.clientHeight;
  if (!state.img) return;
  state.zoom = Math.min((vw - 40) / state.imgW, (vh - 40) / state.imgH, 4);
  state.panX = (vw - state.imgW * state.zoom) / 2;
  state.panY = (vh - state.imgH * state.zoom) / 2;
  updateZoomDisplay();
  draw();
}

function draw() {
  if (!state.img) return;
  const vw = viewport.clientWidth, vh = viewport.clientHeight;
  canvas.width = vw; canvas.height = vh;
  ctx.clearRect(0, 0, vw, vh);

  const imgLayer = state.layers.find(l => l.id === IMAGE_LAYER_ID);
  const imgVisible = !imgLayer || imgLayer.visible;
  const imgOpacity = imgLayer ? imgLayer.opacity : 1;

  const iw = state.imgW * state.zoom, ih = state.imgH * state.zoom;
  if (imgVisible) {
    ctx.globalAlpha = imgOpacity;
    ctx.drawImage(state.img, state.panX, state.panY, iw, ih);
    ctx.globalAlpha = 1;
  }

  // Crop rect in canvas coords
  const cx = state.panX + state.cropX * state.zoom;
  const cy = state.panY + state.cropY * state.zoom;
  const cw = state.cropW * state.zoom;
  const ch = state.cropH * state.zoom;

  // Darken outside crop
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(state.panX, state.panY, iw, cy - state.panY);
  ctx.fillRect(state.panX, cy + ch, iw, (state.panY + ih) - (cy + ch));
  ctx.fillRect(state.panX, cy, cx - state.panX, ch);
  ctx.fillRect(cx + cw, cy, (state.panX + iw) - (cx + cw), ch);

  // Draw layers inside the crop area
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx, cy, cw, ch);
  ctx.clip();
  drawLayers(ctx, cx, cy, cw, ch, state.targetW, state.targetH);
  ctx.restore();

  // Crop border
  ctx.strokeStyle = '#7c6ff7'; ctx.lineWidth = 2;
  ctx.strokeRect(cx, cy, cw, ch);

  // Corner handles
  const hs = 6;
  ctx.fillStyle = '#7c6ff7';
  [[cx,cy],[cx+cw,cy],[cx,cy+ch],[cx+cw,cy+ch]].forEach(([hx,hy]) => {
    ctx.fillRect(hx-hs, hy-hs, hs*2, hs*2);
  });

  // Edge midpoint handles
  ctx.fillStyle = '#9a8fff';
  const mhs = 4;
  [[cx+cw/2,cy],[cx+cw/2,cy+ch],[cx,cy+ch/2],[cx+cw,cy+ch/2]].forEach(([hx,hy]) => {
    ctx.fillRect(hx-mhs, hy-mhs, mhs*2, mhs*2);
  });

  // Rule of thirds
  ctx.strokeStyle = 'rgba(154,143,255,0.25)'; ctx.lineWidth = 1;
  for (let i = 1; i <= 2; i++) {
    ctx.beginPath(); ctx.moveTo(cx + cw*i/3, cy); ctx.lineTo(cx + cw*i/3, cy+ch); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy + ch*i/3); ctx.lineTo(cx+cw, cy + ch*i/3); ctx.stroke();
  }

  // Safe area
  if (state.safeArea) {
    const sa = state.safeArea;
    const s = cw / state.targetW;
    ctx.strokeStyle = 'rgba(74,222,128,0.7)'; ctx.lineWidth = 2;
    ctx.setLineDash([6,4]);
    ctx.strokeRect(cx + sa.x*s, cy + sa.y*s, sa.w*s, sa.h*s);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(74,222,128,0.8)'; ctx.font = '11px system-ui';
    ctx.fillText('SAFE AREA', cx + sa.x*s + 4, cy + sa.y*s + 14);
  }

  // Selected text layer highlight + 8 freeform handles
  const selLayer = state.layers.find(l => l.id === state.selectedLayerId && l.type === 'text' && l.visible);
  if (selLayer) {
    const s = cw / state.targetW;
    const metrics = measureTextLayer(selLayer, s);
    const bx = cx + metrics.bx, by = cy + metrics.by, bw = metrics.bw, bh = metrics.bh;
    ctx.strokeStyle = 'rgba(251,191,36,0.7)'; ctx.lineWidth = 1;
    ctx.setLineDash([4,3]);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.setLineDash([]);
    // Corner handles (squares)
    const rhs = 5;
    ctx.fillStyle = 'rgba(251,191,36,0.9)';
    [[bx,by],[bx+bw,by],[bx,by+bh],[bx+bw,by+bh]].forEach(([hx,hy]) => {
      ctx.fillRect(hx-rhs, hy-rhs, rhs*2, rhs*2);
    });
    // Edge midpoint handles (smaller diamonds)
    const ehs = 4;
    [[bx+bw/2,by],[bx+bw/2,by+bh],[bx,by+bh/2],[bx+bw,by+bh/2]].forEach(([hx,hy]) => {
      ctx.save(); ctx.translate(hx, hy); ctx.rotate(Math.PI/4);
      ctx.fillRect(-ehs, -ehs, ehs*2, ehs*2);
      ctx.restore();
    });
  }

  // Dims label
  ctx.fillStyle = 'rgba(124,111,247,0.85)'; ctx.font = '12px system-ui';
  const dimText = `${state.cropW}x${state.cropH} -> ${state.targetW}x${state.targetH}`;
  const tw = ctx.measureText(dimText).width;
  ctx.fillRect(cx+cw-tw-12, cy+ch-22, tw+8, 18);
  ctx.fillStyle = '#fff';
  ctx.fillText(dimText, cx+cw-tw-8, cy+ch-8);
}

// Draw all visible layers mapped to the crop area on canvas
function drawLayers(c, cx, cy, cw, ch, tw, th) {
  const s = cw / tw;
  for (const layer of state.layers) {
    if (!layer.visible || layer.type === 'image') continue;
    c.globalAlpha = layer.opacity;
    if (layer.type === 'color') {
      drawColorLayer(c, layer, cx, cy, cw, ch, s);
    } else if (layer.type === 'text') {
      drawTextLayer(c, layer, cx, cy, cw, ch, s);
    }
  }
  c.globalAlpha = 1;
}

function drawColorLayer(c, layer, cx, cy, cw, ch, s) {
  if (layer.fillType === 'solid') {
    c.fillStyle = layer.color;
    c.fillRect(cx, cy, cw, ch);
  } else {
    const a = layer.gradAngle * Math.PI / 180;
    const hw = cw/2, hh = ch/2;
    let grad;
    if (layer.gradType === 'linear') {
      grad = c.createLinearGradient(
        cx + hw - Math.cos(a)*hw, cy + hh - Math.sin(a)*hh,
        cx + hw + Math.cos(a)*hw, cy + hh + Math.sin(a)*hh
      );
    } else {
      grad = c.createRadialGradient(cx+hw, cy+hh, 0, cx+hw, cy+hh, Math.max(hw, hh));
    }
    grad.addColorStop(0, layer.gradColor1);
    grad.addColorStop(1, layer.gradColor2);
    c.fillStyle = grad;
    c.fillRect(cx, cy, cw, ch);
  }
}

function buildFontStr(layer, s) {
  let f = '';
  if (layer.italic) f += 'italic ';
  if (layer.bold) f += 'bold ';
  f += (layer.fontSize * s) + 'px ';
  f += '"' + layer.fontFamily + '", sans-serif';
  return f;
}

function measureTextLayer(layer, s) {
  const tmpC = document.createElement('canvas').getContext('2d');
  tmpC.font = buildFontStr(layer, s);
  const lines = layer.text.split('\n');
  const lineH = layer.fontSize * s * 1.15;
  let maxW = 0;
  for (const line of lines) maxW = Math.max(maxW, tmpC.measureText(line).width);
  const rawW = maxW;
  const rawH = lineH * lines.length;
  // Apply scaleX/Y
  const sx = layer.scaleX || 1, sy = layer.scaleY || 1;
  const scaledW = rawW * sx;
  const scaledH = rawH * sy;
  const lx = layer.x * s;
  const ly = layer.y * s;
  let bx;
  if (layer.align === 'center') bx = lx - scaledW/2;
  else if (layer.align === 'right') bx = lx - scaledW;
  else bx = lx;
  const pad = layer.bgOn ? layer.bgPadding * s : 0;
  return { bx: bx - pad, by: ly - scaledH/2 - pad, bw: scaledW + pad*2, bh: scaledH + pad*2, rawW, rawH, scaledW, scaledH, lineH, lines };
}

function drawTextLayer(c, layer, cx, cy, cw, ch, s) {
  const font = buildFontStr(layer, s);
  const lines = layer.text.split('\n');
  const lineH = layer.fontSize * s * 1.15;
  const lx = cx + layer.x * s;
  const ly = cy + layer.y * s;
  const sx = layer.scaleX || 1, sy = layer.scaleY || 1;
  const skewXRad = (layer.skewX || 0) * Math.PI / 180;
  const skewYRad = (layer.skewY || 0) * Math.PI / 180;
  const curveVal = layer.curve || 0;

  c.save();
  // Apply transform at the anchor point
  c.translate(lx, ly);
  if (skewXRad || skewYRad) c.transform(1, Math.tan(skewYRad), Math.tan(skewXRad), 1, 0, 0);
  c.scale(sx, sy);
  c.translate(-lx, -ly);

  c.font = font;
  c.textBaseline = 'middle';

  // If curve is set, draw curved text (Canva-style)
  if (curveVal !== 0) {
    drawCurvedText(c, layer, lines, lx, ly, lineH, s, curveVal);
    c.restore();
    return;
  }

  c.textAlign = layer.align;

  const totalH = lineH * lines.length;
  const startY = ly - totalH / 2 + lineH / 2;

  // Background
  if (layer.bgOn) {
    c.font = font;
    const pad = layer.bgPadding * s;
    let maxW = 0;
    for (const line of lines) maxW = Math.max(maxW, c.measureText(line).width);
    let bgX;
    if (layer.align === 'center') bgX = lx - maxW/2 - pad;
    else if (layer.align === 'right') bgX = lx - maxW - pad;
    else bgX = lx - pad;
    c.fillStyle = layer.bgColor;
    c.fillRect(bgX, startY - lineH/2 - pad, maxW + pad*2, totalH + pad*2);
  }

  for (let i = 0; i < lines.length; i++) {
    const tx = lx;
    const ty = startY + i * lineH;
    drawSingleLine(c, layer, lines[i], tx, ty, lineH, s, font);
  }
  c.restore();
}

function drawSingleLine(c, layer, text, tx, ty, lineH, s, font) {
  c.font = font;
  // Shadow
  if (layer.shadowOn) {
    c.save();
    c.shadowColor = layer.shadowColor;
    c.shadowBlur = layer.shadowBlur * s;
    c.shadowOffsetX = layer.shadowOffsetX * s;
    c.shadowOffsetY = layer.shadowOffsetY * s;
    c.fillStyle = layer.color;
    c.fillText(text, tx, ty);
    c.restore();
  }
  // Outline
  if (layer.outlineOn) {
    c.strokeStyle = layer.outlineColor;
    c.lineWidth = layer.outlineWidth * s;
    c.lineJoin = 'round';
    c.strokeText(text, tx, ty);
  }
  // Fill
  c.fillStyle = layer.color;
  c.fillText(text, tx, ty);

  // Decorations
  const m = c.measureText(text);
  let decX;
  if (layer.align === 'center') decX = tx - m.width/2;
  else if (layer.align === 'right') decX = tx - m.width;
  else decX = tx;

  if (layer.underline) {
    c.strokeStyle = layer.color;
    c.lineWidth = Math.max(1, 2 * s);
    c.beginPath();
    c.moveTo(decX, ty + lineH * 0.4);
    c.lineTo(decX + m.width, ty + lineH * 0.4);
    c.stroke();
  }
  if (layer.strikethrough) {
    c.strokeStyle = layer.color;
    c.lineWidth = Math.max(1, 2 * s);
    c.beginPath();
    c.moveTo(decX, ty);
    c.lineTo(decX + m.width, ty);
    c.stroke();
  }
}

// Canva-style curved text: curveVal is degrees (-360..+360)
// Positive = smile (text curves downward), Negative = frown (text curves upward)
// The slider value controls how much of a circle the text spans.
// Radius is derived from text width and curve degrees.
function drawCurvedText(c, layer, lines, lx, ly, lineH, s, curveVal) {
  c.textAlign = 'center';
  const text = lines.join(' ');

  // Measure each character
  const chars = [...text];
  const widths = chars.map(ch => c.measureText(ch).width);
  const totalW = widths.reduce((a, b) => a + b, 0);
  if (totalW === 0) return;

  // Convert curve degrees to radians (the arc the text spans)
  const spanDeg = Math.min(Math.max(Math.abs(curveVal), 1), 360);
  const spanRad = spanDeg * Math.PI / 180;
  const sign = curveVal > 0 ? 1 : -1;

  // Derive radius so that totalW fits exactly within spanRad
  const r = totalW / spanRad;

  // Arc center: for positive curve (smile) center is below text,
  // for negative curve (frown) center is above text
  const centerX = lx;
  const centerY = sign > 0 ? ly + r : ly - r;

  // Starting angle: center the text on the top/bottom of the circle
  // Top of circle = -PI/2, Bottom = PI/2
  const midAngle = sign > 0 ? -Math.PI / 2 : Math.PI / 2;
  const startAngle = midAngle - (sign * spanRad / 2);

  // Place each character along the arc
  let currentAngle = startAngle;
  for (let i = 0; i < chars.length; i++) {
    const halfArc = (widths[i] / 2) / r;
    currentAngle += sign * halfArc;

    const px = centerX + Math.cos(currentAngle) * r;
    const py = centerY + Math.sin(currentAngle) * r;
    // Rotate so character is tangent to the arc
    const rot = currentAngle + (sign > 0 ? Math.PI / 2 : -Math.PI / 2);

    c.save();
    c.translate(px, py);
    c.rotate(rot);

    // Shadow per char
    if (layer.shadowOn) {
      c.save();
      c.shadowColor = layer.shadowColor;
      c.shadowBlur = layer.shadowBlur * s;
      c.shadowOffsetX = layer.shadowOffsetX * s;
      c.shadowOffsetY = layer.shadowOffsetY * s;
      c.fillStyle = layer.color;
      c.fillText(chars[i], 0, 0);
      c.restore();
    }
    if (layer.outlineOn) {
      c.strokeStyle = layer.outlineColor;
      c.lineWidth = layer.outlineWidth * s;
      c.lineJoin = 'round';
      c.strokeText(chars[i], 0, 0);
    }
    c.fillStyle = layer.color;
    c.fillText(chars[i], 0, 0);

    c.restore();
    currentAngle += sign * halfArc;
  }
}

function updateZoomDisplay() { $('zoomDisplay').textContent = Math.round(state.zoom * 100) + '%'; }

function updateCropInfo() {
  $('cropX').textContent = state.cropX; $('cropY').textContent = state.cropY;
  $('cropW').textContent = state.cropW; $('cropH').textContent = state.cropH;
  $('targetSize').textContent = `${state.targetW}x${state.targetH}`;
  $('scaleRatio').textContent = (state.cropW > 0 ? (state.targetW / state.cropW).toFixed(2) : '-') + 'x';
}

// =====================================================================
// ZOOM
// =====================================================================
viewport.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!state.img) return;
  const rect = viewport.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  const oldZoom = state.zoom;
  state.zoom = Math.max(0.01, Math.min(50, state.zoom * (e.deltaY < 0 ? 1.12 : 1/1.12)));
  state.panX = mx - (mx - state.panX) * (state.zoom / oldZoom);
  state.panY = my - (my - state.panY) * (state.zoom / oldZoom);
  updateZoomDisplay(); draw();
}, { passive: false });

$('btnFit').addEventListener('click', fitToViewport);
$('btn100').addEventListener('click', () => {
  if (!state.img) return;
  state.zoom = 1;
  state.panX = (viewport.clientWidth - state.imgW) / 2;
  state.panY = (viewport.clientHeight - state.imgH) / 2;
  updateZoomDisplay(); draw();
});
function zoomBtn(factor) {
  if (!state.img) return;
  const vw = viewport.clientWidth, vh = viewport.clientHeight;
  const old = state.zoom;
  state.zoom = Math.max(0.01, Math.min(50, state.zoom * factor));
  state.panX = vw/2 - (vw/2 - state.panX) * (state.zoom / old);
  state.panY = vh/2 - (vh/2 - state.panY) * (state.zoom / old);
  updateZoomDisplay(); draw();
}
$('btnZoomIn').addEventListener('click', () => zoomBtn(1.25));
$('btnZoomOut').addEventListener('click', () => zoomBtn(1/1.25));

// =====================================================================
// PAN / CROP / TEXT-LAYER DRAG
// =====================================================================
$('btnModePan').addEventListener('click', () => setMode('pan'));
$('btnModeCrop').addEventListener('click', () => setMode('crop'));
$('btnResetCrop').addEventListener('click', () => { if (state.img) resetCrop(); });

function setMode(m) {
  state.mode = m;
  $('btnModePan').classList.toggle('active', m === 'pan');
  $('btnModeCrop').classList.toggle('active', m === 'crop');
  viewport.classList.toggle('cropping', m === 'crop');
}

function hitTestCrop(mx, my) {
  const cx = state.panX + state.cropX * state.zoom;
  const cy = state.panY + state.cropY * state.zoom;
  const cw = state.cropW * state.zoom, ch = state.cropH * state.zoom;
  const m = 10;
  const nL = Math.abs(mx-cx)<m, nR = Math.abs(mx-(cx+cw))<m;
  const nT = Math.abs(my-cy)<m, nB = Math.abs(my-(cy+ch))<m;
  const iX = mx>cx-m && mx<cx+cw+m, iY = my>cy-m && my<cy+ch+m;
  if (nL&&nT) return 'nw'; if (nR&&nT) return 'ne';
  if (nL&&nB) return 'sw'; if (nR&&nB) return 'se';
  if (nT&&iX) return 'n'; if (nB&&iX) return 's';
  if (nL&&iY) return 'w'; if (nR&&iY) return 'e';
  if (mx>cx && mx<cx+cw && my>cy && my<cy+ch) return 'move';
  return null;
}

// Hit-test selected text layer — returns { hit, layer, edge } or null
function hitTestTextLayer(mx, my) {
  const sel = state.layers.find(l => l.id === state.selectedLayerId && l.type === 'text' && l.visible);
  if (!sel) return null;
  const cx = state.panX + state.cropX * state.zoom;
  const cy = state.panY + state.cropY * state.zoom;
  const cw = state.cropW * state.zoom;
  const s = cw / state.targetW;
  const m = measureTextLayer(sel, s);
  const bx = cx + m.bx, by = cy + m.by, bw = m.bw, bh = m.bh;
  const handleSize = 8;

  // Check corner + edge handles for freeform resize
  const handles = [
    { edge: 'se', x: bx + bw, y: by + bh },
    { edge: 'sw', x: bx, y: by + bh },
    { edge: 'ne', x: bx + bw, y: by },
    { edge: 'nw', x: bx, y: by },
    { edge: 'n', x: bx + bw/2, y: by },
    { edge: 's', x: bx + bw/2, y: by + bh },
    { edge: 'e', x: bx + bw, y: by + bh/2 },
    { edge: 'w', x: bx, y: by + bh/2 },
  ];
  for (const h of handles) {
    if (Math.abs(mx - h.x) < handleSize && Math.abs(my - h.y) < handleSize) {
      return { hit: true, layer: sel, edge: h.edge };
    }
  }

  // Check body for move
  if (mx >= bx && mx <= bx + bw && my >= by && my <= by + bh) {
    return { hit: true, layer: sel, edge: null };
  }
  return null;
}

viewport.addEventListener('mousedown', (e) => {
  if (!state.img) return;
  const rect = viewport.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;

  // Check text layer drag first (in any mode)
  const hitText = hitTestTextLayer(mx, my);
  if (hitText && hitText.hit) {
    state.dragging = true;
    state.dragStart = null; // clear stale pan start
    if (hitText.edge) {
      // Freeform resize drag
      state.layerDrag = { layer: hitText.layer, mode: 'resize', edge: hitText.edge,
        startMx: e.clientX, startMy: e.clientY,
        startScaleX: hitText.layer.scaleX || 1, startScaleY: hitText.layer.scaleY || 1,
        startFontSize: hitText.layer.fontSize,
        startX: hitText.layer.x, startY: hitText.layer.y };
    } else {
      // Move drag
      state.layerDrag = { layer: hitText.layer, mode: 'move',
        startMx: e.clientX, startMy: e.clientY, startX: hitText.layer.x, startY: hitText.layer.y };
    }
    viewport.classList.add('dragging');
    e.preventDefault();
    return;
  }

  if (state.mode === 'crop') {
    const edge = hitTestCrop(mx, my);
    if (edge) {
      state.dragging = true;
      state.cropDragEdge = edge;
      state.layerDrag = null;
      state.dragStart = { x: e.clientX, y: e.clientY, cx: state.cropX, cy: state.cropY, cw: state.cropW, ch: state.cropH };
      viewport.classList.add('dragging');
      e.preventDefault();
      return;
    }
  }

  state.dragging = true;
  state.cropDragEdge = null;
  state.layerDrag = null;
  state.dragStart = { x: e.clientX, y: e.clientY, px: state.panX, py: state.panY };
  viewport.classList.add('dragging');
  e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
  if (!state.dragging) {
    if (state.img) {
      const rect = viewport.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const textHit = hitTestTextLayer(mx, my);
      if (textHit && textHit.hit) {
        if (textHit.edge) {
          const rc = {nw:'nw-resize',ne:'ne-resize',sw:'sw-resize',se:'se-resize',n:'n-resize',s:'s-resize',e:'e-resize',w:'w-resize'};
          viewport.style.cursor = rc[textHit.edge] || 'move';
        } else {
          viewport.style.cursor = 'move';
        }
        return;
      }
      if (state.mode === 'crop') {
        const edge = hitTestCrop(mx, my);
        const cursors = {nw:'nw-resize',ne:'ne-resize',sw:'sw-resize',se:'se-resize',n:'n-resize',s:'s-resize',w:'w-resize',e:'e-resize',move:'move'};
        viewport.style.cursor = cursors[edge] || 'crosshair';
      } else {
        viewport.style.cursor = 'grab';
      }
    }
    return;
  }

  if (state.layerDrag) {
    const dx = e.clientX - state.layerDrag.startMx;
    const dy = e.clientY - state.layerDrag.startMy;
    const cw = state.cropW * state.zoom;
    const s = cw / state.targetW;

    if (state.layerDrag.mode === 'resize') {
      const edge = state.layerDrag.edge;
      const L = state.layerDrag;
      const sensitivity = 300;

      if (edge === 'e' || edge === 'w') {
        // Horizontal only — scaleX
        const sign = edge === 'e' ? 1 : -1;
        L.layer.scaleX = Math.max(0.05, L.startScaleX + (dx * sign) / sensitivity);
      } else if (edge === 'n' || edge === 's') {
        // Vertical only — scaleY
        const sign = edge === 's' ? 1 : -1;
        L.layer.scaleY = Math.max(0.05, L.startScaleY + (dy * sign) / sensitivity);
      } else {
        // Corner — proportional scaleX + scaleY
        const signX = edge.includes('e') ? 1 : -1;
        const signY = edge.includes('s') ? 1 : -1;
        L.layer.scaleX = Math.max(0.05, L.startScaleX + (dx * signX) / sensitivity);
        L.layer.scaleY = Math.max(0.05, L.startScaleY + (dy * signY) / sensitivity);
      }
      updateLayerProps();
      draw();
    } else {
      // Move
      state.layerDrag.layer.x = Math.round(state.layerDrag.startX + dx / s);
      state.layerDrag.layer.y = Math.round(state.layerDrag.startY + dy / s);
      updateLayerProps();
      draw();
    }
  } else if (state.dragStart) {
    const dx = e.clientX - state.dragStart.x;
    const dy = e.clientY - state.dragStart.y;
    if (state.cropDragEdge) {
      const aspect = state.targetW / state.targetH;
      const dxSrc = dx / state.zoom, dySrc = dy / state.zoom;
      let { cx, cy, cw, ch } = state.dragStart;
      const edge = state.cropDragEdge;
      if (edge === 'move') { cx += dxSrc; cy += dySrc; }
      else {
        if (edge.includes('e')) cw += dxSrc;
        if (edge.includes('w')) { cx += dxSrc; cw -= dxSrc; }
        if (edge.includes('s')) ch += dySrc;
        if (edge.includes('n')) { cy += dySrc; ch -= dySrc; }
        if (edge === 'n' || edge === 's') cw = ch * aspect;
        else ch = cw / aspect;
        if (edge.length === 2) {
          if (Math.abs(dxSrc) > Math.abs(dySrc)) ch = cw / aspect;
          else cw = ch * aspect;
        }
      }
      cw = Math.max(10, Math.round(cw)); ch = Math.max(10, Math.round(ch));
      cx = Math.max(0, Math.min(Math.round(cx), state.imgW - cw));
      cy = Math.max(0, Math.min(Math.round(cy), state.imgH - ch));
      state.cropX = cx; state.cropY = cy; state.cropW = cw; state.cropH = ch;
      updateCropInfo(); draw();
    } else {
      state.panX = state.dragStart.px + dx;
      state.panY = state.dragStart.py + dy;
      draw();
    }
  }
});

window.addEventListener('mouseup', () => {
  state.dragging = false; state.cropDragEdge = null; state.layerDrag = null;
  viewport.classList.remove('dragging');
});

// =====================================================================
// DRAG & DROP
// =====================================================================
viewport.addEventListener('dragenter', (e) => { e.preventDefault(); $('dropOverlay').classList.add('visible'); });
viewport.addEventListener('dragover', (e) => { e.preventDefault(); });
viewport.addEventListener('dragleave', (e) => { if (!viewport.contains(e.relatedTarget)) $('dropOverlay').classList.remove('visible'); });
viewport.addEventListener('drop', (e) => {
  e.preventDefault(); $('dropOverlay').classList.remove('visible');
  const file = e.dataTransfer.files[0]; if (!file) return;
  state.imagePath = null;
  loadImage(URL.createObjectURL(file), file.name);
});

// =====================================================================
// PRESETS
// =====================================================================
document.querySelectorAll('.preset-item').forEach(el => {
  el.addEventListener('click', () => {
    document.querySelectorAll('.preset-item.active').forEach(e => e.classList.remove('active'));
    el.classList.add('active');
    state.targetW = parseInt(el.dataset.w);
    state.targetH = parseInt(el.dataset.h);
    state.targetFmt = el.dataset.fmt;
    state.targetName = el.dataset.name;
    state.safeArea = el.dataset.safeX ? {
      x: parseInt(el.dataset.safeX), y: parseInt(el.dataset.safeY),
      w: parseInt(el.dataset.safeW), h: parseInt(el.dataset.safeH),
    } : null;
    $('exportName').value = state.targetName;
    $('exportFmt').value = state.targetFmt;
    $('exportSize').textContent = `${state.targetW}x${state.targetH}`;
    if (state.img) adjustCropAspect();
  });
});
document.querySelector('.preset-item').click();

// =====================================================================
// LAYER MANAGEMENT
// =====================================================================
function renderLayerList() {
  const list = $('layerList');
  // Render top-to-bottom (reversed from draw order)
  let html = '';
  for (let i = state.layers.length - 1; i >= 0; i--) {
    const l = state.layers[i];
    const active = l.id === state.selectedLayerId ? ' active' : '';
    const vis = l.visible ? '&#x1f441;' : '&mdash;';
    const visCls = l.visible ? '' : ' hidden';
    let swatch = '';
    if (l.type === 'color') {
      const c = l.fillType === 'solid' ? l.color : `linear-gradient(90deg,${l.gradColor1},${l.gradColor2})`;
      swatch = `<span class="layer-swatch" style="background:${c}"></span>`;
    } else if (l.type === 'image') {
      swatch = `<span class="layer-swatch" style="background:url(${state.imageUrl || ''});background-size:cover"></span>`;
    }
    html += `<div class="layer-item${active}" data-id="${l.id}">
      <span class="layer-vis${visCls}" data-id="${l.id}">${vis}</span>
      ${swatch}
      <span class="layer-name">${esc(l.name)}</span>
      <span class="layer-type-badge">${l.type}</span>
    </div>`;
  }
  if (!state.layers.length) html = '<div class="fb-empty">No layers — add one above</div>';
  list.innerHTML = html;

  // Click handlers
  list.querySelectorAll('.layer-item').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.classList.contains('layer-vis')) return;
      state.selectedLayerId = parseInt(el.dataset.id);
      renderLayerList();
      showLayerProps();
    });
  });
  list.querySelectorAll('.layer-vis').forEach(el => {
    el.addEventListener('click', () => {
      const l = state.layers.find(x => x.id === parseInt(el.dataset.id));
      if (l) { l.visible = !l.visible; renderLayerList(); draw(); }
    });
  });
}

function selectedLayer() { return state.layers.find(l => l.id === state.selectedLayerId); }

$('btnAddColor').addEventListener('click', () => {
  const l = makeColorLayer();
  state.layers.push(l);
  state.selectedLayerId = l.id;
  renderLayerList(); showLayerProps(); draw();
  // Switch to layers tab
  document.querySelector('.right-tab[data-tab="layers"]').click();
});

$('btnAddText').addEventListener('click', () => {
  const l = makeTextLayer();
  state.layers.push(l);
  state.selectedLayerId = l.id;
  renderLayerList(); showLayerProps(); draw();
  document.querySelector('.right-tab[data-tab="layers"]').click();
});

$('btnLayerUp').addEventListener('click', () => {
  const idx = state.layers.findIndex(l => l.id === state.selectedLayerId);
  if (idx < 0 || idx >= state.layers.length - 1) return;
  [state.layers[idx], state.layers[idx+1]] = [state.layers[idx+1], state.layers[idx]];
  renderLayerList(); draw();
});

$('btnLayerDown').addEventListener('click', () => {
  const idx = state.layers.findIndex(l => l.id === state.selectedLayerId);
  if (idx <= 0) return;
  [state.layers[idx], state.layers[idx-1]] = [state.layers[idx-1], state.layers[idx]];
  renderLayerList(); draw();
});

$('btnLayerDel').addEventListener('click', () => {
  if (state.selectedLayerId === IMAGE_LAYER_ID) return; // can't delete image layer
  state.layers = state.layers.filter(l => l.id !== state.selectedLayerId);
  state.selectedLayerId = state.layers.length ? state.layers[state.layers.length-1].id : null;
  renderLayerList(); showLayerProps(); draw();
});

// =====================================================================
// LAYER PROPERTIES PANEL
// =====================================================================
function showLayerProps() {
  const props = $('layerProps');
  const l = selectedLayer();
  if (!l) { props.style.display = 'none'; return; }
  props.style.display = '';

  if (l.type === 'image') buildImageProps(l);
  else if (l.type === 'color') buildColorProps(l);
  else if (l.type === 'text') buildTextProps(l);
}
function updateLayerProps() { showLayerProps(); }

function buildImageProps(l) {
  const p = $('layerProps');
  p.innerHTML = `
    <h4>Source Image</h4>
    <div class="prop-row"><label>Name:</label><input type="text" id="lp-name" value="${esc(l.name)}" readonly style="opacity:0.6"></div>
    <div class="prop-row"><label>Opacity:</label><input type="range" id="lp-opacity" min="0" max="1" step="0.05" value="${l.opacity}"><span class="val-display" id="lp-opacity-v">${Math.round(l.opacity*100)}%</span></div>
    <div style="font-size:0.72rem;color:var(--text-muted);margin-top:0.5rem">
      ${state.imgW} x ${state.imgH} &mdash; Use the crop tool to adjust the visible area.
    </div>`;
  bindRange('lp-opacity', v => { l.opacity = parseFloat(v); }, 'lp-opacity-v', v => Math.round(v*100)+'%');
}

function buildColorProps(l) {
  const p = $('layerProps');
  p.innerHTML = `
    <h4>Color Layer</h4>
    <div class="prop-row"><label>Name:</label><input type="text" id="lp-name" value="${esc(l.name)}"></div>
    <div class="prop-row"><label>Opacity:</label><input type="range" id="lp-opacity" min="0" max="1" step="0.05" value="${l.opacity}"><span class="val-display" id="lp-opacity-v">${Math.round(l.opacity*100)}%</span></div>
    <div class="prop-row"><label>Fill:</label>
      <select id="lp-fillType"><option value="solid" ${l.fillType==='solid'?'selected':''}>Solid</option><option value="gradient" ${l.fillType==='gradient'?'selected':''}>Gradient</option></select>
    </div>
    <div id="lp-solid" style="${l.fillType==='solid'?'':'display:none'}">
      <div class="prop-row"><label>Color:</label><input type="color" id="lp-color" value="${l.color}"></div>
    </div>
    <div id="lp-gradient" style="${l.fillType==='gradient'?'':'display:none'}">
      <div class="prop-row"><label>Type:</label><select id="lp-gradType"><option value="linear" ${l.gradType==='linear'?'selected':''}>Linear</option><option value="radial" ${l.gradType==='radial'?'selected':''}>Radial</option></select></div>
      <div class="prop-row"><label>Color 1:</label><input type="color" id="lp-gc1" value="${l.gradColor1}"></div>
      <div class="prop-row"><label>Color 2:</label><input type="color" id="lp-gc2" value="${l.gradColor2}"></div>
      <div class="prop-row"><label>Angle:</label><input type="range" id="lp-angle" min="0" max="360" value="${l.gradAngle}"><span class="val-display" id="lp-angle-v">${l.gradAngle}&deg;</span></div>
    </div>`;

  bindInput('lp-name', v => { l.name = v; renderLayerList(); });
  bindRange('lp-opacity', v => { l.opacity = parseFloat(v); }, 'lp-opacity-v', v => Math.round(v*100)+'%');
  $('lp-fillType').addEventListener('change', e => {
    l.fillType = e.target.value;
    $('lp-solid').style.display = l.fillType==='solid'?'':'none';
    $('lp-gradient').style.display = l.fillType==='gradient'?'':'none';
    draw();
  });
  bindInput('lp-color', v => { l.color = v; draw(); }, 'change');
  bindInput('lp-gradType', v => { l.gradType = v; draw(); }, 'change');
  bindInput('lp-gc1', v => { l.gradColor1 = v; draw(); }, 'change');
  bindInput('lp-gc2', v => { l.gradColor2 = v; draw(); }, 'change');
  bindRange('lp-angle', v => { l.gradAngle = parseInt(v); }, 'lp-angle-v', v => v+'\u00b0');
}

function buildTextProps(l) {
  const p = $('layerProps');
  const fontOpts = SYSTEM_FONTS.map(f => `<option value="${f}" ${l.fontFamily===f?'selected':''}>${f}</option>`).join('');
  p.innerHTML = `
    <h4>Text Layer</h4>
    <div class="prop-row"><label>Name:</label><input type="text" id="lp-name" value="${esc(l.name)}"></div>
    <div class="prop-row"><label>Text:</label><textarea id="lp-text" rows="2" style="resize:vertical">${esc(l.text)}</textarea></div>
    <div class="prop-row"><label>Font:</label><select id="lp-font">${fontOpts}<option value="_custom" ${SYSTEM_FONTS.includes(l.fontFamily)?'':'selected'}>Custom...</option></select></div>
    <div class="prop-row" id="lp-custom-font-row" style="${SYSTEM_FONTS.includes(l.fontFamily)?'display:none':''}"><label>Custom:</label><input type="text" id="lp-custom-font" value="${esc(l.fontFamily)}"></div>
    <div class="prop-row"><label>Size:</label><input type="range" id="lp-fontSize" min="8" max="400" value="${l.fontSize}"><span class="val-display" id="lp-fontSize-v">${l.fontSize}px</span></div>
    <div class="prop-row"><label>Color:</label><input type="color" id="lp-color" value="${l.color}"></div>
    <div class="prop-row"><label>Align:</label>
      <select id="lp-align"><option value="left" ${l.align==='left'?'selected':''}>Left</option><option value="center" ${l.align==='center'?'selected':''}>Center</option><option value="right" ${l.align==='right'?'selected':''}>Right</option></select>
    </div>
    <div class="toggle-row">
      <button class="toggle-btn${l.bold?' on':''}" id="lp-bold"><span class="tb-b">B</span></button>
      <button class="toggle-btn${l.italic?' on':''}" id="lp-italic"><span class="tb-i">I</span></button>
      <button class="toggle-btn${l.underline?' on':''}" id="lp-underline"><span class="tb-u">U</span></button>
      <button class="toggle-btn${l.strikethrough?' on':''}" id="lp-strike"><span class="tb-s">S</span></button>
    </div>
    <div class="prop-row"><label>Opacity:</label><input type="range" id="lp-opacity" min="0" max="1" step="0.05" value="${l.opacity}"><span class="val-display" id="lp-opacity-v">${Math.round(l.opacity*100)}%</span></div>
    <div class="prop-row"><label>X:</label><input type="number" id="lp-x" value="${l.x}" style="width:60px"><label style="min-width:20px;text-align:center">Y:</label><input type="number" id="lp-y" value="${l.y}" style="width:60px"></div>

    <div class="prop-group">
      <div class="prop-group-label">Transform</div>
      <div class="prop-row"><label>Scale X:</label><input type="range" id="lp-scaleX" min="0.05" max="5" step="0.05" value="${l.scaleX}"><span class="val-display" id="lp-scaleX-v">${(l.scaleX).toFixed(2)}</span></div>
      <div class="prop-row"><label>Scale Y:</label><input type="range" id="lp-scaleY" min="0.05" max="5" step="0.05" value="${l.scaleY}"><span class="val-display" id="lp-scaleY-v">${(l.scaleY).toFixed(2)}</span></div>
      <div class="prop-row"><label>Skew X:</label><input type="range" id="lp-skewX" min="-60" max="60" step="1" value="${l.skewX}"><span class="val-display" id="lp-skewX-v">${l.skewX}&deg;</span></div>
      <div class="prop-row"><label>Skew Y:</label><input type="range" id="lp-skewY" min="-60" max="60" step="1" value="${l.skewY}"><span class="val-display" id="lp-skewY-v">${l.skewY}&deg;</span></div>
      <div class="prop-row"><label>Curve:</label><input type="range" id="lp-curve" min="-360" max="360" step="1" value="${l.curve}"><span class="val-display" id="lp-curve-v">${l.curve}&deg;</span></div>
    </div>

    <div class="prop-group">
      <div class="prop-group-label">Outline</div>
      <div class="prop-row"><input type="checkbox" id="lp-outlineOn" ${l.outlineOn?'checked':''}><label style="min-width:0">Enable</label>
        <input type="color" id="lp-outlineColor" value="${l.outlineColor}">
        <label style="min-width:20px">W:</label><input type="number" id="lp-outlineW" value="${l.outlineWidth}" min="0" max="50" style="width:45px"></div>
    </div>
    <div class="prop-group">
      <div class="prop-group-label">Shadow</div>
      <div class="prop-row"><input type="checkbox" id="lp-shadowOn" ${l.shadowOn?'checked':''}><label style="min-width:0">Enable</label>
        <input type="color" id="lp-shadowColor" value="${l.shadowColor}"></div>
      <div class="prop-row"><label>Blur:</label><input type="range" id="lp-shadowBlur" min="0" max="50" value="${l.shadowBlur}"><span class="val-display" id="lp-shadowBlur-v">${l.shadowBlur}</span></div>
      <div class="prop-row"><label>Offset:</label><input type="number" id="lp-shadowOX" value="${l.shadowOffsetX}" style="width:45px"><input type="number" id="lp-shadowOY" value="${l.shadowOffsetY}" style="width:45px"></div>
    </div>
    <div class="prop-group">
      <div class="prop-group-label">Background</div>
      <div class="prop-row"><input type="checkbox" id="lp-bgOn" ${l.bgOn?'checked':''}><label style="min-width:0">Enable</label>
        <input type="color" id="lp-bgColor" value="${l.bgColor}">
        <label style="min-width:25px">Pad:</label><input type="number" id="lp-bgPad" value="${l.bgPadding}" min="0" max="100" style="width:45px"></div>
    </div>`;

  // Bindings
  bindInput('lp-name', v => { l.name = v; renderLayerList(); });
  $('lp-text').addEventListener('input', e => { l.text = e.target.value; draw(); });
  $('lp-font').addEventListener('change', e => {
    if (e.target.value === '_custom') {
      $('lp-custom-font-row').style.display = '';
      $('lp-custom-font').focus();
    } else {
      l.fontFamily = e.target.value;
      $('lp-custom-font-row').style.display = 'none';
      draw();
    }
  });
  bindInput('lp-custom-font', v => { l.fontFamily = v; draw(); });
  bindRange('lp-fontSize', v => { l.fontSize = parseInt(v); }, 'lp-fontSize-v', v => v+'px');
  bindInput('lp-color', v => { l.color = v; draw(); }, 'change');
  bindInput('lp-align', v => { l.align = v; draw(); }, 'change');
  bindRange('lp-opacity', v => { l.opacity = parseFloat(v); }, 'lp-opacity-v', v => Math.round(v*100)+'%');
  bindInput('lp-x', v => { l.x = parseInt(v)||0; draw(); });
  bindInput('lp-y', v => { l.y = parseInt(v)||0; draw(); });

  // Transform
  bindRange('lp-scaleX', v => { l.scaleX = parseFloat(v); }, 'lp-scaleX-v', v => parseFloat(v).toFixed(2));
  bindRange('lp-scaleY', v => { l.scaleY = parseFloat(v); }, 'lp-scaleY-v', v => parseFloat(v).toFixed(2));
  bindRange('lp-skewX', v => { l.skewX = parseInt(v); }, 'lp-skewX-v', v => v+'\u00b0');
  bindRange('lp-skewY', v => { l.skewY = parseInt(v); }, 'lp-skewY-v', v => v+'\u00b0');
  bindRange('lp-curve', v => { l.curve = parseInt(v); }, 'lp-curve-v', v => v+'\u00b0');

  // Toggles
  ['bold','italic','underline','strikethrough'].forEach((prop, i) => {
    const ids = ['lp-bold','lp-italic','lp-underline','lp-strike'];
    $(ids[i]).addEventListener('click', () => {
      l[prop] = !l[prop];
      $(ids[i]).classList.toggle('on', l[prop]);
      draw();
    });
  });

  // Outline
  bindCheck('lp-outlineOn', v => { l.outlineOn = v; draw(); });
  bindInput('lp-outlineColor', v => { l.outlineColor = v; draw(); }, 'change');
  bindInput('lp-outlineW', v => { l.outlineWidth = parseInt(v)||0; draw(); });

  // Shadow
  bindCheck('lp-shadowOn', v => { l.shadowOn = v; draw(); });
  bindInput('lp-shadowColor', v => { l.shadowColor = v; draw(); }, 'change');
  bindRange('lp-shadowBlur', v => { l.shadowBlur = parseInt(v); }, 'lp-shadowBlur-v');
  bindInput('lp-shadowOX', v => { l.shadowOffsetX = parseInt(v)||0; draw(); });
  bindInput('lp-shadowOY', v => { l.shadowOffsetY = parseInt(v)||0; draw(); });

  // Background
  bindCheck('lp-bgOn', v => { l.bgOn = v; draw(); });
  bindInput('lp-bgColor', v => { l.bgColor = v; draw(); }, 'change');
  bindInput('lp-bgPad', v => { l.bgPadding = parseInt(v)||0; draw(); });
}

// Helpers for binding inputs to layer props
function bindInput(id, fn, evt='input') {
  const el = $(id); if (!el) return;
  el.addEventListener(evt, () => fn(el.value));
}
function bindRange(id, fn, displayId, fmt) {
  const el = $(id); if (!el) return;
  el.addEventListener('input', () => {
    fn(el.value);
    if (displayId) $(displayId).textContent = fmt ? fmt(el.value) : el.value;
    draw();
  });
}
function bindCheck(id, fn) {
  const el = $(id); if (!el) return;
  el.addEventListener('change', () => fn(el.checked));
}

renderLayerList();

// =====================================================================
// EXPORT — composite image + layers
// =====================================================================
function compositeToCanvas() {
  const offscreen = document.createElement('canvas');
  offscreen.width = state.targetW;
  offscreen.height = state.targetH;
  const oc = offscreen.getContext('2d');

  // Draw cropped source image (respecting image layer visibility)
  const imgLayer = state.layers.find(l => l.id === IMAGE_LAYER_ID);
  const imgVisible = !imgLayer || imgLayer.visible;
  if (state.img && imgVisible) {
    oc.globalAlpha = imgLayer ? imgLayer.opacity : 1;
    oc.drawImage(state.img, state.cropX, state.cropY, state.cropW, state.cropH,
                 0, 0, state.targetW, state.targetH);
    oc.globalAlpha = 1;
  }

  // Draw layers at 1:1 target resolution
  drawLayers(oc, 0, 0, state.targetW, state.targetH, state.targetW, state.targetH);

  return offscreen;
}

// The finished picture. JPEG has no transparency, so it goes over black.
function finalBlob(fmt) {
  let c = compositeToCanvas();
  if (fmt === 'jpg') {
    const flat = document.createElement('canvas');
    flat.width = c.width; flat.height = c.height;
    const f = flat.getContext('2d');
    f.fillStyle = '#000'; f.fillRect(0, 0, c.width, c.height); f.drawImage(c, 0, 0);
    c = flat;
  }
  return new Promise(res => c.toBlob(res, fmt === 'jpg' ? 'image/jpeg' : 'image/png', 0.95));
}

async function exportArt(toFolder) {
  if (!state.img) return;
  const status = $('exportStatus'), fmt = $('exportFmt').value;
  const name = $('exportName').value.trim() || state.targetName;
  status.className = 'export-status';
  try {
    const blob = await finalBlob(fmt);
    if (toFolder && state.project) {
      const { file } = await media.saveImage(state.project, $('exportDir').value.trim(), name, blob);
      status.textContent = 'Saved ' + file;
    } else {
      media.download(blob, `${name}.${fmt}`);
      status.textContent = `Downloaded ${name}.${fmt}`;
    }
    status.className = 'export-status success';
    const check = $('check-' + state.targetName);
    if (check) { check.textContent = '✓'; check.classList.add('done'); }
  } catch (e) {
    status.textContent = e.message;
    status.className = 'export-status error';
  }
}
$('btnExport').addEventListener('click', () => exportArt(true));
$('btnDownload').addEventListener('click', () => exportArt(false));

// =====================================================================
// NEW FOLDER
// =====================================================================
$('btnNewFolder').addEventListener('click', () => {
  $('mkdirInput').value = ''; $('mkdirModal').classList.add('visible'); $('mkdirInput').focus();
});
$('mkdirCancel').addEventListener('click', () => $('mkdirModal').classList.remove('visible'));
$('mkdirOk').addEventListener('click', createFolder);
$('mkdirInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') createFolder(); });

async function createFolder() {
  const name = $('mkdirInput').value.trim();
  if (!name) return;
  const path = state.browsePath ? `${state.browsePath}/${name}` : name;
  try { await media.makeFolder(state.project, path); } catch (e) { alert(e.message); }
  $('mkdirModal').classList.remove('visible');
  fetchBrowser(state.project, state.browsePath);
}

// =====================================================================
// KEYBOARD SHORTCUTS
// =====================================================================
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
  if (e.key === ' ') { setMode('pan'); e.preventDefault(); }
  if (e.key === 'c') setMode('crop');
  if (e.key === 'f') fitToViewport();
  if (e.key === '1') $('btn100').click();
  if (e.key === 'Delete' && state.selectedLayerId) $('btnLayerDel').click();
});
window.addEventListener('keyup', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
  if (e.key === ' ') setMode('crop');
});

new ResizeObserver(() => { if (state.img) draw(); }).observe(viewport);

// =====================================================================
// PROJECT SAVE / LOAD
// =====================================================================
function collectProjectState() {
  return {
    version: 1,
    editor: 'capsule',
    imagePath: state.imagePath,
    targetW: state.targetW, targetH: state.targetH,
    targetFmt: state.targetFmt, targetName: state.targetName,
    cropX: state.cropX, cropY: state.cropY,
    cropW: state.cropW, cropH: state.cropH,
    zoom: state.zoom, panX: state.panX, panY: state.panY,
    safeArea: state.safeArea,
    layers: state.layers.map(l => Object.assign({}, l)),
    exportDir: $('exportDir').value,
    exportName: $('exportName').value,
    exportFmt: $('exportFmt').value,
  };
}

function applyProjectState(data) {
  // Restore target/crop settings
  state.targetW = data.targetW || 920;
  state.targetH = data.targetH || 430;
  state.targetFmt = data.targetFmt || 'jpg';
  state.targetName = data.targetName || 'header_capsule';
  state.cropX = data.cropX || 0; state.cropY = data.cropY || 0;
  state.cropW = data.cropW || state.targetW;
  state.cropH = data.cropH || state.targetH;
  state.safeArea = data.safeArea || null;
  if (data.exportDir) $('exportDir').value = data.exportDir;
  if (data.exportName) $('exportName').value = data.exportName;
  if (data.exportFmt) $('exportFmt').value = data.exportFmt;
  $('exportSize').textContent = `${state.targetW}x${state.targetH}`;

  // Restore layers
  if (data.layers) {
    state.layers = data.layers;
    state.selectedLayerId = null;
    renderLayerList();
  }

  // Reload image if we have a project + path
  if (data.imagePath && state.project) {
    loadImage(media.fileURL(state.project, data.imagePath));
    state.imagePath = data.imagePath;
  }

  draw();
}

$('btnProjSave').addEventListener('click', async () => {
  const name = $('projSaveName').value.trim(), status = $('projSaveStatus');
  if (!name) { status.textContent = 'Enter a name'; return; }
  if (!state.project) { status.textContent = 'Pick a folder first'; return; }
  try {
    await media.saveProject(state.project, 'capsule', name, collectProjectState());
    status.textContent = 'Saved ' + name + (state.imagePath ? '' : '. The dropped-in picture is not part of it');
    refreshProjectList();
  } catch (e) { status.textContent = e.message; }
});

async function openArtProject(name) {
  const status = $('projSaveStatus');
  try {
    const d = await media.loadProject(state.project, 'capsule', name);
    $('projSaveName').value = d.name;
    applyProjectState(d.data);
    status.textContent = 'Opened ' + d.name;
  } catch (e) { status.textContent = e.message; }
}
function refreshProjectList() { media.projectList($('projFileList'), projectSelect.value, 'capsule', openArtProject); }

// A picture that didn't come from the folder: dropped, opened, or sent from another tool.
function openBlob(blob, name) {
  state.imagePath = null;
  loadImage(URL.createObjectURL(blob), name);
}
$('fileOpen').addEventListener('change', e => {
  const f = e.target.files[0];
  if (f) openBlob(f, f.name);
  e.target.value = '';
});

(async () => {
  await media.fillFolders(projectSelect, 'storeArt_lastFolder');
  loadBrowser();
  initNav('storeart', { get: () => state.img ? finalBlob('png') : null, add: openBlob });
})();

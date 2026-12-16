// ---------- Meme caption boxes ----------
// A template's `boxes` say where its captions go and how they look:
//   { x, y, w, h }       fractions of the picture, so any size works
//   rot                  degrees clockwise
//   font                 'impact' (default), 'arial', ...
//   color, outline       default white with a black outline; outline '' = none
//   caps                 default true
//   align, valign        default 'center', 'middle'
// Only the differences from classic white Impact are stored. See MEME-LIBRARY.md.
const FONTS = {
  impact: "Impact, 'Arial Black', sans-serif",
  'arial black': "'Arial Black', Impact, sans-serif",
  arial: 'Arial, sans-serif', helvetica: 'Arial, sans-serif', verdana: 'Verdana, sans-serif',
  'trebuchet ms': "'Trebuchet MS', sans-serif", 'times new roman': "'Times New Roman', serif",
  'comic sans ms': "'Comic Sans MS', cursive",
};
const CLASSIC = [
  { x: .03, y: .02, w: .94, h: .22, valign: 'top' },
  { x: .03, y: .76, w: .94, h: .22, valign: 'bottom' },
];

// What an empty box says until it's typed in.
function placeholder(boxes, i) {
  if (boxes.length === 1) return 'Your text';
  if (boxes.length === 2 && boxes[0].valign === 'top' && boxes[1].valign === 'bottom') return i ? 'Bottom text' : 'Top text';
  return 'Text ' + (i + 1);
}

// Text layers (without ids) for a picture layer sitting unrotated on the canvas.
export function boxLayers(boxes, img) {
  boxes = boxes && boxes.length ? boxes : CLASSIC;
  const W = img.w * img.scale, H = img.h * img.scale;
  const cap = Math.max(12, Math.round(0.12 * Math.sqrt(W * H)));
  return boxes.map((b, i) => {
    const w = b.w * W, h = b.h * H;
    const impact = !b.font || b.font === 'impact';
    const outline = b.outline ?? '#000000';
    const text = placeholder(boxes, i);
    return {
      type: 'text', name: text.toLowerCase(), text, placeholder: text,
      fontSize: cap, maxFont: cap, color: b.color || '#ffffff',
      stroke: outline || '#000000',
      strokeW: outline ? Math.max(1, Math.round(Math.min(cap, h * 0.6) * (impact ? 0.1 : 0.07))) : 0,
      font: FONTS[b.font || 'impact'] || `'${String(b.font).replace(/['"\\;]/g, '')}', sans-serif`,
      upper: b.caps !== false, align: b.align || 'center', vAlign: b.valign || 'middle',
      bold: true, italic: false, underline: false, charStyles: [],
      hlOn: false, hlColor: '#ffe14d', hlStyle: 'block', hlPad: 8, hlRadius: 6, hlBorderW: 0, hlBorderColor: '#000000',
      autoFit: true, maxLines: 8,
      w, h, cx: img.cx + (b.x + b.w / 2 - 0.5) * W, cy: img.cy + (b.y + b.h / 2 - 0.5) * H,
      scale: 1, rotation: (b.rot || 0) * Math.PI / 180, flipH: false, opacity: 1,
    };
  });
}
// Still says what it said when the template opened? Then it's left out of exports.
export const isUnused = l => l.type === 'text' && !!l.placeholder && l.text === l.placeholder;

// imgflip's Meme Generator pages carry each template's official boxes.
// tools/build-library.py does the same conversion for the bundled library.
export function boxesFromImgflip(m) {
  let raw;
  try { raw = JSON.parse(m.default_settings || '[]') || []; } catch { return []; }
  const r4 = n => Math.round(n * 1e4) / 1e4;
  return raw.filter(b => (b.type || 'text') === 'text' && b.w && b.h).map(b => {
    const o = { x: r4(b.x / m.w), y: r4(b.y / m.h), w: r4(b.w / m.w), h: r4(b.h / m.h) };
    const rot = (((b.rotation || 0) + 180) % 360) - 180;
    if (rot) o.rot = Math.round(rot);
    const font = (b.font || 'impact').toLowerCase(), color = (b.font_color || '#ffffff').toLowerCase();
    const outline = (b.outline_color || '#000000').toLowerCase();
    if (font !== 'impact') o.font = font;
    if (color !== '#ffffff') o.color = color;
    if (+(b.outline_width ?? 5) === 0 || outline === color) o.outline = '';
    else if (outline !== '#000000') o.outline = outline;
    if (!b.force_caps) o.caps = false;
    if (b.text_align && b.text_align !== 'center') o.align = b.text_align;
    if (b.vertical_align && b.vertical_align !== 'middle') o.valign = b.vertical_align;
    return o;
  }).filter(b => b.w * b.h >= 0.0016 && b.w >= 0.05 && b.h >= 0.022);
}
// The template a generator page was opened for ("12345/Name" or "Name"), out of
// the `memes` it embeds.
export function imgflipPageMeme(html, path) {
  const at = html.indexOf(';memes=');
  if (at < 0) return null;
  // It's followed by more script, so walk to the matching bracket.
  let depth = 0, str = false, i = at + 7;
  for (; i < html.length; i++) {
    const c = html[i];
    if (str) { if (c === '\\') i++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { if (--depth === 0) break; }
  }
  try { return Object.values(JSON.parse(html.slice(at + 7, i + 1))).find(m => path.includes('/') ? String(m.id) === path.split('/')[0] : m.url_name === path) || null; }
  catch { return null; }
}

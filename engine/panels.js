// ---------- Comic panels ----------
// Which part of a picture belongs to each caption box. Two clues: a hard straight
// seam between the boxes, or big blank boxes that almost touch (the white halves of a
// Drake or an Expanding Brain). Returns [{ x, y, w, h, boxes: [index…] }] in reading
// order (fractions), or [] when the picture is really just one panel.
const SIZE = 240;
const EDGE = 22;       // brightness jump that counts as a seam…
const ACROSS = 0.7;    // …how much of the picture's width it has to cross…
const CLEAR = 0.42;    // …and by how much it must beat the lines near it (busy photos have edges everywhere)

export function findPanels(img, iw, ih, boxes) {
  const s = SIZE / Math.max(iw, ih), w = Math.max(8, Math.round(iw * s)), h = Math.max(8, Math.round(ih * s));
  const cv = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.drawImage(img, 0, 0, w, h);
  const d = c.getImageData(0, 0, w, h).data;
  const jump = (x1, y1, x2, y2) => {
    const i = (y1 * w + x1) * 4, j = (y2 * w + x2) * 4;
    return Math.max(Math.abs(d[i] - d[j]), Math.abs(d[i + 1] - d[j + 1]), Math.abs(d[i + 2] - d[j + 2]));
  };

  // Is the picture one flat colour under this box?
  const blank = o => {
    const X = f => Math.min(w - 1, Math.floor((o.x + o.w * f) * w)), Y = f => Math.min(h - 1, Math.floor((o.y + o.h * f) * h));
    let same = 0;
    for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) if (jump(X(0.5), Y(0.5), X(i / 10), Y(j / 10)) < 16) same++;
    return same > 72;                // of 81
  };

  // Strongest straight seam between two positions along one axis, within a band of the other.
  const seam = (down, from, to, a, b) => {
    const N = down ? h : w, M = down ? w : h;
    const lo = Math.max(2, Math.floor(from * N)), hi = Math.min(N - 3, Math.ceil(to * N));
    const s0 = Math.floor(a * M), s1 = Math.max(s0 + 1, Math.floor(b * M));
    const score = p => {
      let hit = 0;
      for (let q = s0; q < s1; q++) if ((down ? jump(q, p - 1, q, p + 1) : jump(p - 1, q, p + 1, q)) > EDGE) hit++;
      return hit / (s1 - s0);
    };
    let best = 0, at = 0;
    for (let p = lo; p <= hi; p++) { const v = score(p); if (v > best) { best = v; at = p; } }
    const near = [];
    for (let o = 4; o <= 14; o++) for (const p of [at - o, at + o]) if (p > 1 && p < N - 2) near.push(score(p));
    near.sort((x, y) => x - y);
    return best >= ACROSS && best - (near[near.length >> 1] ?? 0) >= CLEAR ? at / N : null;
  };
  // Group items that overlap along an axis, then cut between groups where there's a seam.
  const split = (items, down, a, b) => {
    const p = down ? 'y' : 'x', z = down ? 'h' : 'w', mid = o => o[p] + o[z] / 2;
    const groups = [];
    for (const o of [...items].sort((m, n) => mid(m) - mid(n))) {
      const last = groups.at(-1), m = last && last.at(-1);
      if (m && Math.min(m[p] + m[z], o[p] + o[z]) - Math.max(m[p], o[p]) > 0.5 * Math.min(m[z], o[z])) last.push(o);
      else groups.push([o]);
    }
    const out = [{ from: 0, to: 1, items: groups[0] }];
    for (const grp of groups.slice(1)) {
      const prev = out.at(-1), end = Math.max(...prev.items.map(o => o[p] + o[z])), start = Math.min(...grp.map(o => o[p]));
      const touching = Math.abs(start - end) < 0.08 && [...prev.items, ...grp].every(o => o.w * o.h > 0.06 && o[z] > 0.13 && blank(o));
      const at = seam(down, Math.max(...prev.items.map(mid)), Math.min(...grp.map(mid)), a, b) ?? (touching ? (start + end) / 2 : null);
      if (at === null) prev.items = prev.items.concat(grp);
      else { prev.to = at; out.push({ from: at, to: 1, items: grp }); }
    }
    return out;
  };
  const items = boxes.map((b, i) => ({ ...b, i }));
  const panels = split(items, true, 0, 1).flatMap(r => split(r.items, false, r.from, r.to)
    .map(k => ({ x: k.from, y: r.from, w: k.to - k.from, h: r.to - r.from, boxes: k.items.map(o => o.i) })));
  return panels.length > 1 && panels.every(p => p.w > 0.1 && p.h > 0.1) ? panels : [];
}

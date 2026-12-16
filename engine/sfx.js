// ---------- Meme sounds ----------
// Made from scratch with Web Audio, so there are no sound files to ship or license.
// Each one schedules itself into `c` (an OfflineAudioContext) at time t.
const env = (c, t, peak, len) => {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  g.connect(c.destination);
  return g;
};
function tone(c, t, { type = 'sine', from, to = from, peak, len, through }) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + len * 0.7);
  const g = env(c, t, peak, len);
  if (through) o.connect(through).connect(g); else o.connect(g);
  o.start(t); o.stop(t + len);
}
function noise(c, t, { filter, from, to = from, peak, len, q = 1 }) {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * len), c.sampleRate), d = b.getChannelData(0);
  let s = 12345;                   // fixed seed: the same meme always sounds the same
  for (let i = 0; i < d.length; i++) { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; d[i] = s / 0x3fffffff - 1; }
  const n = c.createBufferSource(), f = c.createBiquadFilter();
  n.buffer = b; f.type = filter; f.Q.value = q;
  f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + len);
  n.connect(f).connect(env(c, t, peak, len)); n.start(t);
}
const pop = (c, t) => tone(c, t, { from: 420, to: 950, peak: 0.25, len: 0.09 });

// name -> { label, len (seconds), play }
export const SOUNDS = {
  boom: { label: '💥 Boom', len: 1.6, play(c, t) {
    const crunch = c.createWaveShaper();
    crunch.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 4));
    tone(c, t, { from: 120, to: 34, peak: 0.8, len: 1.6, through: crunch });
    noise(c, t, { filter: 'lowpass', from: 900, to: 80, peak: 0.6, len: 0.35 });
  } },
  ding: { label: '🔔 Ding', len: 1.4, play(c, t) {
    for (const [f, p] of [[1318, 0.4], [2637, 0.18], [3955, 0.07]]) tone(c, t, { from: f, peak: p, len: 1.4 });
  } },
  drums: { label: '🥁 Ba-dum tss', len: 1.5, play(c, t) {
    tone(c, t, { from: 190, to: 110, peak: 0.7, len: 0.22 });
    tone(c, t + 0.16, { from: 140, to: 75, peak: 0.8, len: 0.28 });
    noise(c, t + 0.42, { filter: 'highpass', from: 6000, peak: 0.4, len: 1 });
  } },
  trombone: { label: '🎺 Sad trombone', len: 2.2, play(c, t) {
    [[311, 293, 0.36], [293, 277, 0.36], [277, 262, 0.36], [262, 220, 1.05]].forEach(([a, b, len], i) => {
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1300;
      tone(c, t + i * 0.37, { type: 'sawtooth', from: a, to: b, peak: 0.35, len, through: f });
    });
  } },
  scratch: { label: '💿 Record scratch', len: 0.6, play(c, t) {
    noise(c, t, { filter: 'bandpass', from: 700, to: 4200, peak: 0.9, len: 0.16, q: 5 });
    noise(c, t + 0.15, { filter: 'bandpass', from: 3800, to: 500, peak: 0.9, len: 0.4, q: 5 });
  } },
};

// One buffer with everything in it. `beats` are seconds; the last is the punchline.
// `punch` is a SOUNDS name, an AudioBuffer, or '' for silence. `clip` is a source
// clip's own sound.
export async function mix({ duration, beats, pops, punch, clip }) {
  const c = new OfflineAudioContext(2, Math.max(1, Math.ceil(duration * 48000)), 48000);
  const put = (buf, t, vol) => {
    const s = c.createBufferSource(), g = c.createGain();
    s.buffer = buf; g.gain.value = vol; s.connect(g).connect(c.destination); s.start(t);
  };
  if (clip) put(clip, 0, 0.8);
  beats.forEach((t, i) => {
    if (i < beats.length - 1) { if (pops) pop(c, t); }
    else if (punch instanceof AudioBuffer) put(punch, t, 1);
    else if (SOUNDS[punch]) SOUNDS[punch].play(c, t);
  });
  return c.startRendering();
}

// 16-bit WAV, to hand a mix to another tool.
export function wav(buf) {
  const n = buf.length, ch = buf.numberOfChannels, v = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => [...s].forEach((x, i) => v.setUint8(o + i, x.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, buf.sampleRate, true);
  v.setUint32(28, buf.sampleRate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
  for (let i = 0, o = 44; i < n; i++) for (let k = 0; k < ch; k++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, data[k][i])) * 32767, true);
  return new Blob([v.buffer], { type: 'audio/wav' });
}

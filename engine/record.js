// ---------- Turning a canvas into a file ----------
// encodeGif draws frame by frame; recordCanvas records in real time with sound.
// `job.cancel = true` stops either one (they throw Error('stopped')).

// `frame(seconds)` returns the canvas (w x h) to add. Frames that don't change are
// merged into one longer frame, so a meme that mostly holds still stays small.
export async function encodeGif({ w, h, fps, duration, transparent = false, frame, job = {}, onProgress = () => {} }) {
  const total = Math.max(1, Math.round(duration * fps));
  const worker = new Worker('engine/gif-worker.js', { type: 'module' });
  let reply = null;                // settles the message we are waiting on
  worker.onmessage = e => e.data.type === 'error' ? reply.rej(new Error(e.data.message)) : reply.res(e.data);
  worker.onerror = e => reply && reply.rej(new Error(e.message || 'the GIF encoder failed'));
  const ask = (msg, move = []) => new Promise((res, rej) => { reply = { res, rej }; worker.postMessage(msg, move); });
  let held = null, delay = 0;
  const flush = () => held && ask({ type: 'frame', buf: held.buffer, delay }, [held.buffer]);
  try {
    worker.postMessage({ type: 'begin', w, h, total, loop: 0, alphaThreshold: transparent ? 128 : null });
    for (let i = 0; i < total; i++) {
      if (job.cancel) throw new Error('stopped');
      const { data } = (await frame(i / fps)).getContext('2d').getImageData(0, 0, w, h);
      // Whole centiseconds that add up to the right length, since GIF has no finer unit.
      const d = 10 * (Math.round((i + 1) * 100 / fps) - Math.round(i * 100 / fps));
      if (held && sameBytes(held, data)) delay += d;
      else { await flush(); held = data; delay = d; }
      onProgress((i + 1) / total);
      if (i % 4 === 0) await new Promise(r => setTimeout(r));   // let the page breathe
    }
    await flush();
    return new Blob([(await ask({ type: 'finish' })).buf], { type: 'image/gif' });
  } finally { worker.terminate(); }
}
function sameBytes(a, b) {
  const x = new Uint32Array(a.buffer), y = new Uint32Array(b.buffer);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

const WEBM = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
const MP4 = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2'];
const pick = list => list.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
export const canRecordMp4 = () => !!pick(MP4);

// `draw(seconds)` paints `canvas`. `audio` is an AudioBuffer (or null). The tab has to
// stay visible: browsers stop drawing hidden ones.
export async function recordCanvas({ canvas, fps, duration, draw, audio, ctx, mp4 = false, begin = async () => {}, job = {}, onProgress = () => {} }) {
  const mimeType = pick(mp4 ? MP4 : WEBM);
  if (!mimeType) throw new Error('this browser cannot record video');
  const stream = canvas.captureStream(fps);
  let src = null;
  if (audio) {
    await ctx.resume();
    const tap = ctx.createMediaStreamDestination();
    src = ctx.createBufferSource(); src.buffer = audio; src.connect(tap);
    stream.addTrack(tap.stream.getAudioTracks()[0]);
  }
  const recorder = new MediaRecorder(stream, {
    mimeType, videoBitsPerSecond: Math.min(40e6, Math.max(4e6, canvas.width * canvas.height * fps * 0.15)),
  });
  const chunks = [];
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise(res => { recorder.onstop = res; });
  try {
    draw(0);
    await begin();
    recorder.start(1000);
    if (src) src.start();
    const t0 = performance.now();
    await new Promise((res, rej) => {
      recorder.onerror = e => rej(e.error || new Error('recording failed'));
      const step = () => {
        if (job.cancel) return rej(new Error('stopped'));
        const t = Math.min(duration, (performance.now() - t0) / 1000);
        draw(t); onProgress(t / duration);
        if (t >= duration) return res();
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  } finally {
    if (recorder.state !== 'inactive') { recorder.stop(); await stopped; }
    if (src) { try { src.stop(); } catch { /* already over */ } }
    stream.getTracks().forEach(t => t.stop());
  }
  return new Blob(chunks, { type: mimeType.split(';')[0] });
}

// Animation export: one seamless loop as MP4 (H.264) or WebM video, or as a zip of PNG frames (keeps transparency).
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { S, withObject } from './state';
import { AN, poseAt } from './anim';
import { computeLookNow } from './engine';
import { renderAll } from './render';
import { svgsReady } from './core/svglayer';

/** Pose every object at time t and recompute its look. */
export function poseAll(t: number) {
  for (const o of S.objects) withObject(o, () => { if (S.AD.ready) { poseAt(t); computeLookNow(); } });
  AN.t = t;
}

const P = S.P;

function frameCanvas(scale: number) {
  const c = document.createElement('canvas');
  c.width = Math.round(P.W * scale); c.height = Math.round(P.H * scale);
  return c;
}
/** Draw the loop at time t into c. `opaque`: fill with the background colour first (video has no transparency). */
function drawFrame(c: HTMLCanvasElement, t: number, scale: number, opaque = false) {
  poseAll(t);
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
  if (opaque) { g.fillStyle = P.bg; g.fillRect(0, 0, c.width, c.height); }
  g.setTransform(scale, 0, 0, scale, 0, 0);
  renderAll(g);
}
const frameCount = () => Math.max(2, Math.round(P.aLoop * P.aFps));

export const canRecordVideo = () => typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';

/**
 * Record one loop as WebM. Frames are drawn one at a time and handed to the recorder at the real
 * frame interval, so the video plays at the right speed whatever the render time.
 */
export async function exportWebM(scale: number, progress: (f: number) => void, cancelled: () => boolean): Promise<Blob | null> {
  await svgsReady();
  const keep = AN.t, c = frameCanvas(scale), stream = (c as any).captureStream(0) as MediaStream, track = stream.getVideoTracks()[0] as any;
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: Math.round(P.aMbps * 1e6) });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<void>((res) => (rec.onstop = () => res()));
  const n = frameCount(), dt = 1000 / P.aFps;
  drawFrame(c, 0, scale);
  rec.start();
  const t0 = performance.now();
  for (let f = 0; f < n; f++) {
    if (cancelled()) break;
    drawFrame(c, (f / n) * P.aLoop, scale);
    if (track.requestFrame) track.requestFrame();
    progress((f + 1) / n);
    const wait = t0 + (f + 1) * dt - performance.now();
    await new Promise((r) => setTimeout(r, Math.max(0, wait)));
  }
  rec.stop(); await done;
  stream.getTracks().forEach((t) => t.stop());
  poseAll(keep);
  if (cancelled()) return null;
  return new Blob(chunks, { type: 'video/webm' });
}

/* ---------- MP4: H.264 through WebCodecs, frame by frame (faster than real time, exact timing) ---------- */
export const canEncodeMP4 = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
/** H.264 profiles to try, smallest level that fits first; High, then Main, then Baseline. */
const AVC = ['avc1.640028', 'avc1.640032', 'avc1.640033', 'avc1.640034', 'avc1.64003C', 'avc1.64003D', 'avc1.64003E', 'avc1.4D0028', 'avc1.4D0033', 'avc1.4D0034', 'avc1.42E028', 'avc1.42E033', 'avc1.42E034'];
async function pickAvc(width: number, height: number, bitrate: number, fps: number) {
  for (const codec of AVC) for (const hw of ['no-preference', 'prefer-software'] as HardwareAcceleration[]) {
    const cfg: VideoEncoderConfig = { codec, width, height, bitrate, framerate: fps, hardwareAcceleration: hw, avc: { format: 'annexb' }, latencyMode: 'quality' };
    try { const r = await VideoEncoder.isConfigSupported(cfg); if (r.supported) return r.config || cfg; } catch { /* try the next one */ }
  }
  return null;
}
/** NAL units of an Annex B byte stream (without their start codes). */
function splitAnnexB(b: Uint8Array) {
  const out: Uint8Array[] = []; let start = -1;
  for (let i = 0; i + 2 < b.length; i++) {
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1) {
      if (start >= 0) { let end = i; while (end > start && b[end - 1] === 0) end--; out.push(b.subarray(start, end)); }
      start = i + 3; i += 2;
    }
  }
  if (start >= 0 && start < b.length) out.push(b.subarray(start));
  if (start < 0) {
    // no start codes: the encoder gave length-prefixed (AVCC) units after all
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let o = 0; o + 4 <= b.length;) { const n = dv.getUint32(o); if (!n || o + 4 + n > b.length) break; out.push(b.subarray(o + 4, o + 4 + n)); o += 4 + n; }
  }
  return out.filter((u) => u.length);
}
/** AVCDecoderConfigurationRecord (the avcC box payload) from one SPS and one PPS. */
function avcC(sps: Uint8Array, pps: Uint8Array) {
  const r = new Uint8Array(11 + sps.length + pps.length), dv = new DataView(r.buffer);
  r[0] = 1; r[1] = sps[1]; r[2] = sps[2]; r[3] = sps[3]; r[4] = 0xff; r[5] = 0xe1;
  dv.setUint16(6, sps.length); r.set(sps, 8);
  r[8 + sps.length] = 1; dv.setUint16(9 + sps.length, pps.length); r.set(pps, 11 + sps.length);
  return r;
}
/** Encode one loop as an MP4 file. Returns a string to show if this browser can't encode at this size. */
export async function exportMP4(scale: number, progress: (f: number) => void, cancelled: () => boolean): Promise<Blob | string | null> {
  await svgsReady();
  const c = document.createElement('canvas');
  // H.264 needs even dimensions
  c.width = Math.max(2, Math.round((P.W * scale) / 2) * 2); c.height = Math.max(2, Math.round((P.H * scale) / 2) * 2);
  const sx = c.width / P.W, fps = P.aFps, n = frameCount(), us = 1e6 / fps;
  const cfg = await pickAvc(c.width, c.height, Math.round(P.aMbps * 1e6), fps);
  if (!cfg) return `This browser can't encode an MP4 at ${c.width} × ${c.height}. Try a smaller scale, or export WebM or PNG frames.`;
  const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width: c.width, height: c.height, frameRate: fps }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' });
  let fail: Error | null = null, desc: Uint8Array | null = null, codec = '', sent = 0;
  // The encoder gives Annex B (start-code) H.264; MP4 wants length-prefixed samples plus an avcC box built from
  // the SPS and PPS. Doing this here works in every browser: Firefox gives no decoderConfig with its chunks.
  const output = (chunk: EncodedVideoChunk) => {
    if (sent === 0 && chunk.type !== 'key') return; // a stream must open on a key frame
    const buf = new Uint8Array(chunk.byteLength); chunk.copyTo(buf);
    const nals = splitAnnexB(buf), keep: Uint8Array[] = [];
    for (const u of nals) {
      const t = u[0] & 31;
      if (t === 7 && !desc) { const pps = nals.find((v) => (v[0] & 31) === 8); if (pps) { desc = avcC(u, pps); codec = 'avc1.' + [u[1], u[2], u[3]].map((b) => b.toString(16).padStart(2, '0')).join(''); } }
      if (t === 7 || t === 8 || t === 9) continue; // parameter sets live in avcC; access unit delimiters aren't needed
      keep.push(u);
    }
    if (!desc) { fail = new Error('the H.264 encoder gave no SPS/PPS'); return; }
    let n = 0; for (const u of keep) n += 4 + u.length;
    const out = new Uint8Array(n), dv = new DataView(out.buffer); let o = 0;
    for (const u of keep) { dv.setUint32(o, u.length); out.set(u, o + 4); o += 4 + u.length; }
    const meta = { decoderConfig: { codec, codedWidth: c.width, codedHeight: c.height, description: desc, colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } } } as EncodedVideoChunkMetadata;
    // Number the samples ourselves: Firefox's encoder hands back timestamps that don't start at 0.
    muxer.addVideoChunkRaw(out, chunk.type, Math.round(sent * us), Math.round(us), meta); sent++;
  };
  const enc = new VideoEncoder({ output: (chunk) => { try { output(chunk); } catch (e) { fail = e as Error; } }, error: (e) => { fail = e as Error; } });
  enc.configure(cfg);
  const keep = AN.t;
  try {
    for (let f = 0; f < n; f++) {
      if (cancelled() || fail) break;
      drawFrame(c, (f / n) * P.aLoop, sx, true);
      const vf = new VideoFrame(c, { timestamp: Math.round(f * us), duration: Math.round(us) });
      enc.encode(vf, { keyFrame: f % Math.max(1, Math.round(fps * 2)) === 0 }); vf.close();
      while (enc.encodeQueueSize > 4 && !fail) await new Promise((r) => setTimeout(r, 1));
      progress((f + 1) / n);
      if (f % 8 === 7) await new Promise((r) => setTimeout(r, 0)); // let the progress bar paint
    }
    if (!cancelled() && !fail) await enc.flush();
  } finally { if (enc.state !== 'closed') enc.close(); poseAll(keep); }
  if (fail) throw fail;
  if (cancelled()) return null;
  muxer.finalize();
  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
}

/* ---------- PNG sequence in a store-only zip ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zip(files: { name: string; data: Uint8Array }[]) {
  const parts: BlobPart[] = [], central: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, 0, true); lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true);
    parts.push(lh.buffer, name as BlobPart, f.data as BlobPart);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    const entry = new Uint8Array(46 + name.length); entry.set(new Uint8Array(ch.buffer), 0); entry.set(name, 46); central.push(entry);
    offset += 30 + name.length + size;
  }
  const cdSize = central.reduce((a, e) => a + e.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...(central as BlobPart[]), end.buffer], { type: "application/zip" });
}

export async function exportPNGZip(scale: number, base: string, progress: (f: number) => void, cancelled: () => boolean): Promise<Blob | null> {
  await svgsReady();
  const keep = AN.t, c = frameCanvas(scale), n = frameCount(), files: { name: string; data: Uint8Array }[] = [];
  const digits = String(n - 1).length < 4 ? 4 : String(n - 1).length;
  for (let f = 0; f < n; f++) {
    if (cancelled()) break;
    drawFrame(c, (f / n) * P.aLoop, scale);
    const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), 'image/png'));
    files.push({ name: `${base}_${String(f).padStart(digits, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
    progress((f + 1) / n);
  }
  poseAll(keep);
  return cancelled() ? null : zip(files);
}

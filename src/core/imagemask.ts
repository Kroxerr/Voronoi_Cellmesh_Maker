// Image objects: an imported picture is turned into a black-and-white mask (its brightest or darkest
// parts), and Voronoi points are spread over the mask with an even minimum spacing. The points then
// belong to the object like painted ones, so every 2D tool can move, add or erase them afterwards.
import { S, Obj, Pt, LOOK } from '../state';

/** The picture of an image object, stored in the project as a data URL. */
export interface ImgSrc { name: string; src: string; w: number; h: number }

/** Analysis grid of the picture (long side GRID px) and the masks built from it, cached per object. */
interface Cache {
  src: string; ready: boolean; failed: boolean; el: HTMLImageElement | null;
  gw: number; gh: number; rgb: Uint8ClampedArray; lum: Float32Array; alpha: Float32Array;
  softKey: number; soft: Float32Array | null;
  maskKey: string; mask: Uint8Array | null;
  overlayKey: string; overlay: HTMLCanvasElement | null;
}
const GRID = 720;
const caches = new WeakMap<Obj, Cache>();

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('This file could not be read as an image.'));
    im.src = src;
  });
}

/** Make the stored picture a sensible size: very large photos are scaled down so projects stay small. */
export async function prepareImage(dataUrl: string, name: string): Promise<ImgSrc> {
  const im = await loadImageEl(dataUrl);
  let w = im.naturalWidth, h = im.naturalHeight, src = dataUrl;
  if (!w || !h) throw new Error('This image has no size.');
  const MAX = 2400;
  if (Math.max(w, h) > MAX) {
    const k = MAX / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d')!.drawImage(im, 0, 0, w, h);
    src = /^data:image\/(png|gif|webp)/i.test(dataUrl) ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.92);
  }
  return { name: name.replace(/\.[a-z0-9]+$/i, ''), src, w, h };
}

/** The object's cache, starting to decode its picture if needed. Returns null until the picture is ready. */
export function imageCache(o: Obj): Cache | null {
  const img = o.image; if (!img) return null;
  let c = caches.get(o);
  if (!c || c.src !== img.src) {
    c = { src: img.src, ready: false, failed: false, el: null, gw: 0, gh: 0, rgb: new Uint8ClampedArray(0), lum: new Float32Array(0), alpha: new Float32Array(0), softKey: -1, soft: null, maskKey: '', mask: null, overlayKey: '', overlay: null };
    caches.set(o, c);
    const cc = c;
    loadImageEl(img.src).then((el) => {
      fillGrid(cc, el);
      // redraw (and recolour) once the picture is in
      if (o === S.obj) S.dirty = Math.max(S.dirty, LOOK); else o.dirty = Math.max(o.dirty, LOOK);
    }).catch(() => { cc.failed = true; });
  }
  return c.ready ? c : null;
}
/** Wait for the object's picture to be decoded and analysed. */
export async function imageReady(o: Obj): Promise<Cache | null> {
  if (!o.image) return null;
  imageCache(o);
  const c = caches.get(o)!;
  if (!c.ready) { const el = await loadImageEl(o.image.src); if (!c.ready) fillGrid(c, el); }
  return c;
}

function fillGrid(c: Cache, el: HTMLImageElement) {
  const w = el.naturalWidth, h = el.naturalHeight, k = GRID / Math.max(w, h, 1);
  const gw = Math.max(1, Math.round(w * Math.min(1, k))), gh = Math.max(1, Math.round(h * Math.min(1, k)));
  const cv = document.createElement('canvas'); cv.width = gw; cv.height = gh;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(el, 0, 0, gw, gh);
  const d = g.getImageData(0, 0, gw, gh).data, n = gw * gh;
  const lum = new Float32Array(n), alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) { lum[i] = (0.2126 * d[4 * i] + 0.7152 * d[4 * i + 1] + 0.0722 * d[4 * i + 2]) / 255; alpha[i] = d[4 * i + 3] / 255; }
  Object.assign(c, { el, gw, gh, rgb: d, lum, alpha, ready: true, softKey: -1, soft: null, maskKey: '', mask: null, overlayKey: '', overlay: null });
}

/** Brightness smoothed with a box blur of `r` grid pixels (two passes, so it is close to a soft Gaussian). */
function softLum(c: Cache, r: number) {
  if (c.soft && c.softKey === r) return c.soft;
  const { gw, gh } = c;
  let a = Float32Array.from(c.lum);
  if (r > 0) {
    const tmp = new Float32Array(gw * gh);
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < gh; y++) { // horizontal
        let s = 0, cnt = 0; const row = y * gw;
        for (let x = -r; x < gw; x++) {
          const add = x + r; if (add < gw) { s += a[row + add]; cnt++; }
          const rem = x - r - 1; if (rem >= 0) { s -= a[row + rem]; cnt--; }
          if (x >= 0) tmp[row + x] = s / cnt;
        }
      }
      for (let x = 0; x < gw; x++) { // vertical
        let s = 0, cnt = 0;
        for (let y = -r; y < gh; y++) {
          const add = y + r; if (add < gh) { s += tmp[add * gw + x]; cnt++; }
          const rem = y - r - 1; if (rem >= 0) { s -= tmp[rem * gw + x]; cnt--; }
          if (y >= 0) a[y * gw + x] = s / cnt;
        }
      }
    }
  }
  c.soft = a; c.softKey = r;
  return a;
}

/** How strongly a brightness value belongs to the mask: 0 at the threshold, 1 at full white (or black). */
export const strengthOf = (v: number, mode: string, t: number) =>
  mode === 'dark' ? (v <= t ? clamp01((t - v) / Math.max(t, 1e-3)) : -1) : (v >= t ? clamp01((v - t) / Math.max(1 - t, 1e-3)) : -1);

/** The black-and-white mask: 1 where the picture is bright (or dark) enough, 0 elsewhere. */
export function maskOf(c: Cache, P: any) {
  const key = [P.iMode, P.iThresh, P.iSoft].join(',');
  if (c.mask && c.maskKey === key) return c.mask;
  const L = softLum(c, Math.round(P.iSoft)), n = c.gw * c.gh, m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = c.alpha[i] >= 0.5 && strengthOf(L[i], P.iMode, P.iThresh) >= 0 ? 1 : 0;
  c.mask = m; c.maskKey = key; c.overlay = null; c.overlayKey = '';
  return m;
}

/** Where the picture sits on the canvas. */
export function imageRect(o: Obj, P: any) {
  const img = o.image!, w = P.iSize, h = (P.iSize * img.h) / img.w;
  return { x: P.iX - w / 2, y: P.iY - h / 2, w, h };
}
/** Picture size that fits inside the canvas, centred. */
export function fitImage(img: ImgSrc, P: any) {
  P.iSize = Math.round(Math.min(P.W, (P.H * img.w) / img.h)); P.iX = P.W / 2; P.iY = P.H / 2;
}

/** Reads the picture under canvas positions, for the image colour and tone size modes. */
export function imageSampler(o: Obj, P: any) {
  const c = o.image ? imageCache(o) : null; if (!c) return null;
  const R = imageRect(o, P), L = softLum(c, Math.round(P.iSoft));
  const at = (x: number, y: number) => {
    const gx = Math.floor(((x - R.x) / R.w) * c.gw), gy = Math.floor(((y - R.y) / R.h) * c.gh);
    return gx < 0 || gy < 0 || gx >= c.gw || gy >= c.gh ? -1 : gy * c.gw + gx;
  };
  return {
    /** 0–1: how bright (or, in Darkest mode, how dark) the picture is here */
    tone(x: number, y: number) { const i = at(x, y); if (i < 0) return 0; return P.iMode === 'dark' ? 1 - L[i] : L[i]; },
    rgb(x: number, y: number): number[] | null { const i = at(x, y); if (i < 0) return null; return [c.rgb[4 * i], c.rgb[4 * i + 1], c.rgb[4 * i + 2]]; },
  };
}

/** Small seeded random generator, so the same settings always give the same points. */
function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Spread points over the mask. Stronger tones can be denser (Density by tone); outlines are traced first. */
export function samplePoints(o: Obj, c: Cache, P: any): { x: number; y: number; r: number }[] {
  const m = maskOf(c, P), L = softLum(c, Math.round(P.iSoft)), { gw, gh } = c, R = imageRect(o, P);
  const sx = R.w / gw, sy = R.h / gh, r0 = Math.max(2, P.iSpacing), rand = rng(P.iSeed);
  const spread = Math.max(0, P.iVar) * 2; // weakest tones get up to 3× the spacing
  // candidate pixels: mask outline first (if traced), then the inside
  const edge: number[] = [], inner: number[] = [];
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x; if (!m[i]) continue;
    const cx = R.x + (x + 0.5) * sx, cy = R.y + (y + 0.5) * sy;
    if (cx < 0 || cy < 0 || cx > P.W || cy > P.H) continue;
    const onEdge = x === 0 || y === 0 || x === gw - 1 || y === gh - 1 || !m[i - 1] || !m[i + 1] || !m[i - gw] || !m[i + gw];
    (P.iEdge && onEdge ? edge : inner).push(i);
  }
  const shuffle = (a: number[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } };
  shuffle(edge); shuffle(inner);
  // spatial hash with cells the size of the smallest spacing
  const cell = r0, cols = Math.ceil(P.W / cell) + 1, rows = Math.ceil(P.H / cell) + 1;
  const head = new Int32Array(cols * rows).fill(-1), next: number[] = [], px: number[] = [], py: number[] = [], pr: number[] = [];
  const out: { x: number; y: number; r: number }[] = [];
  const tryAdd = (i: number, rr: number) => {
    const gx = i % gw, gy = (i / gw) | 0;
    const x = R.x + (gx + rand()) * sx, y = R.y + (gy + rand()) * sy;
    if (x < 0 || y < 0 || x > P.W || y > P.H) return;
    const s = strengthOf(L[i], P.iMode, P.iThresh), r = rr * (1 + spread * (1 - Math.max(0, s)));
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), span = Math.ceil((r0 * (1 + spread)) / cell);
    for (let dy = -span; dy <= span; dy++) {
      const yy = cy + dy; if (yy < 0 || yy >= rows) continue;
      for (let dx = -span; dx <= span; dx++) {
        const xx = cx + dx; if (xx < 0 || xx >= cols) continue;
        for (let k = head[yy * cols + xx]; k >= 0; k = next[k]) {
          // two points keep the smaller of their spacings apart, so dense areas fade smoothly into sparse ones
          const d = Math.min(r, pr[k]);
          if ((px[k] - x) ** 2 + (py[k] - y) ** 2 < d * d) return;
        }
      }
    }
    const id = px.length; px.push(x); py.push(y); pr.push(r);
    const hc = cy * cols + cx; next.push(head[hc]); head[hc] = id;
    out.push({ x, y, r: rand() });
  };
  for (const i of edge) tryAdd(i, r0 * 0.85);
  for (const i of inner) tryAdd(i, r0);
  return out;
}

/** Replace the loaded image object's points with points spread over its mask. Returns how many, or -1 if the picture isn't ready. */
export function generateImagePoints(): number {
  const o = S.obj, c = o.image ? imageCache(o) : null; if (!c) return -1;
  const pts = samplePoints(o, c, S.P);
  S.points = pts.map((p): Pt => ({ x: p.x, y: p.y, id: S.nextId++, g: S.activeGroup, r: p.r }));
  S.sel.clear();
  return S.points.length;
}

/** Tinted or black-and-white picture of the mask, for the editor viewport. */
export function maskOverlay(o: Obj, P: any): HTMLCanvasElement | null {
  const c = imageCache(o); if (!c) return null;
  const m = maskOf(c, P), key = c.maskKey + '|' + P.iMaskShow;
  if (c.overlay && c.overlayKey === key) return c.overlay;
  const cv = document.createElement('canvas'); cv.width = c.gw; cv.height = c.gh;
  const g = cv.getContext('2d')!, id = g.createImageData(c.gw, c.gh), d = id.data;
  const bw = P.iMaskShow === 'bw';
  for (let i = 0; i < m.length; i++) {
    if (bw) { const v = m[i] ? 255 : 0; d[4 * i] = d[4 * i + 1] = d[4 * i + 2] = v; d[4 * i + 3] = 255; }
    else if (m[i]) { d[4 * i] = 13; d[4 * i + 1] = 153; d[4 * i + 2] = 255; d[4 * i + 3] = 90; }
  }
  g.putImageData(id, 0, 0);
  c.overlay = cv; c.overlayKey = key;
  return cv;
}

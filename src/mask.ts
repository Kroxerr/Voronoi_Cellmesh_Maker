// Shape masks: vector shapes, text, drawn shapes, SVG and image files.
// Builds a paint function, a raster for inside tests and evenly spaced outline samples.
import { Core } from './core/mesh.js';
import { S, inval, BUILD } from './state';
import { fbm } from './color';

const P = S.P;
const TAU = Math.PI * 2;

export const FONTS = ['Arial Black', 'Impact', 'Bahnschrift', 'Segoe UI', 'Georgia', 'Times New Roman', 'Consolas', 'Custom'];
export const fontFamily = () => (P.mFont === 'Custom' ? P.mFontCustom || 'sans-serif' : P.mFont);
export const fontStr = (px: number) => `400 ${px}px "${fontFamily()}"`;

const measure = document.createElement('canvas').getContext('2d')!;

function shapeD(): string {
  const W = P.W, H = P.H, cx = W / 2, cy = H / 2, R = (P.mSize * Math.min(W, H)) / 2, f = (v: number) => +v.toFixed(2);
  const circ = (r: number, rx = r, ry = r) => `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`;
  const poly = (pts: number[][]) => 'M' + pts.map(([x, y]) => f(x) + ' ' + f(y)).join('L') + 'Z';
  switch (P.mKind) {
    case 'circle': return circ(R);
    case 'ellipse': return circ(0, (P.mSize * W) / 2, (P.mSize * H) / 2);
    case 'ring': return circ(R) + circ(R * P.mHole);
    case 'roundrect': {
      const w = P.mSize * W, h = P.mSize * H, x = cx - w / 2, y = cy - h / 2, r = Math.min(w, h) * 0.16;
      return `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)}V${f(y + h - r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(y + h)}H${f(x + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(y + h - r)}V${f(y + r)}A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)}Z`;
    }
    case 'polygon': { const n = P.mCorners, pts = []; for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * TAU) / n; pts.push([cx + Math.cos(a) * R, cy + Math.sin(a) * R]); } return poly(pts); }
    case 'star': { const n = P.mCorners, pts = []; for (let i = 0; i < n * 2; i++) { const a = -Math.PI / 2 + (i * Math.PI) / n, r = i & 1 ? R * P.mHole : R; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return poly(pts); }
    case 'blob': {
      const n = 120, pts = [], k = P.mCorners;
      for (let i = 0; i < n; i++) { const a = (i * TAU) / n; const r = R * (1 - P.mWobble * 0.45 + P.mWobble * 0.45 * (fbm(Math.cos(a) * k * 0.35 + 9, Math.sin(a) * k * 0.35 + 9, 77) * 2 - 0.3)); pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
      return poly(pts);
    }
    case 'custom': return P.mPoly.length >= 3 ? poly(P.mPoly) : '';
    case 'svg': return S.svgSrc ? S.svgSrc.d : '';
  }
  return '';
}
function svgFit() {
  const b = S.svgSrc.box, s = Math.min((P.W * P.mSize) / b.w, (P.H * P.mSize) / b.h);
  return [s, 0, 0, s, P.W / 2 - (b.x + b.w / 2) * s, P.H / 2 - (b.y + b.h / 2) * s];
}
function textLayout() {
  const lines = (P.mText || ' ').split('\n');
  measure.font = fontStr(200);
  let w = 1, asc = 0, desc = 0;
  for (const l of lines) { const m = measure.measureText(l || ' '); w = Math.max(w, m.width); asc = Math.max(asc, m.actualBoundingBoxAscent || 140); desc = Math.max(desc, m.actualBoundingBoxDescent || 0); }
  const lh = 200 * 0.92, blockH = asc + desc + (lines.length - 1) * lh;
  const s = Math.min((P.W * P.mSize) / w, (P.H * P.mSize) / blockH), size = 200 * s;
  const y0 = P.H / 2 - (blockH * s) / 2 + asc * s;
  return { lines, size, x: P.W / 2, ys: lines.map((_, i) => y0 + i * lh * s) };
}

export function buildMask() {
  const key = JSON.stringify([P.mKind, P.mSize, P.mCorners, P.mHole, P.mWobble, P.mText, P.mFont, P.mFontCustom, P.mInvert, P.W, P.H, P.mPoly, S.maskVer]);
  if (S.M.key === key) return;
  const m: any = (S.M = { key, active: false });
  if (P.mKind === 'none') return;
  if (P.mKind === 'text') {
    const fs = fontStr(100);
    if (document.fonts && !document.fonts.check(fs)) document.fonts.load(fs).then(() => { S.M.key = ''; inval(BUILD, false); }).catch(() => {});
    m.text = textLayout();
    const setup = (g: CanvasRenderingContext2D) => { g.font = fontStr(m.text.size); g.textAlign = 'center'; g.textBaseline = 'alphabetic'; };
    m.paint = (g: CanvasRenderingContext2D) => { setup(g); m.text.lines.forEach((l: string, i: number) => g.fillText(l, m.text.x, m.text.ys[i])); };
    m.strokeOutline = (g: CanvasRenderingContext2D) => { setup(g); m.text.lines.forEach((l: string, i: number) => g.strokeText(l, m.text.x, m.text.ys[i])); };
  } else if (P.mKind === 'image') {
    if (!S.imgSrc) return;
    const b = S.imgSrc, s = Math.min((P.W * P.mSize) / b.w, (P.H * P.mSize) / b.h);
    m.img = { c: b.canvas, x: P.W / 2 - (b.w * s) / 2, y: P.H / 2 - (b.h * s) / 2, w: b.w * s, h: b.h * s };
    m.paint = (g: CanvasRenderingContext2D) => g.drawImage(m.img.c, m.img.x, m.img.y, m.img.w, m.img.h);
  } else {
    const d = shapeD(); if (!d) return;
    m.d = d;
    const p = new Path2D();
    if (P.mKind === 'svg') { m.tf = svgFit(); p.addPath(new Path2D(d), new DOMMatrix(m.tf)); } else p.addPath(new Path2D(d));
    m.path = p;
    m.rule = P.mKind === 'svg' ? S.svgSrc.rule : 'evenodd';
    m.paint = (g: CanvasRenderingContext2D) => g.fill(m.path, m.rule);
    m.strokeOutline = (g: CanvasRenderingContext2D) => g.stroke(m.path);
  }
  // raster for inside tests and outline sampling
  const rs = 1400 / Math.max(P.W, P.H), w = Math.ceil(P.W * rs), h = Math.ceil(P.H * rs);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!; g.scale(rs, rs); g.fillStyle = '#fff'; g.strokeStyle = '#fff'; m.paint(g);
  const data = g.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h);
  let inside = 0;
  for (let i = 0; i < w * h; i++) { a[i] = data[i * 4 + 3]; if (a[i] > 127 !== P.mInvert) inside++; }
  m.r = { w, h, rs, a }; m.frac = inside / (w * h); m.invert = P.mInvert; m.active = true; m.samples = {};
  m.test = (x: number, y: number) => { const ix = (x * rs) | 0, iy = (y * rs) | 0; if (ix < 0 || iy < 0 || ix >= w || iy >= h) return m.invert; return a[iy * w + ix] > 127 !== m.invert; };
}

/** Evenly spaced outline samples with outward normals, cached per spacing. */
export function maskSamples(sp: number) {
  const M = S.M, key = sp.toFixed(2);
  if (M.samples[key]) return M.samples[key];
  const { w, h, rs, a } = M.r, cand: number[] = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x; if (a[i] <= 127) continue;
    if (a[i - 1] > 127 && a[i + 1] > 127 && a[i - w] > 127 && a[i + w] > 127) continue;
    cand.push(i);
  }
  const r = Core.rng(1234);
  for (let i = cand.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [cand[i], cand[j]] = [cand[j], cand[i]]; }
  const spR = sp * rs, cs = spR, gw = Math.ceil(w / cs) + 1, grid = new Map<number, number[][]>(), out: any[] = [];
  const A = (xx: number, yy: number) => a[yy * w + xx];
  for (const i of cand) {
    const x = i % w, y = (i / w) | 0, gx = (x / cs) | 0, gy = (y / cs) | 0;
    let ok = true;
    for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1 && ok; dx++) { const l = grid.get((gy + dy) * gw + gx + dx); if (l) for (const [qx, qy] of l) if ((qx - x) ** 2 + (qy - y) ** 2 < spR * spR) { ok = false; break; } }
    if (!ok) continue;
    const gxv = A(x + 1, y - 1) + 2 * A(x + 1, y) + A(x + 1, y + 1) - (A(x - 1, y - 1) + 2 * A(x - 1, y) + A(x - 1, y + 1));
    const gyv = A(x - 1, y + 1) + 2 * A(x, y + 1) + A(x + 1, y + 1) - (A(x - 1, y - 1) + 2 * A(x, y - 1) + A(x + 1, y - 1));
    const gl = Math.hypot(gxv, gyv); if (gl < 1) continue;
    const k = gy * gw + gx; (grid.get(k) || grid.set(k, []).get(k)!).push([x, y]);
    out.push({ x: (x + 0.5) / rs, y: (y + 0.5) / rs, nx: -gxv / gl, ny: -gyv / gl });
  }
  return (M.samples[key] = out);
}

/** Parse an SVG file's filled shapes into one path. Returns null when nothing usable is found. */
export function parseSvgShape(txt: string, name: string) {
  const doc = new DOMParser().parseFromString(txt, 'image/svg+xml'), ds: string[] = [];
  doc.querySelectorAll('path,polygon,polyline,rect,circle,ellipse').forEach((el) => {
    const n = el.tagName.toLowerCase(), A = (k: string) => parseFloat(el.getAttribute(k) || '0');
    if (n === 'path') ds.push(el.getAttribute('d') || '');
    else if (n === 'polygon' || n === 'polyline') { const v = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number); if (v.length >= 6) ds.push('M' + v.join(' ') + 'Z'); }
    else if (n === 'rect') { const x = A('x'), y = A('y'), w = A('width'), h = A('height'); ds.push(`M${x} ${y}H${x + w}V${y + h}H${x}Z`); }
    else { const cx = A('cx'), cy = A('cy'), rx = n === 'circle' ? A('r') : A('rx'), ry = n === 'circle' ? A('r') : A('ry'); ds.push(`M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`); }
  });
  const d = ds.join(' ');
  if (!d.trim()) return null;
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  s.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden'; p.setAttribute('d', d); s.appendChild(p); document.body.appendChild(s);
  const b = p.getBBox(); s.remove();
  if (!b.width || !b.height) return null;
  const rule = doc.querySelector('[fill-rule="evenodd"],[clip-rule="evenodd"]') || /fill-rule\s*:\s*evenodd/.test(txt) ? 'evenodd' : 'nonzero';
  return { d, rule, box: { x: b.x, y: b.y, w: b.width, h: b.height }, name, txt };
}

/** Turn an image into a white mask (alpha, or dark areas when the image is opaque). */
export async function imageShape(url: string, name: string) {
  const im = new Image(); im.src = url; await im.decode();
  const w = im.naturalWidth, h = im.naturalHeight, c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(im, 0, 0);
  const id = g.getImageData(0, 0, w, h), d = id.data;
  let alpha = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) { alpha = true; break; }
  for (let i = 0; i < d.length; i += 4) { const a = alpha ? d[i + 3] : 255 - (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]); d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = a; }
  g.putImageData(id, 0, 0);
  return { canvas: c, w, h, name, alpha, url };
}

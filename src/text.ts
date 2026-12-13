// Text objects: typed text becomes the painted area. The glyphs are drawn into a mask, then points are
// spread along the letter outlines (corners first, so the letterforms stay crisp) and through their insides
// at an even spacing. The mesh grows from those points like any painted area; lines that would jump across
// a gap between letters (or into a counter) can be cut so the words stay readable.
//
// A text object's settings live in its look (the t* keys in DEFAULTS), so they save, load and switch with
// the object like every other per-object setting. Generated points carry `t: 1`; points painted by hand on a
// text object are kept when the text is regenerated.
import { S, Obj, Pt, withObject, BUILD, inval, TEXT_KEYS } from './state';

const P: any = S.P;

/** Built-in choices. Fonts loaded from a file are added to this list for the session, and saved inside project files that use them. */
export const TEXT_FONTS: [string, string][] = [
  ['Inter Variable', 'Inter (built in)'],
  ['Arial', 'Arial'],
  ['Helvetica', 'Helvetica'],
  ['Verdana', 'Verdana'],
  ['Trebuchet MS', 'Trebuchet MS'],
  ['Georgia', 'Georgia'],
  ['Times New Roman', 'Times New Roman'],
  ['Courier New', 'Courier New'],
  ['Impact', 'Impact'],
  ['sans-serif', 'System sans-serif'],
  ['serif', 'System serif'],
  ['monospace', 'System monospace'],
];
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui']);
const fam = (f: string) => (GENERIC.has(f) ? f : `"${f.replace(/"/g, '')}", "Inter Variable", sans-serif`);
const fontStr = (look: any, px: number) => `${look.tItalic ? 'italic ' : ''}${Math.round(look.tWeight)} ${px}px ${fam(look.tFont)}`;

/** Seeded random numbers, so the same settings always give the same points. */
function rng(seed: number) {
  let a = (seed * 2654435761) | 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/* ---------- the glyph mask ---------- */
export interface Mask {
  key: string;
  w: number; h: number;   // mask size in mask pixels
  k: number;              // mask pixels per canvas px
  ox: number; oy: number; // top-left of the mask relative to the text centre, in canvas px
  d: Float32Array;        // signed distance to the letter outline in mask px: > 0 inside, < 0 outside
  area: number;           // inside pixels
}
const MASK_KEYS = ['txt', 'tFont', 'tWeight', 'tItalic', 'tSize', 'tLead', 'tTrack', 'tAlign'];
const maskKey = (look: any) => MASK_KEYS.map((k) => look[k]).join('|');
const masks = new WeakMap<Obj, Mask | null>();

/** Two-pass chamfer distance (3-4 weights, divided by 3), for pixels where `src` is set, to the nearest unset pixel. */
function chamfer(src: Uint8Array, w: number, h: number) {
  const BIG = 1e9, d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = src[i] ? BIG : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + 3); else v = Math.min(v, 3);
    if (y > 0) { v = Math.min(v, d[i - w] + 3); if (x > 0) v = Math.min(v, d[i - w - 1] + 4); if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4); } else v = Math.min(v, 3);
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x < w - 1) v = Math.min(v, d[i + 1] + 3); else v = Math.min(v, 3);
    if (y < h - 1) { v = Math.min(v, d[i + w] + 3); if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4); if (x > 0) v = Math.min(v, d[i + w - 1] + 4); } else v = Math.min(v, 3);
    d[i] = v;
  }
  for (let i = 0; i < w * h; i++) d[i] /= 3;
  return d;
}

function buildMask(look: any): Mask | null {
  const lines = String(look.txt ?? '').split('\n');
  if (!lines.some((l) => l.trim())) return null;
  const size = Math.max(4, look.tSize), lead = size * look.tLead;
  // measure at canvas scale, then pick a mask resolution that keeps the mask to a few million pixels
  const mc = document.createElement('canvas').getContext('2d')!;
  mc.font = fontStr(look, size);
  if ('letterSpacing' in mc) (mc as any).letterSpacing = `${look.tTrack * size}px`;
  const widths = lines.map((l) => mc.measureText(l).width);
  const pad = size * 0.45;
  const bw = Math.max(...widths, size * 0.2) + pad * 2, bh = lead * (lines.length - 1) + size * 1.35 + pad * 2;
  const k = Math.max(0.05, Math.min(2, Math.sqrt(2.5e6 / (bw * bh))));
  const w = Math.max(4, Math.ceil(bw * k)), h = Math.max(4, Math.ceil(bh * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.scale(k, k);
  g.font = fontStr(look, size);
  if ('letterSpacing' in g) (g as any).letterSpacing = `${look.tTrack * size}px`;
  g.textBaseline = 'middle'; g.fillStyle = '#000';
  g.textAlign = look.tAlign === 'left' ? 'left' : look.tAlign === 'right' ? 'right' : 'center';
  const ax = look.tAlign === 'left' ? pad : look.tAlign === 'right' ? bw - pad : bw / 2;
  lines.forEach((l, i) => g.fillText(l, ax, pad + size * 0.675 + i * lead));
  const px = g.getImageData(0, 0, w, h).data, inside = new Uint8Array(w * h), outside = new Uint8Array(w * h);
  let area = 0;
  for (let i = 0; i < w * h; i++) { if (px[i * 4 + 3] >= 128) { inside[i] = 1; area++; } else outside[i] = 1; }
  if (!area) return null;
  const din = chamfer(inside, w, h), dout = chamfer(outside, w, h), d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = inside[i] ? din[i] : -dout[i];
  return { key: maskKey(look), w, h, k, ox: -bw / 2, oy: -bh / 2, d, area };
}

/** The glyph mask of a text object (cached, rebuilt when the text or font changes). */
export function textMask(o: Obj = S.obj): Mask | null {
  const look = o === S.obj ? P : o.look, key = maskKey(look), m = masks.get(o);
  if (m !== undefined && (m ? m.key === key : (o as any)._emptyKey === key)) return m;
  const nm = buildMask(look);
  masks.set(o, nm); if (!nm) (o as any)._emptyKey = key;
  return nm;
}
/** Text block bounds on the canvas, for the editor overlay and hit testing. */
export function textBounds(o: Obj = S.obj) {
  const look = o === S.obj ? P : o.look, m = textMask(o);
  if (!m) { const s = look.tSize; return { x: look.tX - s * 0.4, y: look.tY - s * 0.5, w: s * 0.8, h: s }; }
  // trim the padding to the ink
  let x0 = m.w, y0 = m.h, x1 = -1, y1 = -1;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.d[y * m.w + x] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { x: look.tX + m.ox + x0 / m.k, y: look.tY + m.oy + y0 / m.k, w: (x1 - x0 + 1) / m.k, h: (y1 - y0 + 1) / m.k };
}
const distAt = (m: Mask, look: any, x: number, y: number) => {
  const i = Math.floor((x - look.tX - m.ox) * m.k), j = Math.floor((y - look.tY - m.oy) * m.k);
  if (i < 0 || j < 0 || i >= m.w || j >= m.h) return -1e9;
  return m.d[j * m.w + i];
};
/** For the mesh: keep a line between two text points only if it stays on (or right next to) the letters. */
export function textEdgeFilter(pts: Pt[]) {
  const m = textMask(); if (!m) return undefined;
  const look = P, tol = -Math.max(1.5, P.tEdge * m.k * 0.22) - P.tInset * m.k * 0.2;
  return (u: number, v: number) => {
    const a = pts[u], b = pts[v];
    if (!a.t || !b.t) return true; // hand-painted points connect as usual
    for (const f of [0.25, 0.5, 0.75]) if (distAt(m, look, a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f) < tol) return false;
    return true;
  };
}

/* ---------- points from the mask ---------- */
class Grid {
  cell: number; map = new Map<number, number[]>(); X: number[] = []; Y: number[] = [];
  constructor(cell: number) { this.cell = Math.max(1, cell); }
  key(x: number, y: number) { return (Math.floor(x / this.cell) + 32768) * 65536 + (Math.floor(y / this.cell) + 32768); }
  add(x: number, y: number) { const i = this.X.length; this.X.push(x); this.Y.push(y); const k = this.key(x, y); (this.map.get(k) || this.map.set(k, []).get(k)!).push(i); }
  near(x: number, y: number, r: number) {
    const c = this.cell, span = Math.ceil(r / c), gx = Math.floor(x / c), gy = Math.floor(y / c);
    for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++) {
      const l = this.map.get((gx + dx + 32768) * 65536 + (gy + dy + 32768));
      if (l) for (const i of l) if ((this.X[i] - x) ** 2 + (this.Y[i] - y) ** 2 < r * r) return true;
    }
    return false;
  }
}
const MAX_POINTS = 30000;

/** Point positions (canvas px) for the loaded text object's current settings. */
export function textPositions(): { x: number; y: number }[] {
  const m = textMask(); if (!m) return [];
  const { w, h, k, d } = m, r = rng(P.tSeed * 7919 + 11);
  const cx = P.tX + m.ox, cy = P.tY + m.oy, toX = (i: number) => cx + i / k, toY = (j: number) => cy + j / k;
  const sp = Math.max(2, P.tSpacing), esp = Math.max(2, P.tEdge), inset = Math.max(0, P.tInset) * k, vary = P.tVar;
  const grid = new Grid(Math.min(sp, esp) * 0.7);
  const tryAdd = (x: number, y: number, minD: number) => { if (grid.X.length >= MAX_POINTS || grid.near(x, y, minD)) return false; grid.add(x, y); return true; };

  if (P.tFill !== 'inside') {
    // the ring of pixels that lies `inset` inside the outline
    const lo = Math.max(1, inset), hi = lo + 1.01, ring: number[] = [], onRing = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (d[i] >= lo && d[i] < hi) { ring.push(i); onRing[i] = 1; }
    // corners first: how much of a small window around each ring pixel is inside the letter
    const R = Math.max(2, Math.min(9, Math.round(esp * k * 0.35))), win = (2 * R + 1) ** 2;
    const corners: [number, number][] = [];
    for (const i of ring) {
      const x = i % w, y = (i / w) | 0; let n = 0;
      for (let dy = -R; dy <= R; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -R; dx <= R; dx++) { const xx = x + dx; if (xx >= 0 && xx < w && d[yy * w + xx] > inset) n++; } }
      const s = Math.abs(n / win - 0.5);
      if (s > 0.17) corners.push([s, i]);
    }
    corners.sort((a, b) => b[0] - a[0]);
    for (const [, i] of corners) tryAdd(toX((i % w) + 0.5), toY(((i / w) | 0) + 0.5), esp * 0.85);
    // then walk along each outline so the points follow it at an even step
    const seen = new Uint8Array(w * h), stack: number[] = [];
    for (const start of ring) {
      if (seen[start]) continue;
      stack.push(start); seen[start] = 1;
      while (stack.length) {
        const i = stack.pop()!, x = i % w, y = (i / w) | 0;
        tryAdd(toX(x + 0.5), toY(y + 0.5), esp * (1 - vary * 0.35 * r()));
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx; if (onRing[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
        }
      }
    }
  }
  if (P.tFill !== 'edge') {
    // fill the insides, keeping clear of the outline points
    const minIn = P.tFill === 'inside' ? Math.max(0.5, inset) : inset + esp * k * 0.45, cand: number[] = [];
    for (let i = 0; i < w * h; i++) if (d[i] > minIn) cand.push(i);
    if (cand.length) {
      const target = Math.min(cand.length * 2, Math.ceil(((cand.length / (k * k)) / (sp * sp)) * 14));
      for (let n = 0; n < target && grid.X.length < MAX_POINTS; n++) {
        const i = cand[(r() * cand.length) | 0];
        tryAdd(toX((i % w) + r()), toY(((i / w) | 0) + r()), sp * (1 - vary * 0.6 * r()));
      }
    }
  }
  return grid.X.map((x, i) => ({ x, y: grid.Y[i] }));
}

/** Replace the loaded text object's generated points (hand-painted ones stay). */
export function regenLoaded() {
  if (S.obj.kind !== 'text') return 0;
  const g = S.groups.some((x) => x.id === P.tGroup) ? P.tGroup : S.activeGroup;
  const keep = S.points.filter((p) => !p.t);
  const r = rng(P.tSeed * 31 + 5);
  const made = textPositions().map((q) => ({ x: q.x, y: q.y, id: S.nextId++, g, r: r(), t: 1 } as Pt));
  S.points = keep.concat(made);
  S.obj.tAt = [P.tX, P.tY];
  S.obj.tDone = Object.fromEntries(TEXT_KEYS.map((k) => [k, P[k]]));
  S.sel.clear();
  inval(BUILD);
  return made.length;
}
/** Move the loaded text object's generated points along with its position, without regenerating. */
export function moveLoaded() {
  if (S.obj.kind !== 'text') return;
  const at = S.obj.tAt || [P.tX, P.tY], dx = P.tX - at[0], dy = P.tY - at[1];
  if (dx || dy) for (const p of S.points) if (p.t) { p.x += dx; p.y += dy; }
  S.obj.tAt = [P.tX, P.tY];
  if (S.obj.tDone) Object.assign(S.obj.tDone, { tX: P.tX, tY: P.tY });
  inval(BUILD);
}

/** Make sure the text object's font is ready, then regenerate (fonts load asynchronously). */
const pending = new WeakMap<Obj, number>();
export async function regenText(o: Obj = S.obj, after?: () => void) {
  if (o.kind !== 'text') return;
  const tok = (pending.get(o) || 0) + 1; pending.set(o, tok);
  const look = o === S.obj ? P : o.look;
  try { await document.fonts.load(fontStr(look, 64), String(look.txt || 'A')); } catch { /* unknown font: the fallback is used */ }
  if (pending.get(o) !== tok || !S.objects.includes(o)) return; // a newer change is on its way, or the object is gone
  masks.delete(o);
  withObject(o, () => regenLoaded());
  after?.();
}
/** After opening a project: once the fonts are loaded, rebuild the masks used to cut lines between letters. */
export async function prepareTextObjects(done: () => void) {
  const list = S.objects.filter((o) => o.kind === 'text');
  if (!list.length) return;
  await Promise.all(list.map((o) => document.fonts.load(fontStr(o === S.obj ? P : o.look, 64), String((o === S.obj ? P : o.look).txt || 'A')).catch(() => null)));
  for (const o of list) { masks.delete(o); if (o === S.obj) inval(BUILD, false); else o.dirty = BUILD; }
  done();
}

/* ---------- fonts from files ---------- */
let nextFace = 1;
/** Font files loaded this session, by family name, so projects can carry them inside the .cellmesh file. */
const fontFiles = new Map<string, { file: string; buf: ArrayBuffer; sig: string }>();
/** Cheap fingerprint of a font file (FNV-1a over the bytes, plus the length), to spot the same font loaded twice. */
function fingerprint(buf: ArrayBuffer) {
  const u = new Uint8Array(buf); let h = 0x811c9dc5;
  for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 0x01000193); }
  return `${u.length}:${(h >>> 0).toString(16)}`;
}
/** Register a font file for text objects. Returns the family name to use (the existing one if this font is already loaded). */
export async function loadTextFont(buf: ArrayBuffer, fileName: string) {
  const sig = fingerprint(buf);
  for (const [family, f] of fontFiles) if (f.sig === sig) return family;
  const keep = buf.slice(0);
  const name = fileName.replace(/\.[^.]+$/, '');
  const family = `CellmeshText${nextFace++}-${name.replace(/[^\w-]+/g, '')}`;
  const face = new FontFace(family, buf, { weight: '1 1000' });
  await face.load();
  document.fonts.add(face);
  TEXT_FONTS.push([family, name]);
  fontFiles.set(family, { file: fileName, buf: keep, sig });
  return family;
}
/** The file behind a loaded text font family (null for built-in and system fonts). */
export const textFontFile = (family: string) => fontFiles.get(family) || null;
/** Label for a font family (custom families show their file name). */
export const fontLabel = (f: string) => TEXT_FONTS.find((x) => x[0] === f)?.[1] || f;

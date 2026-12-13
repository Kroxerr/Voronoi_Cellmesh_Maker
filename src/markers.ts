// Markers: shapes placed on vertices (square, circle, custom SVG…) with optional vertex numbers.
// The label font is loaded by the user from a file and kept in this browser (IndexedDB) only.
import { S } from './state';

const P = S.P;
export const LABEL_FAMILY = 'CellmeshLabel';
/** The label font in use; `file` and `buf` are kept so project files can carry it. */
export const labelFont = { name: '', loaded: false, file: '', buf: null as ArrayBuffer | null };

/* ---------- shapes, all centred on 0,0 with size 1 ---------- */
const poly = (n: number, rot = -Math.PI / 2, r = 0.5) => 'M' + Array.from({ length: n }, (_, i) => { const a = rot + (i * 2 * Math.PI) / n; return `${(Math.cos(a) * r).toFixed(4)} ${(Math.sin(a) * r).toFixed(4)}`; }).join('L') + 'Z';
export const SHAPES: Record<string, string> = {
  square: 'M-0.5 -0.5H0.5V0.5H-0.5Z',
  rounded: 'M-0.32 -0.5H0.32A0.18 0.18 0 0 1 0.5 -0.32V0.32A0.18 0.18 0 0 1 0.32 0.5H-0.32A0.18 0.18 0 0 1 -0.5 0.32V-0.32A0.18 0.18 0 0 1 -0.32 -0.5Z',
  circle: 'M-0.5 0A0.5 0.5 0 1 0 0.5 0A0.5 0.5 0 1 0 -0.5 0Z',
  diamond: poly(4, -Math.PI / 2, 0.56),
  hexagon: poly(6, 0, 0.54),
  triangle: 'M0 -0.56L0.52 0.38H-0.52Z',
};
/** Unit path for the current shape; custom SVG shapes are fitted into the unit box with a matrix. */
export function shapePath(): { d: string; m: number[] | null; rule: CanvasFillRule } {
  if (P.mkShape === 'custom' && S.markShape) { const b = S.markShape.box, s = 1 / Math.max(b.w, b.h); return { d: S.markShape.d, m: [s, 0, 0, s, -(b.x + b.w / 2) * s, -(b.y + b.h / 2) * s], rule: S.markShape.rule }; }
  return { d: SHAPES[P.mkShape] || SHAPES.square, m: null, rule: 'nonzero' };
}
let cache: { key: string; path: Path2D } | null = null;
function unitPath2D() {
  const sp = shapePath(), key = sp.d + (sp.m || '');
  if (cache?.key === key) return cache.path;
  const p = new Path2D(); if (sp.m) p.addPath(new Path2D(sp.d), new DOMMatrix(sp.m)); else p.addPath(new Path2D(sp.d));
  cache = { key, path: p }; return p;
}

/** Parse an SVG file's filled shapes into one path (for custom markers). */
export function parseSvg(txt: string, name: string) {
  const doc = new DOMParser().parseFromString(txt, 'image/svg+xml'), ds: string[] = [];
  doc.querySelectorAll('path,polygon,polyline,rect,circle,ellipse').forEach((el) => {
    const t = el.tagName.toLowerCase(), A = (k: string) => parseFloat(el.getAttribute(k) || '0');
    if (t === 'path') ds.push(el.getAttribute('d') || '');
    else if (t === 'polygon' || t === 'polyline') { const v = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number); if (v.length >= 6) ds.push('M' + v.join(' ') + 'Z'); }
    else if (t === 'rect') { const x = A('x'), y = A('y'), w = A('width'), h = A('height'); ds.push(`M${x} ${y}H${x + w}V${y + h}H${x}Z`); }
    else { const cx = A('cx'), cy = A('cy'), rx = t === 'circle' ? A('r') : A('rx'), ry = t === 'circle' ? A('r') : A('ry'); ds.push(`M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`); }
  });
  const d = ds.join(' '); if (!d.trim()) return null;
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  s.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden'; p.setAttribute('d', d); s.appendChild(p); document.body.appendChild(s);
  const b = p.getBBox(); s.remove();
  if (!b.width || !b.height) return null;
  const rule: CanvasFillRule = doc.querySelector('[fill-rule="evenodd"],[clip-rule="evenodd"]') || /fill-rule\s*:\s*evenodd/.test(txt) ? 'evenodd' : 'nonzero';
  return { d, rule, box: { x: b.x, y: b.y, w: b.width, h: b.height }, name, txt };
}

/* ---------- label font ---------- */
export const fontCss = (px: number) => `${P.mkWeight} ${px}px "${labelFont.loaded ? LABEL_FAMILY : 'Inter Variable'}", "Inter Variable", sans-serif`;
export const fontFamilySvg = () => (labelFont.loaded ? labelFont.name : 'Inter');

function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => { const r = indexedDB.open('cellmesh', 1); r.onupgradeneeded = () => r.result.createObjectStore('fonts'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function store(key: string, val: any) { const db = await idb(); await new Promise((res, rej) => { const tx = db.transaction('fonts', 'readwrite'); val == null ? tx.objectStore('fonts').delete(key) : tx.objectStore('fonts').put(val, key); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
async function fetchStored(key: string): Promise<any> { const db = await idb(); return new Promise((res, rej) => { const r = db.transaction('fonts').objectStore('fonts').get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }

/** Family name from the font's own name table (ID 16, then 1), falling back to the file name. */
function familyName(buf: ArrayBuffer, fallback: string) {
  try {
    const v = new DataView(buf), numTables = v.getUint16(4);
    for (let i = 0; i < numTables; i++) {
      const rec = 12 + i * 16, tag = String.fromCharCode(v.getUint8(rec), v.getUint8(rec + 1), v.getUint8(rec + 2), v.getUint8(rec + 3));
      if (tag !== 'name') continue;
      const off = v.getUint32(rec + 8), count = v.getUint16(off + 2), strOff = off + v.getUint16(off + 4), found: Record<number, string> = {};
      for (let j = 0; j < count; j++) {
        const r = off + 6 + j * 12, plat = v.getUint16(r), nameId = v.getUint16(r + 6), len = v.getUint16(r + 8), o = strOff + v.getUint16(r + 10);
        if ((nameId === 16 || nameId === 1) && plat === 3 && !found[nameId]) { let s = ''; for (let k = 0; k < len; k += 2) s += String.fromCharCode(v.getUint16(o + k)); found[nameId] = s; }
      }
      return found[16] || found[1] || fallback;
    }
  } catch { /* not a font we can read */ }
  return fallback;
}

/** Register a font file for the labels and remember it in this browser. */
export async function useFontFile(buf: ArrayBuffer, fileName: string, remember = true) {
  const keep = buf.slice(0);
  const face = new FontFace(LABEL_FAMILY, buf, { weight: '1 1000' });
  await face.load();
  for (const f of [...(document.fonts as any)]) if (f.family === LABEL_FAMILY || f.family === `"${LABEL_FAMILY}"`) document.fonts.delete(f);
  document.fonts.add(face);
  labelFont.name = familyName(keep, fileName.replace(/\.[^.]+$/, '')); labelFont.loaded = true; labelFont.file = fileName; labelFont.buf = keep;
  if (remember) { try { await store('label', { name: fileName, buf: keep }); } catch { /* storage unavailable: font works until the tab closes */ } }
}
export async function forgetFont() {
  for (const f of [...(document.fonts as any)]) if (f.family === LABEL_FAMILY || f.family === `"${LABEL_FAMILY}"`) document.fonts.delete(f);
  labelFont.name = ''; labelFont.loaded = false; labelFont.file = ''; labelFont.buf = null;
  try { await store('label', null); } catch { /* ignore */ }
}
/** Restore the remembered font on startup. */
export async function restoreFont() {
  try { const v = await fetchStored('label'); if (v?.buf) await useFontFile(v.buf, v.name, false); return labelFont.loaded; } catch { return false; }
}

/* ---------- drawing ---------- */
/** Draw markers; `hidden` picks the ones a 3D model hides (drawn separately, faded) instead of the visible ones. */
export function drawMarkers(g: CanvasRenderingContext2D, hidden = false) {
  const L = S.L; if (!P.mkOn || !L.markers?.length) return;
  const unit = unitPath2D(), sp = shapePath(), s = P.mkSize, fs = Math.max(1, s * P.mkNumSize);
  g.save();
  g.lineJoin = 'round';
  for (const m of L.markers) {
    if (!!m.h !== hidden) continue;
    const a = (m.rot * Math.PI) / 180;
    g.save();
    g.translate(m.x, m.y); g.rotate(a);
    g.save(); g.scale(s, s);
    if (P.mkFill) { g.fillStyle = P.mkFillColor; g.fill(unit, sp.rule); }
    if (P.mkStroke > 0) { g.lineWidth = P.mkStroke / s; g.strokeStyle = P.mkStrokeColor; g.stroke(unit); }
    g.restore();
    if (P.mkNum) { if (!P.mkRotateNum) g.rotate(-a); g.font = fontCss(fs); g.fillStyle = P.mkNumColor; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(m.num), 0, fs * 0.04); }
    g.restore();
  }
  g.restore();
}

export function markersSVG(f: (v: number) => number, hidden = false, id = 'markers') {
  const L = S.L; if (!P.mkOn || !L.markers?.some((m: any) => !!m.h === hidden)) return '';
  const sp = shapePath(), s = P.mkSize, fs = Math.max(1, s * P.mkNumSize);
  const inner = sp.m ? `<path d="${sp.d}" transform="matrix(${sp.m.map((v) => +v.toFixed(6)).join(' ')})"${sp.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}/>` : `<path d="${sp.d}"/>`;
  const out = [`<g id="${id}">`, `<defs><g id="${id}-shape">${inner}</g></defs>`];
  const fill = P.mkFill ? P.mkFillColor : 'none', stroke = P.mkStroke > 0 ? ` stroke="${P.mkStrokeColor}" stroke-width="${+(P.mkStroke / s).toFixed(4)}" stroke-linejoin="round"` : '';
  for (const m of L.markers) {
    if (!!m.h !== hidden) continue;
    out.push(`<g transform="translate(${f(m.x)} ${f(m.y)}) rotate(${f(m.rot)})">`);
    out.push(`<use href="#${id}-shape" transform="scale(${f(s)})" fill="${fill}"${stroke}/>`);
    if (P.mkNum) out.push(`<text${P.mkRotateNum ? '' : ` transform="rotate(${f(-m.rot)})"`} y="${f(fs * 0.04)}" font-family="${fontFamilySvg()}" font-weight="${P.mkWeight}" font-size="${f(fs)}" fill="${P.mkNumColor}" text-anchor="middle" dominant-baseline="central">${m.num}</text>`);
    out.push('</g>');
  }
  out.push('</g>');
  return out.join('');
}

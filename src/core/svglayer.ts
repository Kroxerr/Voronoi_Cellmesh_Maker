// SVG layers: an imported SVG shown as it is, on top of (or under) the meshes. It has no points and nothing
// on it can be edited in place; it only has a position, a width and an opacity. It is drawn in the viewport,
// PNG and video exports, goes into SVG exports as vector artwork, and is stored in the project file as text.
import { S, Obj, PAINT } from '../state';

/** The SVG of an SVG layer, stored in the project as text. w and h are its own size in px (from viewBox or width/height). */
export interface SvgSrc { name: string; text: string; w: number; h: number }

const num = (v: string | null) => { const n = parseFloat(v || ''); return isFinite(n) && n > 0 ? n : 0; };

/** Check an SVG file and give it an explicit size, so every browser can draw it. Throws with a readable message. */
export function prepareSvg(text: string, fileName: string): SvgSrc {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new Error('This file could not be read as an SVG.');
  // scripts never run in pictures, but keep the stored file clean anyway
  for (const el of Array.from(root.querySelectorAll('script, foreignObject'))) el.remove();
  const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  let w = num(root.getAttribute('width')), h = num(root.getAttribute('height'));
  if (/%/.test(root.getAttribute('width') || '')) w = 0;
  if (/%/.test(root.getAttribute('height') || '')) h = 0;
  const hasVB = vb.length === 4 && vb.every(isFinite) && vb[2] > 0 && vb[3] > 0;
  if (!w && !h && hasVB) { w = vb[2]; h = vb[3]; }
  else if (!w && h && hasVB) w = (h * vb[2]) / vb[3];
  else if (w && !h && hasVB) h = (w * vb[3]) / vb[2];
  if (!w || !h) { w = w || 1000; h = h || 1000; }
  if (!hasVB) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  root.setAttribute('width', String(w)); root.setAttribute('height', String(h));
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const out = new XMLSerializer().serializeToString(root);
  return { name: fileName.replace(/\.svg$/i, ''), text: out, w: Math.round(w * 100) / 100, h: Math.round(h * 100) / 100 };
}

/** Where the layer sits on the canvas: centred on vX, vY and vW wide. `L` is the object's settings (S.P while loaded). */
export function svgRect(o: Obj, L: any) {
  const s = o.svg!, w = L.vW, h = (L.vW * s.h) / s.w;
  return { x: L.vX - w / 2, y: L.vY - h / 2, w, h };
}
/** Fit the layer to the canvas (the whole SVG visible, centred). */
export function fitSvg(s: SvgSrc, L: any) {
  const k = Math.min(S.P.W / s.w, S.P.H / s.h);
  L.vW = Math.round(s.w * k * 100) / 100; L.vX = S.P.W / 2; L.vY = S.P.H / 2;
}

/** Decoded pictures, per object, keyed by the SVG text they were made from. */
const cache = new WeakMap<Obj, { text: string; el: HTMLImageElement; ready: Promise<void>; ok: boolean }>();
const url = (text: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);

/** The layer's picture once it is decoded, or null (it starts decoding and redraws when ready). */
export function svgImage(o: Obj): HTMLImageElement | null {
  if (!o.svg) return null;
  let c = cache.get(o);
  if (!c || c.text !== o.svg.text) {
    const el = new Image();
    const entry = { text: o.svg.text, el, ok: false, ready: Promise.resolve() };
    entry.ready = new Promise<void>((res) => {
      el.onload = () => { entry.ok = true; res(); if (o === S.obj) S.dirty = Math.max(S.dirty, PAINT); else o.dirty = Math.max(o.dirty, PAINT); };
      el.onerror = () => res();
    });
    el.src = url(o.svg.text);
    cache.set(o, entry); c = entry;
  }
  return c.ok ? c.el : null;
}
/** Wait until every SVG layer in the document is decoded (before exporting). */
export async function svgsReady() {
  for (const o of S.objects) if (o.kind === 'svg' && o.svg) { svgImage(o); await cache.get(o)!.ready; }
}

let uid = 0;
/** The layer as vector SVG for the export: the file nested at its place, its ids made unique so several layers can't clash. */
export function svgMarkup(o: Obj, L: any, id: string, f: (v: number) => number) {
  const s = o.svg!, R = svgRect(o, L), pre = `${id}-${(++uid).toString(36)}-`;
  const doc = new DOMParser().parseFromString(s.text, 'image/svg+xml'), root = doc.documentElement;
  const ids = new Set<string>();
  for (const el of Array.from(root.querySelectorAll('[id]'))) { ids.add(el.id); el.id = pre + el.id; }
  const fix = (v: string) => v.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (m, q, k) => (ids.has(k) ? `url(#${pre}${k})` : m));
  for (const el of Array.from(root.querySelectorAll('*'))) {
    for (const a of Array.from(el.attributes)) {
      if ((a.name === 'href' || a.name === 'xlink:href') && a.value.startsWith('#') && ids.has(a.value.slice(1))) el.setAttribute(a.name, '#' + pre + a.value.slice(1));
      else if (a.value.includes('url(')) el.setAttribute(a.name, fix(a.value));
    }
    if (el.nodeName === 'style' && el.textContent) el.textContent = fix(el.textContent).replace(/#([A-Za-z_][\w-]*)/g, (m, k) => (ids.has(k) ? '#' + pre + k : m));
  }
  root.setAttribute('id', id + '-svg');
  root.setAttribute('x', String(f(R.x))); root.setAttribute('y', String(f(R.y)));
  root.setAttribute('width', String(f(R.w))); root.setAttribute('height', String(f(R.h)));
  return new XMLSerializer().serializeToString(root);
}

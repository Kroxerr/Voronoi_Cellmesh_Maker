// Canvas drawing: the artwork (shared by viewport and PNG export) and editor overlays.
import { S, groupById, withObject, is3D, Obj } from './state';
import { drawMarkers, parseSvg } from './markers';
import { objModel } from './engine';
import { makeView, project } from './core/space';
import { AN, pushGuide } from './anim';
import { imageCache, imageRect, maskOverlay } from './core/imagemask';
import { svgImage, svgRect, svgsReady } from './core/svglayer';
import { textBounds } from './text';

const P = S.P;
const TAU = Math.PI * 2;
export const UI = { accent: '#0d99ff', s3: '#ffa629', s4: '#14ae5c', s5: '#9747ff', s6: '#f24822' };

const LV = 9; // highest highlight level (see engine LEVELS)
function drawCircles(g: CanvasRenderingContext2D, groups: Map<string, Path2D>, am: number) {
  if (!P.cOn || !groups.size) return;
  g.save();
  g.globalCompositeOperation = P.cBlend as GlobalCompositeOperation;
  g.globalAlpha = P.cAlpha * am;
  for (const [c, p] of groups) { g.fillStyle = c; g.fill(p); }
  if (P.cRing > 0) { g.globalCompositeOperation = 'source-over'; g.lineWidth = P.cRing; g.strokeStyle = P.lColor; for (const [, p] of groups) g.stroke(p); }
  g.restore();
}
/** Line width for a highlight level (animated signal and flow make lit lines a little bolder). */
export const lineWidthAt = (lv: number) => P.lWidth * (1 + (lv ? P.aGlow * (lv / LV) : 0));
function drawLines(g: CanvasRenderingContext2D, paths: [string, boolean, Path2D, number][], am: number) {
  if (!P.lOn || P.lWidth <= 0 || P.lAlpha <= 0) return;
  g.save();
  g.lineJoin = 'round'; g.lineCap = 'round'; g.globalAlpha = P.lAlpha * am;
  for (const [c, dash, p, lv] of paths) { const w = lineWidthAt(lv); g.lineWidth = w; g.setLineDash(dash ? [w * 4, w * 3] : []); g.strokeStyle = c; g.stroke(p); }
  g.restore();
}
function drawFaces(g: CanvasRenderingContext2D, groups: Map<string, Path2D>, am: number) {
  if (P.fFill === 'none' || !groups.size) return;
  g.save(); g.globalAlpha = P.fAlpha * am;
  for (const [c, p] of groups) { g.fillStyle = c; g.fill(p); }
  g.restore();
}
function drawLayer(g: CanvasRenderingContext2D, L: any, am: number, markers: boolean) {
  drawFaces(g, L.faceGroups, am);
  if (P.cOrder === 'below') { drawCircles(g, L.circleGroups, am); drawLines(g, L.linePaths, am); } else { drawLines(g, L.linePaths, am); drawCircles(g, L.circleGroups, am); }
  if (markers) drawMarkers(g, false);
}
/** The loaded object's artwork. Parts hidden behind a 3D model are drawn first, faded by its culled opacity. */
function drawArt(g: CanvasRenderingContext2D) {
  const L = S.L; if (!L) return;
  if (L.cull && P.cullAlpha > 0) { drawLayer(g, L.cull, P.cullAlpha, false); if (P.mkOn) { g.save(); g.globalAlpha = P.cullAlpha; drawMarkers(g, true); g.restore(); } }
  drawLayer(g, L, 1, true);
  drawBalls(g);
}

/** The icon inside the push ball, parsed once per SVG and fitted into a unit box around the origin. */
let iconCache: { txt: string; path: Path2D | null; rule: CanvasFillRule } | null = null;
function ballIcon() {
  if (!P.aBallSvg) return null;
  if (iconCache?.txt !== P.aBallSvg) {
    const s = parseSvg(P.aBallSvg, P.aBallSvgName || 'icon');
    let path: Path2D | null = null;
    if (s) { const k = 1 / Math.max(s.box.w, s.box.h); path = new Path2D(); path.addPath(new Path2D(s.d), new DOMMatrix([k, 0, 0, k, -(s.box.x + s.box.w / 2) * k, -(s.box.y + s.box.h / 2) * k])); }
    iconCache = { txt: P.aBallSvg, path, rule: s?.rule || 'nonzero' };
  }
  return iconCache.path ? iconCache : null;
}
/** Push animation: the balls themselves, filled or outlined, with an optional recoloured icon inside. Exported. */
function drawBalls(g: CanvasRenderingContext2D) {
  if (!AN.on || P.aMode !== 'push' || !S.AD.ready) return;
  const ic = ballIcon(), shape = P.aBallShow !== 'none';
  if (!shape && !ic) return;
  for (const [bx, by, br] of pushGuide(AN.t).balls) {
    g.save(); g.globalAlpha = P.aBallAlpha;
    if (shape) {
      g.beginPath(); g.arc(bx, by, br, 0, TAU);
      if (P.aBallShow === 'fill') { g.fillStyle = P.aBallColor; g.fill(); }
      else { g.lineWidth = P.aBallLine; g.strokeStyle = P.aBallColor; g.beginPath(); g.arc(bx, by, Math.max(0.1, br - P.aBallLine / 2), 0, TAU); g.stroke(); }
    }
    if (ic) { const s = br * 2 * P.aBallIconSize; g.translate(bx, by); g.scale(s, s); g.fillStyle = P.aBallIconColor; g.fill(ic.path!, ic.rule); }
    g.restore();
  }
}

/** Flat-shaded preview of a 3D object's model (editor viewport only, never exported). */
function drawModel(g: CanvasRenderingContext2D) {
  const m = objModel(), V = makeView(P), n = m.pos.length / 3, sx = new Float64Array(n), sy = new Float64Array(n), vz = new Float64Array(n), o = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) { project(V, m.pos[3 * i], m.pos[3 * i + 1], m.pos[3 * i + 2], o); sx[i] = o[0]; sy[i] = o[1]; vz[i] = o[2]; }
  const I = m.idx, t = I.length / 3, order: number[] = [], depth = new Float64Array(t), R = V.R;
  for (let f = 0; f < t; f++) {
    const a = I[3 * f], b = I[3 * f + 1], c = I[3 * f + 2];
    // screen y points down, so front faces wind clockwise here
    if ((sx[b] - sx[a]) * (sy[c] - sy[a]) - (sy[b] - sy[a]) * (sx[c] - sx[a]) >= 0) continue;
    depth[f] = vz[a] + vz[b] + vz[c]; order.push(f);
  }
  order.sort((p, q) => depth[p] - depth[q]);
  const L = [-0.45, 0.6, 0.66], base = [226, 228, 232];
  g.save(); g.globalAlpha = P.m3Alpha; g.lineJoin = 'round'; g.lineWidth = 0.8 / S.cam.s;
  for (const f of order) {
    const nx = m.fn[3 * f], ny = m.fn[3 * f + 1], nz = m.fn[3 * f + 2];
    const wx = R[0] * nx + R[1] * ny + R[2] * nz, wy = R[3] * nx + R[4] * ny + R[5] * nz, wz = R[6] * nx + R[7] * ny + R[8] * nz;
    const sh = 0.6 + 0.4 * Math.max(0, wx * L[0] + wy * L[1] + wz * L[2]);
    const col = `rgb(${Math.round(base[0] * sh)},${Math.round(base[1] * sh)},${Math.round(base[2] * sh)})`;
    const a = I[3 * f], b = I[3 * f + 1], c = I[3 * f + 2];
    g.beginPath(); g.moveTo(sx[a], sy[a]); g.lineTo(sx[b], sy[b]); g.lineTo(sx[c], sy[c]); g.closePath();
    g.fillStyle = col; g.strokeStyle = col; g.fill(); g.stroke();
  }
  g.restore();
}

/** An image object's picture: in exports when "Include image in export" is on, in the viewport also as a guide.
 *  While it is the object being edited, the mask can show on top as a tint or in black and white. */
function drawImage(g: CanvasRenderingContext2D, o: Obj) {
  const c = imageCache(o); if (!c || !c.el) return;
  const R = imageRect(o, P), vp = S.viewportDraw;
  if (P.iExport || (vp && P.iShow)) { g.save(); g.globalAlpha = P.iAlpha; g.drawImage(c.el, R.x, R.y, R.w, R.h); g.restore(); }
  if (vp && o.id === S.activeId && S.mode === 'design' && P.iMaskShow !== 'off') {
    const m = maskOverlay(o, P); if (m) { g.save(); g.imageSmoothingEnabled = true; g.drawImage(m, R.x, R.y, R.w, R.h); g.restore(); }
  }
}

/** An SVG layer: the imported SVG as it is, at its place and opacity. */
function drawSvg(g: CanvasRenderingContext2D, o: Obj) {
  const el = svgImage(o); if (!el) return;
  const R = svgRect(o, P);
  g.save(); g.globalAlpha = P.vAlpha; g.drawImage(el, R.x, R.y, R.w, R.h); g.restore();
}

/** Background + every visible object (bottom to top), in world space, clipped to the canvas. */
export function renderAll(g: CanvasRenderingContext2D) {
  const out = S.viewportDraw && P.cvOut; // working outside the canvas: nothing is clipped in the editor
  if (!P.transparent) { g.fillStyle = P.bg; g.fillRect(0, 0, P.W, P.H); }
  g.save(); if (!out) { g.beginPath(); g.rect(0, 0, P.W, P.H); g.clip(); }
  for (const o of S.objects) {
    if (!o.visible) continue;
    withObject(o, () => {
      if (S.viewportDraw && o.kind === '3d' && P.m3Show) drawModel(g);
      if (o.kind === 'img') drawImage(g, o);
      if (o.kind === 'svg') { drawSvg(g, o); return; }
      drawArt(g);
    });
  }
  g.restore();
}

export const s2w = (x: number, y: number) => [(x - S.cam.x) / S.cam.s, (y - S.cam.y) / S.cam.s];
export const w2s = (x: number, y: number) => [x * S.cam.s + S.cam.x, y * S.cam.s + S.cam.y];

let layerCv: HTMLCanvasElement | null = null;
/** A reusable offscreen canvas the size of the viewport. */
const layer = (w: number, h: number) => { if (!layerCv) layerCv = document.createElement('canvas'); if (layerCv.width !== w || layerCv.height !== h) { layerCv.width = w; layerCv.height = h; } return layerCv; };
/** Draw the whole viewport: pasteboard, canvas, artwork, overlays and cursor. */
export function paintViewport(ctx: CanvasRenderingContext2D) {
  const { w: vw, h: vh, dpr } = S.view, cam = S.cam;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, vw, vh);
  ctx.setTransform(cam.s * dpr, 0, 0, cam.s * dpr, cam.x * dpr, cam.y * dpr);
  const out = P.cvOut;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.08)'; ctx.shadowBlur = 12 * dpr; ctx.shadowOffsetY = dpr;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, P.W, P.H);
  ctx.restore();
  if (P.transparent) { const c = 24; ctx.fillStyle = '#f0f0f0'; for (let y = 0; y < P.H; y += c) for (let x = ((y / c) & 1) * c; x < P.W; x += 2 * c) ctx.fillRect(x, y, Math.min(c, P.W - x), Math.min(c, P.H - y)); }
  S.viewportDraw = true;
  const fade = out ? (P.cvShow ? P.cvAlpha : 0) : 1;
  if (fade >= 1) renderAll(ctx);
  else {
    // working outside the canvas: the artwork beyond the edge is faded (or hidden), inside stays as it is
    const L = layer(ctx.canvas.width, ctx.canvas.height), lg = L.getContext('2d')!;
    lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, L.width, L.height);
    lg.setTransform(ctx.getTransform()); renderAll(lg);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    const [x0, y0] = w2s(0, 0), [x1, y1] = w2s(P.W, P.H);
    ctx.save(); ctx.beginPath(); ctx.rect(x0 * dpr, y0 * dpr, (x1 - x0) * dpr, (y1 - y0) * dpr); ctx.clip(); ctx.drawImage(L, 0, 0); ctx.restore();
    if (fade > 0) { ctx.beginPath(); ctx.rect(0, 0, L.width, L.height); ctx.rect(x0 * dpr, y0 * dpr, (x1 - x0) * dpr, (y1 - y0) * dpr); ctx.clip('evenodd'); ctx.globalAlpha = fade; ctx.drawImage(L, 0, 0); }
    ctx.restore();
  }
  S.viewportDraw = false;
  overlay(ctx);
  if (S.mode === 'design') textOverlay(ctx);
  if (out) { ctx.save(); ctx.lineWidth = 1.5 / cam.s; ctx.setLineDash([6 / cam.s, 4 / cam.s]); ctx.strokeStyle = UI.accent; ctx.strokeRect(0, 0, P.W, P.H); ctx.restore(); }
  else { ctx.lineWidth = 1 / cam.s; ctx.strokeStyle = 'rgba(0,0,0,.1)'; ctx.strokeRect(0, 0, P.W, P.H); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const drag = S.drag;
  if (drag && drag.kind === 'marquee') {
    const a = w2s(drag.x0, drag.y0), b = w2s(drag.x1, drag.y1);
    ctx.fillStyle = 'rgba(13,153,255,.08)'; ctx.strokeStyle = UI.accent; ctx.lineWidth = 1;
    ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); ctx.strokeRect(a[0] + 0.5, a[1] + 0.5, b[0] - a[0], b[1] - a[1]);
  }
  if (['brush', 'erase', 'push', 'mark', 'ball'].includes(S.tool) && S.hover) {
    const size = S.tool === 'brush' ? (P.bMode === 'line' ? Math.max(P.bSize * P.bVar, 8) : P.bSize) : S.tool === 'erase' ? P.eraseSize : S.tool === 'push' ? P.pushSize : P.markSize;
    const [sx, sy] = w2s(S.hover[0], S.hover[1]), r = (size / 2) * cam.s;
    const col = S.tool === 'brush' ? groupById(S.activeGroup)?.color || UI.accent : S.tool === 'erase' ? UI.s6 : S.tool === 'mark' ? UI.s5 : S.tool === 'ball' ? UI.s4 : UI.accent;
    ctx.beginPath(); ctx.arc(sx, sy, Math.max(r, 3), 0, TAU);
    ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.beginPath(); ctx.arc(sx, sy, 1.5, 0, TAU); ctx.fillStyle = col; ctx.fill();
  }
}

/** Text objects: their boxes while the Text tool is on (the active one solid). */
function textOverlay(g: CanvasRenderingContext2D) {
  const k = 1 / S.cam.s, on = S.tool === 'text';
  if (!on) return;
  for (const o of S.objects) {
    if (o.kind !== 'text' || !o.visible) continue;
    const act = o === S.obj;
    const b = textBounds(o), pad = 6 * k;
    g.save(); g.lineWidth = (act && on ? 1.5 : 1) * k; g.strokeStyle = act ? UI.accent : 'rgba(13,153,255,.5)';
    if (!(act && on)) g.setLineDash([4 * k, 4 * k]);
    g.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    g.restore();
  }
}

function overlay(g: CanvasRenderingContext2D) {
  const k = 1 / S.cam.s;
  if (S.mode === 'animate') {
    const G = S.G; if (!G) return;
    const { X, Y } = G.graph;
    // Push: the balls' path and where they are now (editor only)
    const dr = S.drag;
    if (P.aMode === 'push' && S.AD.ready) {
      const gd = pushGuide(AN.t); g.save(); g.lineWidth = 1.5 * k; g.strokeStyle = 'rgba(13,153,255,.55)'; g.setLineDash([6 * k, 5 * k]);
      g.beginPath(); gd.pts.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.stroke();
      g.setLineDash([]); g.strokeStyle = UI.accent; g.fillStyle = 'rgba(13,153,255,.06)';
      if (P.aBallShow === 'none') for (const [bx, by, br] of gd.balls) { g.beginPath(); g.arc(bx, by, br, 0, TAU); g.fill(); g.stroke(); } // the guide ring, unless the real ball shows
      g.restore();
    }
    if (dr && dr.kind === 'path') { g.save(); g.lineWidth = 2 * k; g.strokeStyle = UI.accent; g.beginPath(); dr.pts.forEach((q: number[], i: number) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.stroke(); g.restore(); }
    if (S.tool === 'pin') { g.fillStyle = 'rgba(13,153,255,.55)'; for (let i = 0; i < X.length; i++) { g.beginPath(); g.arc(X[i], Y[i], 2.2 * k, 0, TAU); g.fill(); } }
    G.pts.forEach((p: any, i: number) => {
      if (!p.pin) return;
      g.beginPath(); g.arc(X[i], Y[i], 6 * k, 0, TAU); g.fillStyle = '#ffffff'; g.fill(); g.lineWidth = 2 * k; g.strokeStyle = UI.accent; g.stroke();
      g.beginPath(); g.arc(X[i], Y[i], 2.2 * k, 0, TAU); g.fillStyle = UI.accent; g.fill();
    });
    return;
  }
  if (is3D()) {
    // 3D: show the joints the model doesn't hide
    if (!P.showHandles) return;
    const G = S.G, v = G?.view; if (!G || !v) return;
    g.lineWidth = 1.25 * k; g.fillStyle = '#ffffff'; g.strokeStyle = UI.accent;
    for (let i = 0; i < G.graph.X.length; i++) { if (!v.vis[i]) continue; g.beginPath(); g.arc(G.graph.X[i], G.graph.Y[i], 3 * k, 0, TAU); g.fill(); g.stroke(); }
    return;
  }
  if (P.showHandles || S.sel.size || S.tool === 'select') {
    g.lineWidth = 1.25 * k;
    for (const p of S.points) {
      const s = S.sel.has(p.id); if (!s && !P.showHandles && S.tool !== 'select') continue;
      g.beginPath(); g.arc(p.x, p.y, (s ? 4.5 : 3) * k, 0, TAU);
      g.fillStyle = s ? UI.accent : '#ffffff'; g.strokeStyle = s ? '#ffffff' : UI.accent;
      g.fill(); g.stroke();
    }
  }
}

/** Render the finished artwork to a PNG blob at the export scale. */
export async function renderPNG(scale: number): Promise<Blob> {
  await svgsReady();
  return new Promise((res) => {
    const c = document.createElement('canvas'); c.width = Math.round(P.W * scale); c.height = Math.round(P.H * scale);
    const g = c.getContext('2d')!; g.setTransform(scale, 0, 0, scale, 0, 0);
    renderAll(g);
    c.toBlob((b) => res(b!), 'image/png');
  });
}

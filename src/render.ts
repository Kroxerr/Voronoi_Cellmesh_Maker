// Canvas drawing: the artwork (shared by viewport and PNG export) and editor overlays.
import { S, groupById } from './state';
import { drawMarkers } from './markers';

const P = S.P;
const TAU = Math.PI * 2;
export const UI = { accent: '#0d99ff', s3: '#ffa629', s4: '#14ae5c', s5: '#9747ff', s6: '#f24822' };

function drawCircles(g: CanvasRenderingContext2D) {
  const L = S.L; if (!P.cOn || !L.circleGroups.size) return;
  g.save();
  g.globalCompositeOperation = P.cBlend as GlobalCompositeOperation;
  g.globalAlpha = P.cAlpha;
  for (const [c, p] of L.circleGroups) { g.fillStyle = c; g.fill(p); }
  if (P.cRing > 0) { g.globalCompositeOperation = 'source-over'; g.lineWidth = P.cRing; g.strokeStyle = P.lColor; for (const [, p] of L.circleGroups) g.stroke(p); }
  g.restore();
}
function drawLines(g: CanvasRenderingContext2D) {
  const L = S.L; if (!P.lOn || P.lWidth <= 0 || P.lAlpha <= 0) return;
  g.save();
  g.lineJoin = 'round'; g.lineCap = 'round'; g.lineWidth = P.lWidth; g.globalAlpha = P.lAlpha;
  for (const [c, dash, p] of L.linePaths) { g.setLineDash(dash ? [P.lWidth * 4, P.lWidth * 3] : []); g.strokeStyle = c; g.stroke(p); }
  g.restore();
}
function drawArt(g: CanvasRenderingContext2D) {
  const L = S.L;
  if (P.fFill !== 'none' && L.faceGroups.size) {
    g.save(); g.globalAlpha = P.fAlpha;
    for (const [c, p] of L.faceGroups) { g.fillStyle = c; g.fill(p); }
    g.restore();
  }
  if (P.cOrder === 'below') { drawCircles(g); drawLines(g); } else { drawLines(g); drawCircles(g); }
  drawMarkers(g);
}

/** Background + artwork, in world space, clipped to the canvas. */
export function renderAll(g: CanvasRenderingContext2D) {
  if (!P.transparent) { g.fillStyle = P.bg; g.fillRect(0, 0, P.W, P.H); }
  g.save(); g.beginPath(); g.rect(0, 0, P.W, P.H); g.clip();
  // blend modes act on what's below, so composite the art in its own layer over the background
  drawArt(g);
  g.restore();
}

export const s2w = (x: number, y: number) => [(x - S.cam.x) / S.cam.s, (y - S.cam.y) / S.cam.s];
export const w2s = (x: number, y: number) => [x * S.cam.s + S.cam.x, y * S.cam.s + S.cam.y];

/** Draw the whole viewport: pasteboard, canvas, artwork, overlays and cursor. */
export function paintViewport(ctx: CanvasRenderingContext2D) {
  const { w: vw, h: vh, dpr } = S.view, cam = S.cam;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, vw, vh);
  ctx.setTransform(cam.s * dpr, 0, 0, cam.s * dpr, cam.x * dpr, cam.y * dpr);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.08)'; ctx.shadowBlur = 12 * dpr; ctx.shadowOffsetY = dpr;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, P.W, P.H);
  ctx.restore();
  if (P.transparent) { const c = 24; ctx.fillStyle = '#f0f0f0'; for (let y = 0; y < P.H; y += c) for (let x = ((y / c) & 1) * c; x < P.W; x += 2 * c) ctx.fillRect(x, y, Math.min(c, P.W - x), Math.min(c, P.H - y)); }
  renderAll(ctx);
  overlay(ctx);
  ctx.lineWidth = 1 / cam.s; ctx.strokeStyle = 'rgba(0,0,0,.1)'; ctx.strokeRect(0, 0, P.W, P.H);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const drag = S.drag;
  if (drag && drag.kind === 'marquee') {
    const a = w2s(drag.x0, drag.y0), b = w2s(drag.x1, drag.y1);
    ctx.fillStyle = 'rgba(13,153,255,.08)'; ctx.strokeStyle = UI.accent; ctx.lineWidth = 1;
    ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); ctx.strokeRect(a[0] + 0.5, a[1] + 0.5, b[0] - a[0], b[1] - a[1]);
  }
  if (['brush', 'erase', 'push', 'mark'].includes(S.tool) && S.hover) {
    const size = S.tool === 'brush' ? (P.bMode === 'line' ? Math.max(P.bSize * P.bVar, 8) : P.bSize) : S.tool === 'erase' ? P.eraseSize : S.tool === 'push' ? P.pushSize : P.markSize;
    const [sx, sy] = w2s(S.hover[0], S.hover[1]), r = (size / 2) * cam.s;
    const col = S.tool === 'brush' ? groupById(S.activeGroup)?.color || UI.accent : S.tool === 'erase' ? UI.s6 : S.tool === 'mark' ? UI.s5 : UI.accent;
    ctx.beginPath(); ctx.arc(sx, sy, Math.max(r, 3), 0, TAU);
    ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.beginPath(); ctx.arc(sx, sy, 1.5, 0, TAU); ctx.fillStyle = col; ctx.fill();
  }
}

function overlay(g: CanvasRenderingContext2D) {
  const k = 1 / S.cam.s;
  if (S.mode === 'animate') {
    const G = S.G; if (!G) return;
    const { X, Y } = G.graph;
    if (S.tool === 'pin') { g.fillStyle = 'rgba(13,153,255,.55)'; for (let i = 0; i < X.length; i++) { g.beginPath(); g.arc(X[i], Y[i], 2.2 * k, 0, TAU); g.fill(); } }
    G.pts.forEach((p: any, i: number) => {
      if (!p.pin) return;
      g.beginPath(); g.arc(X[i], Y[i], 6 * k, 0, TAU); g.fillStyle = '#ffffff'; g.fill(); g.lineWidth = 2 * k; g.strokeStyle = UI.accent; g.stroke();
      g.beginPath(); g.arc(X[i], Y[i], 2.2 * k, 0, TAU); g.fillStyle = UI.accent; g.fill();
    });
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
export function renderPNG(scale: number): Promise<Blob> {
  return new Promise((res) => {
    const c = document.createElement('canvas'); c.width = Math.round(P.W * scale); c.height = Math.round(P.H * scale);
    const g = c.getContext('2d')!; g.setTransform(scale, 0, 0, scale, 0, 0);
    renderAll(g);
    c.toBlob((b) => res(b!), 'image/png');
  });
}

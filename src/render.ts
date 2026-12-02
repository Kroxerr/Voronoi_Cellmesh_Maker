// Canvas drawing: the artwork itself (shared by viewport and PNG export) and editor overlays.
import { S } from './state';
import { hexA } from './color';

const P = S.P;
const TAU = Math.PI * 2;
export const UI = { accent: '#0d99ff', s3: '#ffa629', s4: '#14ae5c', s5: '#9747ff', s6: '#f24822', board: '#ffffff' };

function drawArt(g: CanvasRenderingContext2D, k: number) {
  const L = S.L;
  if (P.pixel) { g.imageSmoothingEnabled = false; g.drawImage(L.pixCanvas, 0, 0, L.cols * L.ps, L.rows * L.ps); g.imageSmoothingEnabled = true; return; }
  if (L.gapPath) { g.fillStyle = P.gapColor; g.fill(L.gapPath); }
  if (P.fill !== 'none') {
    g.globalAlpha = P.fillA;
    const seam = !L.styled && P.fillA >= 1; // hide anti-aliasing hairlines between touching fills
    for (const [c, p] of L.groups) { g.fillStyle = c; g.fill(p); if (seam) { g.strokeStyle = c; g.lineWidth = 0.9 / k; g.stroke(p); } }
    g.globalAlpha = 1;
  }
  if (P.strokeW > 0 && P.strokeA > 0) {
    g.lineJoin = 'round'; g.lineCap = 'round'; g.lineWidth = P.strokeW; g.globalAlpha = P.strokeA;
    for (const [h, p] of L.linePaths) { g.strokeStyle = h || P.stroke; g.stroke(p); }
    g.globalAlpha = 1;
  }
  if (L.dotPaths.length) { g.globalAlpha = P.strokeA; for (const [h, p] of L.dotPaths) { g.fillStyle = h || P.stroke; g.fill(p); } g.globalAlpha = 1; }
}

/**
 * Background + masked artwork + shape outline, in world space.
 * `tmp` is a scratch canvas the same pixel size as g's canvas, used for mask compositing; `tf` is g's world transform.
 */
export function renderAll(g: CanvasRenderingContext2D, k: number, tmp: HTMLCanvasElement, tctx: CanvasRenderingContext2D, tf: number[]) {
  const M = S.M;
  if (!P.transparent) { g.fillStyle = P.bg; g.fillRect(0, 0, P.W, P.H); }
  g.save(); g.beginPath(); g.rect(0, 0, P.W, P.H); g.clip();
  if (M.active && P.mMode === 'clip' && !P.pixel) {
    tctx.setTransform(1, 0, 0, 1, 0, 0); tctx.clearRect(0, 0, tmp.width, tmp.height); tctx.setTransform(tf[0], tf[1], tf[2], tf[3], tf[4], tf[5]);
    drawArt(tctx, k);
    tctx.globalCompositeOperation = M.invert ? 'destination-out' : 'destination-in'; tctx.fillStyle = '#000'; M.paint(tctx); tctx.globalCompositeOperation = 'source-over';
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(tmp, 0, 0); g.restore();
  } else drawArt(g, k);
  if (M.active && P.mOutline && M.strokeOutline && P.strokeW > 0) { g.lineWidth = P.strokeW * 1.5; g.lineJoin = 'round'; g.strokeStyle = hexA(P.stroke, P.strokeA); M.strokeOutline(g); }
  g.restore();
}

export const s2w = (x: number, y: number) => [(x - S.cam.x) / S.cam.s, (y - S.cam.y) / S.cam.s];
export const w2s = (x: number, y: number) => [x * S.cam.s + S.cam.x, y * S.cam.s + S.cam.y];

/** Draw the whole viewport: pasteboard, artboard, artwork, overlays and cursor UI. */
export function paintViewport(ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement, lctx: CanvasRenderingContext2D) {
  const { w: vw, h: vh, dpr } = S.view, cam = S.cam;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, vw, vh);
  const tf = [cam.s * dpr, 0, 0, cam.s * dpr, cam.x * dpr, cam.y * dpr];
  ctx.setTransform(tf[0], tf[1], tf[2], tf[3], tf[4], tf[5]);
  // artboard with a soft shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.08)'; ctx.shadowBlur = 12 * dpr; ctx.shadowOffsetY = 1 * dpr;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, P.W, P.H);
  ctx.restore();
  if (P.transparent) { const c = 16 / Math.max(cam.s, 0.05) > 64 ? 64 : 16; ctx.fillStyle = '#f0f0f0'; for (let y = 0; y < P.H; y += c) for (let x = ((y / c) & 1) * c; x < P.W; x += 2 * c) ctx.fillRect(x, y, Math.min(c, P.W - x), Math.min(c, P.H - y)); }
  renderAll(ctx, cam.s * dpr, layer, lctx, tf);
  overlay(ctx);
  // artboard border (hairline)
  ctx.lineWidth = 1 / cam.s; ctx.strokeStyle = 'rgba(0,0,0,.1)'; ctx.strokeRect(0, 0, P.W, P.H);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const drag = S.drag;
  if (drag && drag.kind === 'marquee') {
    const a = w2s(drag.x0, drag.y0), b = w2s(drag.x1, drag.y1);
    ctx.fillStyle = 'rgba(13,153,255,.08)'; ctx.strokeStyle = UI.accent; ctx.lineWidth = 1;
    ctx.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); ctx.strokeRect(a[0] + 0.5, a[1] + 0.5, b[0] - a[0], b[1] - a[1]);
  }
  if (['brush', 'erase', 'tear'].includes(S.tool) && S.hover) {
    const [sx, sy] = w2s(S.hover[0], S.hover[1]), r = S.tool === 'tear' ? Math.max(P.tearR * cam.s, 4) : P.brushR * cam.s;
    ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU);
    ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.strokeStyle = S.tool === 'tear' ? UI.s6 : UI.accent; ctx.lineWidth = 1.25; ctx.stroke();
  }
}

function overlay(g: CanvasRenderingContext2D) {
  const G = S.G, k = 1 / S.cam.s;
  if (G) {
    const { X, Y, faces } = G.mesh;
    g.save(); g.beginPath(); g.rect(0, 0, P.W, P.H); g.clip();
    if (P.tint) {
      const cs = [UI.s3, UI.s4, UI.s5, UI.s6]; g.globalAlpha = 0.35;
      for (const f of G.kept) { const F = faces[f]; g.fillStyle = cs[Math.min(F.length, 6) - 3]; g.beginPath(); g.moveTo(X[F[0]], Y[F[0]]); for (let j = 1; j < F.length; j++) g.lineTo(X[F[j]], Y[F[j]]); g.closePath(); g.fill(); }
      g.globalAlpha = 1;
    }
    if (P.poles) for (let i = 0; i < X.length; i++) { const v = G.val[i]; if (!v || v === 4 || G.mesh.flags[i]) continue; g.fillStyle = v === 3 ? UI.s3 : v >= 5 ? UI.s6 : UI.s5; g.beginPath(); g.arc(X[i], Y[i], 3.2 * k, 0, TAU); g.fill(); }
    if (P.showSites) { g.fillStyle = UI.s5; const { px, py } = G.sites; for (let i = 0; i < px.length; i++) { g.beginPath(); g.arc(px[i], py[i], 2 * k, 0, TAU); g.fill(); } }
    g.restore();
  }
  if (P.showHandles || S.sel.size) {
    g.lineWidth = 1.25 * k;
    for (const p of S.points) {
      const s = S.sel.has(p.id); if (!s && !P.showHandles) continue;
      g.beginPath(); g.arc(p.x, p.y, (s ? 4.5 : 3.2) * k, 0, TAU);
      g.fillStyle = s ? UI.accent : '#ffffff'; g.strokeStyle = s ? '#ffffff' : UI.accent;
      g.fill(); g.stroke();
    }
  }
  const pen = S.penPts;
  if (pen && pen.length) {
    g.lineWidth = 1.5 * k; g.strokeStyle = UI.accent; g.setLineDash([6 * k, 4 * k]);
    g.beginPath(); g.moveTo(pen[0][0], pen[0][1]); for (const [x, y] of pen) g.lineTo(x, y); if (S.hover) g.lineTo(S.hover[0], S.hover[1]); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#fff'; g.strokeStyle = UI.accent; g.beginPath(); g.arc(pen[0][0], pen[0][1], 5 * k, 0, TAU); g.fill(); g.stroke();
  }
}

/** Render the finished artwork to a PNG blob at the export scale. */
export function renderPNG(scale: number): Promise<Blob> {
  return new Promise((res) => {
    const c = document.createElement('canvas'); c.width = Math.round(P.W * scale); c.height = Math.round(P.H * scale);
    const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
    const g = c.getContext('2d')!, tf = [scale, 0, 0, scale, 0, 0]; g.setTransform(scale, 0, 0, scale, 0, 0);
    renderAll(g, scale, t, t.getContext('2d')!, tf);
    c.toBlob((b) => res(b!), 'image/png');
  });
}

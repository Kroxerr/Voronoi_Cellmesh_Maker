// Compute pipeline: BUILD (painted points → local mesh) → LOOK (colours, sizes, paths).
import { buildGraph } from './core/graph';
import { S, BUILD, LOOK, groupById } from './state';
import { gradLUT, hexRGB, rgbHex, q4, clamp } from './color';
import { offsetPoly, cellOps, opsToPath } from './geom';
import { packRadii } from './core/pack';
import { AN, freeze, poseAt } from './anim';

const P = S.P;
const TAU = Math.PI * 2;

/* ================= BUILD ================= */
function computeBuild() {
  const vis = new Set(S.groups.filter((g) => g.visible).map((g) => g.id));
  const pts = S.points.filter((p) => vis.has(p.g));
  const n = pts.length, px = new Float64Array(n), py = new Float64Array(n), grp = new Int32Array(n);
  pts.forEach((p, i) => { px[i] = p.x; py[i] = p.y; grp[i] = p.g; });
  const graph = buildGraph(px, py, grp, {
    reach: P.reach, maxEdge: P.maxEdge, sliver: P.sliver, crossGroups: P.crossGroups, loose: P.loose,
    bridges: P.bridges, bridgeReach: P.bridgeReach, quadAmt: P.quadAmt, pentAmt: P.pentAmt, mergeChaos: P.mergeChaos, seed: P.seed, relax: P.relax,
  });
  S.G = { pts, graph };
  Object.assign(S.stats, { points: S.points.length, faces: graph.faces.length, counts: graph.counts, edges: graph.edges.length / 2, islands: graph.islands });
}

/* ================= LOOK ================= */
const hash01 = (v: number) => { let h = Math.imul((v | 0) ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
const groupRGB = (gid: number) => hexRGB(groupById(gid)?.color || '#888888');
const hexOf = (c: number[]) => rgbHex(q4(c[0]), q4(c[1]), q4(c[2]));

/** 0–1 value per point for the gradient colour modes. */
function pointValues() {
  const { pts, graph } = S.G, n = pts.length, t = new Float64Array(n), { X, Y } = graph;
  const src = P.gradSrc;
  if (src === 'x') for (let i = 0; i < n; i++) t[i] = X[i] / P.W;
  else if (src === 'y') for (let i = 0; i < n; i++) t[i] = Y[i] / P.H;
  else if (src === 'radial') { const md = Math.hypot(P.W, P.H) / 2; for (let i = 0; i < n; i++) t[i] = Math.hypot(X[i] - P.W / 2, Y[i] - P.H / 2) / md; }
  else if (src === 'random') for (let i = 0; i < n; i++) t[i] = pts[i].r;
  else if (src === 'degree') { let m = 1; for (let i = 0; i < n; i++) m = Math.max(m, graph.deg[i]); for (let i = 0; i < n; i++) t[i] = graph.deg[i] / m; }
  else if (src === 'spacing') { const s = Array.from(graph.nn as Float64Array).sort((a, b) => a - b), lo = s[Math.floor(n * 0.05)] || 0, hi = s[Math.floor(n * 0.95)] || 1; for (let i = 0; i < n; i++) t[i] = (graph.nn[i] - lo) / Math.max(1e-6, hi - lo); }
  for (let i = 0; i < n; i++) t[i] = clamp(t[i], 0, 1);
  return t;
}

function computeLook() {
  const { pts, graph } = S.G, n = pts.length, { X, Y, faces, edges, edgeKind, nn, deg } = graph;
  const lut = gradLUT(P.grad, P.steps);
  const needT = P.cColorMode === 'gradient' || P.lColorMode === 'gradient' || P.fFill === 'gradient';
  const t = needT ? pointValues() : null;
  const lutRGB = (v: number) => { const k = Math.round(clamp(v, 0, 1) * 255); return [lut.rgb[k * 3], lut.rgb[k * 3 + 1], lut.rgb[k * 3 + 2]]; };
  const colorFor = (mode: string, solid: string, i: number) => (mode === 'group' ? groupRGB(pts[i].g) : mode === 'gradient' ? lutRGB(t![i]) : hexRGB(solid));

  /* circles */
  const circles: { x: number; y: number; r: number; c: string; i: number }[] = [];
  if (P.cOn && n) {
    let avgDeg = 0; for (let i = 0; i < n; i++) avgDeg += deg[i]; avgDeg = avgDeg / n || 1;
    // isolated points have a far nearest neighbour; cap so they don't get giant circles
    const sortedNN = Array.from(nn as Float64Array).filter((v) => v > 0).sort((x, y) => x - y), cap = (sortedNN[sortedNN.length >> 1] || P.cSize * 2) * 2;
    let packed: Float64Array | null = null;
    if (P.cSizeMode === 'pack' && !AN.on) {
      const rate = new Float64Array(n);
      for (let i = 0; i < n; i++) rate[i] = Math.max(0.15, 1 + P.cGrowVar * (pts[i].r * 2 - 1));
      packed = packRadii(X, Y, graph.del, P.cGap, rate, P.cMaxR > 0 ? P.cMaxR : Infinity);
      if (n === 1) packed[0] = P.cMaxR || P.cSize;
    }
    for (let i = 0; i < n; i++) {
      // animating: sizes stay as designed (plus pulse)
      if (AN.on && AN.rad.length === n) { if (AN.rad[i] > 0.05) circles.push({ x: X[i], y: Y[i], r: AN.rad[i], c: hexOf(colorFor(P.cColorMode, P.cColor, i)), i }); continue; }
      if (packed) { if (packed[i] > 0.05) circles.push({ x: X[i], y: Y[i], r: packed[i], c: hexOf(colorFor(P.cColorMode, P.cColor, i)), i }); continue; }
      let r = P.cSizeMode === 'fit' ? Math.min(nn[i] || cap, cap) * 0.5 * P.cFit : P.cSizeMode === 'degree' ? P.cSize * Math.sqrt(Math.max(deg[i], 0.5) / avgDeg) : P.cSize;
      r *= 1 + P.cVar * (pts[i].r * 2 - 1);
      if (r <= 0.05) continue;
      circles.push({ x: X[i], y: Y[i], r, c: hexOf(colorFor(P.cColorMode, P.cColor, i)), i });
    }
  }
  const circleGroups = new Map<string, Path2D>();
  for (const c of circles) { let p = circleGroups.get(c.c); if (!p) circleGroups.set(c.c, (p = new Path2D())); p.moveTo(c.x + c.r, c.y); p.arc(c.x, c.y, c.r, 0, TAU); }

  /* faces */
  const styled = P.round > 0 || P.inset > 0;
  const faceItems: { ops: number[]; c: string }[] = [];
  const faceOutline: number[][] = []; // ops for outlines of styled faces
  if (P.fFill !== 'none' || (styled && P.lOn)) {
    for (const F of faces) {
      const q = new Float64Array(F.length * 2); F.forEach((v, k) => { q[2 * k] = X[v]; q[2 * k + 1] = Y[v]; });
      const r = P.inset > 0 ? offsetPoly(q, P.inset / 2) : q;
      if (!r) continue;
      const ops = cellOps(r, P.round, P.roundMax);
      if (styled) faceOutline.push(ops);
      if (P.fFill === 'none') continue;
      let col: number[];
      if (P.fFill === 'group') { const votes = new Map<number, number>(); for (const v of F) votes.set(pts[v].g, (votes.get(pts[v].g) || 0) + 1); let best = pts[F[0]].g, bc = 0; for (const [g, c] of votes) if (c > bc) { bc = c; best = g; } col = groupRGB(best); }
      else if (P.fFill === 'gradient') { let s = 0; for (const v of F) s += t![v]; col = lutRGB(s / F.length); }
      else col = hexRGB(P.fColor);
      faceItems.push({ ops, c: hexOf(col) });
    }
  }
  const faceGroups = new Map<string, Path2D>();
  for (const f of faceItems) { let p = faceGroups.get(f.c); if (!p) faceGroups.set(f.c, (p = new Path2D())); opsToPath(f.ops, p); }

  /* lines: [colourKey, dashed] → path; styled faces draw their own rounded outline, loose edges and bridges stay straight */
  const lineItems = new Map<string, any[]>();
  const addLine = (key: string, it: any) => (lineItems.get(key) || lineItems.set(key, []).get(key)!).push(it);
  const edgeColor = (u: number, v: number) => {
    if (P.lColorMode === 'solid') return P.lColor;
    const a = colorFor(P.lColorMode, P.lColor, u), b = colorFor(P.lColorMode, P.lColor, v);
    return hexOf([(a[0] + b[0]) >> 1, (a[1] + b[1]) >> 1, (a[2] + b[2]) >> 1]);
  };
  if (P.lOn) {
    if (styled) faceOutline.forEach((ops) => addLine(P.lColor + '|0', ['o', ops]));
    for (let k = 0; k < edges.length; k += 2) {
      const kind = edgeKind[k / 2];
      if (styled && kind === 0) continue;
      const u = edges[k], v = edges[k + 1];
      addLine(edgeColor(u, v) + '|' + (kind === 2 && P.lBridgeDash ? 1 : 0), ['s', X[u], Y[u], X[v], Y[v]]);
    }
  }
  const linePaths: [string, boolean, Path2D][] = [];
  for (const [key, items] of lineItems) {
    const [c, dash] = key.split('|'), p = new Path2D();
    for (const it of items) { if (it[0] === 'o') opsToPath(it[1], p); else { p.moveTo(it[1], it[2]); p.lineTo(it[3], it[4]); } }
    linePaths.push([c, dash === '1', p]);
  }
  /* markers: painted ones, a seeded random share, or both; numbered by vertex order */
  const markers: { x: number; y: number; rot: number; num: number }[] = [];
  if (P.mkOn && n) {
    const order = new Map<number, number>(); S.points.forEach((p, i) => order.set(p.id, i + 1));
    for (let i = 0; i < n; i++) {
      const p = pts[i], rnd = hash01(p.id * 2654435761 + P.seed * 97);
      const on = (P.mkPlace !== 'random' && p.m) || (P.mkPlace !== 'painted' && rnd < P.mkDensity);
      if (!on) continue;
      markers.push({ x: X[i], y: Y[i], rot: (hash01(p.id * 40503 + 7) * 2 - 1) * P.mkRot, num: order.get(p.id) || i + 1 });
    }
  }
  S.L = { circles, circleGroups, faceItems, faceGroups, lineItems, linePaths, styled, markers };
}

/** Run whatever the dirty level requires. Returns the level that ran (0 = nothing). */
/** Recompute the look only (used for animation frames and export). */
export const computeLookNow = () => computeLook();

export function compute() {
  const d = S.dirty; if (!d) return 0;
  S.dirty = 0;
  const t0 = performance.now();
  if (d >= BUILD || !S.G) {
    computeBuild();
    // animating and the mesh was rebuilt (undo of a pin, say): take the rest pose again
    if (AN.on) { AN.on = false; computeLook(); freeze(); AN.on = true; }
  }
  if (AN.on) poseAt(AN.t);
  if (d >= LOOK || !S.L || AN.on) computeLook();
  if (d >= LOOK) S.stats.ms = performance.now() - t0;
  return d;
}

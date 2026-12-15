// Compute pipeline for the loaded object: BUILD (painted points → mesh) → VIEW (3D only: project onto the
// canvas and work out what the model hides) → LOOK (colours, sizes, paths). Hidden (culled) parts of
// 3D objects are kept apart in L.cull so they can be drawn faded and exported as their own group.
import { buildGraph, buildGraph3 } from './core/graph';
import { S, BUILD, LOOK, groupById, is3D, Obj, withObject } from './state';
import { gradLUT, hexRGB, rgbHex, q4, clamp } from './color';
import { offsetPoly, cellOps, opsToPath } from './geom';
import { packRadii } from './core/pack';
import { Delaunay } from 'd3-delaunay';
import { getModel, project, depthBuffer, visibleAt, raycast, closestPoint, Model } from './core/space';
import { AN, freeze, poseAt, spinDeg, viewNow } from './anim';
import { imageSampler } from './core/imagemask';
import { textEdgeFilter } from './text';

const P = S.P;
const TAU = Math.PI * 2;

/** The model of a 3D object (cached on the object). */
export function objModel(o: Obj = S.obj): Model {
  const shape = o === S.obj ? P.shape : o.look.shape;
  const key = shape === 'custom' && o.custom ? `custom:${o.custom.name}:${o.custom.f.length}` : shape;
  if (!o.model || o.model.key !== key) o.model = { key, m: getModel(shape, o.custom) };
  return o.model.m;
}

/* ================= BUILD ================= */
function computeBuild() {
  const vis = new Set(S.groups.filter((g) => g.visible).map((g) => g.id));
  const pts = S.points.filter((p) => vis.has(p.g));
  const n = pts.length, px = new Float64Array(n), py = new Float64Array(n), grp = new Int32Array(n);
  pts.forEach((p, i) => { px[i] = p.x; py[i] = p.y; grp[i] = p.g; });
  const opts = {
    reach: P.reach, maxEdge: P.maxEdge, sliver: P.sliver, crossGroups: P.crossGroups, loose: P.loose,
    bridges: P.bridges, bridgeReach: P.bridgeReach, quadAmt: P.quadAmt, pentAmt: P.pentAmt, mergeChaos: P.mergeChaos, seed: P.seed, relax: P.relax,
    keepEdge: S.obj.kind === 'text' && P.tClip ? textEdgeFilter(pts) : undefined,
  };
  let graph;
  if (is3D()) {
    const pz = new Float64Array(n), nrm = new Float64Array(n * 3);
    pts.forEach((p, i) => { pz[i] = p.z || 0; nrm[3 * i] = p.nx || 0; nrm[3 * i + 1] = p.ny ?? 1; nrm[3 * i + 2] = p.nz || 0; });
    graph = buildGraph3(px, py, pz, nrm, grp, opts);
    if (P.relax > 0) relaxOnSurface(graph, objModel());
  } else graph = buildGraph(px, py, grp, opts);
  S.G = { pts, graph, view: null };
  Object.assign(S.stats, { points: S.points.length, faces: graph.faces.length, counts: graph.counts, edges: graph.edges.length / 2, islands: graph.islands });
}

/** 3D relax: move each joint toward the middle of its neighbours, along the surface, then drop it back onto the model. */
function relaxOnSurface(g: any, m: Model) {
  const n = g.X3.length; if (n < 3) return;
  const X = g.X3.slice(), Y = g.Y3.slice(), Z = g.Z3.slice(), N = g.N3.slice(), E = g.edges;
  const nb: number[][] = Array.from({ length: n }, () => []);
  for (let k = 0; k < E.length; k += 2) { nb[E[k]].push(E[k + 1]); nb[E[k + 1]].push(E[k]); }
  let sp = 0, c = 0; for (let i = 0; i < n; i++) if (g.nn[i] > 0) { sp += g.nn[i]; c++; } sp = sp / (c || 1) || 0.05;
  let t = P.relax * 6;
  while (t > 1e-4) {
    const lam = 0.5 * Math.min(1, t); t -= 1;
    const nx = X.slice(), ny = Y.slice(), nz = Z.slice();
    for (let i = 0; i < n; i++) {
      const l = nb[i]; if (l.length < 2) continue;
      let ax = 0, ay = 0, az = 0; for (const j of l) { ax += X[j]; ay += Y[j]; az += Z[j]; }
      let dx = (ax / l.length - X[i]) * lam, dy = (ay / l.length - Y[i]) * lam, dz = (az / l.length - Z[i]) * lam;
      // keep only the part of the move along the surface
      const n0 = N[3 * i], n1 = N[3 * i + 1], n2 = N[3 * i + 2], dn = dx * n0 + dy * n1 + dz * n2;
      dx -= dn * n0; dy -= dn * n1; dz -= dn * n2;
      const px = X[i] + dx, py = Y[i] + dy, pz = Z[i] + dz, hgt = sp * 1.5;
      let hit = raycast(m, [px + n0 * hgt, py + n1 * hgt, pz + n2 * hgt], [-n0, -n1, -n2]);
      if (hit && hit.t > hgt * 3) hit = null;
      if (hit) { nx[i] = hit.p[0]; ny[i] = hit.p[1]; nz[i] = hit.p[2]; N[3 * i] = hit.n[0]; N[3 * i + 1] = hit.n[1]; N[3 * i + 2] = hit.n[2]; }
      else { const cp = closestPoint(m, px, py, pz); nx[i] = cp.p[0]; ny[i] = cp.p[1]; nz[i] = cp.p[2]; N[3 * i] = cp.n[0]; N[3 * i + 1] = cp.n[1]; N[3 * i + 2] = cp.n[2]; }
    }
    X.set(nx); Y.set(ny); Z.set(nz);
  }
  g.X3 = X; g.Y3 = Y; g.Z3 = Z; g.N3 = N;
}

/* ================= VIEW (3D) ================= */
const viewKey = () => { const a = spinDeg(); return [P.oX, P.oY, P.oSize, P.oRx, P.oRy, P.oRz, P.oPersp, P.shape, a, a ? P.aSpinAxis : ''].join(','); };
/** Project a 3D object's mesh onto the canvas and decide which points and line pieces the model hides. */
function computeView() {
  const g = S.G.graph, n = g.X.length, key = viewKey();
  if (S.G.view && S.G.view.key === key) return;
  const m = objModel(), V = viewNow(), Z = depthBuffer(m, V);
  const vz = new Float64Array(n), k = new Float64Array(n), vis = new Uint8Array(n), o = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    project(V, g.X3[i], g.Y3[i], g.Z3[i], o);
    g.X[i] = o[0]; g.Y[i] = o[1]; vz[i] = o[2]; k[i] = o[3];
    vis[i] = visibleAt(Z, o[0], o[1], o[2], V.s * 0.015 + g.nn[i] * V.s * 0.2) ? 1 : 0;
  }
  // line pieces: sample along each edge, split where it goes behind the model
  const E = g.edges, runs: number[][] = new Array(E.length / 2);
  for (let e = 0; e < E.length / 2; e++) {
    const u = E[2 * e], v = E[2 * e + 1];
    const len3 = Math.hypot(g.X3[v] - g.X3[u], g.Y3[v] - g.Y3[u], g.Z3[v] - g.Z3[u]) * V.s;
    const m2 = clamp(Math.ceil(Math.hypot(g.X[v] - g.X[u], g.Y[v] - g.Y[u]) / 6), 2, 24), bias = V.s * 0.015 + len3 * 0.5;
    let start = 0, cur = -1; const r: number[] = [];
    for (let j = 0; j <= m2; j++) {
      const s = j / m2;
      project(V, g.X3[u] + (g.X3[v] - g.X3[u]) * s, g.Y3[u] + (g.Y3[v] - g.Y3[u]) * s, g.Z3[u] + (g.Z3[v] - g.Z3[u]) * s, o);
      const f = visibleAt(Z, o[0], o[1], o[2], bias) ? 1 : 0;
      if (cur < 0) cur = f;
      else if (f !== cur) { const b = (j - 0.5) / m2; r.push(start, b, cur); start = b; cur = f; }
    }
    r.push(start, 1, cur);
    runs[e] = r;
  }
  S.G.view = { key, V, Z, vz, k, vis, runs, PX: g.X.slice(), PY: g.Y.slice() };
}

/* ================= LOOK ================= */
const hash01 = (v: number) => { let h = Math.imul((v | 0) ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
const groupRGB = (gid: number) => hexRGB(groupById(gid)?.color || '#888888');
const hexOf = (c: number[]) => rgbHex(q4(c[0]), q4(c[1]), q4(c[2]));
const mix = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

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

/** Grow-until-touching among the balls only (painted placement): they touch each other, not the points without a ball.
 *  A ball alone in its area grows to Max radius, or to the typical ball spacing when there is no limit. */
function packPainted(rate: Float64Array, three: boolean, pxu: number, persp: (i: number) => number) {
  const { pts, graph } = S.G, n = pts.length, out = new Float64Array(n);
  const idx: number[] = []; for (let i = 0; i < n; i++) if (pts[i].b) idx.push(i);
  const m = idx.length; if (!m) return out;
  const X = graph.X, Y = graph.Y;
  const sx = new Float64Array(m), sy = new Float64Array(m), sz = three ? new Float64Array(m) : undefined, sr = new Float64Array(m);
  idx.forEach((i, k) => { sx[k] = three ? graph.X3[i] : X[i]; sy[k] = three ? graph.Y3[i] : Y[i]; if (sz) sz[k] = graph.Z3[i]; sr[k] = rate[i]; });
  // neighbour candidates: Delaunay of the balls as they sit on the canvas
  const del: number[] = [];
  if (m > 1) {
    const d = Delaunay.from(idx.map((i) => [X[i], Y[i]]));
    for (let t = 0; t < d.triangles.length; t += 3) for (let e = 0; e < 3; e++) { const a = d.triangles[t + e], b = d.triangles[t + ((e + 1) % 3)]; if (a < b) del.push(a, b); }
    if (!d.triangles.length) for (let k = 1; k < m; k++) del.push(k - 1, k); // all in a line
  }
  const cap = P.cMaxR > 0 ? P.cMaxR / pxu : Infinity;
  const r = packRadii(sx, sy, del, P.cGap / pxu, sr, cap, sz);
  if (m === 1 || !isFinite(cap)) { // lone balls: a size that fits in with the others
    const s = Array.from(r).filter((v) => v > 0).sort((a, b) => a - b), med = s[s.length >> 1] || P.cSize / pxu;
    for (let k = 0; k < m; k++) if (!r[k]) r[k] = med;
  }
  idx.forEach((i, k) => { out[i] = r[k] * (three ? pxu * persp(i) : 1); });
  return out;
}

const LEVELS = 10; // highlight steps, so animated colours share a few paths
function computeLook() {
  const { pts, graph } = S.G, n = pts.length, { X, Y, faces, edges, edgeKind, nn, deg } = graph;
  const three = is3D(), view = three ? S.G.view : null, AD = S.AD;
  const pxu = view ? view.V.s : 1; // px per model unit (3D)
  const persp = (i: number) => (view ? view.k[i] : 1), hid = (i: number) => !!view && !view.vis[i];
  const lut = gradLUT(P.grad, P.steps);
  const needT = P.cColorMode === 'gradient' || P.lColorMode === 'gradient' || P.fFill === 'gradient';
  const t = needT ? pointValues() : null;
  const lutRGB = (v: number) => { const k = Math.round(clamp(v, 0, 1) * 255); return [lut.rgb[k * 3], lut.rgb[k * 3 + 1], lut.rgb[k * 3 + 2]]; };
  // image objects: colours and circle sizes can come from the picture under each point
  const img = S.obj.kind === 'img' ? imageSampler(S.obj, P) : null;
  const imgRGB = (i: number, solid: string) => (img && img.rgb(X[i], Y[i])) || hexRGB(solid);
  const colorFor = (mode: string, solid: string, i: number) => (mode === 'group' ? groupRGB(pts[i].g) : mode === 'gradient' ? lutRGB(t![i]) : mode === 'image' ? imgRGB(i, solid) : hexRGB(solid));

  // animation: highlight energy (signal, flow) and build progress
  const anim = AN.on && AD.ready;
  const energyP: Float32Array | null = anim && AD.e ? AD.e : null, energyE: Float32Array | null = anim && AD.ee ? AD.ee : null;
  const pop: Float32Array | null = anim && AD.pop ? AD.pop : null, draw: Float32Array | null = anim && AD.draw ? AD.draw : null;
  const broken: Set<number> | null = anim && AD.broken ? AD.broken : null;
  const bgRGB = hexRGB(P.bg), hiRGB = hexRGB(P.aHi), dim = energyP || energyE ? P.aDim : 0;
  const lit = (base: number[], lv: number) => mix(dim ? mix(base, bgRGB, dim) : base, hiRGB, lv / (LEVELS - 1));
  const level = (v: number) => Math.round(clamp(v, 0, 1) * (LEVELS - 1));

  /* circles */
  const circles: { x: number; y: number; r: number; c: string; i: number; h?: boolean }[] = [];
  if (P.cOn && n) {
    let avgDeg = 0; for (let i = 0; i < n; i++) avgDeg += deg[i]; avgDeg = avgDeg / n || 1;
    const nnPx = (i: number) => nn[i] * pxu * persp(i);
    // isolated points have a far nearest neighbour; cap so they don't get giant circles
    const sortedNN = Array.from({ length: n }, (_, i) => nnPx(i)).filter((v) => v > 0).sort((x, y) => x - y), cap = (sortedNN[sortedNN.length >> 1] || P.cSize * 2) * 2;
    // painted placement: only points given a ball with the ball brush get a circle
    const painted = P.cPlace === 'painted', ball = (i: number) => !painted || !!pts[i].b;
    let packed: Float64Array | null = null;
    if (P.cSizeMode === 'pack' && !AN.on) {
      const rate = new Float64Array(n);
      for (let i = 0; i < n; i++) rate[i] = Math.max(0.15, 1 + P.cGrowVar * (pts[i].r * 2 - 1));
      if (painted) packed = packPainted(rate, three, pxu, persp);
      else if (three) { packed = packRadii(graph.X3!, graph.Y3!, graph.del, P.cGap / pxu, rate, P.cMaxR > 0 ? P.cMaxR / pxu : Infinity, graph.Z3!); for (let i = 0; i < n; i++) packed[i] *= pxu * persp(i); }
      else packed = packRadii(X, Y, graph.del, P.cGap, rate, P.cMaxR > 0 ? P.cMaxR : Infinity);
      if (n === 1) packed[0] = P.cMaxR || P.cSize;
    }
    for (let i = 0; i < n; i++) {
      if (!ball(i)) continue;
      let r: number;
      if (AN.on && AD.rad && AD.rad.length === n) r = AD.rad[i] * (view && AD.restK ? view.k[i] / AD.restK[i] : 1); // animating: sizes stay as designed (a turning 3D shape keeps its perspective)
      else if (packed) r = packed[i];
      else {
        r = P.cSizeMode === 'tone' ? P.cSize * (img ? 0.1 + 1.4 * img.tone(X[i], Y[i]) : 1) : P.cSizeMode === 'fit' ? Math.min(nnPx(i) || cap, cap) * 0.5 * P.cFit : P.cSizeMode === 'degree' ? P.cSize * persp(i) * Math.sqrt(Math.max(deg[i], 0.5) / avgDeg) : P.cSize * persp(i);
        r *= 1 + P.cVar * (pts[i].r * 2 - 1);
      }
      let c = colorFor(P.cColorMode, P.cColor, i);
      if (energyP) { const lv = level(energyP[i]); c = lit(c, lv); r *= 1 + P.aBump * (lv / (LEVELS - 1)); }
      if (pop) r *= pop[i];
      if (r <= 0.05) continue;
      circles.push({ x: X[i], y: Y[i], r, c: hexOf(c), i, h: hid(i) });
    }
  }
  const circleGroups = new Map<string, Path2D>(), cullCircleGroups = new Map<string, Path2D>();
  for (const c of circles) { const M = c.h ? cullCircleGroups : circleGroups; let p = M.get(c.c); if (!p) M.set(c.c, (p = new Path2D())); p.moveTo(c.x + c.r, c.y); p.arc(c.x, c.y, c.r, 0, TAU); }

  /* faces */
  const styled = P.round > 0 || P.inset > 0;
  const faceItems: { ops: number[]; c: string; h?: boolean }[] = [];
  const faceOutline: { ops: number[]; h: boolean }[] = []; // outlines of styled faces
  if (P.fFill !== 'none' || (styled && P.lOn)) {
    for (const F of faces) {
      if (pop && F.some((v) => pop[v] < 0.999)) continue; // building: a face shows once all its corners are in
      if (broken && F.some((v, k) => { const w = F[(k + 1) % F.length]; return broken.has(v < w ? v * 1048576 + w : w * 1048576 + v); })) continue; // pushed apart
      const q = new Float64Array(F.length * 2); F.forEach((v, k) => { q[2 * k] = X[v]; q[2 * k + 1] = Y[v]; });
      const h = three && F.filter(hid).length * 2 > F.length;
      const r = P.inset > 0 ? offsetPoly(q, P.inset / 2) : q;
      if (!r) continue;
      const ops = cellOps(r, P.round, P.roundMax);
      if (styled) faceOutline.push({ ops, h });
      if (P.fFill === 'none') continue;
      let col: number[];
      if (P.fFill === 'group') { const votes = new Map<number, number>(); for (const v of F) votes.set(pts[v].g, (votes.get(pts[v].g) || 0) + 1); let best = pts[F[0]].g, bc = 0; for (const [g, c] of votes) if (c > bc) { bc = c; best = g; } col = groupRGB(best); }
      else if (P.fFill === 'gradient') { let s = 0; for (const v of F) s += t![v]; col = lutRGB(s / F.length); }
      else if (P.fFill === 'image') { const c = [0, 0, 0]; for (const v of F) { const q = imgRGB(v, P.fColor); c[0] += q[0]; c[1] += q[1]; c[2] += q[2]; } col = c.map((x) => x / F.length); }
      else col = hexRGB(P.fColor);
      if (energyP) { let s = 0; for (const v of F) s += energyP[v]; col = lit(col, level((s / F.length) * 0.6)); }
      faceItems.push({ ops, c: hexOf(col), h });
    }
  }
  const faceGroups = new Map<string, Path2D>(), cullFaceGroups = new Map<string, Path2D>();
  for (const f of faceItems) { const M = f.h ? cullFaceGroups : faceGroups; let p = M.get(f.c); if (!p) M.set(f.c, (p = new Path2D())); opsToPath(f.ops, p); }

  /* lines: [colour | dashed | highlight level] → path; styled faces draw their own rounded outline, loose edges and bridges stay straight */
  const lineItems = new Map<string, any[]>(), cullLineItems = new Map<string, any[]>();
  const addLine = (M: Map<string, any[]>, key: string, it: any) => (M.get(key) || M.set(key, []).get(key)!).push(it);
  const edgeRGB = (u: number, v: number) => {
    if (P.lColorMode === 'solid') return hexRGB(P.lColor);
    const a = colorFor(P.lColorMode, P.lColor, u), b = colorFor(P.lColorMode, P.lColor, v);
    return [(a[0] + b[0]) >> 1, (a[1] + b[1]) >> 1, (a[2] + b[2]) >> 1];
  };
  if (P.lOn) {
    if (styled) faceOutline.forEach((f) => addLine(f.h ? cullLineItems : lineItems, (energyE ? hexOf(lit(hexRGB(P.lColor), 0)) : P.lColor) + '|0|0', ['o', f.ops]));
    const runs = view ? view.runs : null;
    for (let e = 0; e < edges.length / 2; e++) {
      const kind = edgeKind[e];
      if (styled && kind === 0) continue;
      const u = edges[2 * e], v = edges[2 * e + 1];
      // build: only part of the line is drawn, growing from the end nearer the start
      let a = 0, b = 1;
      if (draw) { a = draw[2 * e]; b = draw[2 * e + 1]; if (b - a <= 1e-4) continue; }
      const lv = energyE ? level(energyE[e]) : 0;
      const col = energyE ? hexOf(lit(edgeRGB(u, v), lv)) : hexOf(edgeRGB(u, v));
      const key = col + '|' + (kind === 2 && P.lBridgeDash ? 1 : 0) + '|' + lv;
      const x0 = X[u], y0 = Y[u], dx = X[v] - x0, dy = Y[v] - y0;
      const R = runs ? runs[e] : [0, 1, 1];
      for (let k = 0; k < R.length; k += 3) {
        const s0 = Math.max(a, R[k]), s1 = Math.min(b, R[k + 1]); if (s1 - s0 <= 1e-4) continue;
        addLine(R[k + 2] ? lineItems : cullLineItems, key, ['s', x0 + dx * s0, y0 + dy * s0, x0 + dx * s1, y0 + dy * s1]);
      }
    }
  }
  const toPaths = (M: Map<string, any[]>) => {
    const out: [string, boolean, Path2D, number][] = [];
    for (const [key, items] of M) {
      const [c, dash, lv] = key.split('|'), p = new Path2D();
      for (const it of items) { if (it[0] === 'o') opsToPath(it[1], p); else { p.moveTo(it[1], it[2]); p.lineTo(it[3], it[4]); } }
      out.push([c, dash === '1', p, +lv]);
    }
    return out;
  };
  /* markers: painted ones, a seeded random share, or both; numbered by vertex order */
  const markers: { x: number; y: number; rot: number; num: number; h?: boolean }[] = [];
  if (P.mkOn && n) {
    const order = new Map<number, number>(); S.points.forEach((p, i) => order.set(p.id, i + 1));
    for (let i = 0; i < n; i++) {
      const p = pts[i], rnd = hash01(p.id * 2654435761 + P.seed * 97);
      const on = (P.mkPlace !== 'random' && p.m) || (P.mkPlace !== 'painted' && rnd < P.mkDensity);
      if (!on || (pop && pop[i] < 0.5)) continue;
      markers.push({ x: X[i], y: Y[i], rot: (hash01(p.id * 40503 + 7) * 2 - 1) * P.mkRot, num: order.get(p.id) || i + 1, h: hid(i) });
    }
  }
  S.L = {
    circles, circleGroups, faceItems, faceGroups, lineItems, linePaths: toPaths(lineItems), styled, markers,
    cull: three ? { circleGroups: cullCircleGroups, faceGroups: cullFaceGroups, lineItems: cullLineItems, linePaths: toPaths(cullLineItems) } : null,
  };
}

/** Recompute the look only (used for animation frames and export). */
export const computeLookNow = () => { if (is3D() && S.G) computeView(); computeLook(); };

/** Run whatever the loaded object's dirty level requires. Returns the level that ran (0 = nothing). */
export function compute() {
  const d = S.dirty; if (!d) return 0;
  S.dirty = 0;
  const t0 = performance.now();
  if (d >= BUILD || !S.G) {
    computeBuild();
    if (is3D()) computeView();
    // animating and the mesh was rebuilt (undo of a pin, say): take the rest pose again
    if (AN.on) { AN.on = false; computeLook(); freeze(); AN.on = true; }
  }
  if (is3D() && (d >= LOOK || AN.on)) computeView();
  if (AN.on) poseAt(AN.t);
  if (d >= LOOK || !S.L || AN.on) computeLook();
  if (d >= LOOK) S.stats.ms = performance.now() - t0;
  return d;
}

/** Compute every object that needs it (the loaded one and any others marked dirty). */
export function computeAll() {
  let ran = 0;
  for (const o of S.objects) {
    if (o === S.obj) { ran = Math.max(ran, compute()); continue; }
    if (o.dirty || !o.L) withObjectCompute(o);
  }
  return ran;
}
const withObjectCompute = (o: Obj) => withObject(o, () => { if (!S.dirty) S.dirty = LOOK; compute(); });
/** Mark every object for recomputing at this level (canvas resize, animation frame…). */
export function invalAll(level: number) { for (const o of S.objects) { if (o === S.obj) { if (level > S.dirty) S.dirty = level; } else if (level > o.dirty) o.dirty = level; } }

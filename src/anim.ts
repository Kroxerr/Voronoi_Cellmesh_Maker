// Animation. Entering Animate freezes each object's designed mesh: connections, faces, circle sizes, markers.
// Every mode loops seamlessly over P.aLoop seconds:
//   signal  pulses travel along the lines from start points; joints and lines light up as they pass
//   build   joints arrive one by one from the start points with spring physics: each one tugs the lines
//           around it so the structure wobbles and settles (see buildanim.ts); or the classic trim-path draw-in
//   flow    highlights slide along edge loops (the rows a 3D artist would see in a quad mesh)
//   step    joints jump to new spots on a beat with snappy easing, then hold
//   push    balls travel along a path and part the mesh: points are shoved aside (circles collide instead of
//           piling up), stretched lines break, and everything springs back before the loop ends
//   drift   the original organic motion field
//   none    the mesh holds still (for a 3D shape that only rotates)
// 3D shapes can also rotate (P.aSpin) on top of any motion: the motion is posed in the resting view, then
// carried into the turned view (see spinDeg / viewNow and the end of poseAt).
// Per-object data lives in S.AD (swapped with the object); AN holds the shared clock.
import { S, LOOK, inval, is3D } from './state';
import { getModel, makeView, project, pick, raycast, View } from './core/space';
import { physicsBuild, curveY } from './buildanim';

const P = S.P;
const TAU = Math.PI * 2;

export const AN = { on: false, playing: true, t: 0 };

/* ---------- small helpers ---------- */
function hash(x: number, y: number, s: number) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x: number, y: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Smooth noise in [-1, 1]. */
const noise = (x: number, y: number, s: number) => (vnoise(x, y, s) * 0.65 + vnoise(x * 2.03 + 17, y * 2.03 + 31, s + 9) * 0.35) * 2 - 1;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const frac = (v: number) => v - Math.floor(v);
const smooth = (v: number) => v * v * (3 - 2 * v);
const easeInOut = (v: number) => (v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2);
const easeOutBack = (v: number) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(v - 1, 3) + c1 * Math.pow(v - 1, 2); };
function rng(seed: number) { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ---------- rotation (3D shapes) ---------- */
/** How far the loaded 3D object is turned at the current time, in degrees. 0 when not animating or rotation is off.
 *  Spin makes whole turns per loop (steady, or easing in and out of each turn); swing rocks back and forth. Both loop seamlessly. */
export function spinDeg(): number {
  if (!AN.on || !is3D() || !P.aSpin || P.aSpin === 'off') return 0;
  const u = frac(AN.t / Math.max(0.5, P.aLoop)), n = Math.max(1, Math.round(P.aSpinTurns)), dir = P.aSpinDir === 'l' ? -1 : 1;
  if (P.aSpin === 'swing') return dir * P.aSwing * Math.sin(TAU * u * n);
  let p = u * n; if (P.aSpinEase) p = Math.floor(p) + easeInOut(frac(p));
  return dir * 360 * p;
}
/** The loaded 3D object's view right now, turned by the rotation animation. */
export const viewNow = () => makeView(P, spinDeg());

/* ---------- rest pose ---------- */
/** Freeze the loaded object's current design as the rest pose. Call after compute() so S.G and S.L are current. */
export function freeze() {
  const g = S.G.graph, n = S.G.pts.length, E = g.edges, m = E.length >> 1;
  const AD: any = { ready: true, ids: S.G.pts.map((p: any) => p.id), restX: g.X.slice(), restY: g.Y.slice(), radii: new Float64Array(n), restLen: new Float64Array(m), cache: {} };
  for (const c of S.L.circles) AD.radii[c.i] = c.r;
  AD.rad = AD.radii.slice();
  if (is3D() && g.X3) {
    // the rest pose is the resting (unturned) view, whatever the view was last computed at
    const V = makeView(P), o = [0, 0, 0, 0]; AD.restK = new Float64Array(n);
    for (let i = 0; i < n; i++) { project(V, g.X3[i], g.Y3[i], g.Z3[i], o); AD.restX[i] = o[0]; AD.restY[i] = o[1]; AD.restK[i] = o[3]; }
  }
  for (let k = 0; k < m; k++) { const u = E[2 * k], v = E[2 * k + 1]; AD.restLen[k] = Math.hypot(AD.restX[v] - AD.restX[u], AD.restY[v] - AD.restY[u]); }
  S.AD = AD;
}
/** Put the loaded object back at rest (leaving Animate). */
export function thaw() {
  const AD = S.AD;
  if (S.G && AD.restX && AD.restX.length === S.G.graph.X.length) { S.G.graph.X.set(AD.restX); S.G.graph.Y.set(AD.restY); }
  S.AD = {};
  inval(LOOK, false);
}
/** True if the mesh was rebuilt since the freeze (e.g. undoing a pin), so the rest pose must be taken again. */
export const stale = () => !S.G || !S.AD.ids || S.G.pts.length !== S.AD.ids.length || S.G.pts.some((p: any, i: number) => p.id !== S.AD.ids[i]);

/** Weight 0 at a pin, easing to 1 at the falloff distance. With no pins everything moves freely. */
function weights() {
  const AD = S.AD, pts = S.G.pts, n = pts.length, key = 'w' + P.aReach + ':' + pts.filter((p: any) => p.pin).map((p: any) => p.id).join(',');
  if (AD.cache.wKey === key) return AD.cache.w;
  const w = new Float64Array(n).fill(1), pins: number[] = []; for (let i = 0; i < n; i++) if (pts[i].pin) pins.push(i);
  if (pins.length) {
    const R = Math.max(1, P.aReach);
    for (let i = 0; i < n; i++) {
      let d = Infinity; for (const j of pins) { const dd = Math.hypot(AD.restX[i] - AD.restX[j], AD.restY[i] - AD.restY[j]); if (dd < d) d = dd; }
      const t = Math.min(1, d / R); w[i] = t * t * (3 - 2 * t);
    }
  }
  AD.cache.wKey = key; AD.cache.w = { w, pins };
  return AD.cache.w;
}

/** Pull every line back toward its designed length, so the mesh flexes at the joints instead of stretching like a fluid. */
function stiffen(X: Float64Array, Y: Float64Array, w: Float64Array, breath: number) {
  const AD = S.AD, k = Math.min(1, Math.max(0, P.aStiff)), E = S.G.graph.edges, L = AD.restLen, m = E.length >> 1;
  if (k <= 0 || L.length !== m) return;
  const iters = 16, s = 1 - Math.pow(1 - k, 1 / iters); // same overall strength whatever the iteration count
  for (let it = 0; it < iters; it++) {
    const fwd = (it & 1) === 0; // alternate direction so no corner of the mesh is favoured
    for (let q = 0; q < m; q++) {
      const e = fwd ? q : m - 1 - q, u = E[2 * e], v = E[2 * e + 1], wu = w[u], wv = w[v], ws = wu + wv;
      if (ws <= 0) continue;
      const dx = X[v] - X[u], dy = Y[v] - Y[u], d = Math.hypot(dx, dy);
      if (d < 1e-9) continue;
      const target = L[e] * (1 + breath * ws * 0.5);
      const c = ((d - target) / d) * (s / ws);
      X[u] += dx * c * wu; Y[u] += dy * c * wu;
      X[v] -= dx * c * wv; Y[v] -= dy * c * wv;
    }
  }
}

/* ---------- distance from the start points, along the lines ---------- */
/** 0–1 arrival time per point: how far along the mesh it is from the nearest start point. Pins are the start points; without pins, P.aSources spread-out points. */
function arrival(): Float64Array {
  const AD = S.AD, pts = S.G.pts, n = pts.length, pinned = pts.filter((p: any) => p.pin).map((p: any) => p.id);
  const key = `${P.aSources}:${P.aSeed}:${pinned.join(',')}`;
  if (AD.cache.aKey === key) return AD.cache.a;
  const X = AD.restX, Y = AD.restY, E = S.G.graph.edges;
  const nb: number[][] = Array.from({ length: n }, () => []);
  for (let k = 0; k < E.length; k += 2) { nb[E[k]].push(E[k + 1], k >> 1); nb[E[k + 1]].push(E[k], k >> 1); }
  let src: number[] = [];
  for (let i = 0; i < n; i++) if (pts[i].pin) src.push(i);
  if (!src.length && n) {
    // farthest-point spread from a seeded first point
    const r = rng(P.aSeed * 977 + 3); src = [Math.floor(r() * n)];
    const dmin = new Float64Array(n).fill(Infinity);
    for (let s = 1; s < Math.max(1, Math.round(P.aSources)); s++) {
      const last = src[src.length - 1]; let bi = -1, bd = -1;
      for (let i = 0; i < n; i++) { dmin[i] = Math.min(dmin[i], Math.hypot(X[i] - X[last], Y[i] - Y[last])); if (dmin[i] > bd) { bd = dmin[i]; bi = i; } }
      if (bi < 0 || bd <= 0) break; src.push(bi);
    }
  }
  const d = new Float64Array(n).fill(Infinity);
  // Dijkstra (simple binary heap)
  const heap: number[][] = [];
  const push = (v: number[]) => { heap.push(v); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  const run = () => { while (heap.length) { const [dd, i] = pop(); if (dd > d[i]) continue; const l = nb[i]; for (let k = 0; k < l.length; k += 2) { const j = l[k], nd = dd + AD.restLen[l[k + 1]]; if (nd < d[j]) { d[j] = nd; push([nd, j]); } } } };
  for (const s of src) { d[s] = 0; push([0, s]); }
  run();
  // separate clusters: the wave jumps across the gap from the nearest reached point
  for (let guard = 0; guard < n; guard++) {
    let bi = -1, bd = Infinity;
    for (let i = 0; i < n; i++) if (!isFinite(d[i])) { for (const s of src) { const dd = Math.hypot(X[i] - X[s], Y[i] - Y[s]); if (dd < bd) { bd = dd; bi = i; } } }
    if (bi < 0) break;
    d[bi] = bd; push([bd, bi]); run();
  }
  let mx = 0; for (let i = 0; i < n; i++) if (isFinite(d[i])) mx = Math.max(mx, d[i]);
  const a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = mx > 0 ? clamp01(d[i] / mx) : 0;
  AD.cache.aKey = key; AD.cache.a = a;
  return a;
}

/* ---------- edge loops ---------- */
/** Chains of edges that continue "straight through" joints with four lines, like edge loops in a quad mesh. */
function edgeLoops(): { edges: number[]; closed: boolean; off: number }[] {
  const AD = S.AD, key = `${P.aDensity}:${P.aSeed}`;
  if (AD.cache.lKey === key) return AD.cache.loops;
  const g = S.G.graph, E = g.edges, m = E.length >> 1, n = g.X.length;
  const ek = (u: number, v: number) => (u < v ? u * 1048576 + v : v * 1048576 + u);
  const eid = new Map<number, number>(); for (let e = 0; e < m; e++) eid.set(ek(E[2 * e], E[2 * e + 1]), e);
  const inc: number[][] = Array.from({ length: n }, () => []); for (let e = 0; e < m; e++) { inc[E[2 * e]].push(e); inc[E[2 * e + 1]].push(e); }
  // for each edge and each end: the edges sharing a face with it at that end
  const faceNb = new Map<string, Set<number>>();
  const addNb = (e: number, v: number, f: number) => { const k = e + ':' + v; (faceNb.get(k) || faceNb.set(k, new Set()).get(k)!).add(f); };
  const faceCount = new Uint8Array(m);
  for (const F of g.faces) for (let i = 0; i < F.length; i++) {
    const a = F[(i - 1 + F.length) % F.length], b = F[i], c = F[(i + 1) % F.length];
    const e1 = eid.get(ek(a, b)), e2 = eid.get(ek(b, c));
    if (e1 === undefined || e2 === undefined) continue;
    addNb(e1, b, e2); addNb(e2, b, e1);
  }
  for (const F of g.faces) for (let i = 0; i < F.length; i++) { const e = eid.get(ek(F[i], F[(i + 1) % F.length])); if (e !== undefined) faceCount[e]++; }
  const next = (e: number, v: number): number => {
    if (inc[v].length !== 4 || faceCount[e] !== 2) return -1;
    const side = faceNb.get(e + ':' + v); if (!side || side.size !== 2) return -1;
    const rest = inc[v].filter((x) => x !== e && !side.has(x));
    return rest.length === 1 ? rest[0] : -1;
  };
  const other = (e: number, v: number) => (E[2 * e] === v ? E[2 * e + 1] : E[2 * e]);
  const used = new Uint8Array(m), loops: { edges: number[]; closed: boolean; off: number }[] = [];
  const r = rng(P.aSeed * 31 + 11);
  for (let s = 0; s < m; s++) {
    if (used[s]) continue;
    used[s] = 1;
    const fwd: number[] = [s]; let closed = false;
    // walk forward from the second end, then backward from the first
    let e = s, v = E[2 * s + 1];
    for (;;) { const nx = next(e, v); if (nx < 0) break; if (nx === s) { closed = true; break; } if (used[nx]) break; used[nx] = 1; fwd.push(nx); v = other(nx, v); e = nx; }
    const back: number[] = [];
    if (!closed) { e = s; v = E[2 * s]; for (;;) { const nx = next(e, v); if (nx < 0 || used[nx]) break; used[nx] = 1; back.push(nx); v = other(nx, v); e = nx; } }
    const chain = back.reverse().concat(fwd);
    if (chain.length >= 3 && r() < P.aDensity) loops.push({ edges: chain, closed, off: r() });
  }
  AD.cache.lKey = key; AD.cache.loops = loops;
  return loops;
}

/* ---------- push: balls on a path ---------- */
/** The path the balls follow: the drawn one, or a straight line through the mesh at P.aAngle. Both ends are
 *  extended so the balls start and finish clear of the mesh (that keeps the loop seamless). */
/** The route on the canvas: the drawn path, or a straight line through the middle of the mesh at P.aAngle. */
function screenPath(): number[][] {
  let pts: number[][];
  const AD = S.AD, X = AD.restX || S.G?.graph.X, Y = AD.restY || S.G?.graph.Y;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < (X?.length || 0); i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
  if (!isFinite(x0)) { x0 = 0; y0 = 0; x1 = P.W; y1 = P.H; }
  if (P.aPath && P.aPath.length >= 2) pts = P.aPath.map((p: number[]) => p.slice());
  else {
    const a = (P.aAngle * Math.PI) / 180, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, h = Math.hypot(x1 - x0, y1 - y0) / 2;
    pts = [[cx - Math.cos(a) * h, cy - Math.sin(a) * h], [cx + Math.cos(a) * h, cy + Math.sin(a) * h]];
  }
  return pts;
}
export function pushPath(): { pts: number[][]; cum: number[]; len: number } {
  const AD = S.AD, key = JSON.stringify(P.aPath) + ':' + P.aAngle + ':' + P.aBallR;
  if (AD.cache?.ppKey === key) return AD.cache.pp;
  const R = P.aBallR;
  let pts = screenPath();
  // extend both ends along their direction so the balls enter and leave from outside the mesh
  const ext = (a: number[], b: number[]) => { const dx = a[0] - b[0], dy = a[1] - b[1], l = Math.hypot(dx, dy) || 1; return [a[0] + (dx / l) * R * 2.2, a[1] + (dy / l) * R * 2.2]; };
  pts = [ext(pts[0], pts[1]), ...pts, ext(pts[pts.length - 1], pts[pts.length - 2])];
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const pp = { pts, cum, len: cum[cum.length - 1] };
  if (AD.cache) { AD.cache.ppKey = key; AD.cache.pp = pp; }
  return pp;
}
const along = (pp: { pts: number[][]; cum: number[] }, s: number) => {
  const { pts, cum } = pp; let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
  const t = (s - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]), a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / l, (b[1] - a[1]) / l];
};
/** Ball centres and directions at time t (seconds): [x, y, dirX, dirY] each, only while on the path. */
export function ballsAt(t: number) {
  const pp = pushPath(), loop = Math.max(0.5, P.aLoop), T = passEnd() * loop, B = Math.max(1, Math.round(P.aBalls)), gap = P.aBallR * 2.6;
  const total = pp.len + (B - 1) * gap, out: number[][] = [];
  for (let k = 0; k < B; k++) { const s = (t / T) * total - k * gap; if (s >= 0 && s <= pp.len && t <= T) out.push(along(pp, s)); }
  return out;
}

/**
 * Simulate the push pass at a fixed step and keep every frame, so scrubbing and export are exact.
 * Rigid, like full friction: a joint only moves while something pushes it and stays where it was left.
 * A ball pushes joints sideways, away from its path, just far enough to clear it; joints bump their
 * neighbours aside the same way. Nothing springs back during the pass.
 */
function pushFrames() {
  const AD = S.AD, n = AD.restX.length, pts = S.G.pts;
  const key = [P.aLoop, P.aBallR, P.aBalls, P.aTravel, P.aBack, P.aCollide, P.aGap, P.aAngle, JSON.stringify(P.aPath), pts.filter((p: any) => p.pin).map((p: any) => p.id).join(',')].join('|');
  if (AD.cache.pfKey === key) return AD.cache.pf;
  const fps = 60, loop = Math.max(0.5, P.aLoop), T = passEnd() * loop, F = Math.max(2, Math.ceil(T * fps)), dt = T / F;
  const RX = AD.restX, RY = AD.restY, x = Float64Array.from(RX), y = Float64Array.from(RY);
  const frames = new Float32Array((F + 1) * n * 2), fixed = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (pts[i].pin) fixed[i] = 1;
  // collision radius per joint: its circle, or a share of the spacing when circles are off
  const sorted = Array.from(AD.restLen as Float64Array).sort((a, b) => a - b), med = sorted[sorted.length >> 1] || 20;
  const rr = new Float64Array(n); let maxR = 0;
  for (let i = 0; i < n; i++) { rr[i] = Math.max(AD.radii[i] || 0, med * 0.22); maxR = Math.max(maxR, rr[i]); }
  const R = P.aBallR, gap = P.aGap;
  // which side of the path each joint goes to is decided once, from where it sits at rest
  const pp = pushPath(), sideOf = new Int8Array(n);
  for (let i = 0; i < n; i++) { const q = nearestOnPath(pp, RX[i], RY[i]); sideOf[i] = q.side || (hash(i, 3, 5) < 0.5 ? -1 : 1); }
  const cell = Math.max(2, maxR * 2 + gap), grid = new Map<number, number[]>();
  const ks = keepShape(S.G.graph, RX, RY, sideOf, pp);
  const save = (f: number) => { const o = f * n * 2; for (let i = 0; i < n; i++) { frames[o + 2 * i] = x[i]; frames[o + 2 * i + 1] = y[i]; } };
  save(0);
  for (let f = 1; f <= F; f++) {
    // each ball clears a corridor: joints inside its circle slide sideways (perpendicular to the path) until they are outside it
    for (const [bx, by, tx, ty] of ballsAt(f * dt)) {
      const nx = -ty, ny = tx; // left of the direction of travel
      for (let i = 0; i < n; i++) {
        if (fixed[i]) continue;
        const dx = x[i] - bx, dy = y[i] - by, lim = R + rr[i] * 0.6;
        if (dx * dx + dy * dy >= lim * lim) continue;
        const a = dx * tx + dy * ty, l = dx * nx + dy * ny, need = Math.sqrt(Math.max(0, lim * lim - a * a)), sg = sideOf[i];
        // move only outward, on the joint's own side; never pull it back toward the path
        const target = sg * need, mv = sg > 0 ? Math.max(0, target - l) : Math.min(0, target - l);
        x[i] += nx * mv; y[i] += ny * mv;
      }
    }
    // joints shove their neighbours aside; nobody is ever pulled closer than at rest
    if (P.aCollide) for (let it = 0; it < 3; it++) {
      grid.clear();
      for (let i = 0; i < n; i++) { const kk = Math.floor(x[i] / cell) * 65536 + Math.floor(y[i] / cell); (grid.get(kk) || grid.set(kk, []).get(kk)!).push(i); }
      for (let i = 0; i < n; i++) {
        const gx = Math.floor(x[i] / cell), gy = Math.floor(y[i] / cell);
        for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
          const l = grid.get((gx + ox) * 65536 + gy + oy); if (!l) continue;
          for (const j of l) {
            if (j <= i) continue;
            const dx = x[j] - x[i], dy = y[j] - y[i], d = Math.hypot(dx, dy);
            const want = Math.min(rr[i] + rr[j] + gap, Math.hypot(RX[j] - RX[i], RY[j] - RY[i]));
            if (d >= want || want <= 0) continue;
            const wi = fixed[i] ? 0 : 1, wj = fixed[j] ? 0 : 1, ws = wi + wj; if (!ws) continue;
            const ux = d > 1e-9 ? dx / d : 1, uy = d > 1e-9 ? dy / d : 0, c = (want - d) / ws;
            x[i] -= ux * c * wi; y[i] -= uy * c * wi; x[j] += ux * c * wj; y[j] += uy * c * wj;
          }
        }
      }
    }
    // keep every cell the right way round, so no joint is ever shoved across a line
    let front = 0; for (const bl of ballsAt(f * dt)) front = Math.max(front, nearestOnPath(pp, bl[0], bl[1]).s + R * 0.4);
    if (f * dt >= T) front = OPEN;
    ks.solve(x, y, fixed, front); ks.settle(x, y, front);
    save(f);
  }
  // the return: joints ease home, but any joint that would tangle the mesh waits a frame and catches up
  const K = Math.max(2, Math.ceil(Math.max(0.05, P.aBack) * loop * fps)), ret = new Float32Array((K + 1) * n * 2);
  const sx = Float64Array.from(x), sy = Float64Array.from(y), keep = (k: number) => { const o = k * n * 2; for (let i = 0; i < n; i++) { ret[o + 2 * i] = x[i]; ret[o + 2 * i + 1] = y[i]; } };
  keep(0);
  // the frame of the return at which each line joining the two sides is drawn again (K: at the very end)
  const join = new Int32Array(S.G.graph.edges.length >> 1).fill(K);
  for (let k = 1; k <= K; k++) {
    const h = easeInOut(Math.min(1, k / (K * 0.9)));
    for (let i = 0; i < n; i++) { x[i] = sx[i] + (RX[i] - sx[i]) * h; y[i] = sy[i] + (RY[i] - sy[i]) * h; }
    if (k < K) { ks.settle(x, y, OPEN); ks.rejoin(x, y, k, join); } else { x.set(RX); y.set(RY); }
    keep(k);
  }
  // where along the path each line joining the two sides crosses it (-1: the line stays on one side)
  const E = S.G.graph.edges, tear = new Float64Array(E.length >> 1).fill(-1);
  for (let e = 0; e < tear.length; e++) { const a = E[2 * e], b = E[2 * e + 1]; if (sideOf[a] !== sideOf[b]) tear[e] = nearestOnPath(pp, (RX[a] + RX[b]) / 2, (RY[a] + RY[b]) / 2).s; }
  const pf = { frames, F, T, ret, K, tear, join };
  AD.cache.pfKey = key; AD.cache.pf = pf;
  return pf;
}
/**
 * Keeps the mesh untangled while it moves, so lines never cross and the cells keep their structure.
 * Every face, and every gap between faces, is split into triangles (the Delaunay triangles the mesh was
 * built from). `solve` keeps each triangle the right way round and above a share of its designed area.
 * `settle` then checks the result against the last untangled pose: any joint that still folds a triangle
 * or makes two lines cross is put back where it was, until nothing does. Starting untangled, every pose
 * stays untangled. Triangles and lines that straddle the path count only until the balls reach them:
 * the mesh tears open there.
 */
function keepShape(g: { faces: number[][]; del: number[]; edges: number[] }, RX: ArrayLike<number>, RY: ArrayLike<number>, sideOf: Int8Array, pp: { pts: number[][]; cum: number[] }) {
  const n = RX.length;
  const area = (a: number, b: number, c: number, X: ArrayLike<number>, Y: ArrayLike<number>) => 0.5 * ((X[b] - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (Y[b] - Y[a]));
  const T: number[] = [], goal: number[] = [], tAt: number[] = [];
  // where along the path something straddling it tears (Infinity: it lies on one side and never tears)
  const at = (...v: number[]) => { if (v.every((i) => sideOf[i] === sideOf[v[0]])) return Infinity; let cx = 0, cy = 0; for (const i of v) { cx += RX[i]; cy += RY[i]; } return nearestOnPath(pp, cx / v.length, cy / v.length).s; };
  const faces = g.faces.slice(), nb = new Map<number, Set<number>>();
  const link = (u: number, v: number) => { (nb.get(u) || nb.set(u, new Set()).get(u)!).add(v); };
  for (let k = 0; k < g.del.length; k += 2) { link(g.del[k], g.del[k + 1]); link(g.del[k + 1], g.del[k]); }
  for (const [u, su] of nb) for (const v of su) { if (v <= u) continue; for (const w of su) if (w > v && nb.get(v)!.has(w)) faces.push([u, v, w]); }
  for (const F of faces) {
    const k = F.length; if (k < 3) continue;
    let sg = 0; for (let i = 1; i < k - 1; i++) sg += area(F[0], F[i], F[i + 1], RX, RY);
    sg = sg < 0 ? -1 : 1;
    // fan from the corner that gives the fattest triangles
    let best = -Infinity, root = 0;
    for (let r = 0; r < k; r++) { let mn = Infinity; for (let i = 1; i < k - 1; i++) mn = Math.min(mn, sg * area(F[r], F[(r + i) % k], F[(r + i + 1) % k], RX, RY)); if (mn > best) { best = mn; root = r; } }
    for (let i = 1; i < k - 1; i++) {
      const a = F[root], b = F[(root + i) % k], c = F[(root + i + 1) % k];
      const A0 = sg * area(a, b, c, RX, RY); if (A0 <= 1e-6) continue;
      if (sg > 0) T.push(a, b, c); else T.push(a, c, b); // stored so the area is positive at rest
      goal.push(A0 * 0.3); tAt.push(at(a, b, c));
    }
  }
  // every corner of a cell stays convex: its inner angle stays under 180°, aiming for at most 180 - CORNER
  // degrees, so no joint dents into its own cell. Corners already bent inward in the design are left alone.
  const C: number[] = [], cSin: number[] = [], cAt: number[] = [], sinMin = Math.sin((CORNER * Math.PI) / 180);
  for (const F of g.faces) {
    const k = F.length; if (k < 3) continue;
    let sg = 0; for (let i = 1; i < k - 1; i++) sg += area(F[0], F[i], F[i + 1], RX, RY);
    for (let i = 0; i < k; i++) {
      let a = F[(i + k - 1) % k], v = F[i], b = F[(i + 1) % k];
      if (sg < 0) { const t = a; a = b; b = t; }
      const la = Math.hypot(RX[v] - RX[a], RY[v] - RY[a]), lb = Math.hypot(RX[b] - RX[v], RY[b] - RY[v]); if (la < 1e-9 || lb < 1e-9) continue;
      const s0 = (2 * area(a, v, b, RX, RY)) / (la * lb); if (s0 <= 1e-4) continue;
      C.push(a, v, b); cSin.push(Math.min(sinMin, s0 * 0.9)); cAt.push(at(a, v, b));
    }
  }
  const cornerMap = new Map<number, number[]>();
  for (let t = 0, q = 0; t < C.length; t += 3, q++) for (const [u, v] of [[C[t], C[t + 1]], [C[t + 1], C[t + 2]]]) { const kk = Math.min(u, v) * 1048576 + Math.max(u, v); (cornerMap.get(kk) || cornerMap.set(kk, []).get(kk)!).push(q); }
  const cornersOf = (u: number, v: number) => cornerMap.get(Math.min(u, v) * 1048576 + Math.max(u, v)) || [];
  // lines that must never cross: every drawn line, until it tears
  const L: number[] = [], lAt: number[] = [];
  for (let k = 0; k < g.edges.length; k += 2) { L.push(g.edges[k], g.edges[k + 1]); lAt.push(at(g.edges[k], g.edges[k + 1])); }
  let med = 0; { const ls: number[] = []; for (let k = 0; k < L.length; k += 2) ls.push(Math.hypot(RX[L[k + 1]] - RX[L[k]], RY[L[k + 1]] - RY[L[k]])); ls.sort((a, b) => a - b); med = ls[ls.length >> 1] || 20; }
  const cs = Math.max(1, med * 1.5), grid = new Map<number, number[]>();
  const px = new Float64Array(n), py = new Float64Array(n);
  px.set(RX as any); py.set(RY as any);
  const cross = (x: Float64Array, y: Float64Array, a: number, b: number, c: number, d: number) => {
    if (c === a || c === b || d === a || d === b) return false;
    const ax = x[a], ay = y[a], bx = x[b], by = y[b], cx = x[c], cy = y[c], dx = x[d], dy = y[d];
    const o1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), o2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    if (o1 * o2 >= 0) return false;
    const o3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), o4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    return o3 * o4 < 0;
  };
  /** Joints of lines that cross one another, at the current positions. */
  const crossing = (x: Float64Array, y: Float64Array, front: number, out: Set<number>) => {
    grid.clear();
    for (let k = 0, e = 0; k < L.length; k += 2, e++) {
      if (lAt[e] <= front) continue;
      const a = L[k], b = L[k + 1];
      const i0 = Math.floor(Math.min(x[a], x[b]) / cs), i1 = Math.floor(Math.max(x[a], x[b]) / cs), j0 = Math.floor(Math.min(y[a], y[b]) / cs), j1 = Math.floor(Math.max(y[a], y[b]) / cs);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) continue; // absurdly stretched; it will break anyway
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const kk = i * 131072 + j; const l = grid.get(kk); if (!l) { grid.set(kk, [e]); continue; } for (const f of l) if (cross(x, y, a, b, L[2 * f], L[2 * f + 1])) out.add(a).add(b).add(L[2 * f]).add(L[2 * f + 1]); l.push(e); }
    }
  };
  const bad = new Set<number>();
  return {
    tris: T,
    /** Forget the last pose and start from this one (it must be untangled). */
    reset(x: Float64Array, y: Float64Array) { px.set(x); py.set(y); },
    /** Push folded or squashed triangles back open. */
    solve(x: Float64Array, y: Float64Array, fixed: Uint8Array, front: number) {
      for (let it = 0; it < 30; it++) {
        let nbad = 0;
        for (let t = 0, q = 0; t < T.length; t += 3, q++) {
          if (tAt[q] <= front) continue;
          const a = T[t], b = T[t + 1], c = T[t + 2];
          const need = goal[q] - area(a, b, c, x, y);
          if (need <= 0) continue;
          nbad++;
          const gax = 0.5 * (y[b] - y[c]), gay = 0.5 * (x[c] - x[b]), gbx = 0.5 * (y[c] - y[a]), gby = 0.5 * (x[a] - x[c]), gcx = 0.5 * (y[a] - y[b]), gcy = 0.5 * (x[b] - x[a]);
          const wa = fixed[a] ? 0 : 1, wb = fixed[b] ? 0 : 1, wc = fixed[c] ? 0 : 1;
          const den = wa * (gax * gax + gay * gay) + wb * (gbx * gbx + gby * gby) + wc * (gcx * gcx + gcy * gcy); if (den < 1e-12) continue;
          const l = need / den;
          x[a] += wa * l * gax; y[a] += wa * l * gay; x[b] += wb * l * gbx; y[b] += wb * l * gby; x[c] += wc * l * gcx; y[c] += wc * l * gcy;
        }
        for (let t = 0, q = 0; t < C.length; t += 3, q++) {
          if (cAt[q] <= front) continue;
          const a = C[t], b = C[t + 1], c = C[t + 2];
          const need = 0.5 * cSin[q] * Math.hypot(x[b] - x[a], y[b] - y[a]) * Math.hypot(x[c] - x[b], y[c] - y[b]) - area(a, b, c, x, y);
          if (need <= 1e-9) continue;
          nbad++;
          const gax = 0.5 * (y[b] - y[c]), gay = 0.5 * (x[c] - x[b]), gbx = 0.5 * (y[c] - y[a]), gby = 0.5 * (x[a] - x[c]), gcx = 0.5 * (y[a] - y[b]), gcy = 0.5 * (x[b] - x[a]);
          const wa = fixed[a] ? 0 : 1, wb = fixed[b] ? 0 : 1, wc = fixed[c] ? 0 : 1;
          const den = wa * (gax * gax + gay * gay) + wb * (gbx * gbx + gby * gby) + wc * (gcx * gcx + gcy * gcy); if (den < 1e-12) continue;
          const l = need / den;
          x[a] += wa * l * gax; y[a] += wa * l * gay; x[b] += wb * l * gbx; y[b] += wb * l * gby; x[c] += wc * l * gcx; y[c] += wc * l * gcy;
        }
        if (!nbad) break;
      }
    },
    /**
     * During the return: lines joining the two sides come back one by one. A cell corner across the path starts
     * counting as soon as it is convex; a line starts once its ends are back near their designed spacing, all
     * corners it belongs to count, and it crosses no line already drawn. From then on it is kept like any other.
     */
    rejoin(x: Float64Array, y: Float64Array, k: number, join: Int32Array) {
      for (let t = 0, q = 0; t < T.length; t += 3, q++) if (tAt[q] !== Infinity && area(T[t], T[t + 1], T[t + 2], x, y) > goal[q] * 0.05) tAt[q] = Infinity;
      for (let t = 0, q = 0; t < C.length; t += 3, q++) if (cAt[q] !== Infinity && area(C[t], C[t + 1], C[t + 2], x, y) > 0) cAt[q] = Infinity;
      let added = 0;
      for (let k2 = 0, e = 0; k2 < L.length; k2 += 2, e++) {
        if (lAt[e] === Infinity) continue;
        const a = L[k2], b = L[k2 + 1];
        if (Math.hypot(x[b] - x[a] - RX[b] + RX[a], y[b] - y[a] - RY[b] + RY[a]) > 0.03 * Math.hypot(RX[b] - RX[a], RY[b] - RY[a])) continue;
        if (cornersOf(a, b).some((q) => cAt[q] !== Infinity)) continue;
        let hit = false;
        for (let k3 = 0, f = 0; k3 < L.length && !hit; k3 += 2, f++) if (f !== e && lAt[f] === Infinity && cross(x, y, a, b, L[k3], L[k3 + 1])) hit = true;
        if (hit) continue;
        lAt[e] = Infinity; join[e] = k; added++;
      }
      return added;
    },
    /** Put back every joint that still tangles the mesh, then remember the pose. Returns how many went back. */
    settle(x: Float64Array, y: Float64Array, front: number) {
      let back = 0;
      for (let it = 0; it < 200; it++) {
        bad.clear();
        for (let t = 0, q = 0; t < T.length; t += 3, q++) { if (tAt[q] <= front) continue; const a = T[t], b = T[t + 1], c = T[t + 2]; if (area(a, b, c, x, y) <= goal[q] * 0.05) bad.add(a).add(b).add(c); }
        for (let t = 0, q = 0; t < C.length; t += 3, q++) { if (cAt[q] <= front) continue; const a = C[t], b = C[t + 1], c = C[t + 2]; if (area(a, b, c, x, y) <= 0) bad.add(a).add(b).add(c); }
        crossing(x, y, front, bad);
        let moved = 0;
        for (const v of bad) if (x[v] !== px[v] || y[v] !== py[v]) { x[v] = px[v]; y[v] = py[v]; moved++; }
        back += moved;
        if (!moved) break;
      }
      px.set(x); py.set(y);
      return back;
    },
  };
}
/** Stands for "the balls have passed everything": past every tear point, but short of Infinity, which marks what never tears. */
const OPEN = 1e15;
/** Cells stay convex while pushed: no corner opens past 180 - CORNER degrees (if the solver can manage it), never past 180. */
const CORNER = 12;
/** Lines that cross the stretch of path the balls have opened come apart, and so do lines stretched too far.
 *  They reconnect once their ends are back to (almost) their designed length. Uses the current canvas positions. */
function cutLines(pp: { pts: number[][]; cum: number[] }, front: number, tear?: Float64Array, joined?: (e: number) => boolean) {
  const AD = S.AD, g = S.G.graph, X = g.X, Y = g.Y, E = g.edges, m = E.length >> 1, brk = Math.max(1.02, P.aBreak), RX = AD.restX, RY = AD.restY;
  const draw = new Float32Array(m * 2), broken = new Set<number>();
  for (let e = 0; e < m; e++) {
    const a = E[2 * e], b = E[2 * e + 1], len = Math.hypot(X[b] - X[a], Y[b] - Y[a]), rest = AD.restLen[e];
    // a line joining the two sides tears once the balls have passed it and its ends have moved apart
    const torn = tear && tear[e] >= 0 && tear[e] <= front && Math.hypot(X[b] - X[a] - RX[b] + RX[a], Y[b] - Y[a] - RY[b] + RY[a]) > rest * 0.03;
    if (joined && tear && tear[e] >= 0) { if (joined(e)) draw[2 * e + 1] = 1; else broken.add(a < b ? a * 1048576 + b : b * 1048576 + a); continue; }
    const cut = torn || len > rest * brk || (len > rest * 1.03 && crossesPath(pp, X[a], Y[a], X[b], Y[b], front));
    if (cut) broken.add(a < b ? a * 1048576 + b : b * 1048576 + a); else draw[2 * e + 1] = 1;
  }
  AD.draw = draw; AD.broken = broken;
}
/** Share of the loop when the pass ends (the balls are clear of the path); then the mesh holds, then returns. */
const passEnd = () => Math.max(0.05, Math.min(1 - Math.max(0.05, P.aBack) - 0.02, P.aTravel));
/** Nearest point on the path: arc length, distance and which side (+1 left of travel, -1 right). */
function nearestOnPath(pp: { pts: number[][]; cum: number[] }, x: number, y: number) {
  let best = Infinity, bs = 0, side = 0;
  for (let i = 1; i < pp.pts.length; i++) {
    const a = pp.pts[i - 1], b = pp.pts[i], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
    const q = clamp01(((x - a[0]) * dx + (y - a[1]) * dy) / L2), px = a[0] + dx * q, py = a[1] + dy * q, d = Math.hypot(x - px, y - py);
    if (d < best) { best = d; bs = pp.cum[i - 1] + Math.sqrt(L2) * q; const cr = dx * (y - a[1]) - dy * (x - a[0]); side = cr > 0 ? 1 : cr < 0 ? -1 : 0; }
  }
  // the same sign as the offset along the ball's normal (-dirY, dirX) used when pushing
  return { s: bs, d: best, side };
}
/** Does segment (ax,ay)-(bx,by) cross the path within its first `upTo` length? */
function crossesPath(pp: { pts: number[][]; cum: number[] }, ax: number, ay: number, bx: number, by: number, upTo: number) {
  const ex = bx - ax, ey = by - ay;
  for (let i = 1; i < pp.pts.length; i++) {
    if (pp.cum[i - 1] > upTo) break;
    const c = pp.pts[i - 1], d = pp.pts[i], fx = d[0] - c[0], fy = d[1] - c[1], den = ex * fy - ey * fx;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((c[0] - ax) * fy - (c[1] - ay) * fx) / den, u = ((c[0] - ax) * ey - (c[1] - ay) * ex) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && pp.cum[i - 1] + Math.hypot(fx, fy) * u <= upTo) return true;
  }
  return false;
}

/* ---------- push on 3D shapes: the ball travels across the model's surface ---------- */
interface Path3 { pts: number[][]; nrm: number[][]; cum: number[]; len: number; V: View; Rm: number }
const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const model3 = () => getModel(P.shape, S.obj.custom);
/** The canvas route dropped onto the model (where it lies over the model), ends extended clear of the surface. */
function pushPath3(): Path3 | null {
  const AD = S.AD, V = makeView(P), key = JSON.stringify(P.aPath) + ':' + P.aAngle + ':' + P.aBallR + ':' + [P.oX, P.oY, P.oSize, P.oRx, P.oRy, P.oRz, P.oPersp, P.shape].join(',');
  if (AD.cache?.p3Key === key) return AD.cache.p3;
  const m = model3(), base = screenPath(), step = Math.max(3, P.aBallR / 6), pts: number[][] = [], nrm: number[][] = [];
  for (let i = 1; i < base.length; i++) {
    const a = base[i - 1], b = base[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(L / step));
    for (let j = i === 1 ? 0 : 1; j <= k; j++) { const h = pick(m, V, a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k); if (h) { pts.push(h.p); nrm.push(h.n); } }
  }
  let out: Path3 | null = null;
  if (pts.length >= 2) {
    const Rm = P.aBallR / V.s;
    const ext = (a: number[], b: number[]) => { const d = norm(sub(a, b)); return [a[0] + d[0] * Rm * 2.2, a[1] + d[1] * Rm * 2.2, a[2] + d[2] * Rm * 2.2]; };
    const P3 = [ext(pts[0], pts[1]), ...pts, ext(pts[pts.length - 1], pts[pts.length - 2])], N3 = [nrm[0], ...nrm, nrm[nrm.length - 1]];
    const cum = [0]; for (let i = 1; i < P3.length; i++) cum.push(cum[i - 1] + Math.hypot(...sub(P3[i], P3[i - 1])));
    out = { pts: P3, nrm: N3, cum, len: cum[cum.length - 1], V, Rm };
  }
  if (AD.cache) { AD.cache.p3Key = key; AD.cache.p3 = out; }
  return out;
}
/** Ball centres on the surface at time t: [position, direction of travel, surface normal]. */
function ballsAt3(pp: Path3, t: number) {
  const loop = Math.max(0.5, P.aLoop), T = passEnd() * loop, B = Math.max(1, Math.round(P.aBalls)), gap = pp.Rm * 2.6, total = pp.len + (B - 1) * gap, out: number[][][] = [];
  if (t > T) return out;
  for (let k = 0; k < B; k++) {
    const s0 = (t / T) * total - k * gap; if (s0 < 0 || s0 > pp.len) continue;
    let i = 1; while (i < pp.cum.length - 1 && pp.cum[i] < s0) i++;
    const u = (s0 - pp.cum[i - 1]) / Math.max(1e-9, pp.cum[i] - pp.cum[i - 1]), a = pp.pts[i - 1], b = pp.pts[i];
    out.push([[a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u], norm(sub(b, a)), norm(pp.nrm[u < 0.5 ? i - 1 : i])]);
  }
  return out;
}
/** Rigid push on the surface: joints slide sideways along the surface, away from the ball's path, and stay. */
function pushFrames3(pp: Path3) {
  const AD = S.AD, g = S.G.graph, n = g.X3.length, pts = S.G.pts;
  const key = [P.aLoop, P.aBallR, P.aBalls, P.aTravel, P.aBack, P.aCollide, P.aGap, AD.cache.p3Key, pts.filter((p: any) => p.pin).map((p: any) => p.id).join(',')].join('|');
  if (AD.cache.pfKey === key) return AD.cache.pf;
  const m = model3(), fps = 60, loop = Math.max(0.5, P.aLoop), T = passEnd() * loop, F = Math.max(2, Math.ceil(T * fps)), dt = T / F, s = pp.V.s;
  const RX = g.X3, RY = g.Y3, RZ = g.Z3, x = Float64Array.from(RX), y = Float64Array.from(RY), z = Float64Array.from(RZ), N = Float64Array.from(g.N3);
  const frames = new Float32Array((F + 1) * n * 3), fixed = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (pts[i].pin) fixed[i] = 1;
  const sorted = Array.from(AD.restLen as Float64Array).sort((a, b) => a - b), med = sorted[sorted.length >> 1] || 20;
  const rr = new Float64Array(n); let maxR = 0;
  for (let i = 0; i < n; i++) { rr[i] = Math.max(AD.radii[i] || 0, med * 0.22) / s; maxR = Math.max(maxR, rr[i]); }
  const R = pp.Rm, gap = P.aGap / s;
  // each joint's side of the path, from where it sits at rest
  const sideOf = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    const p = [RX[i], RY[i], RZ[i]]; let best = Infinity, sd = 1;
    for (let k = 1; k < pp.pts.length; k++) {
      const a = pp.pts[k - 1], b = pp.pts[k], ab = sub(b, a), q = clamp01(dot(sub(p, a), ab) / (dot(ab, ab) || 1));
      const c = [a[0] + ab[0] * q, a[1] + ab[1] * q, a[2] + ab[2] * q], d = sub(p, c), dd = dot(d, d);
      if (dd < best) { best = dd; const sv = dot(d, cross(norm(ab), pp.nrm[k])); sd = sv > 0 ? 1 : sv < 0 ? -1 : hash(i, 3, 5) < 0.5 ? -1 : 1; }
    }
    sideOf[i] = sd;
  }
  const moved = new Uint8Array(n), cell = Math.max(1e-4, maxR * 2 + gap), grid = new Map<number, number[]>();
  const gk = (a: number, b: number, c: number) => (Math.floor(a / cell) + 4096) * 67108864 + (Math.floor(b / cell) + 4096) * 8192 + (Math.floor(c / cell) + 4096);
  const save = (f: number) => { const o = f * n * 3; for (let i = 0; i < n; i++) { frames[o + 3 * i] = x[i]; frames[o + 3 * i + 1] = y[i]; frames[o + 3 * i + 2] = z[i]; } };
  save(0);
  for (let f = 1; f <= F; f++) {
    moved.fill(0);
    for (const [b, tv, nb] of ballsAt3(pp, f * dt)) {
      const sdir = norm(cross(tv, nb));
      for (let i = 0; i < n; i++) {
        if (fixed[i]) continue;
        const d = [x[i] - b[0], y[i] - b[1], z[i] - b[2]], lim = R + rr[i] * 0.6;
        if (dot(d, d) >= lim * lim) continue;
        const a = dot(d, tv), l = dot(d, sdir), need = Math.sqrt(Math.max(0, lim * lim - a * a)), sg = sideOf[i];
        const mv = sg > 0 ? Math.max(0, sg * need - l) : Math.min(0, sg * need - l);
        if (!mv) continue;
        x[i] += sdir[0] * mv; y[i] += sdir[1] * mv; z[i] += sdir[2] * mv; moved[i] = 1;
      }
    }
    if (P.aCollide) for (let it = 0; it < 3; it++) {
      grid.clear();
      for (let i = 0; i < n; i++) { const kk = gk(x[i], y[i], z[i]); (grid.get(kk) || grid.set(kk, []).get(kk)!).push(i); }
      for (let i = 0; i < n; i++) {
        const cx = Math.floor(x[i] / cell), cy = Math.floor(y[i] / cell), cz = Math.floor(z[i] / cell);
        for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (let oz = -1; oz <= 1; oz++) {
          const l = grid.get((cx + ox + 4096) * 67108864 + (cy + oy + 4096) * 8192 + (cz + oz + 4096)); if (!l) continue;
          for (const j of l) {
            if (j <= i) continue;
            const dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i], d = Math.hypot(dx, dy, dz);
            const want = Math.min(rr[i] + rr[j] + gap, Math.hypot(RX[j] - RX[i], RY[j] - RY[i], RZ[j] - RZ[i]));
            if (d >= want || want <= 0) continue;
            const wi = fixed[i] ? 0 : 1, wj = fixed[j] ? 0 : 1, ws = wi + wj; if (!ws) continue;
            const c = (want - d) / ws / (d || 1);
            x[i] -= dx * c * wi; y[i] -= dy * c * wi; z[i] -= dz * c * wi; x[j] += dx * c * wj; y[j] += dy * c * wj; z[j] += dz * c * wj;
            if (wi) moved[i] = 1; if (wj) moved[j] = 1;
          }
        }
      }
    }
    // put moved joints back onto the surface
    for (let i = 0; i < n; i++) {
      if (!moved[i]) continue;
      const nx = N[3 * i], ny = N[3 * i + 1], nz = N[3 * i + 2], h = R * 0.5;
      const hit = raycast(m, [x[i] + nx * h, y[i] + ny * h, z[i] + nz * h], [-nx, -ny, -nz]);
      if (hit && hit.t < h * 3) { x[i] = hit.p[0]; y[i] = hit.p[1]; z[i] = hit.p[2]; N[3 * i] = hit.n[0]; N[3 * i + 1] = hit.n[1]; N[3 * i + 2] = hit.n[2]; }
    }
    save(f);
  }
  const pf = { frames, F, T };
  AD.cache.pfKey = key; AD.cache.pf = pf;
  return pf;
}
/** Path and ball rings on the canvas, for the editor overlay. */
export function pushGuide(t: number): { pts: number[][]; balls: number[][] } {
  if (!is3D()) return { pts: pushPath().pts, balls: ballsAt(t).map((b) => [b[0], b[1], P.aBallR]) };
  const pp = pushPath3(); if (!pp) return { pts: [], balls: [] };
  const o = [0, 0, 0, 0], V = spinDeg() ? viewNow() : pp.V;
  return {
    pts: pp.pts.map((q) => { project(V, q[0], q[1], q[2], o); return [o[0], o[1]]; }),
    balls: ballsAt3(pp, frac(t / Math.max(0.5, P.aLoop)) * Math.max(0.5, P.aLoop)).map(([b]) => { project(V, b[0], b[1], b[2], o); return [o[0], o[1], P.aBallR * o[3]]; }),
  };
}

/* ---------- posing ---------- */
/** Set the loaded object to time t (seconds). Repeats exactly every P.aLoop seconds. */
export function poseAt(t: number) {
  const AD = S.AD; if (!AD.ready) return;
  const g = S.G.graph, n = AD.restX.length, m = g.edges.length >> 1, X = g.X, Y = g.Y;
  X.set(AD.restX); Y.set(AD.restY);
  AD.e = AD.ee = AD.pop = AD.draw = AD.broken = null;
  AD.rad = AD.radii;
  const loop = Math.max(0.5, P.aLoop), cyc = Math.max(1, Math.round(P.aCycles)), phase = (t / loop) * cyc;
  const mode = P.aMode, spin = spinDeg();
  let P3: Float64Array | null = null; // push on a 3D shape: where each joint is on the model (re-projected when turned)

  if (mode === 'none') {
    // still: only the rotation (if any) moves it
  } else if (mode === 'signal') {
    const a = arrival(), w = clamp01(P.aWidth), S2 = Math.max(0.05, P.aSpread);
    // sharp front, softer tail
    const shape = (x: number) => { if (x >= w) return 0; const s = x / w; return s < 0.18 ? smooth(s / 0.18) : Math.pow(1 - (s - 0.18) / 0.82, 2); };
    const e = new Float32Array(n), ee = new Float32Array(m);
    for (let i = 0; i < n; i++) e[i] = shape(frac(phase - a[i] * S2));
    for (let k = 0; k < m; k++) ee[k] = shape(frac(phase - ((a[g.edges[2 * k]] + a[g.edges[2 * k + 1]]) / 2) * S2));
    AD.e = e; AD.ee = ee;
  } else if (mode === 'build' && P.aArrive !== 'draw') {
    const a = arrival();
    physicsBuild(t, loop / cyc, a, AD.cache.aKey);
  } else if (mode === 'build') {
    // classic: lines draw themselves in like a trim path; the speed curve sets the pace
    const a = arrival(), H = clamp01(P.aHold) * 0.9, A = (1 - H) / 2, L = Math.min(0.9, Math.max(0.02, P.aEdgeDur));
    const psi = frac(phase), drawing = psi < A, holding = psi >= A && psi < A + H;
    const p = drawing ? curveY(psi / A) : 1, q = drawing || holding ? 0 : curveY((psi - A - H) / A);
    const pop = new Float32Array(n), draw = new Float32Array(m * 2);
    for (let i = 0; i < n; i++) {
      const s = a[i] * (1 - L);
      pop[i] = drawing ? Math.max(0, easeOutBack(clamp01((p - s) / L))) : holding ? 1 : 1 - easeInOut(clamp01((q - s) / L));
    }
    for (let k = 0; k < m; k++) {
      const u = g.edges[2 * k], v = g.edges[2 * k + 1], fromU = a[u] <= a[v], s = Math.min(a[u], a[v]) * (1 - L);
      let lo = 0, hi = 1;
      if (drawing) hi = easeInOut(clamp01((p - s) / L)); else if (!holding) lo = easeInOut(clamp01((q - s) / L));
      // lo..hi measured from the end nearer the start
      draw[2 * k] = fromU ? lo : 1 - hi; draw[2 * k + 1] = fromU ? hi : 1 - lo;
    }
    AD.pop = pop; AD.draw = draw;
  } else if (mode === 'flow') {
    const loops = edgeLoops(), tail = Math.max(0.5, P.aTail);
    const ee = new Float32Array(m), e = new Float32Array(n);
    for (const L of loops) {
      const len = L.edges.length, span = L.closed ? len : len + tail, head = frac(phase + L.off) * span;
      for (let j = 0; j < len; j++) {
        let d = head - (j + 0.5);
        if (L.closed) d = ((d % len) + len) % len;
        const v = d >= 0 && d <= tail ? Math.pow(1 - d / tail, 1.6) : d < 0 && d > -0.6 ? 1 + d / 0.6 : 0;
        const k = L.edges[j]; if (v > ee[k]) ee[k] = v;
      }
    }
    for (let k = 0; k < m; k++) { const v = ee[k]; if (!v) continue; const a = g.edges[2 * k], b = g.edges[2 * k + 1]; if (v > e[a]) e[a] = v; if (v > e[b]) e[b] = v; }
    AD.e = e; AD.ee = ee;
  } else if (mode === 'push' && is3D()) {
    const pp = pushPath3();
    if (pp) {
      const { frames, F, T } = pushFrames3(pp), tt = frac(t / loop) * loop, gr = S.G.graph;
      const fr = Math.min(F, (tt / T) * F), f0 = Math.min(F - 1, Math.floor(fr)), u = fr - f0, o0 = f0 * n * 3, o1 = (f0 + 1) * n * 3;
      const back = Math.max(0.05, P.aBack), home = easeInOut(clamp01((tt / loop - (1 - back)) / back)), o = [0, 0, 0, 0];
      for (let i = 0; i < n; i++) {
        const c = [0, 1, 2].map((a) => { const v = frames[o0 + 3 * i + a] + (frames[o1 + 3 * i + a] - frames[o0 + 3 * i + a]) * u, r = a === 0 ? gr.X3[i] : a === 1 ? gr.Y3[i] : gr.Z3[i]; return v + (r - v) * home; });
        project(pp.V, c[0], c[1], c[2], o); X[i] = o[0]; Y[i] = o[1];
        if (spin) { if (!P3) P3 = new Float64Array(n * 3); P3[3 * i] = c[0]; P3[3 * i + 1] = c[1]; P3[3 * i + 2] = c[2]; }
      }
      // cut lines crossing the opened part of the path, measured on the canvas
      const p2 = pp.pts.map((q) => { project(pp.V, q[0], q[1], q[2], o); return [o[0], o[1]]; });
      const cum = [0]; for (let i = 1; i < p2.length; i++) cum.push(cum[i - 1] + Math.hypot(p2[i][0] - p2[i - 1][0], p2[i][1] - p2[i - 1][1]));
      const pp2 = { pts: p2, cum, len: cum[cum.length - 1] };
      let front = 0;
      if (tt >= T) front = pp2.len; else { for (const [b] of ballsAt3(pp, tt)) { project(pp.V, b[0], b[1], b[2], o); front = Math.max(front, nearestOnPath(pp2, o[0], o[1]).s); } front += P.aBallR * 0.4; }
      cutLines(pp2, front);
    }
  } else if (mode === 'push') {
    const { frames, F, T, ret, K, tear, join } = pushFrames(), tt = frac(t / loop) * loop;
    // after the pass the mesh holds still, then eases back together over the last part of the loop
    const back = Math.max(0.05, P.aBack), home = clamp01((tt / loop - (1 - back)) / back);
    const [fs, last, fr] = home > 0 ? [ret, K, home * K] : [frames, F, Math.min(F, (tt / T) * F)];
    const f0 = Math.min(last - 1, Math.floor(fr)), u = fr - f0, o0 = f0 * n * 2, o1 = (f0 + 1) * n * 2;
    for (let i = 0; i < n; i++) {
      X[i] = fs[o0 + 2 * i] + (fs[o1 + 2 * i] - fs[o0 + 2 * i]) * u; Y[i] = fs[o0 + 2 * i + 1] + (fs[o1 + 2 * i + 1] - fs[o0 + 2 * i + 1]) * u;
    }
    const pp = pushPath();
    let front = 0;
    if (tt >= T) front = pp.len; else { for (const bl of ballsAt(tt)) front = Math.max(front, nearestOnPath(pp, bl[0], bl[1]).s); front += P.aBallR * 0.4; }
    cutLines(pp, front, tear, home > 0 ? (e: number) => fr >= join[e] : undefined);
  } else if (mode === 'step') {
    const { w } = weights(), N = Math.max(1, Math.round(P.aBeats)) * cyc, sd = P.aSeed * 7919;
    const fb = (t / loop) * N, k = ((Math.floor(fb) % N) + N) % N, tau = frac(fb);
    const ease = P.aOvershoot ? easeOutBack : easeInOut;
    const u = ease(clamp01(tau / Math.max(0.02, P.aSnap)));
    const offAt = (i: number, beat: number, o: number[]) => {
      // the offset a joint holds at a beat: its most recent move at or before it (wrapping round the loop)
      for (let j = 0; j < N; j++) {
        const bb = (beat - j + N) % N;
        if (hash(i, bb, sd) < P.aShare) { const ang = hash(i, bb, sd + 1) * TAU, r = P.aAmp * Math.sqrt(hash(i, bb, sd + 2)); o[0] = Math.cos(ang) * r; o[1] = Math.sin(ang) * r; return o; }
      }
      o[0] = o[1] = 0; return o;
    };
    const A0 = [0, 0], B0 = [0, 0];
    for (let i = 0; i < n; i++) {
      if (!w[i]) continue;
      offAt(i, (k - 1 + N) % N, A0); offAt(i, k, B0);
      X[i] += w[i] * (A0[0] + (B0[0] - A0[0]) * u); Y[i] += w[i] * (A0[1] + (B0[1] - A0[1]) * u);
    }
    stiffen(X, Y, w, 0);
  } else {
    // drift: smooth motion field; moving the sample point around a circle in noise space makes it loop
    const { w, pins } = weights();
    const th = TAU * phase;
    const ox = Math.cos(th) * 0.9, oy = Math.sin(th) * 0.9, f = 1 / Math.max(20, P.aScale), sd = P.aSeed * 101;
    let cx = 0, cy = 0;
    const src = pins.length ? pins : Array.from({ length: n }, (_, i) => i);
    for (const i of src) { cx += AD.restX[i]; cy += AD.restY[i]; } cx /= src.length || 1; cy /= src.length || 1;
    const breath = Math.sin(th) * P.aBreath, jit = P.aJitter;
    for (let i = 0; i < n; i++) {
      const rx = AD.restX[i], ry = AD.restY[i];
      let dx = noise(rx * f + ox, ry * f + oy, sd) * (1 - jit), dy = noise(rx * f + ox + 53.1, ry * f + oy + 11.7, sd + 1) * (1 - jit);
      if (jit > 0) { dx += noise(i * 0.618 + ox * 1.7, i * 0.37 + oy * 1.7, sd + 2) * jit; dy += noise(i * 0.411 + ox * 1.7 + 7.7, i * 0.73 + oy * 1.7, sd + 3) * jit; }
      X[i] = rx + w[i] * (dx * P.aAmp + (rx - cx) * breath);
      Y[i] = ry + w[i] * (dy * P.aAmp + (ry - cy) * breath);
    }
    stiffen(X, Y, w, breath);
    const rad = new Float64Array(n);
    for (let i = 0; i < n; i++) rad[i] = AD.radii[i] * (1 + P.aPulse * Math.sin(th + hash(i, 7, sd) * TAU) * (pins.length ? 0.3 + 0.7 * w[i] : 1));
    AD.rad = rad;
  }
  // rotating 3D shape: the pose above is in the resting view; carry it into the turned view
  const view = S.G.view;
  if (spin && is3D()) {
    if (P3) { const V = view?.V || viewNow(), o = [0, 0, 0, 0]; for (let i = 0; i < n; i++) { project(V, P3[3 * i], P3[3 * i + 1], P3[3 * i + 2], o); X[i] = o[0]; Y[i] = o[1]; } }
    else if (view?.PX && view.PX.length === n) for (let i = 0; i < n; i++) { X[i] = view.PX[i] + (X[i] - AD.restX[i]); Y[i] = view.PY[i] + (Y[i] - AD.restY[i]); }
  }
  AN.t = t;
}

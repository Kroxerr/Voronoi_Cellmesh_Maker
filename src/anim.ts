// Animation. Entering Animate freezes each object's designed mesh: connections, faces, circle sizes, markers.
// Every mode loops seamlessly over P.aLoop seconds:
//   signal  pulses travel along the lines from start points; joints and lines light up as they pass
//   build   lines draw themselves in from the start points, joints pop in, hold, then everything retracts
//   flow    highlights slide along edge loops (the rows a 3D artist would see in a quad mesh)
//   step    joints jump to new spots on a beat with snappy easing, then hold
//   drift   the original organic motion field
// Per-object data lives in S.AD (swapped with the object); AN holds the shared clock.
import { S, LOOK, inval } from './state';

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

/* ---------- rest pose ---------- */
/** Freeze the loaded object's current design as the rest pose. Call after compute() so S.G and S.L are current. */
export function freeze() {
  const g = S.G.graph, n = S.G.pts.length, E = g.edges, m = E.length >> 1;
  const AD: any = { ready: true, ids: S.G.pts.map((p: any) => p.id), restX: g.X.slice(), restY: g.Y.slice(), radii: new Float64Array(n), restLen: new Float64Array(m), cache: {} };
  for (const c of S.L.circles) AD.radii[c.i] = c.r;
  AD.rad = AD.radii.slice();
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

/* ---------- posing ---------- */
/** Set the loaded object to time t (seconds). Repeats exactly every P.aLoop seconds. */
export function poseAt(t: number) {
  const AD = S.AD; if (!AD.ready) return;
  const g = S.G.graph, n = AD.restX.length, m = g.edges.length >> 1, X = g.X, Y = g.Y;
  X.set(AD.restX); Y.set(AD.restY);
  AD.e = AD.ee = AD.pop = AD.draw = null;
  AD.rad = AD.radii;
  const loop = Math.max(0.5, P.aLoop), cyc = Math.max(1, Math.round(P.aCycles)), phase = (t / loop) * cyc;
  const mode = P.aMode;

  if (mode === 'signal') {
    const a = arrival(), w = clamp01(P.aWidth), S2 = Math.max(0.05, P.aSpread);
    // sharp front, softer tail
    const shape = (x: number) => { if (x >= w) return 0; const s = x / w; return s < 0.18 ? smooth(s / 0.18) : Math.pow(1 - (s - 0.18) / 0.82, 2); };
    const e = new Float32Array(n), ee = new Float32Array(m);
    for (let i = 0; i < n; i++) e[i] = shape(frac(phase - a[i] * S2));
    for (let k = 0; k < m; k++) ee[k] = shape(frac(phase - ((a[g.edges[2 * k]] + a[g.edges[2 * k + 1]]) / 2) * S2));
    AD.e = e; AD.ee = ee;
  } else if (mode === 'build') {
    const a = arrival(), H = clamp01(P.aHold) * 0.9, A = (1 - H) / 2, L = Math.min(0.9, Math.max(0.02, P.aEdgeDur));
    const psi = frac(phase), drawing = psi < A, holding = psi >= A && psi < A + H;
    const p = drawing ? psi / A : 1, q = drawing || holding ? 0 : (psi - A - H) / A;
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
  AN.t = t;
}

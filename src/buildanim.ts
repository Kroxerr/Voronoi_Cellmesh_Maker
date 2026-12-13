// Build animation with physics. Joints appear in order of distance from the start points (along the lines),
// timed by an adjustable speed curve. Each new joint arrives with momentum (grown out of its neighbour, dropped
// from above, or flown in), overshoots, and the lines act like ropes: when stretched past their designed length
// they tug the joints they connect, so every arrival ripples through the structure before it settles.
// The retract plays the same idea backwards: outer joints let go first and get pulled back in.
//
// The physics is stepped at a fixed rate from the start of each repeat, so any time t always gives the same
// pose (scrubbing and export match playback). Moving forward steps on from where it was; going back restarts.
import { S } from './state';

const P: any = S.P;
const DT = 1 / 180;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v: number) => v * v * (3 - 2 * v);
const easeOutBack = (v: number) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(v - 1, 3) + c1 * Math.pow(v - 1, 2); };
function hash(x: number, y: number, s: number) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/* ---------- speed curve ---------- */
/** A cubic Bézier from (0,0) to (1,1) with handles (x1,y1) and (x2,y2), like CSS cubic-bezier.
 *  x is time through the build, y is how much of the mesh has appeared. */
export type Curve = [number, number, number, number];
export const CURVE_PRESETS: [string, Curve][] = [
  ['Linear', [0.25, 0.25, 0.75, 0.75]],
  ['Ease in', [0.55, 0, 1, 0.45]],
  ['Ease out', [0, 0.55, 0.45, 1]],
  ['In and out', [0.6, 0, 0.4, 1]],
  ['Burst', [0, 0.9, 0.1, 1]],
];
const N_LUT = 256;
let lutKey = '', lutX = new Float64Array(N_LUT + 1), lutY = new Float64Array(N_LUT + 1);
export function curveOf(): Curve {
  const c = P.aCurve;
  return Array.isArray(c) && c.length === 4 && c.every((v: any) => isFinite(v)) ? (c as Curve) : [0.6, 0, 0.4, 1];
}
function lut() {
  const c = curveOf(), key = c.join(',');
  if (key === lutKey) return;
  lutKey = key;
  const [x1, y1, x2, y2] = c.map(clamp01);
  for (let k = 0; k <= N_LUT; k++) {
    const s = k / N_LUT, u = 1 - s, b1 = 3 * u * u * s, b2 = 3 * u * s * s, b3 = s * s * s;
    lutX[k] = b1 * x1 + b2 * x2 + b3; lutY[k] = b1 * y1 + b2 * y2 + b3;
  }
  // keep both monotonic so lookups always work
  for (let k = 1; k <= N_LUT; k++) { if (lutX[k] < lutX[k - 1]) lutX[k] = lutX[k - 1]; if (lutY[k] < lutY[k - 1]) lutY[k] = lutY[k - 1]; }
}
const lookup = (from: Float64Array, to: Float64Array, v: number) => {
  if (v <= from[0]) return to[0];
  if (v >= from[N_LUT]) return to[N_LUT];
  let lo = 0, hi = N_LUT;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (from[mid] < v) lo = mid; else hi = mid; }
  const d = from[hi] - from[lo], u = d > 0 ? (v - from[lo]) / d : 0;
  return to[lo] + (to[hi] - to[lo]) * u;
};
/** How much has appeared (0–1) at time x (0–1) through the build. */
export const curveY = (x: number) => { lut(); return lookup(lutX, lutY, clamp01(x)); };
/** When (0–1 through the build) the share y has appeared. */
export const curveX = (y: number) => { lut(); return lookup(lutY, lutX, clamp01(y)); };

/* ---------- physics build ---------- */
interface Sim {
  key: string; n: number; T: number;
  restX: Float64Array; restY: Float64Array; par: Int32Array; order: Int32Array; tree: Int32Array; src: Uint8Array;
  tb: Float64Array; td: Float64Array; offX: Float64Array; offY: Float64Array;
  popIn: number; popOut: number; lineDur: number; Lmed: number; style: string;
  kA: number; cA: number; kE: number; cE: number; kD: number; cD: number; launch: number; w: number;
  // state
  k: number; X: Float64Array; Y: Float64Array; VX: Float64Array; VY: Float64Array; PX: Float64Array; PY: Float64Array;
  FX: Float64Array; FY: Float64Array; st: Uint8Array; eng: Uint8Array; te: Float64Array;
}

function setup(a: Float64Array, period: number, key: string): Sim {
  const AD = S.AD, g = S.G.graph, n = AD.restX.length, E = g.edges, m = E.length >> 1, L = AD.restLen as Float64Array;
  const restX = AD.restX as Float64Array, restY = AD.restY as Float64Array;
  // parent: the neighbour nearest the start (the joint this one grows out of)
  const par = new Int32Array(n).fill(-1);
  for (let k = 0; k < m; k++) {
    const u = E[2 * k], v = E[2 * k + 1];
    if (a[u] < a[v] && (par[v] < 0 || a[u] < a[par[v]])) par[v] = u;
    if (a[v] < a[u] && (par[u] < 0 || a[v] < a[par[u]])) par[u] = v;
  }
  const tree = new Int32Array(m).fill(-1);
  for (let k = 0; k < m; k++) { const u = E[2 * k], v = E[2 * k + 1]; if (par[v] === u) tree[k] = v; else if (par[u] === v) tree[k] = u; }
  const order = Int32Array.from({ length: n }, (_, i) => i).sort((x, y) => a[x] - a[y]);
  const src = new Uint8Array(n); for (let i = 0; i < n; i++) src[i] = par[i] < 0 ? 1 : 0;
  const sorted = Array.from(L).sort((x, y) => x - y), Lmed = sorted[sorted.length >> 1] || 20;

  const H = clamp01(P.aHold) * 0.9, A = (1 - H) / 2, Ad = A * period, tR = (A + H) * period;
  const popIn = Math.min(0.32, Ad * 0.22), popOut = Math.min(0.3, Ad * 0.2), span = Math.max(0.01, Ad - popIn - Math.min(0.5, Ad * 0.25));
  const tb = new Float64Array(n), td = new Float64Array(n);
  for (let i = 0; i < n; i++) { tb[i] = span * curveX(a[i]); td[i] = tR + Math.max(0.01, Ad - popOut - 0.02) * curveX(1 - a[i]); }
  // where joints come from when they don't grow out of a neighbour
  const style = P.aArrive, offX = new Float64Array(n), offY = new Float64Array(n), D = Lmed * 3.5;
  for (let i = 0; i < n; i++) {
    if (style === 'drop') { offX[i] = (hash(i, 1, 9) - 0.5) * Lmed * 0.6; offY[i] = -D * (0.8 + 0.6 * hash(i, 2, 9)); }
    else { const ang = hash(i, 3, P.aSeed) * Math.PI * 2, r = D * (0.6 + 0.8 * hash(i, 4, P.aSeed)); offX[i] = Math.cos(ang) * r; offY[i] = Math.sin(ang) * r; }
  }
  const w = Math.PI * 2 * Math.max(0.3, P.aSnapHz), zeta = 1 - 0.93 * clamp01(P.aBounce), tug = clamp01(P.aTug);
  const kA = w * w, kE = tug * 2.4 * w * w, wd = w * 2;
  const sim: Sim = {
    key, n, T: period, restX, restY, par, order, tree, src, tb, td, offX, offY, popIn, popOut,
    lineDur: Math.max(0.06, clamp01(P.aEdgeDur) * Ad * 0.6), Lmed, style,
    kA, cA: 2 * zeta * w, kE, cE: 2 * 0.2 * Math.sqrt(kE), kD: wd * wd, cD: 2 * 0.85 * wd, launch: w * (0.35 + 0.9 * tug), w,
    k: 0, X: new Float64Array(n), Y: new Float64Array(n), VX: new Float64Array(n), VY: new Float64Array(n), PX: new Float64Array(n), PY: new Float64Array(n),
    FX: new Float64Array(n), FY: new Float64Array(n), st: new Uint8Array(n), eng: new Uint8Array(n), te: new Float64Array(n),
  };
  reset(sim);
  return sim;
}

/** Where an unborn (or gone) joint waits. */
function park(s: Sim, i: number) {
  if (s.style === 'grow') { const p = s.par[i]; if (p >= 0) { s.X[i] = s.X[p]; s.Y[i] = s.Y[p]; } else { s.X[i] = s.restX[i]; s.Y[i] = s.restY[i]; } }
  else { s.X[i] = s.restX[i] + s.offX[i]; s.Y[i] = s.restY[i] + s.offY[i]; }
  s.VX[i] = s.VY[i] = 0;
}
function reset(s: Sim) {
  s.k = 0; s.st.fill(0); s.eng.fill(0); s.te.fill(Infinity);
  for (const i of s.order) park(s, i);
  s.PX.set(s.X); s.PY.set(s.Y);
}

function step(s: Sim) {
  const t = s.k * DT, { n, X, Y, VX, VY, FX, FY, st, eng, restX, restY, par, tb, td } = s;
  const E = S.G.graph.edges, L = S.AD.restLen as Float64Array, m = E.length >> 1;
  // births, deaths
  for (const i of s.order) {
    if (st[i] === 0 && t >= tb[i]) {
      st[i] = 1;
      if (s.src[i]) { X[i] = restX[i]; Y[i] = restY[i]; VX[i] = VY[i] = 0; eng[i] = 1; s.te[i] = t; }
      else if (s.style === 'grow') {
        const p = par[i]; X[i] = X[p]; Y[i] = Y[p];
        VX[i] = (restX[i] - X[i]) * s.launch; VY[i] = (restY[i] - Y[i]) * s.launch;
      } else if (s.style === 'drop') { VX[i] = 0; VY[i] = -s.offY[i] * s.w * 0.25; }
      else { VX[i] = -s.offX[i] * s.launch * 0.3; VY[i] = -s.offY[i] * s.launch * 0.3; }
    }
    if (st[i] === 1 && t >= td[i]) { st[i] = 2; eng[i] = 0; }
    if (st[i] === 2 && t >= td[i] + s.popOut) st[i] = 3;
  }
  FX.fill(0); FY.fill(0);
  // each joint is held to its designed spot (or, letting go, pulled back to where it came from)
  for (let i = 0; i < n; i++) {
    if (st[i] === 1) {
      const k = s.src[i] ? s.kA * 3 : s.kA;
      FX[i] += k * (restX[i] - X[i]) - s.cA * VX[i]; FY[i] += k * (restY[i] - Y[i]) - s.cA * VY[i];
    } else if (st[i] === 2) {
      let tx: number, ty: number;
      if (s.style === 'grow') { const p = par[i]; if (p >= 0) { tx = X[p]; ty = Y[p]; } else { tx = restX[i]; ty = restY[i]; } }
      else { tx = restX[i] + s.offX[i]; ty = restY[i] + (s.style === 'drop' ? -s.offY[i] : s.offY[i]); } // dropped joints fall on down
      FX[i] += s.kD * (tx - X[i]) - s.cD * VX[i]; FY[i] += s.kD * (ty - Y[i]) - s.cD * VY[i];
    }
  }
  // lines are ropes: they only pull, and only when stretched past their designed length
  if (s.kE > 0) for (let k = 0; k < m; k++) {
    const u = E[2 * k], v = E[2 * k + 1];
    const on = (eng[u] && eng[v]) || (s.style === 'grow' && s.tree[k] >= 0 && st[u] === 1 && st[v] === 1);
    if (!on) continue;
    const dx = X[v] - X[u], dy = Y[v] - Y[u], d = Math.hypot(dx, dy), stretch = d - L[k];
    if (stretch <= 0 || d < 1e-9) continue;
    const ux = dx / d, uy = dy / d, rel = (VX[v] - VX[u]) * ux + (VY[v] - VY[u]) * uy;
    const f = Math.max(0, s.kE * stretch + s.cE * rel);
    FX[u] += f * ux; FY[u] += f * uy; FX[v] -= f * ux; FY[v] -= f * uy;
  }
  for (let i = 0; i < n; i++) {
    if (st[i] !== 1 && st[i] !== 2) continue;
    VX[i] += FX[i] * DT; VY[i] += FY[i] * DT; X[i] += VX[i] * DT; Y[i] += VY[i] * DT;
  }
  for (const i of s.order) if (st[i] === 0 || st[i] === 3) park(s, i);
  // a joint clicks in (its lines connect) once it reaches its spot
  const near = s.Lmed * 0.3, late = 0.5 / Math.max(0.3, P.aSnapHz);
  for (let i = 0; i < n; i++) {
    if (st[i] !== 1 || eng[i]) continue;
    if (Math.hypot(X[i] - restX[i], Y[i] - restY[i]) < near || t - tb[i] > late) { eng[i] = 1; s.te[i] = t; }
  }
  s.k++;
}

/** Pose the loaded object for the physics build at time t. `a` is each joint's 0–1 distance from the start. */
export function physicsBuild(t: number, period: number, a: Float64Array, aKey: string) {
  const AD = S.AD, g = S.G.graph, n = AD.restX.length, m = g.edges.length >> 1, X = g.X, Y = g.Y;
  const key = [aKey, period, P.aHold, P.aEdgeDur, P.aArrive, P.aTug, P.aBounce, P.aSnapHz, P.aSeed, curveOf().join(','), n, m].join('|');
  let s: Sim = AD.cache.bSim;
  if (!s || s.key !== key) s = AD.cache.bSim = setup(a, period, key);
  const tt = ((t % period) + period) % period, k0 = Math.floor(tt / DT);
  if (s.k > k0 + 1) reset(s);
  while (s.k < k0 + 1) { if (s.k === k0) { s.PX.set(s.X); s.PY.set(s.Y); } step(s); }
  const u = clamp01(tt / DT - k0);
  for (let i = 0; i < n; i++) { X[i] = s.PX[i] + (s.X[i] - s.PX[i]) * u; Y[i] = s.PY[i] + (s.Y[i] - s.PY[i]) * u; }

  // circle sizes: pop in with a little overshoot, shrink away when letting go
  const pop = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (tt < s.tb[i]) continue;
    let v = Math.max(0, easeOutBack(clamp01((tt - s.tb[i]) / s.popIn)));
    if (tt >= s.td[i]) v *= 1 - smooth(clamp01((tt - s.td[i]) / s.popOut));
    pop[i] = v;
  }
  // lines: the one a joint grows along stretches out with it; the rest draw in once both ends have clicked in
  const draw = new Float32Array(m * 2), E = g.edges, te = s.te;
  for (let k = 0; k < m; k++) {
    const u2 = E[2 * k], v2 = E[2 * k + 1], c = s.tree[k];
    if (s.style === 'grow' && c >= 0) {
      if (tt >= s.tb[c] && tt < s.td[c] + s.popOut) { draw[2 * k] = 0; draw[2 * k + 1] = 1; }
      continue;
    }
    const ts = Math.max(te[u2], te[v2]); if (!(tt >= ts)) continue;
    const fromU = te[u2] <= te[v2], tk = Math.min(s.td[u2], s.td[v2]);
    const f = smooth(clamp01((tt - ts) / s.lineDur)), gone = tt > tk ? smooth(clamp01((tt - tk) / s.lineDur)) : 0, len = Math.min(f, 1 - gone);
    if (len <= 0) continue;
    if (fromU) { draw[2 * k] = 0; draw[2 * k + 1] = len; } else { draw[2 * k] = 1 - len; draw[2 * k + 1] = 1; }
  }
  AD.pop = pop; AD.draw = draw;
}

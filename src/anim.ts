// Idle animation. Entering Animate freezes the designed mesh: connections, faces, circle sizes and markers.
// Each frame moves every vertex by a smooth motion field that loops seamlessly over P.aLoop seconds.
// Pinned points stay still, and movement fades in with distance from the nearest pin.
import { S, LOOK, inval } from './state';

const P = S.P;
const TAU = Math.PI * 2;

export const AN = {
  on: false,
  playing: true,
  t: 0,                                   // seconds into the loop
  restX: new Float64Array(0), restY: new Float64Array(0),
  radii: new Float64Array(0),             // frozen circle radii per point index (0 = no circle)
  rad: new Float64Array(0),               // radii for the current frame (with pulse)
  ids: [] as number[],                    // point id per index, to notice a rebuild
  restLen: new Float64Array(0),           // designed length of every edge, for line stiffness
};

/* ---------- periodic smooth noise ---------- */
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

/** Freeze the current design as the rest pose. Call after compute() so S.G and S.L are current. */
export function freeze() {
  const g = S.G.graph, n = S.G.pts.length;
  AN.restX = g.X.slice(); AN.restY = g.Y.slice();
  AN.ids = S.G.pts.map((p: any) => p.id);
  AN.radii = new Float64Array(n);
  for (const c of S.L.circles) AN.radii[c.i] = c.r;
  AN.rad = AN.radii.slice();
  const E = g.edges, m = E.length >> 1;
  AN.restLen = new Float64Array(m);
  for (let k = 0; k < m; k++) { const u = E[2 * k], v = E[2 * k + 1]; AN.restLen[k] = Math.hypot(AN.restX[v] - AN.restX[u], AN.restY[v] - AN.restY[u]); }
}

/** Pull every line back toward its designed length, so the mesh flexes at the joints instead of stretching like a fluid.
 *  Stateless (starts from this frame's drift every time), so the loop stays seamless. Pinned points never move. */
function stiffen(X: Float64Array, Y: Float64Array, w: Float64Array, breath: number) {
  const k = Math.min(1, Math.max(0, P.aStiff)), E = S.G.graph.edges, L = AN.restLen, m = E.length >> 1;
  if (k <= 0 || L.length !== m) return;
  const iters = 16, s = 1 - Math.pow(1 - k, 1 / iters); // same overall strength whatever the iteration count
  for (let it = 0; it < iters; it++) {
    // alternate direction so no corner of the mesh is favoured
    const fwd = (it & 1) === 0;
    for (let q = 0; q < m; q++) {
      const e = fwd ? q : m - 1 - q, u = E[2 * e], v = E[2 * e + 1], wu = w[u], wv = w[v], ws = wu + wv;
      if (ws <= 0) continue;
      const dx = X[v] - X[u], dy = Y[v] - Y[u], d = Math.hypot(dx, dy);
      if (d < 1e-9) continue;
      const target = L[e] * (1 + breath * ws * 0.5); // breathing still scales the lines
      const c = ((d - target) / d) * (s / ws);
      X[u] += dx * c * wu; Y[u] += dy * c * wu;
      X[v] -= dx * c * wv; Y[v] -= dy * c * wv;
    }
  }
}
/** Put the mesh back at rest (leaving Animate). */
export function thaw() {
  if (S.G && AN.restX.length === S.G.graph.X.length) { S.G.graph.X.set(AN.restX); S.G.graph.Y.set(AN.restY); }
  AN.on = false;
  inval(LOOK, false);
}
/** True if the mesh was rebuilt since the freeze (e.g. undoing a pin), so the rest pose must be taken again. */
export const stale = () => !S.G || S.G.pts.length !== AN.ids.length || S.G.pts.some((p: any, i: number) => p.id !== AN.ids[i]);

/** Weight 0 at a pin, easing to 1 at the falloff distance. With no pins everything moves freely. */
function weights() {
  const pts = S.G.pts, n = pts.length, w = new Float64Array(n).fill(1);
  const pins: number[] = []; for (let i = 0; i < n; i++) if (pts[i].pin) pins.push(i);
  if (!pins.length) return { w, pins };
  const R = Math.max(1, P.aReach);
  for (let i = 0; i < n; i++) {
    let d = Infinity; for (const j of pins) { const dd = Math.hypot(AN.restX[i] - AN.restX[j], AN.restY[i] - AN.restY[j]); if (dd < d) d = dd; }
    const t = Math.min(1, d / R); w[i] = t * t * (3 - 2 * t);
  }
  return { w, pins };
}

/** Move the frozen mesh to time t (seconds). The motion repeats exactly every P.aLoop seconds. */
export function poseAt(t: number) {
  const g = S.G.graph, n = AN.restX.length, X = g.X, Y = g.Y;
  const { w, pins } = weights();
  const th = (TAU * t * Math.max(1, Math.round(P.aCycles))) / Math.max(0.5, P.aLoop);
  // moving the sample point around a circle in noise space makes the motion loop
  const ox = Math.cos(th) * 0.9, oy = Math.sin(th) * 0.9, f = 1 / Math.max(20, P.aScale), sd = P.aSeed * 101;
  let cx = 0, cy = 0;
  const src = pins.length ? pins : Array.from({ length: n }, (_, i) => i);
  for (const i of src) { cx += AN.restX[i]; cy += AN.restY[i]; } cx /= src.length || 1; cy /= src.length || 1;
  const breath = Math.sin(th) * P.aBreath, jit = P.aJitter;
  for (let i = 0; i < n; i++) {
    const rx = AN.restX[i], ry = AN.restY[i];
    // shared field: neighbouring joints move together
    let dx = noise(rx * f + ox, ry * f + oy, sd) * (1 - jit), dy = noise(rx * f + ox + 53.1, ry * f + oy + 11.7, sd + 1) * (1 - jit);
    // own wobble per joint
    if (jit > 0) { dx += noise(i * 0.618 + ox * 1.7, i * 0.37 + oy * 1.7, sd + 2) * jit; dy += noise(i * 0.411 + ox * 1.7 + 7.7, i * 0.73 + oy * 1.7, sd + 3) * jit; }
    X[i] = rx + w[i] * (dx * P.aAmp + (rx - cx) * breath);
    Y[i] = ry + w[i] * (dy * P.aAmp + (ry - cy) * breath);
  }
  stiffen(X, Y, w, breath);
  for (let i = 0; i < n; i++) AN.rad[i] = AN.radii[i] * (1 + P.aPulse * Math.sin(th + hash(i, 7, sd) * TAU) * (pins.length ? 0.3 + 0.7 * w[i] : 1));
  AN.t = t;
}

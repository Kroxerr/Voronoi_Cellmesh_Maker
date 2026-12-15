// 3D core for 3D objects: model shapes (sphere, cube, torus, icosahedron, cylinder, imported OBJ),
// the view transform onto the canvas, ray picking on the model, closest points and a small software
// depth buffer used to decide which parts of the cellmesh are hidden behind the model (culled).
//
// Model space: the shape is centred on the origin and fits a sphere of radius 1, y up.
// View space: pixels, x right, y up, z toward the viewer. Screen: canvas pixels, y down.

export interface Model {
  pos: Float64Array;   // xyz per vertex
  idx: Uint32Array;    // 3 vertex indices per triangle
  fn: Float64Array;    // face normal per triangle
  area: Float64Array;  // triangle areas (for even sampling)
  bvh: BVH;
}
export interface View {
  R: number[];         // 3×3 rotation, row major (model → view)
  s: number;           // pixels per model unit
  ox: number; oy: number; // canvas position of the model origin
  D: number;           // camera distance in px (0 = orthographic)
}

/* ---------------- shapes ---------------- */
function finish(pos: number[], idx: number[]): Model {
  const P = Float64Array.from(pos), I = Uint32Array.from(idx), t = I.length / 3;
  const fn = new Float64Array(t * 3), area = new Float64Array(t);
  for (let f = 0; f < t; f++) {
    const a = I[3 * f] * 3, b = I[3 * f + 1] * 3, c = I[3 * f + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    area[f] = l / 2; nx /= l; ny /= l; nz /= l; fn[3 * f] = nx; fn[3 * f + 1] = ny; fn[3 * f + 2] = nz;
  }
  const m: Model = { pos: P, idx: I, fn, area, bvh: null as any };
  m.bvh = buildBVH(m);
  return m;
}
/** Make every triangle face away from the centre (all built-in shapes are star-shaped except the torus, which orients itself). */
function outward(pos: number[], idx: number[]) {
  for (let f = 0; f < idx.length; f += 3) {
    const a = idx[f] * 3, b = idx[f + 1] * 3, c = idx[f + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const cx = pos[a] + pos[b] + pos[c], cy = pos[a + 1] + pos[b + 1] + pos[c + 1], cz = pos[a + 2] + pos[b + 2] + pos[c + 2];
    if (nx * cx + ny * cy + nz * cz < 0) { const t = idx[f + 1]; idx[f + 1] = idx[f + 2]; idx[f + 2] = t; }
  }
}
function icosahedron() {
  const t = (1 + Math.sqrt(5)) / 2, l = Math.hypot(1, t);
  const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].flat().map((x) => x / l);
  const f = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  return { v, f };
}
function sphere(sub = 3) {
  let { v, f } = icosahedron();
  for (let s = 0; s < sub; s++) {
    const mid = new Map<string, number>(), nf: number[] = [];
    const m = (a: number, b: number) => {
      const k = a < b ? a + ',' + b : b + ',' + a; let i = mid.get(k);
      if (i === undefined) { const x = v[3 * a] + v[3 * b], y = v[3 * a + 1] + v[3 * b + 1], z = v[3 * a + 2] + v[3 * b + 2], l = Math.hypot(x, y, z); i = v.length / 3; v.push(x / l, y / l, z / l); mid.set(k, i); }
      return i;
    };
    for (let i = 0; i < f.length; i += 3) { const a = f[i], b = f[i + 1], c = f[i + 2], ab = m(a, b), bc = m(b, c), ca = m(c, a); nf.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca); }
    f = nf;
  }
  return { v, f };
}
function cube() {
  const h = 1 / Math.sqrt(3), v: number[] = [], f: number[] = [], N = 2;
  // each face has its own vertices so it shades flat; split 2×2 so the depth buffer has more detail
  for (let ax = 0; ax < 3; ax++) for (const sg of [1, -1]) {
    const u = (ax + 1) % 3, w = (ax + 2) % 3, base = v.length / 3;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { const p = [0, 0, 0]; p[ax] = sg * h; p[u] = ((i / N) * 2 - 1) * h; p[w] = ((j / N) * 2 - 1) * h; v.push(p[0], p[1], p[2]); }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = base + j * (N + 1) + i; f.push(a, a + 1, a + N + 2, a, a + N + 2, a + N + 1); }
  }
  return { v, f };
}
function torus(R = 0.68, r = 0.32, nu = 48, nv = 20) {
  const v: number[] = [], f: number[] = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const u = (i / nu) * Math.PI * 2, w = (j / nv) * Math.PI * 2;
    v.push((R + r * Math.cos(w)) * Math.cos(u), r * Math.sin(w), (R + r * Math.cos(w)) * Math.sin(u));
  }
  const id = (i: number, j: number) => ((i + nu) % nu) * nv + ((j + nv) % nv);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) f.push(id(i, j), id(i, j + 1), id(i + 1, j + 1), id(i, j), id(i + 1, j + 1), id(i + 1, j));
  // orient by the tube direction (outward from the tube's centre circle)
  for (let k = 0; k < f.length; k += 3) {
    const a = f[k] * 3, b = f[k + 1] * 3, c = f[k + 2] * 3;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const cx = (v[a] + v[b] + v[c]) / 3, cy = (v[a + 1] + v[b + 1] + v[c + 1]) / 3, cz = (v[a + 2] + v[b + 2] + v[c + 2]) / 3, rl = Math.hypot(cx, cz) || 1;
    const ox = cx - (cx / rl) * R, oz = cz - (cz / rl) * R;
    if (nx * ox + ny * cy + nz * oz < 0) { const t = f[k + 1]; f[k + 1] = f[k + 2]; f[k + 2] = t; }
  }
  return { v, f };
}
function cylinder(r = 0.6, hh = 0.8, n = 48, rings = 4) {
  const v: number[] = [], f: number[] = [];
  for (let j = 0; j <= rings; j++) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; v.push(Math.cos(a) * r, -hh + (2 * hh * j) / rings, Math.sin(a) * r); }
  for (let j = 0; j < rings; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + ((i + 1) % n); f.push(a, b, b + n, a, b + n, a + n); }
  // caps as fans with their own vertices so the rims shade sharply
  for (const sg of [-1, 1]) {
    const c = v.length / 3; v.push(0, sg * hh, 0); const base = v.length / 3;
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; v.push(Math.cos(a) * r, sg * hh, Math.sin(a) * r); }
    for (let i = 0; i < n; i++) f.push(c, base + i, base + ((i + 1) % n));
  }
  return { v, f };
}

export const SHAPES3: [string, string][] = [['sphere', 'Sphere'], ['cube', 'Cube'], ['torus', 'Torus'], ['ico', 'Icosahedron'], ['cylinder', 'Cylinder']];
const cache = new Map<string, Model>();
/** The model for a shape name, or for imported data (custom). */
export function getModel(shape: string, custom?: { v: number[]; f: number[]; name: string } | null): Model {
  if (shape === 'custom' && custom) { const k = 'custom:' + custom.name + ':' + custom.v.length + ':' + custom.f.length; let m = cache.get(k); if (!m) { m = finish(custom.v, custom.f); cache.set(k, m); } return m; }
  let m = cache.get(shape);
  if (!m) {
    const g = shape === 'cube' ? cube() : shape === 'torus' ? torus() : shape === 'ico' ? icosahedron() : shape === 'cylinder' ? cylinder() : sphere(3);
    if (shape !== 'torus') outward(g.v, g.f);
    m = finish(g.v, g.f); cache.set(shape, m);
  }
  return m;
}

/** Parse a Wavefront OBJ (vertices and faces only), centred and scaled to fit radius 1. */
export function parseOBJ(text: string, name: string): { v: number[]; f: number[]; name: string } {
  const v: number[] = [], f: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t[0] === 'v' && t.length >= 4) v.push(+t[1], +t[2], +t[3]);
    else if (t[0] === 'f' && t.length >= 4) {
      const nv = v.length / 3;
      const ids = t.slice(1).map((s) => { const i = parseInt(s.split('/')[0], 10); return i < 0 ? nv + i : i - 1; });
      for (let k = 1; k + 1 < ids.length; k++) f.push(ids[0], ids[k], ids[k + 1]);
    }
  }
  if (!v.length || !f.length) throw new Error('No faces found in that OBJ file.');
  if (f.some((i) => !(i >= 0 && i < v.length / 3) || Number.isNaN(i))) throw new Error('That OBJ file has faces pointing at missing vertices.');
  if (f.length / 3 > 80000) throw new Error('That model is too detailed (over 80,000 triangles). Decimate it first.');
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], v[i + a]); mx[a] = Math.max(mx[a], v[i + a]); }
  const c = [0, 1, 2].map((a) => (mn[a] + mx[a]) / 2); let r = 0;
  for (let i = 0; i < v.length; i += 3) r = Math.max(r, Math.hypot(v[i] - c[0], v[i + 1] - c[1], v[i + 2] - c[2]));
  r = r || 1;
  const out = v.map((x, i) => Math.round(((x - c[i % 3]) / r) * 1e5) / 1e5);
  return { v: out, f, name: name.replace(/\.obj$/i, '') };
}

/* ---------------- view ---------------- */
const rad = (d: number) => (d * Math.PI) / 180;
/** Rotation Rz · Rx · Ry (turntable: spin around y, then tilt, then roll). */
export function rotation(rx: number, ry: number, rz: number) {
  const [a, b, c] = [rad(rx), rad(ry), rad(rz)];
  const cx = Math.cos(a), sx = Math.sin(a), cy = Math.cos(b), sy = Math.sin(b), cz = Math.cos(c), sz = Math.sin(c);
  const Ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy], Rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx], Rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return mul(Rz, mul(Rx, Ry));
}
function mul(A: number[], B: number[]) { const C = new Array(9).fill(0); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[3 * i + j] += A[3 * i + k] * B[3 * k + j]; return C; }
/** The view of a 3D object. `spin` (degrees) turns it further for the Rotation animation, around the axis in P.aSpinAxis:
 *  turn = the shape's own up axis (a turntable), v / h = the canvas's vertical / horizontal axis, z = roll in the canvas plane. */
export function makeView(P: any, spin = 0): View {
  const s = Math.max(1, P.oSize / 2), p = Math.max(0, Math.min(1, P.oPersp));
  let R: number[];
  if (!spin) R = rotation(P.oRx, P.oRy, P.oRz);
  else if (P.aSpinAxis === 'v') R = mul(rotation(0, spin, 0), rotation(P.oRx, P.oRy, P.oRz));
  else if (P.aSpinAxis === 'h') R = mul(rotation(spin, 0, 0), rotation(P.oRx, P.oRy, P.oRz));
  else if (P.aSpinAxis === 'z') R = mul(rotation(0, 0, spin), rotation(P.oRx, P.oRy, P.oRz));
  else R = rotation(P.oRx, P.oRy + spin, P.oRz);
  return { R, s, ox: P.oX, oy: P.oY, D: p < 0.005 ? 0 : s * (1.15 + 14 * (1 - p) * (1 - p)) };
}
/** Project a model-space point. out = [screen x, screen y, view z (px, toward viewer), scale factor]. */
export function project(V: View, x: number, y: number, z: number, out: number[]) {
  const R = V.R, vx = (R[0] * x + R[1] * y + R[2] * z) * V.s, vy = (R[3] * x + R[4] * y + R[5] * z) * V.s, vz = (R[6] * x + R[7] * y + R[8] * z) * V.s;
  const k = V.D ? V.D / Math.max(1e-6, V.D - vz) : 1;
  out[0] = V.ox + vx * k; out[1] = V.oy - vy * k; out[2] = vz; out[3] = k;
  return out;
}
/** Model-space direction toward the viewer at a model point (for facing tests). */
export function toViewer(V: View, x: number, y: number, z: number): number[] {
  const R = V.R;
  if (!V.D) return [R[6], R[7], R[8]];
  // camera at (0,0,D) in view space → model space
  const cx = (R[6] * V.D) / V.s, cy = (R[7] * V.D) / V.s, cz = (R[8] * V.D) / V.s;
  return [cx - x, cy - y, cz - z];
}
/** The pick ray through a canvas point, in model space. */
export function ray(V: View, sx: number, sy: number) {
  const R = V.R, u = sx - V.ox, v = -(sy - V.oy);
  let o: number[], d: number[];
  if (V.D) { o = [0, 0, V.D]; d = [u, v, -V.D]; } else { o = [u, v, V.s * 10]; d = [0, 0, -1]; }
  // transpose of R takes view space back to model space
  const inv = (p: number[]) => [(R[0] * p[0] + R[3] * p[1] + R[6] * p[2]), (R[1] * p[0] + R[4] * p[1] + R[7] * p[2]), (R[2] * p[0] + R[5] * p[1] + R[8] * p[2])];
  const om = inv(o).map((x) => x / V.s), dm = inv(d);
  const l = Math.hypot(dm[0], dm[1], dm[2]) || 1;
  return { o: om, d: dm.map((x) => x / l) };
}

/* ---------------- BVH and ray picking ---------------- */
interface BVH { min: Float64Array; max: Float64Array; left: Int32Array; right: Int32Array; start: Int32Array; count: Int32Array; tris: Int32Array }
function buildBVH(m: Model): BVH {
  const t = m.idx.length / 3, P = m.pos, I = m.idx;
  const tris = Int32Array.from({ length: t }, (_, i) => i), cen = new Float64Array(t * 3);
  for (let f = 0; f < t; f++) for (let a = 0; a < 3; a++) cen[3 * f + a] = (P[I[3 * f] * 3 + a] + P[I[3 * f + 1] * 3 + a] + P[I[3 * f + 2] * 3 + a]) / 3;
  const cap = t * 2 + 1;
  const B: BVH = { min: new Float64Array(cap * 3), max: new Float64Array(cap * 3), left: new Int32Array(cap).fill(-1), right: new Int32Array(cap).fill(-1), start: new Int32Array(cap), count: new Int32Array(cap), tris };
  let nodes = 0;
  const build = (s: number, n: number): number => {
    const id = nodes++, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let k = s; k < s + n; k++) { const f = tris[k]; for (let c = 0; c < 3; c++) { const vi = I[3 * f + c] * 3; for (let a = 0; a < 3; a++) { const x = P[vi + a]; if (x < mn[a]) mn[a] = x; if (x > mx[a]) mx[a] = x; } } }
    for (let a = 0; a < 3; a++) { B.min[3 * id + a] = mn[a]; B.max[3 * id + a] = mx[a]; }
    B.start[id] = s; B.count[id] = n;
    if (n <= 4) return id;
    const ax = mx[0] - mn[0] > mx[1] - mn[1] ? (mx[0] - mn[0] > mx[2] - mn[2] ? 0 : 2) : mx[1] - mn[1] > mx[2] - mn[2] ? 1 : 2;
    const sub = Array.from(tris.subarray(s, s + n)).sort((x, y) => cen[3 * x + ax] - cen[3 * y + ax]);
    tris.set(sub, s);
    const h = n >> 1;
    B.left[id] = build(s, h); B.right[id] = build(s + h, n - h); B.count[id] = 0;
    return id;
  };
  build(0, t);
  return B;
}
function hitBox(B: BVH, id: number, o: number[], inv: number[], tmax: number) {
  let t0 = 0, t1 = tmax;
  for (let a = 0; a < 3; a++) {
    let ta = (B.min[3 * id + a] - o[a]) * inv[a], tb = (B.max[3 * id + a] - o[a]) * inv[a];
    if (ta > tb) { const x = ta; ta = tb; tb = x; }
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) return false;
  }
  return true;
}
/** Nearest hit of a model-space ray: { t, tri, p (point), n (face normal) } or null. */
export function raycast(m: Model, o: number[], d: number[]) {
  const B = m.bvh, P = m.pos, I = m.idx, inv = d.map((x) => 1 / (Math.abs(x) < 1e-12 ? 1e-12 : x));
  let best = Infinity, bestTri = -1;
  const stack = [0];
  while (stack.length) {
    const id = stack.pop()!;
    if (!hitBox(B, id, o, inv, best)) continue;
    if (B.count[id]) {
      for (let k = B.start[id]; k < B.start[id] + B.count[id]; k++) {
        const f = B.tris[k], a = I[3 * f] * 3, b = I[3 * f + 1] * 3, c = I[3 * f + 2] * 3;
        const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
        const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
        const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2]; if (Math.abs(det) < 1e-12) continue;
        const id2 = 1 / det, tv = [o[0] - P[a], o[1] - P[a + 1], o[2] - P[a + 2]];
        const u = (tv[0] * p[0] + tv[1] * p[1] + tv[2] * p[2]) * id2; if (u < 0 || u > 1) continue;
        const q = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]];
        const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * id2; if (v < 0 || u + v > 1) continue;
        const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * id2;
        if (t > 1e-7 && t < best) { best = t; bestTri = f; }
      }
    } else { stack.push(B.left[id], B.right[id]); }
  }
  if (bestTri < 0) return null;
  return { t: best, tri: bestTri, p: [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best], n: [m.fn[3 * bestTri], m.fn[3 * bestTri + 1], m.fn[3 * bestTri + 2]] };
}
/** Pick the model at a canvas point. */
export const pick = (m: Model, V: View, sx: number, sy: number) => { const r = ray(V, sx, sy); return raycast(m, r.o, r.d); };

/** Closest point on the model to p, with that triangle's normal (used to move points onto a new shape). */
export function closestPoint(m: Model, x: number, y: number, z: number) {
  const P = m.pos, I = m.idx, t = I.length / 3; let best = Infinity, bp = [x, y, z], bn = [0, 1, 0];
  for (let f = 0; f < t; f++) {
    const a = I[3 * f] * 3, b = I[3 * f + 1] * 3, c = I[3 * f + 2] * 3;
    const q = closestOnTri(x, y, z, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]);
    const d = (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2;
    if (d < best) { best = d; bp = q; bn = [m.fn[3 * f], m.fn[3 * f + 1], m.fn[3 * f + 2]]; }
  }
  return { p: bp, n: bn };
}
function closestOnTri(px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) {
  // Ericson, Real-Time Collision Detection 5.1.5
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az, apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return [ax, ay, az];
  const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return [bx, by, bz];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [ax + abx * v, ay + aby * v, az + abz * v]; }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return [cx, cy, cz];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [ax + acx * w, ay + acy * w, az + acz * w]; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return [bx + (cx - bx) * w, by + (cy - by) * w, bz + (cz - bz) * w]; }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return [ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w];
}

/** Random points spread evenly over the surface (area weighted), with their face normals. */
export function sampleSurface(m: Model, count: number, rnd: () => number) {
  const t = m.area.length, cum = new Float64Array(t); let s = 0;
  for (let f = 0; f < t; f++) { s += m.area[f]; cum[f] = s; }
  const out: { p: number[]; n: number[] }[] = [], P = m.pos, I = m.idx;
  for (let k = 0; k < count; k++) {
    const r = rnd() * s; let lo = 0, hi = t - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
    const f = lo; let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const a = I[3 * f] * 3, b = I[3 * f + 1] * 3, c = I[3 * f + 2] * 3;
    out.push({ p: [0, 1, 2].map((q) => P[a + q] + (P[b + q] - P[a + q]) * u + (P[c + q] - P[a + q]) * v), n: [m.fn[3 * f], m.fn[3 * f + 1], m.fn[3 * f + 2]] });
  }
  return out;
}
export const totalArea = (m: Model) => { let s = 0; for (let f = 0; f < m.area.length; f++) s += m.area[f]; return s; };

/* ---------------- depth buffer ---------------- */
export interface Depth { x0: number; y0: number; cell: number; w: number; h: number; buf: Float32Array }
/** Rasterise the model's depth (view z, larger is closer) on a coarse grid over its screen bounds. */
export function depthBuffer(m: Model, V: View, maxRes = 400): Depth {
  const n = m.pos.length / 3, sx = new Float64Array(n), sy = new Float64Array(n), q = new Float64Array(n), o = [0, 0, 0, 0];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    project(V, m.pos[3 * i], m.pos[3 * i + 1], m.pos[3 * i + 2], o);
    sx[i] = o[0]; sy[i] = o[1]; q[i] = V.D ? 1 / (V.D - o[2]) : o[2]; // 1/(D - z) is linear on screen
    if (o[0] < x0) x0 = o[0]; if (o[0] > x1) x1 = o[0]; if (o[1] < y0) y0 = o[1]; if (o[1] > y1) y1 = o[1];
  }
  const cell = Math.max(0.5, Math.max(x1 - x0, y1 - y0) / maxRes);
  x0 -= cell; y0 -= cell;
  const w = Math.ceil((x1 - x0) / cell) + 2, h = Math.ceil((y1 - y0) / cell) + 2, buf = new Float32Array(w * h).fill(-Infinity);
  const I = m.idx, t = I.length / 3;
  for (let f = 0; f < t; f++) {
    const a = I[3 * f], b = I[3 * f + 1], c = I[3 * f + 2];
    const ax = (sx[a] - x0) / cell, ay = (sy[a] - y0) / cell, bx = (sx[b] - x0) / cell, by = (sy[b] - y0) / cell, cx = (sx[c] - x0) / cell, cy = (sy[c] - y0) / cell;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(area) < 1e-12) continue;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area, w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area, w2 = 1 - w0 - w1;
      if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
      const qq = w0 * q[a] + w1 * q[b] + w2 * q[c], z = V.D ? V.D - 1 / qq : qq, k = y * w + x;
      if (z > buf[k]) buf[k] = z;
    }
  }
  return { x0, y0, cell, w, h, buf };
}
/** Is a point at (sx, sy) with view depth z in front of (or on) the model? */
export function visibleAt(Z: Depth, sx: number, sy: number, z: number, bias: number) {
  const x = Math.floor((sx - Z.x0) / Z.cell), y = Math.floor((sy - Z.y0) / Z.cell);
  if (x < 0 || y < 0 || x >= Z.w || y >= Z.h) return true;
  const b = Z.buf[y * Z.w + x];
  return b === -Infinity || z >= b - bias;
}

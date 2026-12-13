// Local mesh from painted points.
// Delaunay → keep only short edges (relative to local spacing) → keep well-shaped triangles →
// merge into quads and pentagons → add loose edges and bridges between islands → optional relax.
// 2D objects triangulate the canvas plane; 3D objects triangulate points on a model surface
// (surfaceTriangulation) and then share the same filtering and merging, measured in 3D.
import { Delaunay } from 'd3-delaunay';

export interface GraphOpts {
  reach: number;        // max edge length as a multiple of local spacing
  maxEdge: number;      // absolute cap in px, 0 = off
  sliver: number;       // drop triangles with a smaller minimum angle (degrees)
  crossGroups: boolean; // connect points of different colour groups
  loose: boolean;       // keep short edges that are not part of any triangle
  bridges: boolean;     // connect separate islands with their shortest links
  bridgeReach: number;  // longest bridge, as a multiple of median spacing
  quadAmt: number;      // share of triangle pairs merged into quads
  pentAmt: number;      // share of leftover triangles merged into pentagons
  mergeChaos: number;   // randomness in merge order
  seed: number;
  relax: number;        // smoothing of vertex positions along the mesh
  keepEdge?: (u: number, v: number) => boolean; // optional extra test (text objects: stay on the letters)
}
export interface Graph {
  X: Float64Array; Y: Float64Array;      // display positions (after relax; projected on screen for 3D)
  Z?: Float64Array;                       // 3D: model-space positions are X3, Y3, Z3
  X3?: Float64Array; Y3?: Float64Array; Z3?: Float64Array; N3?: Float64Array;
  faces: number[][];                      // 3, 4 or 5 vertex indices, consistent winding
  edges: number[];                        // flat pairs [u, v, ...] of every drawn line
  edgeKind: Uint8Array;                   // 0 face edge, 1 loose edge, 2 bridge
  nn: Float64Array;                       // distance to nearest neighbour
  deg: Uint16Array;                       // drawn edges per point
  islands: number;
  counts: number[];                       // faces with 3, 4, 5 sides
  del: number[];                          // every Delaunay edge (flat pairs), for neighbour lookups
}

function rng(seed: number) {
  let a = seed | 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const ek = (u: number, v: number) => (u < v ? u * 1048576 + v : v * 1048576 + u);

/** Largest deviation of a polygon's interior angles from `target` degrees, or -1 if it is not convex.
 *  Works in 3D (Z all zero for the canvas): convexity is judged against the polygon's own normal. */
function angleDev(P: number[], X: ArrayLike<number>, Y: ArrayLike<number>, Z: ArrayLike<number>, target: number) {
  const n = P.length; let sign = 0, dev = 0, nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; nx += (Y[a] - Y[b]) * (Z[a] + Z[b]); ny += (Z[a] - Z[b]) * (X[a] + X[b]); nz += (X[a] - X[b]) * (Y[a] + Y[b]); }
  const nl = Math.hypot(nx, ny, nz); if (nl < 1e-12) return -1;
  for (let i = 0; i < n; i++) {
    const a = P[(i - 1 + n) % n], b = P[i], c = P[(i + 1) % n];
    const ux = X[a] - X[b], uy = Y[a] - Y[b], uz = Z[a] - Z[b], vx = X[c] - X[b], vy = Y[c] - Y[b], vz = Z[c] - Z[b];
    const lu = Math.hypot(ux, uy, uz), lv = Math.hypot(vx, vy, vz);
    const cr = ((uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz) / nl;
    if (Math.abs(cr) < 1e-9 * Math.max(1e-12, lu * lv)) return -1;
    const s = Math.sign(cr); if (!sign) sign = s; else if (s !== sign) return -1;
    const ang = (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (lu * lv || 1)))) * 180) / Math.PI;
    dev = Math.max(dev, Math.abs(ang - target));
  }
  return dev;
}
const rotStart = (F: number[], s: number) => { const i = F.indexOf(s); return F.slice(i).concat(F.slice(0, i)); };
function mergeFaces(A: number[], B: number[], u: number, v: number) {
  const i = A.indexOf(u); if (A[(i + 1) % A.length] !== v) [u, v] = [v, u];
  return rotStart(A, v).concat(rotStart(B, u).slice(1, -1));
}
function minAngle(X: ArrayLike<number>, Y: ArrayLike<number>, Z: ArrayLike<number>, a: number, b: number, c: number) {
  const l = [Math.hypot(X[b] - X[c], Y[b] - Y[c], Z[b] - Z[c]), Math.hypot(X[a] - X[c], Y[a] - Y[c], Z[a] - Z[c]), Math.hypot(X[a] - X[b], Y[a] - Y[b], Z[a] - Z[b])];
  let m = 180;
  for (let k = 0; k < 3; k++) { const [p, q, r] = [l[k], l[(k + 1) % 3], l[(k + 2) % 3]]; const cos = (q * q + r * r - p * p) / (2 * q * r || 1); m = Math.min(m, (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI); }
  return m;
}

/** 2D: mesh of points on the canvas. */
export function buildGraph(px: Float64Array, py: Float64Array, grp: Int32Array, o: GraphOpts): Graph {
  const n = px.length;
  if (n < 2) return emptyGraph(px, py, n);
  const coords = new Float64Array(n * 2); for (let i = 0; i < n; i++) { coords[2 * i] = px[i]; coords[2 * i + 1] = py[i]; }
  const del = new Delaunay(coords), T = del.triangles, HE = del.halfedges;

  // all Delaunay edges (collinear input has no triangles, only a hull chain)
  const all: number[] = [];
  if (T.length) { for (let e = 0; e < HE.length; e++) { const o2 = HE[e]; if (o2 > e || o2 === -1) { const u = T[e], v = T[e % 3 === 2 ? e - 2 : e + 1]; all.push(u, v); } } }
  else { const h = del.hull; for (let i = 0; i + 1 < h.length; i++) all.push(h[i], h[i + 1]); }
  return finishGraph(px, py, null, grp, o, all, T);
}
const emptyGraph = (px: Float64Array, py: Float64Array, n: number): Graph => ({ X: px.slice(), Y: py.slice(), faces: [], edges: [], edgeKind: new Uint8Array(0), nn: new Float64Array(n), deg: new Uint16Array(n), islands: n, counts: [0, 0, 0], del: [] });

/** 3D: mesh of points lying on a model surface (model space), with a surface normal per point. */
export function buildGraph3(px: Float64Array, py: Float64Array, pz: Float64Array, nrm: Float64Array, grp: Int32Array, o: GraphOpts): Graph {
  const n = px.length;
  let g: Graph;
  if (n < 2) g = emptyGraph(px, py, n);
  else { const { all, tris } = surfaceTriangulation(px, py, pz, nrm); g = finishGraph(px, py, pz, grp, o, all, tris); }
  g.X3 = px; g.Y3 = py; g.Z3 = pz; g.N3 = nrm;
  g.X = new Float64Array(n); g.Y = new Float64Array(n); // filled by the projection
  return g;
}

/** Shared second half: filter by local spacing, keep good triangles, merge into quads/pentagons, loose edges, bridges, relax. */
function finishGraph(px: Float64Array, py: Float64Array, pz: Float64Array | null, grp: Int32Array, o: GraphOpts, all: number[], T: ArrayLike<number>): Graph {
  const n = px.length, is3 = !!pz, Z = pz || new Float64Array(n);
  const nn = new Float64Array(n).fill(Infinity), len = new Float64Array(all.length / 2);
  for (let k = 0; k < all.length; k += 2) { const u = all[k], v = all[k + 1], l = Math.hypot(px[u] - px[v], py[u] - py[v], Z[u] - Z[v]); len[k / 2] = l; if (l < nn[u]) nn[u] = l; if (l < nn[v]) nn[v] = l; }
  for (let i = 0; i < n; i++) if (!isFinite(nn[i])) nn[i] = 0;
  const sortedNN = Array.from(nn).filter((v) => v > 0).sort((a, b) => a - b), median = sortedNN[sortedNN.length >> 1] || 1;

  const okPair = (u: number, v: number) => o.crossGroups || grp[u] === grp[v];
  const kept = new Set<number>();
  for (let k = 0; k < all.length; k += 2) {
    const u = all[k], v = all[k + 1], l = len[k / 2], local = (nn[u] + nn[v]) / 2;
    if (l <= o.reach * local && (!o.maxEdge || is3 || l <= o.maxEdge) && okPair(u, v) && (!o.keepEdge || o.keepEdge(u, v))) kept.add(ek(u, v));
  }

  // triangles whose three edges survived and that aren't slivers
  const tris: number[][] = [];
  for (let t = 0; t < T.length / 3; t++) {
    const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
    if (kept.has(ek(a, b)) && kept.has(ek(b, c)) && kept.has(ek(a, c)) && minAngle(px, py, Z, a, b, c) >= o.sliver) tris.push([a, b, c]);
  }
  const inTri = new Set<number>(); for (const [a, b, c] of tris) { inTri.add(ek(a, b)); inTri.add(ek(b, c)); inTri.add(ek(a, c)); }

  // merge triangle pairs into quads, best-shaped first
  const r = rng(o.seed * 7 + 3);
  const triEdge = new Map<number, number[]>();
  tris.forEach((F, i) => { for (let k = 0; k < 3; k++) { const key = ek(F[k], F[(k + 1) % 3]); (triEdge.get(key) || triEdge.set(key, []).get(key)!).push(i); } });
  const pairs: [number, number, number, number, number[]][] = [];
  for (const [key, ts] of triEdge) {
    if (ts.length !== 2) continue;
    const u = Math.floor(key / 1048576), v = key % 1048576;
    const Q = mergeFaces(tris[ts[0]], tris[ts[1]], u, v);
    const dev = angleDev(Q, px, py, Z, 90); if (dev < 0) continue;
    const q = 1 - dev / 90;
    pairs.push([q + o.mergeChaos * (r() - 0.5) * 1.6, q, ts[0], ts[1], Q]);
  }
  pairs.sort((a, b) => b[0] - a[0]);
  const used = new Uint8Array(tris.length), faces: (number[] | null)[] = [];
  const maxQ = Math.round((o.quadAmt * tris.length) / 2); let cnt = 0;
  for (const [, q, t1, t2, Q] of pairs) { if (cnt >= maxQ) break; if (used[t1] || used[t2] || q < 0.12) continue; used[t1] = used[t2] = 1; faces.push(Q); cnt++; }
  tris.forEach((F, i) => { if (!used[i]) faces.push(F.slice()); });

  // pentagons: absorb leftover triangles into a neighbouring quad
  if (o.pentAmt > 0) {
    const emap = new Map<number, number[]>();
    faces.forEach((F, i) => F!.forEach((u, k) => { const key = ek(u, F![(k + 1) % F!.length]); (emap.get(key) || emap.set(key, []).get(key)!).push(i); }));
    const absorbed = new Uint8Array(faces.length), triIdx: number[] = [];
    faces.forEach((F, i) => { if (F!.length === 3) triIdx.push(i); });
    for (let i = triIdx.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [triIdx[i], triIdx[j]] = [triIdx[j], triIdx[i]]; }
    for (const t of triIdx) {
      if (r() >= o.pentAmt) continue;
      const F = faces[t]; if (!F) continue;
      let best: [number, number, number[]] | null = null;
      for (let k = 0; k < 3; k++) {
        const u = F[k], v = F[(k + 1) % 3];
        for (const gi of emap.get(ek(u, v)) || []) {
          const G = faces[gi]; if (gi === t || absorbed[gi] || !G || G.length !== 4) continue;
          const Pg = mergeFaces(F, G, u, v), dev = angleDev(Pg, px, py, Z, 108); if (dev < 0) continue;
          if (!best || dev < best[0]) best = [dev, gi, Pg];
        }
      }
      if (best) { faces[best[1]] = best[2]; faces[t] = null; absorbed[best[1]] = 1; }
    }
  }
  const outFaces = faces.filter(Boolean) as number[][];

  // drawn edges: face outlines, then loose edges, then bridges
  const edgeSet = new Set<number>(), edges: number[] = [], kind: number[] = [];
  const addEdge = (u: number, v: number, k: number) => { const key = ek(u, v); if (edgeSet.has(key)) return; edgeSet.add(key); edges.push(u, v); kind.push(k); };
  for (const F of outFaces) for (let i = 0; i < F.length; i++) addEdge(F[i], F[(i + 1) % F.length], 0);
  if (o.loose) for (let k = 0; k < all.length; k += 2) { const key = ek(all[k], all[k + 1]); if (kept.has(key) && !inTri.has(key)) addEdge(all[k], all[k + 1], 1); }

  const parent = new Int32Array(n); for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let k = 0; k < edges.length; k += 2) { const a = find(edges[k]), b = find(edges[k + 1]); if (a !== b) parent[a] = b; }
  if (o.bridges) {
    const order = Array.from({ length: len.length }, (_, i) => i).sort((a, b) => len[a] - len[b]);
    const limit = o.bridgeReach * median;
    for (const i of order) {
      if (len[i] > limit) break;
      const u = all[2 * i], v = all[2 * i + 1]; if (!okPair(u, v)) continue;
      const a = find(u), b = find(v); if (a === b) continue;
      parent[a] = b; addEdge(u, v, 2);
    }
  }
  let islands = 0; for (let i = 0; i < n; i++) if (find(i) === i) islands++;

  const deg = new Uint16Array(n); for (let k = 0; k < edges.length; k++) deg[edges[k]]++;
  // relax: move vertices toward the average of their neighbours, ends of chains stay put
  const X = px.slice(), Y = py.slice();
  if (o.relax > 0 && !is3) {
    const nb: number[][] = Array.from({ length: n }, () => []);
    for (let k = 0; k < edges.length; k += 2) { nb[edges[k]].push(edges[k + 1]); nb[edges[k + 1]].push(edges[k]); }
    let t = o.relax * 6;
    while (t > 1e-4) {
      const lam = 0.5 * Math.min(1, t); t -= 1;
      const nx = X.slice(), ny = Y.slice();
      for (let i = 0; i < n; i++) { if (nb[i].length < 2) continue; let sx = 0, sy = 0; for (const j of nb[i]) { sx += X[j]; sy += Y[j]; } nx[i] = X[i] + (sx / nb[i].length - X[i]) * lam; ny[i] = Y[i] + (sy / nb[i].length - Y[i]) * lam; }
      X.set(nx); Y.set(ny);
    }
  }
  const counts = [0, 0, 0]; for (const F of outFaces) counts[Math.min(F.length, 5) - 3]++;
  return { X, Y, faces: outFaces, edges, edgeKind: Uint8Array.from(kind), nn, deg, islands, counts, del: all };
}

/* ---------------- triangulating points on a surface ---------------- */
/**
 * Each point looks at its nearest neighbours, flattens them onto its tangent plane and takes a small
 * Delaunay triangulation there. A triangle is kept when at least two of its corners found it, which
 * stitches the local pieces into one surface mesh that follows the model, even around corners and holes.
 */
export function surfaceTriangulation(X: Float64Array, Y: Float64Array, Z: Float64Array, N: Float64Array) {
  const n = X.length, K = 14;
  // grid for neighbour search; cell from the typical spacing of points on the bounding box
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) { const p = [X[i], Y[i], Z[i]]; for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], p[a]); mx[a] = Math.max(mx[a], p[a]); } }
  const ext = Math.max(1e-6, mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
  // typical spacing from a sample of nearest-neighbour distances; a cell this size holds the K nearest in one ring
  let sp = 0; const smp = Math.min(n, 48);
  for (let s2 = 0; s2 < smp; s2++) { const i = Math.floor((s2 * n) / smp); let b = Infinity; for (let j = 0; j < n; j++) if (j !== i) { const d = (X[j] - X[i]) ** 2 + (Y[j] - Y[i]) ** 2 + (Z[j] - Z[i]) ** 2; if (d < b) b = d; } sp += Math.sqrt(b); }
  sp = sp / smp || ext / Math.sqrt(n);
  const cell = Math.max(ext / 400, sp * 2.4);
  // points bucketed by grid cell (sorted by cell key, with a start/end per occupied cell)
  const gi = (v: number, a: number) => Math.floor((v - mn[a]) / cell);
  const key = (x: number, y: number, z: number) => (x + 512) * 1048576 + (y + 512) * 1024 + (z + 512);
  const ck = new Float64Array(n), order = new Int32Array(n);
  for (let i = 0; i < n; i++) { ck[i] = key(gi(X[i], 0), gi(Y[i], 1), gi(Z[i], 2)); order[i] = i; }
  order.sort((p, q) => ck[p] - ck[q]);
  const span = new Map<number, number>(); // cell key → start*65536+count is too small; keep two maps
  const cnt = new Map<number, number>();
  for (let k = 0; k < n; k++) { const c = ck[order[k]]; if (!span.has(c)) { span.set(c, k); cnt.set(c, 0); } cnt.set(c, cnt.get(c)! + 1); }
  // K nearest by a small insertion-sorted buffer, growing the search ring until the K-th is inside it
  const bi = new Int32Array(K), bd = new Float64Array(K);
  const nearest = (i: number) => {
    const cx = gi(X[i], 0), cy = gi(Y[i], 1), cz = gi(Z[i], 2), xi = X[i], yi = Y[i], zi = Z[i];
    let found = 0;
    for (let r = 1; r <= 8; r++) {
      found = 0;
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
        const c = key(cx + dx, cy + dy, cz + dz), st = span.get(c); if (st === undefined) continue;
        const en = st + cnt.get(c)!;
        for (let k = st; k < en; k++) {
          const j = order[k]; if (j === i) continue;
          const d = (X[j] - xi) ** 2 + (Y[j] - yi) ** 2 + (Z[j] - zi) ** 2;
          if (found < K) { let q = found++; while (q > 0 && bd[q - 1] > d) { bd[q] = bd[q - 1]; bi[q] = bi[q - 1]; q--; } bd[q] = d; bi[q] = j; }
          else if (d < bd[K - 1]) { let q = K - 1; while (q > 0 && bd[q - 1] > d) { bd[q] = bd[q - 1]; bi[q] = bi[q - 1]; q--; } bd[q] = d; bi[q] = j; }
        }
      }
      if (found >= K && Math.sqrt(bd[K - 1]) <= r * cell) break;
    }
    return Array.from(bi.subarray(0, found));
  };
  const nbs: number[][] = new Array(n), nrm = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const sn = [N[3 * i], N[3 * i + 1], N[3 * i + 2]];
    // neighbours on the other side of a thin wall face the other way: leave them out
    const nb = nearest(i).filter((j) => N[3 * j] * sn[0] + N[3 * j + 1] * sn[1] + N[3 * j + 2] * sn[2] > -0.3);
    nbs[i] = nb;
    // tangent plane from the neighbourhood (smallest principal direction), facing like the surface normal
    let ax = X[i], ay = Y[i], az = Z[i]; for (const j of nb) { ax += X[j]; ay += Y[j]; az += Z[j]; }
    const c = nb.length + 1; ax /= c; ay /= c; az /= c;
    const C = [0, 0, 0, 0, 0, 0];
    for (const j of [i, ...nb]) { const x = X[j] - ax, y = Y[j] - ay, z = Z[j] - az; C[0] += x * x; C[1] += x * y; C[2] += x * z; C[3] += y * y; C[4] += y * z; C[5] += z * z; }
    const tr = C[0] + C[3] + C[5];
    let v = sn.slice();
    if (nb.length >= 3 && tr > 0) {
      for (let it = 0; it < 30; it++) {
        const w = [(tr - C[0]) * v[0] - C[1] * v[1] - C[2] * v[2], -C[1] * v[0] + (tr - C[3]) * v[1] - C[4] * v[2], -C[2] * v[0] - C[4] * v[1] + (tr - C[5]) * v[2]];
        const l = Math.hypot(w[0], w[1], w[2]) || 1; v = [w[0] / l, w[1] / l, w[2] / l];
      }
      if (v[0] * sn[0] + v[1] * sn[1] + v[2] * sn[2] < 0) v = v.map((x) => -x);
    }
    nrm[3 * i] = v[0]; nrm[3 * i + 1] = v[1]; nrm[3 * i + 2] = v[2];
  }
  const triVotes = new Map<string, number>(), edgeVotes = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const nb = nbs[i]; if (nb.length < 2) { for (const j of nb) edgeVotes.set(ek(i, j), (edgeVotes.get(ek(i, j)) || 0) + 1); continue; }
    const nx = nrm[3 * i], ny = nrm[3 * i + 1], nz = nrm[3 * i + 2];
    // tangent basis
    const t1 = Math.abs(nx) < 0.9 ? [0, nz, -ny] : [-nz, 0, nx]; const l1 = Math.hypot(t1[0], t1[1], t1[2]); t1[0] /= l1; t1[1] /= l1; t1[2] /= l1;
    const t2 = [ny * t1[2] - nz * t1[1], nz * t1[0] - nx * t1[2], nx * t1[1] - ny * t1[0]];
    const loc = new Float64Array((nb.length + 1) * 2);
    nb.forEach((j, k) => { const dx = X[j] - X[i], dy = Y[j] - Y[i], dz = Z[j] - Z[i]; loc[2 * k + 2] = dx * t1[0] + dy * t1[1] + dz * t1[2]; loc[2 * k + 3] = dx * t2[0] + dy * t2[1] + dz * t2[2]; });
    let T: Uint32Array;
    try { T = new Delaunay(loc).triangles; } catch { continue; }
    const ids = [i, ...nb];
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t], b = T[t + 1], cc = T[t + 2];
      if (a !== 0 && b !== 0 && cc !== 0) continue;
      const tri = [ids[a], ids[b], ids[cc]].sort((p, q) => p - q), k = tri.join(',');
      triVotes.set(k, (triVotes.get(k) || 0) + 1);
      for (const [p, q] of [[a, b], [b, cc], [cc, a]]) if (p === 0 || q === 0) { const e = ek(ids[p], ids[q]); edgeVotes.set(e, (edgeVotes.get(e) || 0) + 1); }
    }
  }
  // triangles found by at least two of their corners, wound to face outward
  let tris: number[][] = [];
  for (const [k, c] of triVotes) {
    if (c < 2) continue;
    const [a, b, d] = k.split(',').map(Number);
    const ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], vx = X[d] - X[a], vy = Y[d] - Y[a], vz = Z[d] - Z[a];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const mx2 = nrm[3 * a] + nrm[3 * b] + nrm[3 * d], my2 = nrm[3 * a + 1] + nrm[3 * b + 1] + nrm[3 * d + 1], mz2 = nrm[3 * a + 2] + nrm[3 * b + 2] + nrm[3 * d + 2];
    tris.push(cx * mx2 + cy * my2 + cz * mz2 >= 0 ? [a, b, d] : [a, d, b]);
  }
  // an edge may border at most two triangles: keep the best-shaped ones
  const qual = (t: number[]) => minAngle(X, Y, Z, t[0], t[1], t[2]);
  const byEdge = new Map<number, number[]>();
  tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const e = ek(t[k], t[(k + 1) % 3]); (byEdge.get(e) || byEdge.set(e, []).get(e)!).push(i); } });
  const drop = new Uint8Array(tris.length);
  for (const list of byEdge.values()) if (list.length > 2) list.sort((p, q) => qual(tris[q]) - qual(tris[p])).slice(2).forEach((i) => (drop[i] = 1));
  tris = tris.filter((_, i) => !drop[i]);
  const all: number[] = [], seen = new Set<number>();
  const add = (u: number, v: number) => { const e = ek(u, v); if (!seen.has(e)) { seen.add(e); all.push(u, v); } };
  for (const t of tris) for (let k = 0; k < 3; k++) add(t[k], t[(k + 1) % 3]);
  for (const [e, c] of edgeVotes) if (c >= 2) add(Math.floor(e / 1048576), e % 1048576);
  return { all, tris: tris.flat() };
}

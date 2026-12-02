// Local mesh from painted points.
// Delaunay → keep only short edges (relative to local spacing) → keep well-shaped triangles →
// merge into quads and pentagons → add loose edges and bridges between islands → optional relax.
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
}
export interface Graph {
  X: Float64Array; Y: Float64Array;      // display positions (after relax)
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

/** Largest deviation of a polygon's interior angles from `target` degrees, or -1 if it is not convex. */
function angleDev(P: number[], X: ArrayLike<number>, Y: ArrayLike<number>, target: number) {
  const n = P.length; let sign = 0, dev = 0;
  for (let i = 0; i < n; i++) {
    const a = P[(i - 1 + n) % n], b = P[i], c = P[(i + 1) % n];
    const ux = X[a] - X[b], uy = Y[a] - Y[b], vx = X[c] - X[b], vy = Y[c] - Y[b];
    const cr = ux * vy - uy * vx;
    if (Math.abs(cr) < 1e-9) return -1;
    const s = Math.sign(cr); if (!sign) sign = s; else if (s !== sign) return -1;
    const ang = (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)))) * 180) / Math.PI;
    dev = Math.max(dev, Math.abs(ang - target));
  }
  return dev;
}
const rotStart = (F: number[], s: number) => { const i = F.indexOf(s); return F.slice(i).concat(F.slice(0, i)); };
function mergeFaces(A: number[], B: number[], u: number, v: number) {
  const i = A.indexOf(u); if (A[(i + 1) % A.length] !== v) [u, v] = [v, u];
  return rotStart(A, v).concat(rotStart(B, u).slice(1, -1));
}
function minAngle(X: ArrayLike<number>, Y: ArrayLike<number>, a: number, b: number, c: number) {
  const l = [Math.hypot(X[b] - X[c], Y[b] - Y[c]), Math.hypot(X[a] - X[c], Y[a] - Y[c]), Math.hypot(X[a] - X[b], Y[a] - Y[b])];
  let m = 180;
  for (let k = 0; k < 3; k++) { const [p, q, r] = [l[k], l[(k + 1) % 3], l[(k + 2) % 3]]; const cos = (q * q + r * r - p * p) / (2 * q * r || 1); m = Math.min(m, (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI); }
  return m;
}

export function buildGraph(px: Float64Array, py: Float64Array, grp: Int32Array, o: GraphOpts): Graph {
  const n = px.length;
  const empty: Graph = { X: px.slice(), Y: py.slice(), faces: [], edges: [], edgeKind: new Uint8Array(0), nn: new Float64Array(n), deg: new Uint16Array(n), islands: n, counts: [0, 0, 0], del: [] };
  if (n < 2) return empty;
  const coords = new Float64Array(n * 2); for (let i = 0; i < n; i++) { coords[2 * i] = px[i]; coords[2 * i + 1] = py[i]; }
  const del = new Delaunay(coords), T = del.triangles, HE = del.halfedges;

  // all Delaunay edges (collinear input has no triangles, only a hull chain)
  const all: number[] = [];
  if (T.length) { for (let e = 0; e < HE.length; e++) { const o2 = HE[e]; if (o2 > e || o2 === -1) { const u = T[e], v = T[e % 3 === 2 ? e - 2 : e + 1]; all.push(u, v); } } }
  else { const h = del.hull; for (let i = 0; i + 1 < h.length; i++) all.push(h[i], h[i + 1]); }
  const nn = new Float64Array(n).fill(Infinity), len = new Float64Array(all.length / 2);
  for (let k = 0; k < all.length; k += 2) { const u = all[k], v = all[k + 1], l = Math.hypot(px[u] - px[v], py[u] - py[v]); len[k / 2] = l; if (l < nn[u]) nn[u] = l; if (l < nn[v]) nn[v] = l; }
  for (let i = 0; i < n; i++) if (!isFinite(nn[i])) nn[i] = 0;
  const sortedNN = Array.from(nn).filter((v) => v > 0).sort((a, b) => a - b), median = sortedNN[sortedNN.length >> 1] || 1;

  const okPair = (u: number, v: number) => o.crossGroups || grp[u] === grp[v];
  const kept = new Set<number>();
  for (let k = 0; k < all.length; k += 2) {
    const u = all[k], v = all[k + 1], l = len[k / 2], local = (nn[u] + nn[v]) / 2;
    if (l <= o.reach * local && (!o.maxEdge || l <= o.maxEdge) && okPair(u, v)) kept.add(ek(u, v));
  }

  // triangles whose three edges survived and that aren't slivers
  const tris: number[][] = [];
  for (let t = 0; t < T.length / 3; t++) {
    const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
    if (kept.has(ek(a, b)) && kept.has(ek(b, c)) && kept.has(ek(a, c)) && minAngle(px, py, a, b, c) >= o.sliver) tris.push([a, b, c]);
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
    const dev = angleDev(Q, px, py, 90); if (dev < 0) continue;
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
          const Pg = mergeFaces(F, G, u, v), dev = angleDev(Pg, px, py, 108); if (dev < 0) continue;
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
  if (o.relax > 0) {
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

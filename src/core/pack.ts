// Grow-until-touching circle packing.
// Every circle starts at radius 0 and grows at its own rate. When two growing circles meet
// (leaving `gap` between them) both stop; a growing circle also stops when it meets a stopped one.
// Event-driven, so the result is exact for neighbours within two Delaunay rings.

class Heap {
  a: number[][] = [];
  push(v: number[]) { const a = this.a; a.push(v); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() {
    const a = this.a, top = a[0], last = a.pop()!;
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top;
  }
  get size() { return this.a.length; }
}

/**
 * @param X, Y   circle centres
 * @param del    Delaunay edges as flat pairs (neighbour candidates)
 * @param gap    minimum space left between touching circles
 * @param rate   growth rate per circle (1 = uniform)
 * @param maxR   largest allowed radius (Infinity for none)
 * @param Z      optional third coordinate (3D objects pack in model space)
 */
export function packRadii(X: ArrayLike<number>, Y: ArrayLike<number>, del: number[], gap: number, rate: Float64Array, maxR: number, Z?: ArrayLike<number>) {
  const n = X.length, r = new Float64Array(n), frozen = new Uint8Array(n);
  if (!n) return r;
  const nb1: number[][] = Array.from({ length: n }, () => []);
  for (let k = 0; k < del.length; k += 2) { nb1[del[k]].push(del[k + 1]); nb1[del[k + 1]].push(del[k]); }
  // two rings of neighbours: a big neighbour of a neighbour can be the first contact
  const nb: number[][] = nb1.map((l, i) => { const s = new Set<number>(l); for (const j of l) for (const k of nb1[j]) if (k !== i) s.add(k); return [...s]; });
  const dist = Z ? (i: number, j: number) => Math.hypot(X[i] - X[j], Y[i] - Y[j], Z[i] - Z[j]) : (i: number, j: number) => Math.hypot(X[i] - X[j], Y[i] - Y[j]);
  const heap = new Heap();
  for (let i = 0; i < n; i++) {
    if (isFinite(maxR)) heap.push([maxR / rate[i], i, -1, 2]);
    for (const j of nb[i]) if (j > i) heap.push([Math.max(0, dist(i, j) - gap) / (rate[i] + rate[j]), i, j, 0]);
  }
  const freeze = (i: number, t: number) => {
    r[i] = rate[i] * t; frozen[i] = 1;
    for (const k of nb[i]) if (!frozen[k]) heap.push([Math.max(t, (dist(i, k) - gap - r[i]) / rate[k]), k, i, 1]);
  };
  let left = n;
  while (heap.size && left) {
    const [t, i, j, kind] = heap.pop();
    if (kind === 0) { if (frozen[i] || frozen[j]) continue; freeze(i, t); freeze(j, t); left -= 2; }
    else { if (frozen[i]) continue; freeze(i, t); left--; }
  }
  // circles with no neighbours at all (a lone point) get the cap, or a modest default
  for (let i = 0; i < n; i++) if (!frozen[i]) r[i] = isFinite(maxR) ? maxR : 0;
  for (let i = 0; i < n; i++) if (r[i] < 0) r[i] = 0;
  return r;
}

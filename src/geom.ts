// Polygon helpers: even inset (cell gaps), rounded corners, and path conversion.
// Paths are flat op arrays: 0=M x y, 1=L x y, 2=Q cx cy x y, 3=Z.

/** Shrink a polygon by `d` along its edge normals; falls back to scaling toward the centre, null if it vanishes. */
export function offsetPoly(q: ArrayLike<number>, d: number): Float64Array | null {
  const pts: number[] = [];
  for (let i = 0; i < q.length; i += 2) { const n = pts.length; if (n && Math.hypot(q[i] - pts[n - 2], q[i + 1] - pts[n - 1]) < 1e-6) continue; pts.push(q[i], q[i + 1]); }
  if (pts.length >= 4 && Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]) < 1e-6) pts.length -= 2;
  const n = pts.length / 2; if (n < 3) return null;
  let A = 0, per = 0;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; A += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1]; per += Math.hypot(pts[2 * j] - pts[2 * i], pts[2 * j + 1] - pts[2 * i + 1]); }
  A /= 2; const sg = Math.sign(A); if (!sg) return null;
  const Ln: number[][] = [];
  for (let i = 0; i < n; i++) { const j = (i + 1) % n, dx = pts[2 * j] - pts[2 * i], dy = pts[2 * j + 1] - pts[2 * i + 1], l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l; Ln.push([pts[2 * i] - sg * uy * d, pts[2 * i + 1] + sg * ux * d, ux, uy]); }
  const out = new Float64Array(n * 2); let ok = true;
  for (let i = 0; i < n; i++) {
    const a = Ln[(i - 1 + n) % n], b = Ln[i], cr = a[2] * b[3] - a[3] * b[2];
    if (Math.abs(cr) < 1e-6) { out[2 * i] = b[0]; out[2 * i + 1] = b[1]; continue; }
    const t = ((b[0] - a[0]) * b[3] - (b[1] - a[1]) * b[2]) / cr;
    out[2 * i] = a[0] + a[2] * t; out[2 * i + 1] = a[1] + a[3] * t;
  }
  let A2 = 0;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n, dx = out[2 * j] - out[2 * i], dy = out[2 * j + 1] - out[2 * i + 1]; if (dx * Ln[i][2] + dy * Ln[i][3] <= 0) { ok = false; break; } A2 += out[2 * i] * out[2 * j + 1] - out[2 * j] * out[2 * i + 1]; }
  if (ok && Math.sign(A2) === sg) return out;
  const inr = (2 * Math.abs(A)) / per, k = 1 - d / inr; if (k <= 0.08) return null;
  let cx = 0, cy = 0; for (let i = 0; i < n; i++) { cx += pts[2 * i]; cy += pts[2 * i + 1]; } cx /= n; cy /= n;
  for (let i = 0; i < n; i++) { out[2 * i] = cx + (pts[2 * i] - cx) * k; out[2 * i + 1] = cy + (pts[2 * i + 1] - cy) * k; }
  return out;
}

/** Polygon → path ops, with corners rounded by `round` (0–1 of the shorter edge half) capped at `roundMax` px. */
export function cellOps(q: ArrayLike<number>, round: number, roundMax: number) {
  const n = q.length / 2, ops: number[] = [];
  if (round <= 0) { ops.push(0, q[0], q[1]); for (let i = 1; i < n; i++) ops.push(1, q[2 * i], q[2 * i + 1]); ops.push(3); return ops; }
  const Sg: number[] = [], Eg: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n, px = q[2 * i], py = q[2 * i + 1];
    const ax = q[2 * a] - px, ay = q[2 * a + 1] - py, bx = q[2 * b] - px, by = q[2 * b + 1] - py, la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
    const t = Math.min(round * 0.5 * Math.min(la, lb), roundMax);
    Sg.push(px + (ax / la) * t, py + (ay / la) * t); Eg.push(px + (bx / lb) * t, py + (by / lb) * t);
  }
  ops.push(0, Sg[0], Sg[1]);
  for (let i = 0; i < n; i++) { ops.push(2, q[2 * i], q[2 * i + 1], Eg[2 * i], Eg[2 * i + 1]); const j = (i + 1) % n; ops.push(1, Sg[2 * j], Sg[2 * j + 1]); }
  ops.push(3); return ops;
}
export function opsToPath(ops: number[], p: Path2D) { for (let i = 0; i < ops.length; ) { const t = ops[i]; if (t === 0) { p.moveTo(ops[i + 1], ops[i + 2]); i += 3; } else if (t === 1) { p.lineTo(ops[i + 1], ops[i + 2]); i += 3; } else if (t === 2) { p.quadraticCurveTo(ops[i + 1], ops[i + 2], ops[i + 3], ops[i + 4]); i += 5; } else { p.closePath(); i++; } } }
export function opsToD(ops: number[]) { const f = (v: number) => +v.toFixed(2); let s = ''; for (let i = 0; i < ops.length; ) { const t = ops[i]; if (t === 0) { s += `M${f(ops[i + 1])} ${f(ops[i + 2])}`; i += 3; } else if (t === 1) { s += `L${f(ops[i + 1])} ${f(ops[i + 2])}`; i += 3; } else if (t === 2) { s += `Q${f(ops[i + 1])} ${f(ops[i + 2])} ${f(ops[i + 3])} ${f(ops[i + 4])}`; i += 5; } else { s += 'Z'; i++; } } return s; }

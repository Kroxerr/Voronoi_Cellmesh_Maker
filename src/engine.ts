// The compute pipeline: BUILD (sites → mesh) → KEEP (shape, tears, holes) → LOOK (colour, cell shapes, pixels).
import { Delaunay } from 'd3-delaunay';
import { Core } from './core/mesh.js';
import { S, BUILD, KEEP, LOOK, snapshot, inval } from './state';
import { buildMask, maskSamples } from './mask';
import { clamp, fbm, gradLUT, hexRGB, rgbHex, shadeRGB, q4 } from './color';

const P = S.P;
const TAU = Math.PI * 2;
export const GRAD_SRC = ['density', 'linear', 'radial', 'noise', 'random'];
export const usesGrad = () => GRAD_SRC.includes(P.fill) || GRAD_SRC.includes(P.lineSrc);
export const uses = (s: string) => P.fill === s || P.lineSrc === s;

export const avgSpacing = () => Math.sqrt((P.W * P.H * (S.M.active && P.mSeedInside ? Math.max(0.05, S.M.frac) : 1)) / Math.max(10, P.count));

/* ================= points ================= */
export function generate(append: boolean) {
  snapshot(); buildMask();
  const M = S.M;
  let pts: number[][];
  if (M.active && P.mSeedInside) {
    const frac = Math.max(0.03, M.frac);
    if (P.gen === 'uniform' || P.gen === 'gradient') {
      pts = []; let s = P.seed, guard = 0;
      while (pts.length < P.count && guard++ < 40) for (const q of Core.generate(P.gen, Math.ceil((P.count - pts.length) / frac) + 8, P.W, P.H, s++)) if (pts.length < P.count && M.test(q[0], q[1])) pts.push(q);
    } else pts = Core.generate(P.gen, Math.round(P.count / frac), P.W, P.H, P.seed).filter((q: number[]) => M.test(q[0], q[1]));
  } else pts = Core.generate(P.gen, P.count, P.W, P.H, P.seed);
  const made = pts.map(([x, y]) => ({ x, y, id: S.nextId++ }));
  S.points = append ? S.points.concat(made) : made;
  if (!append) S.sel.clear();
  inval(BUILD);
}

/* ================= BUILD ================= */
function computeBuild() {
  buildMask();
  const M = S.M, Sx: any[] = [], siteUser: number[] = [];
  let samples: any[] | null = null, sp = 0;
  if (M.active && P.mConform && M.r) { sp = avgSpacing() * P.mSpacing; samples = maskSamples(sp); }
  let near: ((x: number, y: number, r2: number) => boolean) | null = null;
  if (samples) {
    const cs = sp, grid = new Map<string, any[]>();
    for (const s of samples) { const k = Math.floor(s.x / cs) + ',' + Math.floor(s.y / cs); (grid.get(k) || grid.set(k, []).get(k)!).push(s); }
    near = (x, y, r2) => { const gx = Math.floor(x / cs), gy = Math.floor(y / cs); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const l = grid.get(gx + dx + ',' + (gy + dy)); if (l) for (const s of l) if ((s.x - x) ** 2 + (s.y - y) ** 2 < r2) return true; } return false; };
  }
  // user points sitting right on the outline would break the conforming edge
  S.points.forEach((p, i) => { if (near && near(p.x, p.y, (0.55 * sp) ** 2)) return; Sx.push(p); siteUser.push(i); });
  if (samples) {
    const d = sp * 0.32;
    samples.forEach((s, j) => {
      if (P.mode === 'quad') { Sx.push({ x: s.x, y: s.y, id: 1e7 + j, fixed: true }); siteUser.push(-1); return; }
      for (const sg of [-1, 1]) { const x = s.x + s.nx * d * sg, y = s.y + s.ny * d * sg; if (x > 0 && y > 0 && x < P.W && y < P.H) { Sx.push({ x, y, id: 1e7 + j * 2 + (sg > 0 ? 1 : 0), fixed: true }); siteUser.push(-1); } }
    });
  }
  const sites = Core.sites(Sx, P.W, P.H, { order: P.order, chaos: P.chaos, seed: P.seed });
  const mesh = Sx.length >= 3 ? Core.build(sites.px, sites.py, P.W, P.H, { ...P, fixed: sites.fixed }) : { X: [], Y: [], faces: [], flags: [], stuck: 0 };
  const nf = mesh.faces.length, cen = new Float64Array(nf * 2), area = new Float64Array(nf), key = new Float64Array(nf);
  const del = Sx.length >= 3 ? new Delaunay(Core.flat(sites.px, sites.py)) : null;
  let hint = 0;
  mesh.faces.forEach((F: number[], f: number) => {
    let a = 0, cx = 0, cy = 0; const n = F.length;
    for (let i = 0; i < n; i++) { const x0 = mesh.X[F[i]], y0 = mesh.Y[F[i]], x1 = mesh.X[F[(i + 1) % n]], y1 = mesh.Y[F[(i + 1) % n]], c = x0 * y1 - x1 * y0; a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c; }
    if (Math.abs(a) < 1e-9) { cx = 0; cy = 0; for (const v of F) { cx += mesh.X[v]; cy += mesh.Y[v]; } cen[2 * f] = cx / n; cen[2 * f + 1] = cy / n; }
    else { cen[2 * f] = cx / (3 * a); cen[2 * f + 1] = cy / (3 * a); }
    area[f] = Math.abs(a / 2);
    if (del) { hint = del.find(cen[2 * f], cen[2 * f + 1], hint); key[f] = Sx[hint].id; }
  });
  S.G = { S: Sx, siteUser, sites, mesh, cen, area, key, samples };
}

/* ================= KEEP ================= */
export function facePoly(f: number) { const G = S.G, F = G.mesh.faces[f], X = G.mesh.X, Y = G.mesh.Y, o = new Float64Array(F.length * 2); F.forEach((v: number, i: number) => { o[2 * i] = X[v]; o[2 * i + 1] = Y[v]; }); return o; }
export function inPoly(q: ArrayLike<number>, x: number, y: number) { let c = false; for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2) { const xi = q[i], yi = q[i + 1], xj = q[j], yj = q[j + 1]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; }

function computeKeep() {
  const G = S.G, M = S.M, { mesh, cen, key } = G, nf = mesh.faces.length, keep = new Uint8Array(nf).fill(1);
  if (M.active) {
    for (let f = 0; f < nf; f++) {
      const q = facePoly(f), cx = cen[2 * f], cy = cen[2 * f + 1];
      let ins = M.test(cx, cy) ? 1 : 0, n = 1;
      for (let i = 0; i < q.length; i += 2) { ins += M.test((q[i] + cx) / 2, (q[i + 1] + cy) / 2) ? 1 : 0; n++; if (P.mMode === 'clip') { ins += M.test(q[i], q[i + 1]) ? 1 : 0; n++; } }
      if (P.mMode === 'whole' ? ins / n < P.mInclude - 1e-9 || (P.mInclude <= 0 && ins === 0) : ins === 0) keep[f] = 0;
    }
  }
  if (P.holes > 0) for (let f = 0; f < nf; f++) if (Core.hash2(key[f] * 31 + mesh.faces[f].length, P.seed + 555) < P.holes) keep[f] = 0;
  if (S.pins.length) {
    const cs = 48, grid = new Map<string, any[]>();
    for (const p of S.pins) { const k = Math.floor(p.x / cs) + ',' + Math.floor(p.y / cs); (grid.get(k) || grid.set(k, []).get(k)!).push(p); }
    for (let f = 0; f < nf; f++) {
      if (!keep[f]) continue;
      const q = facePoly(f); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < q.length; i += 2) { x0 = Math.min(x0, q[i]); x1 = Math.max(x1, q[i]); y0 = Math.min(y0, q[i + 1]); y1 = Math.max(y1, q[i + 1]); }
      const cx = cen[2 * f], cy = cen[2 * f + 1], R = 300;
      let hit = false;
      for (let gy = Math.floor((y0 - R) / cs); gy <= Math.floor((y1 + R) / cs) && !hit; gy++) for (let gx = Math.floor((x0 - R) / cs); gx <= Math.floor((x1 + R) / cs) && !hit; gx++) {
        const l = grid.get(gx + ',' + gy); if (!l) continue;
        for (const p of l) { const r = p.r || 0; if ((r > 0 && (p.x - cx) ** 2 + (p.y - cy) ** 2 < r * r) || (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && inPoly(q, p.x, p.y))) { hit = true; break; } }
      }
      if (hit) keep[f] = 0;
    }
  }
  const kept: number[] = []; for (let f = 0; f < nf; f++) if (keep[f]) kept.push(f);
  const emap = new Map<number, number>(), E: number[] = [], EF: number[] = [], val = new Uint16Array(mesh.X.length), adj = new Map<number, number[]>();
  kept.forEach((f, ki) => {
    const F = mesh.faces[f];
    for (let i = 0; i < F.length; i++) {
      const u = F[i], v = F[(i + 1) % F.length], k = u < v ? u * 1e6 + v : v * 1e6 + u;
      const e = emap.get(k);
      if (e === undefined) { emap.set(k, EF.length >> 1); E.push(u, v); EF.push(ki, -1); val[u]++; val[v]++; }
      else { const o = EF[2 * e]; EF[2 * e + 1] = ki; (adj.get(ki) || adj.set(ki, []).get(ki)!).push(o); (adj.get(o) || adj.set(o, []).get(o)!).push(ki); }
    }
  });
  Object.assign(G, { keep, kept, E, EF, val, adj });
  const counts = [0, 0, 0, 0]; for (const f of kept) counts[Math.min(mesh.faces[f].length, 6) - 3]++;
  S.stats.counts = counts; S.stats.cells = kept.length;
  S.stats.over = P.mode === 'cells' && P.enforce ? kept.filter((f) => mesh.faces[f].length > P.maxSides).length : 0;
}

/* ================= LOOK ================= */
function offsetPoly(q: Float64Array, d: number) {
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
// ops: flat array of [type, ...coords]; 0=M 1=L 2=Q 3=Z
function cellOps(q: ArrayLike<number>) {
  const n = q.length / 2, ops: number[] = [];
  if (P.round <= 0) { ops.push(0, q[0], q[1]); for (let i = 1; i < n; i++) ops.push(1, q[2 * i], q[2 * i + 1]); ops.push(3); return ops; }
  const Sg: number[] = [], Eg: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n, px = q[2 * i], py = q[2 * i + 1];
    const ax = q[2 * a] - px, ay = q[2 * a + 1] - py, bx = q[2 * b] - px, by = q[2 * b + 1] - py, la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
    const t = Math.min(P.round * 0.5 * Math.min(la, lb), P.roundMax);
    Sg.push(px + (ax / la) * t, py + (ay / la) * t); Eg.push(px + (bx / lb) * t, py + (by / lb) * t);
  }
  ops.push(0, Sg[0], Sg[1]);
  for (let i = 0; i < n; i++) { ops.push(2, q[2 * i], q[2 * i + 1], Eg[2 * i], Eg[2 * i + 1]); const j = (i + 1) % n; ops.push(1, Sg[2 * j], Sg[2 * j + 1]); }
  ops.push(3); return ops;
}
export function opsToPath(ops: number[], p: Path2D) { for (let i = 0; i < ops.length; ) { const t = ops[i]; if (t === 0) { p.moveTo(ops[i + 1], ops[i + 2]); i += 3; } else if (t === 1) { p.lineTo(ops[i + 1], ops[i + 2]); i += 3; } else if (t === 2) { p.quadraticCurveTo(ops[i + 1], ops[i + 2], ops[i + 3], ops[i + 4]); i += 5; } else { p.closePath(); i++; } } }
export function opsToD(ops: number[]) { const f = (v: number) => +v.toFixed(2); let s = ''; for (let i = 0; i < ops.length; ) { const t = ops[i]; if (t === 0) { s += `M${f(ops[i + 1])} ${f(ops[i + 2])}`; i += 3; } else if (t === 1) { s += `L${f(ops[i + 1])} ${f(ops[i + 2])}`; i += 3; } else if (t === 2) { s += `Q${f(ops[i + 1])} ${f(ops[i + 2])} ${f(ops[i + 3])} ${f(ops[i + 4])}`; i += 5; } else { s += 'Z'; i++; } } return s; }
function opsFlatten(ops: number[]) { const o: number[] = []; let lx = 0, ly = 0; for (let i = 0; i < ops.length; ) { const t = ops[i]; if (t === 0 || t === 1) { lx = ops[i + 1]; ly = ops[i + 2]; o.push(lx, ly); i += 3; } else if (t === 2) { const cx = ops[i + 1], cy = ops[i + 2], ex = ops[i + 3], ey = ops[i + 4]; for (let k = 1; k <= 6; k++) { const u = k / 6, w = 1 - u; o.push(w * w * lx + 2 * w * u * cx + u * u * ex, w * w * ly + 2 * w * u * cy + u * u * ey); } lx = ex; ly = ey; i += 5; } else i++; } return o; }

function faceValues(src: string) {
  const { kept, cen, area, key, adj, mesh } = S.G, n = kept.length, t = new Float64Array(n);
  if (src === 'density') {
    if (P.densSrc === 'cells') for (let i = 0; i < n; i++) t[i] = -Math.log(Math.max(1e-6, area[kept[i]]));
    else {
      const r = avgSpacing() * P.densR, cs = r, grid = new Map<string, any[]>();
      for (const p of S.points) { const k = Math.floor(p.x / cs) + ',' + Math.floor(p.y / cs); (grid.get(k) || grid.set(k, []).get(k)!).push(p); }
      for (let i = 0; i < n; i++) {
        const x = cen[2 * kept[i]], y = cen[2 * kept[i] + 1], gx = Math.floor(x / cs), gy = Math.floor(y / cs); let s = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const l = grid.get(gx + dx + ',' + (gy + dy)); if (l) for (const p of l) { const d2 = ((p.x - x) ** 2 + (p.y - y) ** 2) / (r * r); if (d2 < 1) s += (1 - d2) ** 2; } }
        t[i] = s;
      }
    }
    const srt = Array.from(t).sort((a, b) => a - b), lo = srt[Math.floor(n * 0.02)] ?? 0, hi = srt[Math.min(n - 1, Math.floor(n * 0.98))] ?? 1;
    for (let i = 0; i < n; i++) t[i] = clamp((t[i] - lo) / Math.max(1e-9, hi - lo), 0, 1);
  } else if (src === 'linear') {
    const a = (P.angle * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a), ext = (Math.abs(P.W * ux) + Math.abs(P.H * uy)) / 2;
    for (let i = 0; i < n; i++) t[i] = clamp(0.5 + ((cen[2 * kept[i]] - P.W / 2) * ux + (cen[2 * kept[i] + 1] - P.H / 2) * uy) / (2 * ext), 0, 1);
  } else if (src === 'radial') {
    const cx = P.rcx * P.W, cy = P.rcy * P.H, md = Math.max(Math.hypot(cx, cy), Math.hypot(P.W - cx, cy), Math.hypot(cx, P.H - cy), Math.hypot(P.W - cx, P.H - cy)) * P.spread;
    for (let i = 0; i < n; i++) t[i] = clamp(Math.hypot(cen[2 * kept[i]] - cx, cen[2 * kept[i] + 1] - cy) / md, 0, 1);
  } else if (src === 'noise') {
    const s = P.noiseSize * Math.min(P.W, P.H);
    for (let i = 0; i < n; i++) t[i] = clamp((fbm(cen[2 * kept[i]] / s, cen[2 * kept[i] + 1] / s, P.seed) - 0.15) / 0.7, 0, 1);
  } else if (src === 'random') for (let i = 0; i < n; i++) t[i] = Core.hash2(key[kept[i]] * 7 + mesh.faces[kept[i]].length, P.seed + 3);
  for (let pass = 0; pass < Math.round(P.blur); pass++) { const o = t.slice(); for (let i = 0; i < n; i++) { const a = adj.get(i); if (!a) continue; let s = 0; for (const j of a) s += o[j]; t[i] = (o[i] + s / a.length) / 2; } }
  const g = Math.pow(3, -P.curve);
  for (let i = 0; i < n; i++) {
    let v = t[i];
    if (P.jitter > 0) v += (Core.hash2(key[kept[i]] * 13 + 1, P.seed + 99) - 0.5) * P.jitter;
    v = Math.pow(clamp(v, 0, 1), g);
    if (P.invert) v = 1 - v;
    t[i] = v;
  }
  return t;
}

function computeLook() {
  const { kept, mesh } = S.G, n = kept.length;
  const lut = gradLUT(P.grad, P.steps);
  const col = new Array(n), rgb = new Uint8Array(n * 3);
  if (P.fill !== 'none') {
    const t = GRAD_SRC.includes(P.fill) ? faceValues(P.fill) : null;
    const pal = P.palette.map(hexRGB), sol = hexRGB(P.solid);
    for (let i = 0; i < n; i++) {
      let c: number[];
      if (t) { const k = Math.round(t[i] * 255); c = [lut.rgb[k * 3], lut.rgb[k * 3 + 1], lut.rgb[k * 3 + 2]]; col[i] = lut.hex[k]; }
      else if (P.fill === 'sides') { const j = Math.min(mesh.faces[kept[i]].length, 6) - 3; c = pal[j]; col[i] = P.palette[j]; }
      else { c = sol; col[i] = P.solid; }
      rgb[i * 3] = c[0]; rgb[i * 3 + 1] = c[1]; rgb[i * 3 + 2] = c[2];
    }
  }
  let lineRGB: Uint8Array | null = null;
  if (P.lineSrc !== 'solid') {
    lineRGB = new Uint8Array(n * 3);
    const t = P.lineSrc === 'sides' ? null : faceValues(P.lineSrc), pal = P.palette.map(hexRGB);
    for (let i = 0; i < n; i++) {
      let c: number[];
      if (t) { const v = P.lineInvert ? 1 - t[i] : t[i]; const k = Math.round(v * 255); c = [lut.rgb[k * 3], lut.rgb[k * 3 + 1], lut.rgb[k * 3 + 2]]; }
      else c = pal[Math.min(mesh.faces[kept[i]].length, 6) - 3];
      if (P.lineShade) c = shadeRGB(c, P.lineShade);
      lineRGB[i * 3] = c[0]; lineRGB[i * 3 + 1] = c[1]; lineRGB[i * 3 + 2] = c[2];
    }
  }
  const styled = P.round > 0 || P.inset > 0;
  const ops = new Array(n), orig = new Array(n);
  for (let i = 0; i < n; i++) {
    const q = facePoly(kept[i]); orig[i] = q;
    const r = P.inset > 0 ? offsetPoly(q, P.inset / 2) : q;
    ops[i] = r ? cellOps(r) : null;
  }
  const L: any = (S.L = { lut, col, rgb, ops, orig, styled, lineRGB });
  const lineHex = (i: number) => rgbHex(lineRGB![i * 3], lineRGB![i * 3 + 1], lineRGB![i * 3 + 2]);
  // lines grouped by colour: items are ['o', ops] or ['s', x0, y0, x1, y1]
  const lg = new Map<string | null, any[]>(), add = (h: string | null, it: any) => (lg.get(h) || lg.set(h, []).get(h)!).push(it);
  if (styled || P.outline === 'cells') ops.forEach((o, i) => { if (o) add(lineRGB ? lineHex(i) : null, ['o', o]); });
  else {
    const { X, Y } = mesh, E = S.G.E, EF = S.G.EF;
    for (let e = 0; e < E.length; e += 2) {
      let h: string | null = null;
      if (lineRGB) { const a = EF[e], b = EF[e + 1]; h = b < 0 ? lineHex(a) : rgbHex(q4((lineRGB[a * 3] + lineRGB[b * 3]) >> 1), q4((lineRGB[a * 3 + 1] + lineRGB[b * 3 + 1]) >> 1), q4((lineRGB[a * 3 + 2] + lineRGB[b * 3 + 2]) >> 1)); }
      add(h, ['s', X[E[e]], Y[E[e]], X[E[e + 1]], Y[E[e + 1]]]);
    }
  }
  L.lineItems = lg;
  const dg = new Map<string | null, number[]>();
  if (P.dots > 0) {
    const acc = new Map<number, number[]>();
    kept.forEach((f: number, i: number) => { for (const v of mesh.faces[f]) { let a = acc.get(v); if (!a) acc.set(v, (a = [0, 0, 0, 0])); if (lineRGB) { a[0] += lineRGB[i * 3]; a[1] += lineRGB[i * 3 + 1]; a[2] += lineRGB[i * 3 + 2]; } a[3]++; } });
    for (const [v, a] of acc) { const h = lineRGB ? rgbHex(q4((a[0] / a[3]) | 0), q4((a[1] / a[3]) | 0), q4((a[2] / a[3]) | 0)) : null; (dg.get(h) || dg.set(h, []).get(h)!).push(v); }
  }
  L.dotItems = dg;
  if (P.pixel) { computePixels(); return; }
  const groups = new Map<string, Path2D>();
  if (P.fill !== 'none') for (let i = 0; i < n; i++) { if (!ops[i]) continue; let p = groups.get(col[i]); if (!p) groups.set(col[i], (p = new Path2D())); opsToPath(ops[i], p); }
  L.groups = groups;
  L.gapPath = null;
  if (P.gapFill && styled) { const p = new Path2D(); for (const q of orig) { p.moveTo(q[0], q[1]); for (let k = 2; k < q.length; k += 2) p.lineTo(q[k], q[k + 1]); p.closePath(); } L.gapPath = p; }
  L.linePaths = [];
  for (const [h, items] of L.lineItems) { const p = new Path2D(); for (const it of items) { if (it[0] === 'o') opsToPath(it[1], p); else { p.moveTo(it[1], it[2]); p.lineTo(it[3], it[4]); } } L.linePaths.push([h, p]); }
  L.dotPaths = [];
  for (const [h, vs] of L.dotItems) { const p = new Path2D(), { X, Y } = mesh; for (const v of vs) { p.moveTo(X[v] + P.dots, Y[v]); p.arc(X[v], Y[v], P.dots, 0, TAU); } L.dotPaths.push([h, p]); }
}

/* ---------- pixel mode ---------- */
function rasterPoly(q: ArrayLike<number>, id: number, ids: Int32Array, cols: number, rows: number, ps: number) {
  let y0 = Infinity, y1 = -Infinity; for (let i = 1; i < q.length; i += 2) { y0 = Math.min(y0, q[i]); y1 = Math.max(y1, q[i]); }
  const r0 = Math.max(0, Math.ceil(y0 / ps - 0.5)), r1 = Math.min(rows - 1, Math.floor(y1 / ps - 0.5)), xs: number[] = [], m = q.length;
  for (let r = r0; r <= r1; r++) {
    const yc = (r + 0.5) * ps; xs.length = 0;
    for (let i = 0, j = m - 2; i < m; j = i, i += 2) { const ya = q[j + 1], yb = q[i + 1]; if ((ya <= yc && yb > yc) || (yb <= yc && ya > yc)) xs.push(q[j] + ((yc - ya) / (yb - ya)) * (q[i] - q[j])); }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) { const c0 = Math.max(0, Math.ceil(xs[k] / ps - 0.5)), c1 = Math.min(cols - 1, Math.floor(xs[k + 1] / ps - 0.5)); for (let c = c0; c <= c1; c++) ids[r * cols + c] = id; }
  }
}
function computePixels() {
  const L = S.L, M = S.M;
  const ps = P.pixelSize, cols = Math.ceil(P.W / ps), rows = Math.ceil(P.H / ps), N = cols * rows, ids = new Int32Array(N).fill(-1);
  const { ops, orig, rgb } = L;
  if (P.gapFill && L.styled) for (const q of orig) rasterPoly(q, -2, ids, cols, rows, ps);
  ops.forEach((o: number[] | null, i: number) => { if (o) rasterPoly(L.styled ? opsFlatten(o) : orig[i], i, ids, cols, rows, ps); });
  if (M.active && P.mMode === 'clip') for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (!M.test((c + 0.5) * ps, (r + 0.5) * ps)) ids[r * cols + c] = -1;
  const img = new ImageData(cols, rows), d = img.data, gap = hexRGB(P.gapColor), fa = Math.round(P.fillA * 255);
  for (let i = 0; i < N; i++) {
    const id = ids[i];
    if (id >= 0 && P.fill !== 'none') { d[i * 4] = rgb[id * 3]; d[i * 4 + 1] = rgb[id * 3 + 1]; d[i * 4 + 2] = rgb[id * 3 + 2]; d[i * 4 + 3] = fa; }
    else if (id === -2) { d[i * 4] = gap[0]; d[i * 4 + 1] = gap[1]; d[i * 4 + 2] = gap[2]; d[i * 4 + 3] = 255; }
  }
  const th = P.pixelLine, line = new Uint8Array(N);
  if (th > 0) {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, a = ids[i]; if (a < 0) continue;
      const nb = [c + 1 < cols ? ids[i + 1] : -1, c > 0 ? ids[i - 1] : -1, r + 1 < rows ? ids[i + cols] : -1, r > 0 ? ids[i - cols] : -1];
      for (const b of nb) if (b !== a && (th >= 2 || b < 0 || b > a)) { line[i] = 1; break; }
    }
    for (let pass = 2; pass < th; pass++) { const o = line.slice(); for (let i = 0; i < N; i++) { if (o[i] || ids[i] < 0) continue; const c = i % cols; if ((c + 1 < cols && o[i + 1] && ids[i + 1] === ids[i]) || (c > 0 && o[i - 1] && ids[i - 1] === ids[i]) || (o[i + cols] && ids[i + cols] === ids[i]) || (i >= cols && o[i - cols] && ids[i - cols] === ids[i])) line[i] = 1; } }
  }
  if (P.dots > 0) { const { X, Y } = S.G.mesh, s = Math.max(1, Math.round((P.dots * 2) / ps)), h = (s - 1) >> 1; for (const f of S.G.kept) for (const v of S.G.mesh.faces[f]) { const c0 = Math.floor(X[v] / ps) - h, r0 = Math.floor(Y[v] / ps) - h; for (let r = r0; r < r0 + s; r++) for (let c = c0; c < c0 + s; c++) if (r >= 0 && c >= 0 && r < rows && c < cols && ids[r * cols + c] !== -1) line[r * cols + c] = 1; } }
  const scs = hexRGB(P.stroke), sa = P.strokeA, lr = L.lineRGB;
  for (let i = 0; i < N; i++) if (line[i]) {
    const id = ids[i], sc = lr && id >= 0 ? [lr[id * 3], lr[id * 3 + 1], lr[id * 3 + 2]] : scs;
    const da = d[i * 4 + 3] / 255, oa = sa + da * (1 - sa);
    for (let k = 0; k < 3; k++) d[i * 4 + k] = Math.round((sc[k] * sa + d[i * 4 + k] * da * (1 - sa)) / (oa || 1));
    d[i * 4 + 3] = Math.round(oa * 255);
  }
  const c = (L.pixCanvas = document.createElement('canvas')); c.width = cols; c.height = rows; c.getContext('2d')!.putImageData(img, 0, 0);
  Object.assign(L, { cols, rows, ps, img });
}

/** Run whatever the dirty level requires. Returns the level that ran (0 = nothing). */
export function compute() {
  const d = S.dirty; if (!d) return 0;
  S.dirty = 0;
  const t0 = performance.now();
  if (d >= BUILD || !S.G) computeBuild();
  if (d >= KEEP || !S.G.kept) computeKeep();
  if (d >= LOOK || !S.L) computeLook();
  if (d >= LOOK) S.stats.ms = performance.now() - t0;
  return d;
}

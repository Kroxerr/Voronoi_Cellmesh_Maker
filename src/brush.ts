// Point painting. Points keep a minimum spacing (Poisson-disc style), so painting over an area
// fills the gaps instead of piling points up. Scatter fills the brush disc; Line follows the stroke.
import { S, Pt } from './state';
import { Model, View, pick, project, visibleAt, sampleSurface, totalArea, closestPoint } from './core/space';


class Grid {
  cell: number; map = new Map<string, Pt[]>();
  constructor(cell: number, pts: Pt[]) { this.cell = Math.max(2, cell); for (const p of pts) this.add(p); }
  key(x: number, y: number) { return Math.floor(x / this.cell) + ',' + Math.floor(y / this.cell); }
  add(p: Pt) { const k = this.key(p.x, p.y); (this.map.get(k) || this.map.set(k, []).get(k)!).push(p); }
  /** Is any point within `r` of (x, y)? */
  near(x: number, y: number, r: number) {
    const span = Math.ceil(r / this.cell), gx = Math.floor(x / this.cell), gy = Math.floor(y / this.cell);
    for (let dy = -span; dy <= span; dy++) for (let dx = -span; dx <= span; dx++) {
      const l = this.map.get(gx + dx + ',' + (gy + dy)); if (l) for (const p of l) if ((p.x - x) ** 2 + (p.y - y) ** 2 < r * r) return true;
    }
    return false;
  }
}

/** One painting stroke. Create on pointer down, feed it positions, it adds points to S.points. */
export class Stroke {
  grid: Grid; lx: number; ly: number; carry = 0; added = 0; mode: string; group: number;
  constructor(x: number, y: number, pressure: number) {
    const P = S.P;
    this.mode = P.bMode; this.group = S.activeGroup;
    this.grid = new Grid(P.bSpacing, S.points);
    this.lx = x; this.ly = y;
    this.dab(x, y, pressure, 0, 0);
  }
  private tryAdd(x: number, y: number) {
    const P = S.P;
    if (!P.cvOut && (x < 0 || y < 0 || x > P.W || y > P.H)) return;
    // each candidate gets its own minimum distance so spacing varies organically
    const minD = P.bSpacing * (1 - P.bVar * 0.6 * Math.random());
    if (this.grid.near(x, y, minD)) return;
    const p = { x, y, id: S.nextId++, g: this.group, r: Math.random() };
    S.points.push(p); this.grid.add(p); this.added++;
  }
  private dab(x: number, y: number, pressure: number, dx: number, dy: number) {
    const P = S.P, R = (P.bSize / 2) * (P.bPressure ? pressure : 1);
    if (this.mode === 'line') {
      // along the stroke, with sideways jitter up to the brush radius × variation
      const l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, off = (Math.random() * 2 - 1) * R * P.bVar;
      this.tryAdd(x + nx * off, y + ny * off);
      return;
    }
    const attempts = Math.max(2, Math.ceil(((R * R) / (P.bSpacing * P.bSpacing)) * 1.2));
    for (let i = 0; i < attempts; i++) { const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * R; this.tryAdd(x + Math.cos(a) * d, y + Math.sin(a) * d); }
  }
  /** Move the brush to (x, y); dabs are spaced along the path. */
  to(x: number, y: number, pressure: number) {
    const P = S.P, dx = x - this.lx, dy = y - this.ly, dist = Math.hypot(dx, dy);
    const step = this.mode === 'line' ? P.bSpacing * 0.55 : Math.max(2, P.bSpacing * 0.5);
    let t = step - this.carry;
    while (t <= dist) { this.dab(this.lx + (dx * t) / dist, this.ly + (dy * t) / dist, pressure, dx, dy); t += step; }
    this.carry = dist - (t - step);
    this.lx = x; this.ly = y;
  }
}

/**
 * Remove points within the eraser radius. With strength below 1, each point under the eraser gets one
 * chance per stroke (tracked in `tested`) to be removed, so dragging thins an area instead of clearing it.
 */
export function eraseAt(x: number, y: number, r: number, strength: number, tested: Set<number>, onlyGroup?: number) {
  const n = S.points.length;
  S.points = S.points.filter((p) => {
    if ((p.x - x) ** 2 + (p.y - y) ** 2 > r * r || (onlyGroup != null && p.g !== onlyGroup)) return true;
    if (strength >= 1) return false;
    if (tested.has(p.id)) return true;
    tested.add(p.id);
    return Math.random() >= strength;
  });
  return n - S.points.length;
}

/** Push points under the brush along the drag direction, strongest in the middle. */
export function pushAt(x: number, y: number, dx: number, dy: number, r: number, strength: number) {
  const P = S.P; let moved = 0;
  for (const p of S.points) {
    const d2 = (p.x - x) ** 2 + (p.y - y) ** 2; if (d2 > r * r) continue;
    const w = (1 - d2 / (r * r)) ** 2 * strength;
    p.x += dx * w; p.y += dy * w; if (!P.cvOut) { p.x = Math.max(0, Math.min(P.W, p.x)); p.y = Math.max(0, Math.min(P.H, p.y)); } moved++;
  }
  return moved;
}

/** Mark (or unmark) points under the brush: `m` for the markers layer, `b` for balls (circles on painted points). */
export function markAt(x: number, y: number, r: number, on: boolean, key: 'm' | 'b' = 'm') {
  let changed = 0;
  for (const p of S.points) if ((p.x - x) ** 2 + (p.y - y) ** 2 <= r * r && !!p[key] !== on) { p[key] = on ? 1 : 0; changed++; }
  return changed;
}

/** Paint a stroke along a list of positions (used for the example). */
export function paintPath(path: number[][], group: number, mode: string, size: number) {
  const P = S.P, keep = { g: S.activeGroup, m: P.bMode, s: P.bSize };
  S.activeGroup = group; P.bMode = mode; P.bSize = size;
  const st = new Stroke(path[0][0], path[0][1], 1);
  for (let i = 1; i < path.length; i++) st.to(path[i][0], path[i][1], 1);
  S.activeGroup = keep.g; P.bMode = keep.m; P.bSize = keep.s;
}

/* ================= 3D objects: painting on the model surface ================= */

/** Spacing grid in model space. */
class Grid3 {
  cell: number; map = new Map<number, Pt[]>();
  constructor(cell: number, pts: Pt[]) { this.cell = Math.max(1e-4, cell); for (const p of pts) this.add(p); }
  key(x: number, y: number, z: number) { const c = this.cell; return (Math.floor(x / c) + 4096) * 67108864 + (Math.floor(y / c) + 4096) * 8192 + (Math.floor(z / c) + 4096); }
  add(p: Pt) { const k = this.key(p.x, p.y, p.z || 0); (this.map.get(k) || this.map.set(k, []).get(k)!).push(p); }
  near(x: number, y: number, z: number, r: number) {
    const c = this.cell, span = Math.ceil(r / c), gx = Math.floor(x / c), gy = Math.floor(y / c), gz = Math.floor(z / c);
    for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++) for (let dz = -span; dz <= span; dz++) {
      const l = this.map.get((gx + dx + 4096) * 67108864 + (gy + dy + 4096) * 8192 + (gz + dz + 4096));
      if (l) for (const p of l) if ((p.x - x) ** 2 + (p.y - y) ** 2 + ((p.z || 0) - z) ** 2 < r * r) return true;
    }
    return false;
  }
}
const newPt3 = (p: number[], n: number[], g: number): Pt => ({ x: p[0], y: p[1], z: p[2], nx: n[0], ny: n[1], nz: n[2], id: S.nextId++, g, r: Math.random() });

/** A painting stroke on a 3D model: brush dabs on the canvas are picked onto the surface. Spacing is measured on the surface. */
export class Stroke3 {
  grid: Grid3; lx: number; ly: number; carry = 0; added = 0; mode: string; group: number; sp: number;
  constructor(public m: Model, public V: View, x: number, y: number, pressure: number) {
    const P = S.P;
    this.mode = P.bMode; this.group = S.activeGroup; this.sp = P.bSpacing / V.s;
    this.grid = new Grid3(this.sp, S.points);
    this.lx = x; this.ly = y;
    this.dab(x, y, pressure, 0, 0);
  }
  private tryAdd(sx: number, sy: number) {
    const h = pick(this.m, this.V, sx, sy); if (!h) return;
    const minD = this.sp * (1 - S.P.bVar * 0.6 * Math.random());
    if (this.grid.near(h.p[0], h.p[1], h.p[2], minD)) return;
    const p = newPt3(h.p, h.n, this.group); S.points.push(p); this.grid.add(p); this.added++;
  }
  private dab(x: number, y: number, pressure: number, dx: number, dy: number) {
    const P = S.P, R = (P.bSize / 2) * (P.bPressure ? pressure : 1);
    if (this.mode === 'line') { const l = Math.hypot(dx, dy) || 1, off = (Math.random() * 2 - 1) * R * P.bVar; this.tryAdd(x + (-dy / l) * off, y + (dx / l) * off); return; }
    const attempts = Math.max(2, Math.ceil(((R * R) / (P.bSpacing * P.bSpacing)) * 1.6));
    for (let i = 0; i < attempts; i++) { const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * R; this.tryAdd(x + Math.cos(a) * d, y + Math.sin(a) * d); }
  }
  to(x: number, y: number, pressure: number) {
    const P = S.P, dx = x - this.lx, dy = y - this.ly, dist = Math.hypot(dx, dy);
    const step = this.mode === 'line' ? P.bSpacing * 0.55 : Math.max(2, P.bSpacing * 0.5);
    let t = step - this.carry;
    while (t <= dist) { this.dab(this.lx + (dx * t) / dist, this.ly + (dy * t) / dist, pressure, dx, dy); t += step; }
    this.carry = dist - (t - step);
    this.lx = x; this.ly = y;
  }
}

/** Points of the loaded 3D object under a canvas circle that the model doesn't hide, with their canvas positions. */
function under3(V: View, depth: any, x: number, y: number, r: number) {
  const out: [Pt, number, number][] = [], o = [0, 0, 0, 0];
  for (const p of S.points) {
    project(V, p.x, p.y, p.z || 0, o);
    if ((o[0] - x) ** 2 + (o[1] - y) ** 2 > r * r) continue;
    if (depth && !visibleAt(depth, o[0], o[1], o[2], V.s * 0.03)) continue;
    out.push([p, o[0], o[1]]);
  }
  return out;
}
export function eraseAt3(V: View, depth: any, x: number, y: number, r: number, strength: number, tested: Set<number>, onlyGroup?: number) {
  const hit = new Set(under3(V, depth, x, y, r).filter(([p]) => onlyGroup == null || p.g === onlyGroup).map(([p]) => p.id));
  if (!hit.size) return 0;
  const n = S.points.length;
  S.points = S.points.filter((p) => {
    if (!hit.has(p.id)) return true;
    if (strength >= 1) return false;
    if (tested.has(p.id)) return true;
    tested.add(p.id);
    return Math.random() >= strength;
  });
  return n - S.points.length;
}
/** Push points along the surface: move them on the canvas, then drop them back onto the model. */
export function pushAt3(m: Model, V: View, depth: any, x: number, y: number, dx: number, dy: number, r: number, strength: number) {
  let moved = 0;
  for (const [p, sx, sy] of under3(V, depth, x, y, r)) {
    const w = (1 - ((sx - x) ** 2 + (sy - y) ** 2) / (r * r)) ** 2 * strength;
    const h = pick(m, V, sx + dx * w, sy + dy * w); if (!h) continue;
    p.x = h.p[0]; p.y = h.p[1]; p.z = h.p[2]; p.nx = h.n[0]; p.ny = h.n[1]; p.nz = h.n[2]; moved++;
  }
  return moved;
}
export function markAt3(V: View, depth: any, x: number, y: number, r: number, on: boolean, key: 'm' | 'b' = 'm') {
  let changed = 0;
  for (const [p] of under3(V, depth, x, y, r)) if (!!p[key] !== on) { p[key] = on ? 1 : 0; changed++; }
  return changed;
}
export function addPoint3(m: Model, V: View, x: number, y: number) {
  const h = pick(m, V, x, y); if (!h) return null;
  const p = newPt3(h.p, h.n, S.activeGroup); S.points.push(p); return p;
}
/** Cover the whole model evenly with points at the brush spacing (in the active colour). */
export function fillSurface(m: Model, V: View, group: number) {
  const sp = S.P.bSpacing / V.s, grid = new Grid3(sp, S.points);
  const target = Math.min(20000, Math.ceil(totalArea(m) / (sp * sp * 0.75)));
  const cand = sampleSurface(m, target * 12, Math.random);
  let added = 0;
  for (const c of cand) {
    const minD = sp * (1 - S.P.bVar * 0.6 * Math.random());
    if (grid.near(c.p[0], c.p[1], c.p[2], minD)) continue;
    const p = newPt3(c.p, c.n, group); S.points.push(p); grid.add(p); added++;
  }
  return added;
}
/** Move every point onto a new model (after changing the shape). */
export function snapToModel(m: Model) {
  for (const p of S.points) { const c = closestPoint(m, p.x, p.y, p.z || 0); p.x = c.p[0]; p.y = c.p[1]; p.z = c.p[2]; p.nx = c.n[0]; p.ny = c.n[1]; p.nz = c.n[2]; }
}

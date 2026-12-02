// Point painting. Points keep a minimum spacing (Poisson-disc style), so painting over an area
// fills the gaps instead of piling points up. Scatter fills the brush disc; Line follows the stroke.
import { S, Pt } from './state';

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
    if (x < 0 || y < 0 || x > P.W || y > P.H) return;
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

/** Remove points within the eraser radius. Returns how many were removed. */
export function eraseAt(x: number, y: number, r: number, onlyGroup?: number) {
  const n = S.points.length;
  S.points = S.points.filter((p) => (p.x - x) ** 2 + (p.y - y) ** 2 > r * r || (onlyGroup != null && p.g !== onlyGroup));
  return n - S.points.length;
}

/** Paint a stroke along a list of positions (used for the example). */
export function paintPath(path: number[][], group: number, mode: string, size: number) {
  const P = S.P, keep = { g: S.activeGroup, m: P.bMode, s: P.bSize };
  S.activeGroup = group; P.bMode = mode; P.bSize = size;
  const st = new Stroke(path[0][0], path[0][1], 1);
  for (let i = 1; i < path.length; i++) st.to(path[i][0], path[i][1], 1);
  S.activeGroup = keep.g; P.bMode = keep.m; P.bSize = keep.s;
}

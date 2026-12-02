// Cellmesh core: point generation, relaxation and the two mesh topologies.
import { Delaunay } from 'd3-delaunay';

export const Core = (() => {
  const TAU = Math.PI * 2;

  function hash2(a, b) {
    let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x632be5ab, 0xc2b2ae35);
    h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function rng(seed) {
    let a = seed | 0;
    return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /* ---------- point generators ---------- */
  function generate(kind, n, W, H, seed) {
    const r = rng(seed), out = [];
    if (kind === 'grid' || kind === 'hex') {
      const s = Math.sqrt((W * H) / n);
      const cols = Math.max(1, Math.round(W / s)), rows = Math.max(1, Math.round(H / (kind === 'hex' ? s * 0.866 : s)));
      const dx = W / cols, dy = H / rows;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const off = kind === 'hex' && (j & 1) ? dx / 2 : 0;
        const x = (i + 0.5) * dx + off; if (x > W) continue;
        out.push([x, (j + 0.5) * dy]);
      }
    } else if (kind === 'radial') {
      const s = Math.sqrt((W * H) / n), cx = W / 2, cy = H / 2, R = Math.hypot(W, H) / 2;
      out.push([cx, cy]);
      for (let k = 1; k * s < R; k++) {
        const rad = k * s, m = Math.max(6, Math.round((TAU * rad) / s)), ph = r() * TAU;
        for (let i = 0; i < m; i++) {
          const a = ph + (i / m) * TAU, x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
          if (x > 0 && x < W && y > 0 && y < H) out.push([x, y]);
        }
      }
    } else if (kind === 'gradient') {
      let guard = 0;
      while (out.length < n && guard++ < n * 40) {
        const x = r() * W, y = r() * H, p = 0.08 + 0.92 * Math.pow(1 - x / W, 1.6);
        if (r() < p) out.push([x, y]);
      }
    } else {
      for (let i = 0; i < n; i++) out.push([r() * W, r() * H]);
    }
    return out;
  }

  /* ---------- geometry helpers ---------- */
  function centroidOfRing(poly) { // d3 closed ring of [x,y]
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < poly.length - 1; i++) {
      const [x0, y0] = poly[i], [x1, y1] = poly[i + 1], c = x0 * y1 - x1 * y0;
      a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
    }
    if (Math.abs(a) < 1e-9) { let sx = 0, sy = 0; for (let i = 0; i < poly.length - 1; i++) { sx += poly[i][0]; sy += poly[i][1]; } const m = poly.length - 1; return [sx / m, sy / m]; }
    return [cx / (3 * a), cy / (3 * a)];
  }
  function flat(px, py) { const c = new Float64Array(px.length * 2); for (let i = 0; i < px.length; i++) { c[2 * i] = px[i]; c[2 * i + 1] = py[i]; } return c; }

  /* ---------- Lloyd relaxation, fractional amount ---------- */
  function relax(px, py, W, H, amount, maxIter, fixed) {
    let t = amount * maxIter;
    const n = px.length; if (n < 3) return;
    while (t > 1e-4) {
      const step = Math.min(1, t); t -= step;
      const vor = new Delaunay(flat(px, py)).voronoi([0, 0, W, H]);
      for (let i = 0; i < n; i++) {
        if (fixed && fixed[i]) continue;
        const poly = vor.cellPolygon(i); if (!poly) continue;
        const [cx, cy] = centroidOfRing(poly);
        px[i] += (cx - px[i]) * step; py[i] += (cy - py[i]) * step;
      }
    }
  }

  /* ---------- editable polygon mesh ---------- */
  class Mesh {
    constructor(X, Y, faces, flags) {
      this.X = X; this.Y = Y; this.faces = faces; this.flags = flags;
      this.vf = X.map(() => new Set());
      faces.forEach((f, i) => f.forEach(v => this.vf[v].add(i)));
      this.dead = new Uint8Array(X.length);
    }
    neighbors(u) {
      const s = new Set();
      for (const f of this.vf[u]) { const F = this.faces[f], n = F.length, i = F.indexOf(u); s.add(F[(i + 1) % n]); s.add(F[(i - 1 + n) % n]); }
      s.delete(u); return s;
    }
    area(F, u, v, nx, ny) {
      let a = 0; const X = this.X, Y = this.Y, n = F.length;
      for (let i = 0; i < n; i++) {
        const p = F[i], q = F[(i + 1) % n];
        const x0 = (p === u || p === v) ? nx : X[p], y0 = (p === u || p === v) ? ny : Y[p];
        const x1 = (q === u || q === v) ? nx : X[q], y1 = (q === u || q === v) ? ny : Y[q];
        a += x0 * y1 - x1 * y0;
      }
      return a / 2;
    }
    adjacentIn(F, u, v) { const n = F.length, i = F.indexOf(u); if (i < 0) return false; return F[(i + 1) % n] === v || F[(i - 1 + n) % n] === v; }

    /* merge v into u; returns false when it would break the mesh */
    collapse(u, v) {
      const { X, Y, flags, faces, vf } = this;
      const fu = flags[u], fv = flags[v];
      let nx, ny;
      const corner = f => (f & (f - 1)) !== 0;
      if (fu && fv) {
        if (!(fu & fv)) return false;
        const cu = corner(fu), cv = corner(fv);
        if (cu && cv) return false;
        if (cu) { nx = X[u]; ny = Y[u]; } else if (cv) { nx = X[v]; ny = Y[v]; } else { nx = (X[u] + X[v]) / 2; ny = (Y[u] + Y[v]) / 2; }
      } else if (fu) { nx = X[u]; ny = Y[u]; }
      else if (fv) { nx = X[v]; ny = Y[v]; }
      else { nx = (X[u] + X[v]) / 2; ny = (Y[u] + Y[v]) / 2; }

      const shared = [];
      for (const f of vf[u]) if (vf[v].has(f)) {
        const F = faces[f];
        if (!this.adjacentIn(F, u, v)) return false;
        if (F.length - 1 < 3) return false;
        shared.push(f);
      }
      if (!shared.length) return false;
      const Nv = this.neighbors(v);
      for (const w of this.neighbors(u)) if (w !== v && Nv.has(w)) return false;
      const touched = new Set([...vf[u], ...vf[v]]);
      for (const f of touched) {
        if (shared.includes(f)) continue;
        const F = faces[f], a0 = this.area(F, -1, -1, 0, 0), a1 = this.area(F, u, v, nx, ny);
        if (a0 * a1 <= 0 || Math.abs(a1) < 0.03 * Math.abs(a0)) return false;
      }
      X[u] = nx; Y[u] = ny; flags[u] = fu | fv;
      for (const f of vf[v]) {
        const F = faces[f], i = F.indexOf(v);
        if (shared.includes(f)) F.splice(i, 1); else F[i] = u;
        vf[u].add(f);
      }
      vf[v].clear(); this.dead[v] = 1;
      return true;
    }

    /* reduce face f by collapsing its best edge */
    collapseIn(f, max) {
      const F = this.faces[f], n = F.length, X = this.X, Y = this.Y, cand = [];
      for (let i = 0; i < n; i++) {
        const u = F[i], v = F[(i + 1) % n];
        let other = 0;
        for (const g of this.vf[u]) if (g !== f && this.vf[v].has(g)) other = this.faces[g].length;
        if (other && other <= 3) continue;
        const len = Math.hypot(X[u] - X[v], Y[u] - Y[v]);
        cand.push([len * (other > max ? 0.45 : other === 4 ? 1.6 : 1), u, v]);
      }
      cand.sort((a, b) => a[0] - b[0]);
      for (const [, u, v] of cand) if (this.collapse(u, v)) return true;
      return false;
    }

    /* split face f with a chord */
    split(f, max) {
      const F = this.faces[f], n = F.length, X = this.X, Y = this.Y;
      let best = null;
      for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const a = j - i + 1, b = n - (j - i) + 1;
        const u = F[i], v = F[j];
        if (this.neighbors(u).has(v)) continue;
        if (!this.chordInside(F, i, j)) continue;
        const over = Math.max(0, a - max) + Math.max(0, b - max);
        const score = over * 1e9 + Math.abs(a - b) * 1e6 + Math.hypot(X[u] - X[v], Y[u] - Y[v]);
        if (!best || score < best[0]) best = [score, i, j];
      }
      if (!best) return false;
      const [, i, j] = best;
      const p1 = F.slice(i, j + 1), p2 = F.slice(j).concat(F.slice(0, i + 1));
      const g = this.faces.length;
      this.faces[f] = p1; this.faces.push(p2);
      for (const v of p2) this.vf[v].add(g);
      for (let k = 1; k < p2.length - 1; k++) this.vf[p2[k]].delete(f);
      return true;
    }
    chordInside(F, i, j) {
      const X = this.X, Y = this.Y, n = F.length, u = F[i], v = F[j];
      const ax = X[u], ay = Y[u], bx = X[v], by = Y[v];
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      let inside = false;
      for (let k = 0, l = n - 1; k < n; l = k++) {
        const xk = X[F[k]], yk = Y[F[k]], xl = X[F[l]], yl = Y[F[l]];
        if ((yk > my) !== (yl > my) && mx < ((xl - xk) * (my - yk)) / (yl - yk) + xk) inside = !inside;
      }
      if (!inside) return false;
      for (let k = 0; k < n; k++) {
        const k2 = (k + 1) % n;
        if (k === i || k === j || k2 === i || k2 === j) continue;
        if (segX(ax, ay, bx, by, X[F[k]], Y[F[k]], X[F[k2]], Y[F[k2]])) return false;
      }
      return true;
    }
    compact() {
      const map = new Int32Array(this.X.length).fill(-1), X = [], Y = [], flags = [];
      const faces = [];
      for (const F of this.faces) {
        if (!F || F.length < 3) continue;
        faces.push(F.map(v => { if (map[v] < 0) { map[v] = X.length; X.push(this.X[v]); Y.push(this.Y[v]); flags.push(this.flags[v]); } return map[v]; }));
      }
      return { X, Y, faces, flags };
    }
  }
  function segX(ax, ay, bx, by, cx, cy, dx, dy) {
    const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
    const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    const d3_ = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
    return d1 * d2 < 0 && d3_ * d4 < 0;
  }

  /* ---------- Mode A: Voronoi cells, side-limited ---------- */
  function cellsMesh(px, py, W, H, o) {
    const vor = new Delaunay(flat(px, py)).voronoi([0, 0, W, H]);
    const key = new Map(), X = [], Y = [], faces = [];
    const vid = (x, y) => {
      const k = Math.round(x * 16) + ',' + Math.round(y * 16);
      let id = key.get(k);
      if (id === undefined) { id = X.length; X.push(x); Y.push(y); key.set(k, id); }
      return id;
    };
    for (let i = 0; i < px.length; i++) {
      const poly = vor.cellPolygon(i); if (!poly) continue;
      const f = [];
      for (let j = 0; j < poly.length - 1; j++) { const id = vid(poly[j][0], poly[j][1]); if (f[f.length - 1] !== id) f.push(id); }
      while (f.length > 1 && f[0] === f[f.length - 1]) f.pop();
      if (f.length >= 3) faces.push(f);
    }
    const e = 1e-6;
    const flags = X.map((x, i) => (x < e ? 1 : 0) | (x > W - e ? 2 : 0) | (Y[i] < e ? 4 : 0) | (Y[i] > H - e ? 8 : 0));
    const m = new Mesh(X, Y, faces, flags);

    // simplify short edges (art direction: more poles, fewer sides)
    if (o.simplify > 0) {
      let tot = 0, cnt = 0; const edges = [];
      const seen = new Set();
      faces.forEach(F => F.forEach((u, i) => { const v = F[(i + 1) % F.length], k = u < v ? u + ':' + v : v + ':' + u; if (seen.has(k)) return; seen.add(k); const l = Math.hypot(X[u] - X[v], Y[u] - Y[v]); tot += l; cnt++; edges.push([l, u, v]); }));
      const thr = (tot / Math.max(1, cnt)) * o.simplify;
      edges.sort((a, b) => a[0] - b[0]);
      for (const [, u, v] of edges) {
        if (m.dead[u] || m.dead[v]) continue;
        if (Math.hypot(X[u] - X[v], Y[u] - Y[v]) >= thr) break;
        m.collapse(u, v);
      }
    }
    // enforce max sides
    let stuck = 0;
    if (o.enforce) {
      const max = o.maxSides;
      for (let pass = 0; pass < 60; pass++) {
        const order = [];
        m.faces.forEach((F, i) => { if (F && F.length > max) order.push(i); });
        if (!order.length) break;
        order.sort((a, b) => m.faces[b].length - m.faces[a].length);
        let changed = false;
        for (const f of order) {
          const F = m.faces[f]; if (!F || F.length <= max) continue;
          let minV = Infinity; for (const v of F) if (v < minV) minV = v;
          const preferSplit = hash2(minV, o.seed + 911) < o.splitBias;
          let ok = preferSplit ? m.split(f, max) : m.collapseIn(f, max);
          if (!ok) ok = preferSplit ? m.collapseIn(f, max) : m.split(f, max);
          if (ok) changed = true;
        }
        if (!changed) break;
      }
      m.faces.forEach(F => { if (F && F.length > max) stuck++; });
    }
    const out = m.compact(); out.stuck = stuck;
    return out;
  }

  /* ---------- Mode B: Delaunay → quad-dominant ---------- */
  function angleDev(P, X, Y, target) { // returns max |angle - target| in degrees, or -1 if non-convex
    const n = P.length; let sign = 0, dev = 0;
    for (let i = 0; i < n; i++) {
      const a = P[(i - 1 + n) % n], b = P[i], c = P[(i + 1) % n];
      const ux = X[a] - X[b], uy = Y[a] - Y[b], vx = X[c] - X[b], vy = Y[c] - Y[b];
      const cr = ux * vy - uy * vx;
      if (Math.abs(cr) < 1e-9) return -1;
      const s = Math.sign(cr); if (!sign) sign = s; else if (s !== sign) return -1;
      const ang = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)))) * 180 / Math.PI;
      dev = Math.max(dev, Math.abs(ang - target));
    }
    return dev;
  }
  function rotStart(F, s) { const i = F.indexOf(s); return F.slice(i).concat(F.slice(0, i)); }
  function mergeFaces(A, B, u, v) {
    const i = A.indexOf(u); if (A[(i + 1) % A.length] !== v) [u, v] = [v, u];
    return rotStart(A, v).concat(rotStart(B, u).slice(1, -1));
  }

  function quadMesh(px, py, W, H, o) {
    const n0 = px.length, s = Math.sqrt((W * H) / Math.max(1, n0));
    let X = [], Y = [], fixed = [];
    const fx = o.fixed;
    for (let i = 0; i < n0; i++) {
      if (fx && fx[i]) { X.push(px[i]); Y.push(py[i]); fixed.push(1); continue; }
      if (o.frame && (px[i] < s * 0.3 || px[i] > W - s * 0.3 || py[i] < s * 0.3 || py[i] > H - s * 0.3)) continue;
      X.push(px[i]); Y.push(py[i]); fixed.push(0);
    }
    if (o.frame) {
      const cx = Math.max(1, Math.round(W / s)), cy = Math.max(1, Math.round(H / s));
      for (let i = 0; i <= cx; i++) { X.push(i * W / cx, i * W / cx); Y.push(0, H); fixed.push(1, 1); }
      for (let j = 1; j < cy; j++) { X.push(0, W); Y.push(j * H / cy, j * H / cy); fixed.push(1, 1); }
    }
    if (X.length < 3) return { X, Y, faces: [], flags: fixed, stuck: 0 };
    const del = new Delaunay(flat(X, Y)), T = del.triangles, HE = del.halfedges, nt = T.length / 3;
    for (const h of del.hull) fixed[h] = 1;
    const r = rng(o.seed * 7 + 3);
    const pairs = [];
    for (let e = 0; e < HE.length; e++) {
      const op = HE[e]; if (op < e) continue;
      const nx = e % 3 === 2 ? e - 2 : e + 1, pv = e % 3 === 0 ? e + 2 : e - 1, pvo = op % 3 === 0 ? op + 2 : op - 1;
      const quad = [T[e], T[pvo], T[nx], T[pv]];
      const dev = angleDev(quad, X, Y, 90); if (dev < 0) continue;
      const q = 1 - dev / 90;
      pairs.push([q + o.noise * (r() - 0.5) * 1.6, q, (e / 3) | 0, (op / 3) | 0, quad]);
    }
    pairs.sort((a, b) => b[0] - a[0]);
    const used = new Uint8Array(nt), faces = [];
    const maxQ = Math.round(o.quadAmt * nt / 2);
    let cnt = 0;
    for (const [, q, t1, t2, quad] of pairs) {
      if (cnt >= maxQ) break;
      if (used[t1] || used[t2] || q < 0.12) continue;
      used[t1] = used[t2] = 1; faces.push(quad); cnt++;
    }
    for (let t = 0; t < nt; t++) if (!used[t]) faces.push([T[3 * t], T[3 * t + 1], T[3 * t + 2]]);

    // pentagons: absorb leftover triangles into neighbouring quads
    if (o.pentAmt > 0) {
      const ek = (u, v) => u < v ? u * 1e6 + v : v * 1e6 + u;
      const emap = new Map();
      faces.forEach((F, i) => F.forEach((u, k) => { const kk = ek(u, F[(k + 1) % F.length]); const a = emap.get(kk); if (a) a.push(i); else emap.set(kk, [i]); }));
      const absorbed = new Uint8Array(faces.length);
      const tris = []; faces.forEach((F, i) => { if (F.length === 3) tris.push(i); });
      for (let i = tris.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [tris[i], tris[j]] = [tris[j], tris[i]]; }
      for (const t of tris) {
        if (r() >= o.pentAmt) continue;
        const F = faces[t]; if (!F) continue;
        let best = null;
        for (let k = 0; k < 3; k++) {
          const u = F[k], v = F[(k + 1) % 3];
          for (const g of emap.get(ek(u, v)) || []) {
            if (g === t || absorbed[g] || !faces[g] || faces[g].length !== 4) continue;
            const P = mergeFaces(F, faces[g], u, v);
            const dev = angleDev(P, X, Y, 108); if (dev < 0) continue;
            if (!best || dev < best[0]) best = [dev, g, P];
          }
        }
        if (best) { faces[best[1]] = best[2]; faces[t] = null; absorbed[best[1]] = 1; }
      }
    }
    const m = { X, Y, faces: faces.filter(Boolean), flags: fixed, stuck: 0 };
    return m;
  }

  /* ---------- Laplacian smoothing ---------- */
  function smooth(mesh, amount) {
    if (amount <= 0) return;
    const { X, Y, faces, flags } = mesh, n = X.length;
    const nb = Array.from({ length: n }, () => new Set());
    for (const F of faces) for (let i = 0; i < F.length; i++) { const u = F[i], v = F[(i + 1) % F.length]; nb[u].add(v); nb[v].add(u); }
    let t = amount * 6;
    while (t > 1e-4) {
      const lam = 0.5 * Math.min(1, t); t -= 1;
      const nxs = X.slice(), nys = Y.slice();
      for (let i = 0; i < n; i++) {
        if (flags[i] || !nb[i].size) continue;
        let sx = 0, sy = 0; for (const j of nb[i]) { sx += X[j]; sy += Y[j]; }
        nxs[i] = X[i] + (sx / nb[i].size - X[i]) * lam; nys[i] = Y[i] + (sy / nb[i].size - Y[i]) * lam;
      }
      for (let i = 0; i < n; i++) { X[i] = nxs[i]; Y[i] = nys[i]; }
    }
  }

  /* ---------- full pipeline ---------- */
  function sites(points, W, H, o) {
    const n = points.length, px = new Float64Array(n), py = new Float64Array(n);
    const fixed = new Uint8Array(n); let free = 0;
    for (let i = 0; i < n; i++) { px[i] = points[i].x; py[i] = points[i].y; fixed[i] = points[i].fixed ? 1 : 0; if (!fixed[i]) free++; }
    relax(px, py, W, H, o.order, 12, fixed);
    if (o.chaos > 0) {
      const s = Math.sqrt((W * H) / Math.max(1, free)) * o.chaos * 0.5;
      for (let i = 0; i < n; i++) {
        if (fixed[i]) continue;
        const id = points[i].id, a = hash2(id, o.seed) * TAU, rr = Math.sqrt(hash2(id, o.seed + 17)) * s;
        px[i] = Math.min(W, Math.max(0, px[i] + Math.cos(a) * rr));
        py[i] = Math.min(H, Math.max(0, py[i] + Math.sin(a) * rr));
      }
    }
    return { px, py, fixed };
  }
  function build(px, py, W, H, o) {
    const mesh = o.mode === 'quad' ? quadMesh(px, py, W, H, o) : cellsMesh(px, py, W, H, o);
    smooth(mesh, o.smooth);
    return mesh;
  }
  return { generate, sites, build, hash2, rng, flat };
})();

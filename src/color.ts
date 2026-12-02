// Colour helpers: hex conversion, OKLab gradients, value noise.
import { Core } from './core/mesh.js';

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
export const hexRGB = (h: string): number[] => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const rgbHex = (r: number, g: number, b: number) => '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
export const shadeRGB = (c: number[], s: number) => (s >= 0 ? c.map((v) => Math.round(v + (255 - v) * s)) : c.map((v) => Math.round(v * (1 + s))));
/** Quantise a channel to steps of 4 so blended edge colours group into fewer paths. */
export const q4 = (v: number) => Math.min(255, (v + 2) & ~3);

/* ---------- OKLab ---------- */
const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const gam = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
function toLab([r, g, b]: number[]) {
  r = lin(r); g = lin(g); b = lin(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLab([L, a, b]: number[]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((c) => Math.round(clamp(gam(clamp(c, 0, 1)), 0, 255)));
}

export interface Stop { p: number; c: string }
export interface LUT { rgb: Uint8Array; hex: string[] }

/** 256-entry gradient lookup, interpolated in OKLab; steps ≥ 2 posterises. */
export function gradLUT(stops: Stop[], steps: number): LUT {
  const S = stops.slice().sort((a, b) => a.p - b.p).map((s) => ({ p: s.p, l: toLab(hexRGB(s.c)) }));
  const rgb = new Uint8Array(256 * 3), hex = new Array(256);
  for (let i = 0; i < 256; i++) {
    let t = i / 255;
    if (steps >= 2) t = Math.min(steps - 1, Math.floor(t * steps)) / (steps - 1);
    let c: number[];
    if (t <= S[0].p) c = S[0].l;
    else if (t >= S[S.length - 1].p) c = S[S.length - 1].l;
    else {
      let k = 0; while (S[k + 1].p < t) k++;
      const a = S[k], b = S[k + 1], u = (t - a.p) / Math.max(1e-6, b.p - a.p);
      c = a.l.map((v, j) => v + (b.l[j] - v) * u);
    }
    const [r, g, b] = fromLab(c);
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b; hex[i] = rgbHex(r, g, b);
  }
  return { rgb, hex };
}

export const GRAD_PRESETS: [string, [string, number][]][] = [
  ['Ember', [['#1b1035', 0], ['#7a2f6b', 0.45], ['#e0644a', 0.75], ['#ffd88a', 1]]],
  ['Deep sea', [['#06121f', 0], ['#0d4a6b', 0.4], ['#27a3a0', 0.75], ['#d9f2e6', 1]]],
  ['Moss', [['#10170f', 0], ['#2f4a2a', 0.4], ['#8fa14b', 0.75], ['#eee6b8', 1]]],
  ['Chrome', [['#0d0e11', 0], ['#4b5260', 0.45], ['#b9bfca', 0.8], ['#ffffff', 1]]],
  ['Signal', [['#2a0a52', 0], ['#d4245c', 0.5], ['#ffb03a', 1]]],
  ['Riso', [['#ff4f81', 0], ['#ffd23f', 0.5], ['#3bceac', 1]]],
  ['Ink', [['#101418', 0], ['#f2efe6', 1]]],
  ['Blueprint', [['#0b2a6f', 0], ['#2f6fe0', 0.55], ['#cfe0ff', 1]]],
];

/* ---------- value noise ---------- */
function vnoise(x: number, y: number, seed: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), h = Core.hash2;
  const a = h((xi * 73856093) ^ seed, yi), b = h(((xi + 1) * 73856093) ^ seed, yi), c = h((xi * 73856093) ^ seed, yi + 1), d = h(((xi + 1) * 73856093) ^ seed, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export const fbm = (x: number, y: number, s: number) => vnoise(x, y, s) * 0.57 + vnoise(x * 2.03, y * 2.03, s + 1) * 0.29 + vnoise(x * 4.1, y * 4.1, s + 2) * 0.14;

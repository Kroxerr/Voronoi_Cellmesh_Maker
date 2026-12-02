// SVG export: background, gaps, fills, lines, dots and shape outline as separate layers.
import { S } from './state';
import { opsToD } from './engine';
import { fontFamily } from './mask';
import { rgbHex } from './color';

const P = S.P;
const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function maskImageURL(white: boolean) {
  const M = S.M, s = Math.min(2, 4096 / Math.max(P.W, P.H)), c = document.createElement('canvas');
  c.width = Math.round(P.W * s); c.height = Math.round(P.H * s);
  const g = c.getContext('2d')!; g.scale(s, s);
  if (white) g.fillStyle = '#fff'; else { g.fillStyle = '#fff'; g.fillRect(0, 0, P.W, P.H); g.fillStyle = '#000'; }
  M.paint(g);
  return c.toDataURL('image/png');
}

export function buildSVG() {
  const M = S.M, L = S.L, G = S.G;
  const f = (v: number) => +v.toFixed(2), W = P.W, H = P.H;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`], defs: string[] = [];
  let wrap = '';
  const textEls = (fill: string) => M.text.lines.map((l: string, i: number) => `<text x="${f(M.text.x)}" y="${f(M.text.ys[i])}" font-family="${esc(fontFamily())}" font-size="${f(M.text.size)}" text-anchor="middle"${fill ? ` fill="${fill}"` : ''}>${esc(l)}</text>`).join('');
  const tfAttr = M.tf ? ` transform="matrix(${M.tf.map(f).join(' ')})"` : '';
  const maskTag = (inner: string) => `<mask id="shape" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">${inner}</mask>`;
  if (M.active && P.mMode === 'clip' && !P.pixel) {
    if (M.d && !M.invert) { defs.push(`<clipPath id="shape"><path d="${M.d}"${tfAttr} clip-rule="${M.rule}"/></clipPath>`); wrap = 'clip-path="url(#shape)"'; }
    else if (M.d && !M.tf) { defs.push(`<clipPath id="shape"><path d="M0 0H${W}V${H}H0Z ${M.d}" clip-rule="evenodd"/></clipPath>`); wrap = 'clip-path="url(#shape)"'; }
    else if (M.d) { defs.push(maskTag(`<rect width="${W}" height="${H}" fill="#fff"/><path d="${M.d}"${tfAttr} fill="#000" fill-rule="${M.rule}"/>`)); wrap = 'mask="url(#shape)"'; }
    else if (M.text && !M.invert) { defs.push(`<clipPath id="shape">${textEls('')}</clipPath>`); wrap = 'clip-path="url(#shape)"'; }
    else if (M.text) { defs.push(maskTag(`<rect width="${W}" height="${H}" fill="#fff"/>${textEls('#000')}`)); wrap = 'mask="url(#shape)"'; }
    else { defs.push(maskTag(`<image href="${maskImageURL(!M.invert)}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none"/>`)); wrap = 'mask="url(#shape)"'; }
  }
  if (defs.length) out.push(`<defs>${defs.join('')}</defs>`);
  if (!P.transparent) out.push(`<rect id="background" width="${W}" height="${H}" fill="${P.bg}"/>`);
  out.push(`<g id="artwork"${wrap ? ' ' + wrap : ''}>`);
  if (P.pixel) {
    const { cols, rows, ps, img } = L, d = img.data, groups = new Map<string, string[]>();
    for (let r = 0; r < rows; r++) {
      let c = 0;
      while (c < cols) {
        const i = (r * cols + c) * 4; if (!d[i + 3]) { c++; continue; }
        const key = rgbHex(d[i], d[i + 1], d[i + 2]) + '|' + d[i + 3];
        let e = c + 1;
        while (e < cols) { const j = (r * cols + e) * 4; if (d[j] !== d[i] || d[j + 1] !== d[i + 1] || d[j + 2] !== d[i + 2] || d[j + 3] !== d[i + 3]) break; e++; }
        (groups.get(key) || groups.set(key, []).get(key)!).push(`M${c * ps} ${r * ps}h${(e - c) * ps}v${ps}h${-(e - c) * ps}z`);
        c = e;
      }
    }
    for (const [k, parts] of groups) { const [hx, a] = k.split('|'); out.push(`<path d="${parts.join('')}" fill="${hx}"${+a < 255 ? ` fill-opacity="${(+a / 255).toFixed(3)}"` : ''} shape-rendering="crispEdges"/>`); }
  } else {
    const { ops, orig, col } = L;
    if (L.gapPath) out.push(`<path id="gaps" d="${orig.map((q: Float64Array) => { let s = `M${f(q[0])} ${f(q[1])}`; for (let k = 2; k < q.length; k += 2) s += `L${f(q[k])} ${f(q[k + 1])}`; return s + 'Z'; }).join('')}" fill="${P.gapColor}"/>`);
    if (P.fill !== 'none') {
      const groups = new Map<string, string[]>();
      ops.forEach((o: number[] | null, i: number) => { if (o) (groups.get(col[i]) || groups.set(col[i], []).get(col[i])!).push(opsToD(o)); });
      out.push(`<g id="fills"${P.fillA < 1 ? ` opacity="${P.fillA}"` : ''}>`);
      for (const [c, ds] of groups) out.push(`<path d="${ds.join('')}" fill="${c}"/>`);
      out.push('</g>');
    }
    if (P.strokeW > 0 && P.strokeA > 0) {
      out.push(`<g id="lines" fill="none" stroke="${P.stroke}"${P.strokeA < 1 ? ` stroke-opacity="${P.strokeA}"` : ''} stroke-width="${P.strokeW}" stroke-linejoin="round" stroke-linecap="round">`);
      for (const [h, items] of L.lineItems) { const d = items.map((it: any[]) => (it[0] === 'o' ? opsToD(it[1]) : `M${f(it[1])} ${f(it[2])}L${f(it[3])} ${f(it[4])}`)).join(''); out.push(`<path d="${d}"${h ? ` stroke="${h}"` : ''}/>`); }
      out.push('</g>');
    }
    if (P.dots > 0) {
      const { X, Y } = G.mesh;
      out.push(`<g id="vertices" fill="${P.stroke}"${P.strokeA < 1 ? ` fill-opacity="${P.strokeA}"` : ''}>`);
      for (const [h, vs] of L.dotItems) out.push(`<g${h ? ` fill="${h}"` : ''}>${vs.map((v: number) => `<circle cx="${f(X[v])}" cy="${f(Y[v])}" r="${P.dots}"/>`).join('')}</g>`);
      out.push('</g>');
    }
  }
  out.push('</g>');
  if (M.active && P.mOutline && P.strokeW > 0 && (M.d || M.text)) {
    const st = `fill="none" stroke="${P.stroke}" stroke-width="${P.strokeW * 1.5}" stroke-linejoin="round"`;
    if (M.d) out.push(`<path id="shape-outline" d="${M.d}"${tfAttr} ${st}/>`);
    else out.push(`<g id="shape-outline" ${st}>${textEls('')}</g>`);
  }
  out.push('</svg>');
  return out.join('\n');
}

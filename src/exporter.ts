// SVG export: background, faces, lines and circles as separate, named layers.
import { S } from './state';
import { opsToD } from './geom';
import { markersSVG } from './markers';

const P = S.P;
const BLEND_CSS: Record<string, string> = { 'source-over': '', screen: 'screen', multiply: 'multiply', lighter: 'plus-lighter', overlay: 'overlay' };

export function buildSVG() {
  const L = S.L, f = (v: number) => +v.toFixed(2), W = P.W, H = P.H;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`];
  if (!P.transparent) out.push(`<rect id="background" width="${W}" height="${H}" fill="${P.bg}"/>`);
  if (P.fFill !== 'none' && L.faceItems.length) {
    const groups = new Map<string, string[]>();
    for (const it of L.faceItems) (groups.get(it.c) || groups.set(it.c, []).get(it.c)!).push(opsToD(it.ops));
    out.push(`<g id="faces"${P.fAlpha < 1 ? ` opacity="${P.fAlpha}"` : ''}>`);
    for (const [c, ds] of groups) out.push(`<path d="${ds.join('')}" fill="${c}"/>`);
    out.push('</g>');
  }
  const circles = () => {
    if (!P.cOn || !L.circles.length) return;
    const blend = BLEND_CSS[P.cBlend];
    out.push(`<g id="circles"${P.cAlpha < 1 ? ` opacity="${P.cAlpha}"` : ''}${blend ? ` style="mix-blend-mode:${blend}"` : ''}${P.cRing > 0 ? ` stroke="${P.lColor}" stroke-width="${P.cRing}"` : ''}>`);
    const groups = new Map<string, string[]>();
    for (const c of L.circles) (groups.get(c.c) || groups.set(c.c, []).get(c.c)!).push(`<circle cx="${f(c.x)}" cy="${f(c.y)}" r="${f(c.r)}"/>`);
    for (const [c, els] of groups) out.push(`<g fill="${c}">${els.join('')}</g>`);
    out.push('</g>');
  };
  const lines = () => {
    if (!P.lOn || P.lWidth <= 0 || P.lAlpha <= 0 || !L.lineItems.size) return;
    out.push(`<g id="lines" fill="none" stroke-width="${P.lWidth}" stroke-linejoin="round" stroke-linecap="round"${P.lAlpha < 1 ? ` stroke-opacity="${P.lAlpha}"` : ''}>`);
    for (const [key, items] of L.lineItems) {
      const [c, dash] = key.split('|');
      const d = items.map((it: any[]) => (it[0] === 'o' ? opsToD(it[1]) : `M${f(it[1])} ${f(it[2])}L${f(it[3])} ${f(it[4])}`)).join('');
      out.push(`<path d="${d}" stroke="${c}"${dash === '1' ? ` stroke-dasharray="${P.lWidth * 4} ${P.lWidth * 3}"` : ''}/>`);
    }
    out.push('</g>');
  };
  if (P.cOrder === 'below') { circles(); lines(); } else { lines(); circles(); }
  const mk = markersSVG(f); if (mk) out.push(mk);
  out.push('</svg>');
  return out.join('\n');
}

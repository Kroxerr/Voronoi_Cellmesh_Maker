// SVG export: background, then one group per visible object (bottom to top) with faces, lines, circles and
// markers as separate layers. SVG layers go in as the imported vector artwork. Image objects can include their picture underneath. Parts of a 3D object hidden behind its model go in their own "culled" group.
import { S, withObject } from './state';
import { opsToD } from './geom';
import { markersSVG } from './markers';
import { lineWidthAt } from './render';
import { imageRect } from './core/imagemask';
import { svgMarkup } from './core/svglayer';

const P = S.P;
const BLEND_CSS: Record<string, string> = { 'source-over': '', screen: 'screen', multiply: 'multiply', lighter: 'plus-lighter', overlay: 'overlay' };
const f = (v: number) => +v.toFixed(2);
const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!));
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'object';

/** One layer (visible or culled) of the loaded object. */
function layerSVG(out: string[], id: string, circles: any[], faceItems: any[], lineItems: Map<string, any[]>, hidden: boolean) {
  if (P.fFill !== 'none' && faceItems.length) {
    const groups = new Map<string, string[]>();
    for (const it of faceItems) (groups.get(it.c) || groups.set(it.c, []).get(it.c)!).push(opsToD(it.ops));
    out.push(`<g id="${id}-faces"${P.fAlpha < 1 ? ` opacity="${P.fAlpha}"` : ''}>`);
    for (const [c, ds] of groups) out.push(`<path d="${ds.join('')}" fill="${c}"/>`);
    out.push('</g>');
  }
  const circ = () => {
    if (!P.cOn || !circles.length) return;
    const blend = BLEND_CSS[P.cBlend];
    out.push(`<g id="${id}-circles"${P.cAlpha < 1 ? ` opacity="${P.cAlpha}"` : ''}${blend ? ` style="mix-blend-mode:${blend}"` : ''}${P.cRing > 0 ? ` stroke="${P.lColor}" stroke-width="${P.cRing}"` : ''}>`);
    const groups = new Map<string, string[]>();
    for (const c of circles) (groups.get(c.c) || groups.set(c.c, []).get(c.c)!).push(`<circle cx="${f(c.x)}" cy="${f(c.y)}" r="${f(c.r)}"/>`);
    for (const [c, els] of groups) out.push(`<g fill="${c}">${els.join('')}</g>`);
    out.push('</g>');
  };
  const lines = () => {
    if (!P.lOn || P.lWidth <= 0 || P.lAlpha <= 0 || !lineItems.size) return;
    out.push(`<g id="${id}-lines" fill="none" stroke-linejoin="round" stroke-linecap="round"${P.lAlpha < 1 ? ` stroke-opacity="${P.lAlpha}"` : ''}>`);
    for (const [key, items] of lineItems) {
      const [c, dash, lv] = key.split('|'), w = +lineWidthAt(+lv || 0).toFixed(3);
      const d = items.map((it: any[]) => (it[0] === 'o' ? opsToD(it[1]) : `M${f(it[1])} ${f(it[2])}L${f(it[3])} ${f(it[4])}`)).join('');
      out.push(`<path d="${d}" stroke="${c}" stroke-width="${w}"${dash === '1' ? ` stroke-dasharray="${w * 4} ${w * 3}"` : ''}/>`);
    }
    out.push('</g>');
  };
  if (P.cOrder === 'below') { circ(); lines(); } else { lines(); circ(); }
  const mk = markersSVG(f, hidden, id + '-markers'); if (mk) out.push(mk);
}

export function buildSVG() {
  const W = P.W, H = P.H, used = new Set<string>();
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`];
  if (!P.transparent) out.push(`<rect id="background" width="${W}" height="${H}" fill="${P.bg}"/>`);
  for (const o of S.objects) {
    if (!o.visible) continue;
    withObject(o, () => {
      // SVG layers: the imported artwork, as vectors
      if (o.kind === 'svg') {
        if (!o.svg) return;
        let id = slug(o.name); while (used.has(id)) id += '-2'; used.add(id);
        out.push(`<g id="${id}" data-name="${esc(o.name)}"${P.vAlpha < 1 ? ` opacity="${P.vAlpha}"` : ''}>`, svgMarkup(o, P, id, f), '</g>');
        return;
      }
      const L = S.L, pic = o.kind === 'img' && o.image && P.iExport;
      if (!pic && (!L || !S.G?.pts.length)) return;
      let id = slug(o.name); while (used.has(id)) id += '-2'; used.add(id);
      out.push(`<g id="${id}" data-name="${esc(o.name)}">`);
      // image objects: the picture under the mesh, when it is part of the artwork
      if (pic) { const R = imageRect(o, P); out.push(`<image id="${id}-image" href="${o.image!.src}" x="${f(R.x)}" y="${f(R.y)}" width="${f(R.w)}" height="${f(R.h)}" preserveAspectRatio="none"${P.iAlpha < 1 ? ` opacity="${P.iAlpha}"` : ''}/>`); }
      if (!L || !S.G?.pts.length) { out.push('</g>'); return; }
      // hidden parts first, so they sit underneath
      if (L.cull && P.cullAlpha > 0) {
        const inner: string[] = [];
        layerSVG(inner, id + '-culled', L.circles.filter((c: any) => c.h), L.faceItems.filter((it: any) => it.h), L.cull.lineItems, true);
        if (inner.length) out.push(`<g id="${id}-culled" opacity="${P.cullAlpha}">`, ...inner, '</g>');
      }
      layerSVG(out, id, L.circles.filter((c: any) => !c.h), L.faceItems.filter((it: any) => !it.h), L.lineItems, false);
      out.push('</g>');
    });
  }
  out.push('</svg>');
  return out.join('\n');
}

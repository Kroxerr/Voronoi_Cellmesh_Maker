// Speed curve editor for the build: a Bézier from start to end with two draggable handles, plus presets.
// Left to right is time through the build, bottom to top is how much of the mesh has appeared.
// Steep parts are fast, flat parts are slow.
import { S, inval, touch, LOOK } from '../state';
import { clamp } from '../color';
import { h } from './dom';
import { CURVE_PRESETS, curveOf, Curve } from '../buildanim';

const P: any = S.P;
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag: string, attrs: Record<string, any>) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, String(attrs[k])); return e; };

export function curveEditor(register: (f: () => void) => void) {
  const W = 100, pad = 8, sz = W - pad * 2;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${W}`, class: 'curve-svg', role: 'img', 'aria-label': 'Speed curve. Drag the handles.' }) as SVGSVGElement;
  const grid = svgEl('path', { class: 'curve-grid', d: `M${pad} ${pad}H${W - pad}V${W - pad}H${pad}Z M${pad} ${W / 2}H${W - pad} M${W / 2} ${pad}V${W - pad}` });
  const diag = svgEl('path', { class: 'curve-diag', d: `M${pad} ${W - pad}L${W - pad} ${pad}` });
  const arm1 = svgEl('line', { class: 'curve-arm' }), arm2 = svgEl('line', { class: 'curve-arm' });
  const path = svgEl('path', { class: 'curve-line' });
  const h1 = svgEl('circle', { class: 'curve-handle', r: 4.5, tabindex: 0, 'aria-label': 'Start handle' }), h2 = svgEl('circle', { class: 'curve-handle', r: 4.5, tabindex: 0, 'aria-label': 'End handle' });
  svg.append(grid, diag, arm1, arm2, path, h1, h2);
  const sx = (x: number) => pad + x * sz, sy = (y: number) => W - pad - y * sz;
  const presets = h('div', { class: 'curve-presets' }, ...CURVE_PRESETS.map(([name, c]) => h('button', { class: 'btn', type: 'button', onclick: () => { set(c.slice() as Curve); } }, name)));
  const el = h('div', { class: 'curve-ed' },
    h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Speed curve'), h('div', { class: 'curve-box' }, svg)),
    presets,
    h('p', { class: 'hint' }, 'Left to right is time, bottom to top is how much has built. Steep is fast, flat is slow. The retract uses the same curve.'));

  function render() {
    const [x1, y1, x2, y2] = curveOf();
    path.setAttribute('d', `M${sx(0)} ${sy(0)}C${sx(x1)} ${sy(y1)} ${sx(x2)} ${sy(y2)} ${sx(1)} ${sy(1)}`);
    for (const [a, hx, hy, ox, oy, hd] of [[arm1, x1, y1, 0, 0, h1], [arm2, x2, y2, 1, 1, h2]] as any[]) {
      a.setAttribute('x1', sx(ox)); a.setAttribute('y1', sy(oy)); a.setAttribute('x2', sx(hx)); a.setAttribute('y2', sy(hy));
      hd.setAttribute('cx', sx(hx)); hd.setAttribute('cy', sy(hy));
    }
  }
  function set(c: Curve, commit = true) { P.aCurve = c; render(); inval(LOOK); if (commit) touch(); }
  const drag = (hd: SVGCircleElement, idx: number) => {
    hd.addEventListener('pointerdown', (e) => {
      e.preventDefault(); hd.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const r = svg.getBoundingClientRect(), x = clamp(((ev.clientX - r.left) / r.width * W - pad) / sz, 0, 1), y = clamp(((r.bottom - ev.clientY) / r.height * W - pad) / sz, 0, 1);
        const c = curveOf().slice() as Curve; c[idx] = Math.round(x * 100) / 100; c[idx + 1] = Math.round(y * 100) / 100; set(c, false);
      };
      const up = () => { hd.removeEventListener('pointermove', move); hd.removeEventListener('pointerup', up); touch(); };
      hd.addEventListener('pointermove', move); hd.addEventListener('pointerup', up);
    });
    hd.addEventListener('keydown', (e) => {
      const st = e.shiftKey ? 0.1 : 0.02, c = curveOf().slice() as Curve;
      if (e.key === 'ArrowLeft') c[idx] -= st; else if (e.key === 'ArrowRight') c[idx] += st; else if (e.key === 'ArrowDown') c[idx + 1] -= st; else if (e.key === 'ArrowUp') c[idx + 1] += st; else return;
      e.preventDefault(); c[idx] = clamp(c[idx], 0, 1); c[idx + 1] = clamp(c[idx + 1], 0, 1); set(c);
    });
  };
  drag(h1 as SVGCircleElement, 0); drag(h2 as SVGCircleElement, 2);
  register(render);
  return el;
}

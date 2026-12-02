// Right-hand properties panel, built from a schema. Each control writes S.P and invalidates the right pipeline stage.
import { S, inval, touch, BUILD, KEEP, LOOK, PAINT } from '../state';
import { usesGrad, uses, GRAD_SRC } from '../engine';
import { FONTS } from '../mask';
import { clamp } from '../color';
import { h, icon } from './dom';
import { gradientEditor } from './gradient';
import { A } from './actions';

const P: any = S.P;
const B = BUILD, K = KEEP, LK = LOOK, PT = PAINT;
const hasMask = () => P.mKind !== 'none';
const styled = () => P.round > 0 || P.inset > 0;
const GRAD_OPTS = [['density', 'Density map'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient'], ['noise', 'Noise'], ['random', 'Random from gradient'], ['sides', 'By side count']];

type Item = Record<string, any>;
const SCHEMA: { id: string; title: string; closed?: boolean; items: Item[] }[] = [
  { id: 'canvas', title: 'Canvas', items: [
    { t: 'size' },
    { t: 'color', k: 'bg', label: 'Background', dirty: PT },
    { t: 'check', k: 'transparent', label: 'Transparent background', dirty: PT },
  ] },
  { id: 'points', title: 'Points', items: [
    { t: 'select', k: 'gen', label: 'Distribution', opts: [['uniform', 'Random'], ['gradient', 'Density gradient'], ['grid', 'Square grid'], ['hex', 'Hex grid'], ['radial', 'Radial rings']] },
    { t: 'range', k: 'count', label: 'Count', min: 10, max: 4000, step: 10 },
    { t: 'range', k: 'seed', label: 'Seed', min: 1, max: 9999, step: 1, dirty: B },
    { t: 'buttons', items: [['Generate mesh', () => A.generate(false), 'primary'], ['Add more', () => A.generate(true)], ['Reseed', () => { P.seed = 1 + ((Math.random() * 9998) | 0); A.syncInspector(); A.generate(false); }], ['Clear', () => A.clearPoints()]] },
  ] },
  { id: 'shape', title: 'Shape', items: [
    { t: 'select', k: 'mKind', label: 'Shape', dirty: B, opts: [['none', 'Whole canvas'], ['circle', 'Circle'], ['ellipse', 'Ellipse'], ['roundrect', 'Rounded rectangle'], ['polygon', 'Polygon'], ['star', 'Star'], ['ring', 'Ring'], ['blob', 'Blob'], ['text', 'Text'], ['custom', 'Drawn shape'], ['svg', 'SVG file'], ['image', 'Image file']], after: () => A.onShapeKind() },
    { t: 'textarea', k: 'mText', label: 'Text', dirty: B, show: () => P.mKind === 'text' },
    { t: 'select', k: 'mFont', label: 'Font', dirty: B, opts: FONTS.map((f) => [f, f === 'Custom' ? 'Other installed font…' : f]), show: () => P.mKind === 'text' },
    { t: 'text', k: 'mFontCustom', label: 'Font name', dirty: B, placeholder: 'e.g. PP Neue Montreal', show: () => P.mKind === 'text' && P.mFont === 'Custom' },
    { t: 'buttons', items: [['Choose file…', () => A.pickShapeFile(), 'primary']], show: () => P.mKind === 'svg' || P.mKind === 'image' },
    { t: 'note', id: 'fileNote', html: '', show: () => P.mKind === 'svg' || P.mKind === 'image' },
    { t: 'buttons', items: [['Draw shape', () => A.setTool('pen'), 'primary']], show: () => P.mKind === 'custom' },
    { t: 'range', k: 'mSize', label: 'Size', min: 0.1, max: 1.2, step: 0.01, pct: true, dirty: B, show: () => hasMask() && P.mKind !== 'custom' },
    { t: 'range', k: 'mCorners', label: 'Corners', min: 3, max: 16, step: 1, dirty: B, show: () => ['polygon', 'star', 'blob'].includes(P.mKind) },
    { t: 'range', k: 'mHole', label: 'Inner radius', min: 0.1, max: 0.9, step: 0.01, pct: true, dirty: B, show: () => ['ring', 'star'].includes(P.mKind) },
    { t: 'range', k: 'mWobble', label: 'Wobble', min: 0, max: 1, step: 0.01, pct: true, dirty: B, show: () => P.mKind === 'blob' },
    { t: 'seg', k: 'mMode', opts: [['clip', 'Cut at outline'], ['whole', 'Whole cells']], dirty: K, show: hasMask },
    { t: 'range', k: 'mInclude', label: 'Inclusion', min: 0, max: 1, step: 0.01, pct: true, dirty: K, show: () => hasMask() && P.mMode === 'whole', title: 'How much of a cell must sit inside the shape for it to stay.' },
    { t: 'check', k: 'mInvert', label: 'Invert (cells outside the shape)', dirty: B, show: hasMask },
    { t: 'check', k: 'mConform', label: 'Align cell edges to the outline', dirty: B, show: hasMask },
    { t: 'range', k: 'mSpacing', label: 'Outline spacing', min: 0.3, max: 2, step: 0.01, pct: true, dirty: B, show: () => hasMask() && P.mConform, title: 'Spacing of cells along the outline, relative to the average cell. Lower follows small details.' },
    { t: 'check', k: 'mOutline', label: 'Stroke the shape outline', dirty: PT, show: () => hasMask() && P.mKind !== 'image' },
    { t: 'check', k: 'mSeedInside', label: 'Generate points only inside', dirty: B, show: hasMask },
  ] },
  { id: 'structure', title: 'Structure', items: [
    { t: 'range', k: 'order', label: 'Order', min: 0, max: 1, step: 0.01, pct: true, dirty: B, title: 'Lloyd relaxation. 0 keeps your raw placement, 100 evens everything out.' },
    { t: 'range', k: 'chaos', label: 'Chaos', min: 0, max: 1, step: 0.01, pct: true, dirty: B, title: 'Seeded jitter after relaxing, as a share of the average spacing.' },
    { t: 'buttons', items: [['Bake into points', () => A.bake()]] },
  ] },
  { id: 'topology', title: 'Topology', items: [
    { t: 'seg', k: 'mode', opts: [['cells', 'Cells (Voronoi)'], ['quad', 'Mesh (quads)']], dirty: B },
    { t: 'check', k: 'enforce', label: 'Limit sides per cell', dirty: B, show: () => P.mode === 'cells' },
    { t: 'range', k: 'maxSides', label: 'Max sides', min: 3, max: 8, step: 1, dirty: B, show: () => P.mode === 'cells' && P.enforce },
    { t: 'range', k: 'splitBias', label: 'Collapse ↔ Split', min: 0, max: 1, step: 0.01, pct: true, dirty: B, show: () => P.mode === 'cells' && P.enforce, title: 'Collapse merges a short edge (organic). Split cuts the cell with a new edge (more cells, straighter lines).' },
    { t: 'range', k: 'simplify', label: 'Simplify', min: 0, max: 1, step: 0.01, pct: true, dirty: B, show: () => P.mode === 'cells', title: 'Collapses edges shorter than this share of the average edge.' },
    { t: 'range', k: 'quadAmt', label: 'Quads', min: 0, max: 1, step: 0.01, pct: true, dirty: B, show: () => P.mode === 'quad' },
    { t: 'range', k: 'pentAmt', label: 'Pentagons', min: 0, max: 1, step: 0.01, pct: true, dirty: B, show: () => P.mode === 'quad' },
    { t: 'range', k: 'noise', label: 'Merge chaos', min: 0, max: 1, step: 0.01, pct: true, dirty: B, show: () => P.mode === 'quad' },
    { t: 'check', k: 'frame', label: 'Points along canvas edge', dirty: B, show: () => P.mode === 'quad' },
    { t: 'range', k: 'smooth', label: 'Vertex relax', min: 0, max: 1, step: 0.01, pct: true, dirty: B, title: 'Laplacian smoothing of the final mesh vertices.' },
  ] },
  { id: 'corners', title: 'Corners & gaps', items: [
    { t: 'range', k: 'round', label: 'Rounding', min: 0, max: 1, step: 0.01, pct: true, dirty: LK },
    { t: 'range', k: 'roundMax', label: 'Max corner', min: 1, max: 300, step: 1, unit: 'px', dirty: LK, show: () => P.round > 0 },
    { t: 'range', k: 'inset', label: 'Cell gap', min: 0, max: 60, step: 0.5, dirty: LK },
    { t: 'check', k: 'gapFill', label: 'Fill the gaps between cells', dirty: LK, show: styled },
    { t: 'color', k: 'gapColor', label: 'Gap colour', dirty: LK, show: () => styled() && P.gapFill },
  ] },
  { id: 'tears', title: 'Tears', items: [
    { t: 'range', k: 'tearR', label: 'Tear width', min: 0, max: 300, step: 1, dirty: PT, title: 'Width of new tears. 0 removes only the cells you touch.' },
    { t: 'range', k: 'holes', label: 'Scatter holes', min: 0, max: 0.9, step: 0.01, pct: true, dirty: K },
    { t: 'buttons', items: [['Tear tool', () => A.setTool('tear')], ['Clear tears', () => A.clearTears()]] },
  ] },
  { id: 'fill', title: 'Fill', items: [
    { t: 'select', k: 'fill', label: 'Fill', dirty: LK, opts: [['none', 'None'], ['solid', 'Solid'], ...GRAD_OPTS] },
    { t: 'color', k: 'solid', label: 'Colour', dirty: LK, show: () => P.fill === 'solid' },
    { t: 'range', k: 'fillA', label: 'Opacity', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => P.fill !== 'none' },
  ] },
  { id: 'lines', title: 'Lines', items: [
    { t: 'select', k: 'lineSrc', label: 'Colour by', dirty: LK, opts: [['solid', 'Solid colour'], ...GRAD_OPTS] },
    { t: 'color', k: 'stroke', label: 'Colour', dirty: LK, show: () => P.lineSrc === 'solid' },
    { t: 'range', k: 'lineShade', label: 'Shade', min: -1, max: 1, step: 0.01, dirty: LK, show: () => P.lineSrc !== 'solid', title: 'Darkens (left) or lightens (right) the line colours.' },
    { t: 'check', k: 'lineInvert', label: 'Reverse gradient for lines', dirty: LK, show: () => GRAD_SRC.includes(P.lineSrc) },
    { t: 'range', k: 'strokeW', label: 'Width', min: 0, max: 12, step: 0.05, dirty: PT, show: () => !P.pixel },
    { t: 'range', k: 'strokeA', label: 'Opacity', min: 0, max: 1, step: 0.01, pct: true, dirty: LK },
    { t: 'range', k: 'dots', label: 'Vertex dots', min: 0, max: 12, step: 0.1, dirty: LK },
    { t: 'select', k: 'outline', label: 'Draw', dirty: LK, opts: [['edges', 'Shared mesh edges'], ['cells', 'Each cell outline']], show: () => !P.pixel && !styled() },
  ] },
  { id: 'colour', title: 'Colour map', items: [
    { t: 'note', html: 'Set <b>Fill</b> or <b>Lines</b> to a map to use these settings.', show: () => !usesGrad() && !uses('sides') },
    { t: 'palette', label: '3 · 4 · 5 · 6+', show: () => uses('sides') },
    { t: 'select', k: 'densSrc', label: 'Measure', dirty: LK, opts: [['cells', 'Cell size'], ['points', 'Point clusters']], show: () => uses('density'), title: 'Point clusters count your raw points, so the map survives Order relaxing the cells.' },
    { t: 'range', k: 'densR', label: 'Radius', min: 0.5, max: 8, step: 0.1, dirty: LK, show: () => uses('density') && P.densSrc === 'points' },
    { t: 'range', k: 'angle', label: 'Angle', min: 0, max: 360, step: 1, unit: '°', dirty: LK, show: () => uses('linear') },
    { t: 'range', k: 'rcx', label: 'Centre X', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => uses('radial') },
    { t: 'range', k: 'rcy', label: 'Centre Y', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: () => uses('radial') },
    { t: 'range', k: 'spread', label: 'Spread', min: 0.1, max: 2, step: 0.01, pct: true, dirty: LK, show: () => uses('radial') },
    { t: 'range', k: 'noiseSize', label: 'Noise size', min: 0.03, max: 1.5, step: 0.01, dirty: LK, show: () => uses('noise') },
    { t: 'gradient', show: usesGrad },
    { t: 'range', k: 'steps', label: 'Steps', min: 0, max: 16, step: 1, dirty: LK, show: usesGrad, title: '0 is smooth. 2 or more posterises into bands.' },
    { t: 'range', k: 'blur', label: 'Blend cells', min: 0, max: 8, step: 1, dirty: LK, show: usesGrad },
    { t: 'range', k: 'curve', label: 'Bias', min: -1, max: 1, step: 0.01, dirty: LK, show: usesGrad },
    { t: 'range', k: 'jitter', label: 'Jitter', min: 0, max: 1, step: 0.01, pct: true, dirty: LK, show: usesGrad },
    { t: 'check', k: 'invert', label: 'Reverse mapping', dirty: LK, show: usesGrad },
  ] },
  { id: 'pixel', title: 'Pixelate', items: [
    { t: 'check', k: 'pixel', label: 'Pixel art mode', dirty: LK },
    { t: 'range', k: 'pixelSize', label: 'Pixel size', min: 2, max: 64, step: 1, dirty: LK, show: () => P.pixel },
    { t: 'range', k: 'pixelLine', label: 'Outline', min: 0, max: 4, step: 1, dirty: LK, show: () => P.pixel, title: 'Outline thickness in pixels.' },
  ] },
  { id: 'overlays', title: 'Overlays', closed: true, items: [
    { t: 'check', k: 'showHandles', label: 'Point handles', dirty: PT },
    { t: 'check', k: 'showSites', label: 'Relaxed sites', dirty: PT },
    { t: 'check', k: 'tint', label: 'Tint cells by side count', dirty: PT },
    { t: 'check', k: 'poles', label: 'Poles (vertices not 4-way)', dirty: PT },
    { t: 'note', html: 'Overlays stay in the editor and never export.' },
  ] },
  { id: 'export', title: 'Export', items: [
    { t: 'range', k: 'exportScale', label: 'PNG scale', min: 1, max: 6, step: 1, unit: '×' },
    { t: 'buttons', items: [['Export SVG…', () => A.exportSVG(), 'primary'], ['Export PNG…', () => A.exportPNG()], ['Copy SVG', () => A.copySVG()]] },
    { t: 'note', html: 'SVG keeps background, gaps, fills, lines and dots as separate layers.' },
  ] },
];

const binds: (() => void)[] = [];
let openState: Record<string, boolean> = {};
try { openState = JSON.parse(localStorage.getItem('cm-open') || '{}'); } catch { /* ignore */ }
const fmt = (it: Item, v: number) => (it.pct ? String(Math.round(v * 100)) : it.step < 1 ? (+v).toFixed(it.step < 0.1 ? 2 : 1) : String(v));

function rangeCtl(it: Item, id: string, onChange: () => void) {
  const r = h('input', { type: 'range', id, min: it.min, max: it.max, step: it.step, 'aria-label': it.label }) as HTMLInputElement;
  const n = h('input', { class: 'inp num', type: 'number', 'aria-label': it.label + ' value', min: it.pct ? it.min * 100 : it.min, max: it.pct ? it.max * 100 : it.max, step: it.pct ? 1 : it.step }) as HTMLInputElement;
  const paintFill = () => r.style.setProperty('--fill', ((+r.value - it.min) / (it.max - it.min)) * 100 + '%');
  const set = (v: number) => { v = clamp(+v, it.min, it.max); if (it.step >= 1) v = Math.round(v); else v = Math.round(v / it.step) * it.step; P[it.k] = v; r.value = String(v); n.value = fmt(it, v); paintFill(); };
  r.oninput = () => { set(+r.value); onChange(); };
  n.onchange = () => { set(it.pct ? +n.value / 100 : +n.value); onChange(); };
  n.onkeydown = (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const st = (it.pct ? 0.01 : it.step) * (e.shiftKey ? 10 : 1); set(P[it.k] + (e.key === 'ArrowUp' ? st : -st)); onChange(); } };
  binds.push(() => { r.value = String(P[it.k]); n.value = fmt(it, P[it.k]); paintFill(); });
  const lbl = h('label', { class: 'lbl scrub', for: id, title: it.title || 'Drag to adjust' }, it.label);
  // Figma-style scrubbing: drag the label left/right
  lbl.onpointerdown = (e) => {
    e.preventDefault(); lbl.setPointerCapture(e.pointerId);
    const x0 = e.clientX, v0 = P[it.k], span = it.max - it.min;
    lbl.onpointermove = (ev) => { set(v0 + ((ev.clientX - x0) / 300) * span * (ev.shiftKey ? 0.2 : 1)); onChange(); };
    lbl.onpointerup = () => { lbl.onpointermove = lbl.onpointerup = null; };
  };
  return h('div', { class: 'row' }, lbl, h('div', { class: 'slider' }, r, n));
}

function colorCtl(it: Item, id: string, onChange: () => void) {
  const c = h('input', { type: 'color', id, 'aria-label': it.label }) as HTMLInputElement;
  const hx = h('input', { class: 'hex', 'aria-label': it.label + ' hex', spellcheck: 'false' }) as HTMLInputElement;
  c.oninput = () => { P[it.k] = c.value; hx.value = c.value.slice(1); onChange(); };
  hx.onchange = () => { const v = '#' + hx.value.replace('#', ''); if (/^#[0-9a-f]{6}$/i.test(v)) { P[it.k] = v.toLowerCase(); c.value = P[it.k]; onChange(); } else hx.value = P[it.k].slice(1); };
  binds.push(() => { c.value = P[it.k]; hx.value = P[it.k].slice(1); });
  return h('div', { class: 'row' }, h('label', { class: 'lbl', for: id }, it.label), h('div', { class: 'swatch-inp' }, c, hx));
}

export function buildInspector(root: HTMLElement) {
  root.innerHTML = ''; binds.length = 0;
  for (const sec of SCHEMA) {
    const closed = openState[sec.id] !== undefined ? !openState[sec.id] : !!sec.closed;
    const body = h('div', { class: 'body' });
    const hb = h('button', { type: 'button', 'aria-expanded': String(!closed), html: `${sec.title}<svg viewBox="0 0 10 10">${'<path d="M2 3.5l3 3 3-3"/>'}</svg>` });
    const el = h('section', { class: 'sec' + (closed ? ' closed' : ''), 'data-sec': sec.id }, h('h2', {}, hb), body);
    hb.onclick = () => { const c = el.classList.toggle('closed'); hb.setAttribute('aria-expanded', String(!c)); openState[sec.id] = !c; try { localStorage.setItem('cm-open', JSON.stringify(openState)); } catch { /* ignore */ } };
    sec.items.forEach((it, ii) => {
      const id = `c-${sec.id}-${ii}`;
      const onChange = () => { inval(it.dirty || PAINT); touch(); refreshVis(); if (it.after) it.after(); };
      let node: HTMLElement;
      if (it.t === 'range') node = rangeCtl(it, id, onChange);
      else if (it.t === 'color') node = colorCtl(it, id, onChange);
      else if (it.t === 'select') {
        const sl = h('select', { class: 'inp', id }, ...it.opts.map(([v, l]: string[]) => h('option', { value: v }, l))) as HTMLSelectElement;
        sl.onchange = () => { P[it.k] = sl.value; onChange(); };
        binds.push(() => { sl.value = P[it.k]; });
        node = h('div', { class: 'row' }, h('label', { class: 'lbl', for: id, title: it.title || '' }, it.label), sl);
      } else if (it.t === 'seg') {
        node = h('div', { class: 'seg', role: 'group' }, ...it.opts.map(([v, l]: string[]) => h('button', { type: 'button', 'data-v': v, onclick: () => { P[it.k] = v; binds.forEach((f) => f()); onChange(); } }, l)));
        binds.push(() => node.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === P[it.k]))));
      } else if (it.t === 'check') {
        const c = h('input', { type: 'checkbox', id }) as HTMLInputElement;
        c.onchange = () => { P[it.k] = c.checked; onChange(); };
        binds.push(() => { c.checked = P[it.k]; });
        node = h('label', { class: 'check', title: it.title || '' }, c, it.label);
      } else if (it.t === 'text' || it.t === 'textarea') {
        const c = (it.t === 'textarea' ? h('textarea', { class: 'inp', id, rows: 2, spellcheck: 'false' }) : h('input', { class: 'inp', id, placeholder: it.placeholder || '', spellcheck: 'false' })) as HTMLInputElement;
        let tm = 0; c.oninput = () => { P[it.k] = c.value; clearTimeout(tm); tm = window.setTimeout(onChange, 150); };
        binds.push(() => { if (document.activeElement !== c) c.value = P[it.k]; });
        node = h('div', { class: 'row', style: it.t === 'textarea' ? { alignItems: 'start' } : {} }, h('label', { class: 'lbl', for: id, style: it.t === 'textarea' ? { paddingTop: '6px' } : {} }, it.label), c);
      } else if (it.t === 'palette') {
        const wrap = h('div', { class: 'palette' });
        P.palette.forEach((_: string, i: number) => { const c = h('input', { type: 'color', 'aria-label': `Colour for ${['3', '4', '5', '6+'][i]}-sided cells` }) as HTMLInputElement; c.oninput = () => { P.palette[i] = c.value; inval(LOOK); }; binds.push(() => { c.value = P.palette[i]; }); wrap.append(c); });
        node = h('div', { class: 'row' }, h('span', { class: 'lbl' }, it.label), wrap);
      } else if (it.t === 'gradient') node = gradientEditor((f) => binds.push(f));
      else if (it.t === 'buttons') node = h('div', { class: 'btns' }, ...it.items.map(([l, fn, cls]: any[]) => h('button', { class: 'btn ' + (cls || ''), type: 'button', onclick: fn }, l)));
      else if (it.t === 'size') {
        const w = h('input', { class: 'inp num', type: 'number', min: 16, max: 16000, 'aria-label': 'Canvas width' }) as HTMLInputElement;
        const hh = h('input', { class: 'inp num', type: 'number', min: 16, max: 16000, 'aria-label': 'Canvas height' }) as HTMLInputElement;
        const apply = () => A.resizeArtboard(clamp(Math.round(+w.value || P.W), 16, 16000), clamp(Math.round(+hh.value || P.H), 16, 16000));
        w.onchange = apply; hh.onchange = apply;
        const swap = h('button', { class: 'icon-btn', type: 'button', title: 'Swap width and height', 'aria-label': 'Swap width and height', html: icon('swap'), onclick: () => A.resizeArtboard(P.H, P.W) });
        binds.push(() => { w.value = String(P.W); hh.value = String(P.H); });
        node = h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Size'), h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr 28px', gap: '6px' } }, w, hh, swap));
      } else node = h('p', { class: 'hint', html: it.html, id: it.id || null });
      it._el = node;
      body.append(node);
    });
    root.append(el);
  }
  syncInspector();
}

export function refreshVis() { for (const sec of SCHEMA) for (const it of sec.items) if (it.show && it._el) it._el.hidden = !it.show(); }
export function syncInspector() {
  binds.forEach((f) => f());
  const n = document.getElementById('fileNote');
  if (n) n.innerHTML = P.mKind === 'svg' ? (S.svgSrc ? `Using <b>${S.svgSrc.name}</b>. Filled shapes only: outline strokes and text first.` : 'Choose an SVG logo or letterform.') : P.mKind === 'image' ? (S.imgSrc ? `Using <b>${S.imgSrc.name}</b> (${S.imgSrc.alpha ? 'transparency' : 'dark areas'} = inside).` : 'Choose a PNG with transparency, or a black-on-white image.') : '';
  refreshVis();
}

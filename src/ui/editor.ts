// Editor screen: top bar, floating tool bar, viewport interaction, stats, empty state and properties panel.
import { S, inval, touch, snapshot, undo, redo, emit, onChange, BUILD, KEEP, PAINT } from '../state';
import { compute, generate, facePoly, inPoly } from '../engine';
import { paintViewport, s2w, renderPNG, UI } from '../render';
import { buildSVG } from '../exporter';
import { parseSvgShape, imageShape } from '../mask';
import { saveAs, pickFile, isDesktop } from '../platform';
import { clamp } from '../color';
import { h, icon, toast, popupMenu, MenuItem } from './dom';
import { buildInspector, syncInspector, refreshVis } from './inspector';
import { A } from './actions';

const P = S.P;
const TAU = Math.PI * 2;

export interface FileOps { newCanvas: () => void; open: () => void; save: () => Promise<boolean>; saveAs: () => Promise<boolean>; close: () => void }

const TOOLS = [
  ['select', 'Select', 'V'], ['move', 'Move point', 'M'], ['add', 'Add point', 'A'], ['brush', 'Spray points', 'B'], ['erase', 'Erase points', 'E'],
  'sep', ['tear', 'Tear cells', 'T'], ['pen', 'Draw shape', 'P'], ['pan', 'Hand', 'H'],
] as const;
const HINTS: Record<string, string> = {
  select: '<b>Click</b> a point to select · <b>Shift</b> adds · <b>Drag</b> for marquee · <b>Alt</b> subtracts · <b>Del</b> removes',
  move: '<b>Drag</b> a point. Dragging a selected point moves the whole selection',
  add: '<b>Click</b> to place a point, keep holding to position it',
  pan: '<b>Drag</b> to pan · <b>Ctrl</b>+scroll zooms · <b>Shift+1</b> fits the canvas',
  pen: '<b>Click</b> to place corners, <b>drag</b> to draw freehand · click the first point or press <b>Enter</b> to close · <b>Esc</b> cancels',
};

export function mountEditor(root: HTMLElement, files: FileOps) {
  root.innerHTML = '';
  /* ---------- DOM ---------- */
  const cv = h('canvas', { 'aria-label': 'Canvas' }) as HTMLCanvasElement;
  const ctx = cv.getContext('2d')!;
  const layer = document.createElement('canvas'), lctx = layer.getContext('2d')!;
  const menuBtn = h('button', { class: 'menu-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'Main menu', html: `<img src="${import.meta.env.BASE_URL}icon.png" alt="Cellmesh"><svg viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3"/></svg>` });
  const undoBtn = h('button', { class: 'icon-btn', type: 'button', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', html: icon('undo'), onclick: () => undo() });
  const redoBtn = h('button', { class: 'icon-btn', type: 'button', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', html: icon('redo'), onclick: () => redo() });
  const nameInp = h('input', { 'aria-label': 'Document name', spellcheck: 'false' }) as HTMLInputElement;
  const dot = h('span', { class: 'dot', title: 'Unsaved changes' });
  const dims = h('span', { class: 'dim' });
  const zv = h('button', { class: 'zv', type: 'button', title: 'Zoom to fit (Shift+1)', onclick: () => fit() });
  const exportBtn = h('button', { class: 'btn primary', type: 'button', 'aria-haspopup': 'menu' }, 'Export');
  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'tb-left' }, menuBtn, undoBtn, redoBtn),
    h('div', { class: 'doc-title' }, dot, nameInp, dims),
    h('div', { class: 'tb-right' },
      h('div', { class: 'zoom-pill' }, h('button', { type: 'button', 'aria-label': 'Zoom out', onclick: () => zoomAt(0.8, S.view.w / 2, S.view.h / 2) }, '−'), zv, h('button', { type: 'button', 'aria-label': 'Zoom in', onclick: () => zoomAt(1.25, S.view.w / 2, S.view.h / 2) }, '+')),
      exportBtn));
  const toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Tools', 'aria-orientation': 'vertical' });
  for (const t of TOOLS) {
    if (t === 'sep') { toolbar.append(h('div', { class: 'sep' })); continue; }
    const [id, label, key] = t;
    toolbar.append(h('button', { class: 'tool', type: 'button', 'data-tool': id, 'data-tip': `${label}  ${key}`, 'aria-label': `${label} (${key})`, html: icon(id), onclick: () => setTool(id) }));
  }
  const hint = h('div', { class: 'hint-bar' });
  const statMeta = h('div', { class: 'meta' }), statBar = h('div', { class: 'bar' }), statLegend = h('div', { class: 'legend' });
  const stats = h('div', { class: 'statbar', 'aria-live': 'polite' }, statMeta, statBar, statLegend);
  const empty = h('div', { class: 'empty-card' },
    h('div', { class: 'ic', html: icon('mesh') }),
    h('div', {}, h('h3', {}, 'Your canvas is empty'), h('p', {}, 'Generate a mesh with the Points settings on the right, or place points by hand.')),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => A.generate(false) }, 'Generate mesh'),
      h('button', { class: 'btn', type: 'button', onclick: () => setTool('add') }, 'Place points'),
      h('button', { class: 'btn', type: 'button', onclick: () => setTool('brush') }, 'Spray')));
  const viewport = h('main', { class: 'viewport' }, cv, toolbar, hint, stats, empty);
  const props = h('aside', { class: 'props', 'aria-label': 'Properties' });
  root.append(h('div', { class: 'editor' }, topbar, h('div', { class: 'work' }, viewport, props)));

  /* ---------- top bar ---------- */
  menuBtn.onclick = () => popupMenu(menuBtn, [
    { label: 'New canvas…', kbd: isDesktop() ? 'Ctrl+N' : undefined, run: files.newCanvas },
    { label: 'Open…', kbd: 'Ctrl+O', run: files.open },
    'sep',
    { label: 'Save', kbd: 'Ctrl+S', run: () => void files.save() },
    { label: 'Save as…', kbd: 'Ctrl+Shift+S', run: () => void files.saveAs() },
    'sep',
    { label: 'Export SVG…', kbd: 'Ctrl+E', run: () => A.exportSVG() },
    { label: 'Export PNG…', kbd: 'Ctrl+Shift+E', run: () => A.exportPNG() },
    { label: 'Copy SVG', run: () => A.copySVG() },
    'sep',
    { label: 'Undo', kbd: 'Ctrl+Z', run: undo, disabled: !S.undo.length },
    { label: 'Redo', kbd: 'Ctrl+Shift+Z', run: redo, disabled: !S.redo.length },
    { label: 'Select all points', kbd: 'Ctrl+A', run: () => { S.points.forEach((p) => S.sel.add(p.id)); inval(PAINT); } },
    { label: 'Zoom to fit', kbd: 'Shift+1', run: () => fit() },
    'sep',
    { label: 'Close canvas', run: files.close },
  ] as MenuItem[]);
  exportBtn.onclick = () => popupMenu(exportBtn, [
    { label: 'Export SVG…', kbd: 'Ctrl+E', run: () => A.exportSVG() },
    { label: `Export PNG (${P.exportScale}×)…`, kbd: 'Ctrl+Shift+E', run: () => A.exportPNG() },
    { label: 'Copy SVG to clipboard', run: () => A.copySVG() },
  ]);
  nameInp.onchange = () => { S.name = nameInp.value.trim() || 'Untitled'; touch(); updateChrome(); };
  nameInp.onkeydown = (e) => { if (e.key === 'Enter') nameInp.blur(); };

  /* ---------- viewport ---------- */
  function resize() {
    const r = viewport.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    S.view = { w: r.width, h: r.height, dpr };
    cv.width = layer.width = Math.round(r.width * dpr); cv.height = layer.height = Math.round(r.height * dpr);
    inval(PAINT, false);
  }
  function fit() {
    const { w, h: vh } = S.view, pad = 72, left = 56;
    const s = Math.min((w - left - pad * 2) / P.W, (vh - pad * 2) / P.H);
    S.cam.s = clamp(s, 0.02, 20); S.cam.x = left + (w - left - P.W * S.cam.s) / 2; S.cam.y = (vh - P.H * S.cam.s) / 2;
    inval(PAINT, false);
  }
  function zoomAt(f: number, sx: number, sy: number) { const [wx, wy] = s2w(sx, sy); S.cam.s = clamp(S.cam.s * f, 0.02, 32); S.cam.x = sx - wx * S.cam.s; S.cam.y = sy - wy * S.cam.s; inval(PAINT, false); }
  A.fit = fit;
  const ro = new ResizeObserver(() => { const first = !S.view.w; resize(); if (first) fit(); });
  ro.observe(viewport);

  /* ---------- tools ---------- */
  function setTool(t: string) {
    if (t !== 'pen') S.penPts = null;
    S.tool = t;
    toolbar.querySelectorAll('.tool').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.tool === t)));
    renderHint(); updateChrome(); inval(PAINT, false);
  }
  A.setTool = setTool;
  function renderHint() {
    const t = S.tool;
    if (t === 'brush' || t === 'erase') {
      hint.innerHTML = `<label>Radius <input type="range" id="hb-r" min="5" max="400" value="${Math.round(P.brushR)}"></label>${t === 'brush' ? `<label>Flow <input type="range" id="hb-f" min="1" max="20" value="${P.brushFlow}"></label>` : ''}<span><b>[ ]</b> resize</span>`;
      (hint.querySelector('#hb-r') as HTMLInputElement).oninput = (e) => { P.brushR = +(e.target as HTMLInputElement).value; inval(PAINT, false); };
      const f = hint.querySelector('#hb-f') as HTMLInputElement | null; if (f) f.oninput = () => { P.brushFlow = +f.value; };
    } else if (t === 'tear') {
      hint.innerHTML = `<label>Tear width <input type="range" id="hb-t" min="0" max="300" value="${P.tearR}"></label><span><b>Click</b> or <b>drag</b> across cells · <b>Alt</b>+drag mends</span>`;
      (hint.querySelector('#hb-t') as HTMLInputElement).oninput = (e) => { P.tearR = +(e.target as HTMLInputElement).value; syncInspector(); inval(PAINT, false); };
    } else hint.innerHTML = HINTS[t] || '';
  }

  const inBoard = (x: number, y: number) => x >= 0 && y >= 0 && x <= P.W && y <= P.H;
  const evPos = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function hit(wx: number, wy: number) { const R = 9 / S.cam.s; let best = null, bd = R * R; for (const p of S.points) { const d = (p.x - wx) ** 2 + (p.y - wy) ** 2; if (d < bd) { bd = d; best = p; } } return best; }
  function spray(wx: number, wy: number, n: number) { for (let i = 0; i < n; i++) { const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * P.brushR, x = wx + Math.cos(a) * d, y = wy + Math.sin(a) * d; if (inBoard(x, y)) S.points.push({ x, y, id: S.nextId++ }); } inval(BUILD); }
  function erase(wx: number, wy: number) { const R2 = P.brushR ** 2, n = S.points.length; S.points = S.points.filter((p) => (p.x - wx) ** 2 + (p.y - wy) ** 2 > R2); if (S.points.length !== n) inval(BUILD); }
  function mendAt(wx: number, wy: number) {
    const R = Math.max(P.tearR, 14 / S.cam.s), n = S.pins.length;
    let q: Float64Array | null = null;
    if (S.G) for (let f = 0; f < S.G.mesh.faces.length; f++) { const c = facePoly(f); if (inPoly(c, wx, wy)) { q = c; break; } }
    S.pins = S.pins.filter((p) => (p.x - wx) ** 2 + (p.y - wy) ** 2 > R * R && !(q && inPoly(q, p.x, p.y)) && !(p.r > 0 && (p.x - wx) ** 2 + (p.y - wy) ** 2 < p.r * p.r));
    if (S.pins.length !== n) inval(KEEP);
  }
  function closePen() {
    const pen = S.penPts;
    if (!pen || pen.length < 3) { S.penPts = null; toast('A shape needs at least 3 points'); inval(PAINT, false); return; }
    P.mKind = 'custom'; P.mPoly = pen.map(([x, y]) => [x, y]); S.penPts = null;
    syncInspector(); if (P.mSeedInside) A.generate(false); inval(BUILD); setTool('select'); toast('Custom shape applied');
  }

  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    const [sx, sy] = evPos(e), [wx, wy] = s2w(sx, sy);
    const t = S.spaceDown || e.button === 1 ? 'pan' : S.tool;
    if (t === 'pan') { S.drag = { kind: 'pan', sx, sy, cx: S.cam.x, cy: S.cam.y }; cv.style.cursor = 'grabbing'; return; }
    if (e.button !== 0) return;
    if (t === 'select') {
      const hp = hit(wx, wy);
      if (hp) { if (e.shiftKey) { S.sel.has(hp.id) ? S.sel.delete(hp.id) : S.sel.add(hp.id); inval(PAINT, false); return; } if (!S.sel.has(hp.id)) { S.sel.clear(); S.sel.add(hp.id); } S.drag = { kind: 'move', wx, wy, ids: new Set(S.sel), moved: false }; }
      else S.drag = { kind: 'marquee', x0: wx, y0: wy, x1: wx, y1: wy, add: e.shiftKey, sub: e.altKey };
      inval(PAINT, false); return;
    }
    if (t === 'move') { const hp = hit(wx, wy); if (hp) S.drag = { kind: 'move', wx, wy, ids: S.sel.has(hp.id) ? new Set(S.sel) : new Set([hp.id]), moved: false }; return; }
    if (t === 'add') { if (!inBoard(wx, wy)) return; snapshot(); const p = { x: wx, y: wy, id: S.nextId++ }; S.points.push(p); S.drag = { kind: 'move', wx, wy, ids: new Set([p.id]), moved: true }; inval(BUILD); return; }
    if (t === 'brush') { snapshot(); S.drag = { kind: 'brush' }; spray(wx, wy, P.brushFlow); return; }
    if (t === 'erase') { snapshot(); S.drag = { kind: 'erase' }; const hp = hit(wx, wy); if (hp) S.points = S.points.filter((p) => p !== hp); erase(wx, wy); inval(BUILD); return; }
    if (t === 'tear') { snapshot(); S.drag = { kind: e.altKey ? 'mend' : 'tear', lx: wx, ly: wy }; if (e.altKey) mendAt(wx, wy); else { S.pins.push({ x: wx, y: wy, r: P.tearR }); inval(KEEP); } return; }
    if (t === 'pen') {
      if (!S.penPts) S.penPts = [];
      const pen = S.penPts;
      if (pen.length >= 3 && Math.hypot(wx - pen[0][0], wy - pen[0][1]) < 10 / S.cam.s) { closePen(); return; }
      pen.push([clamp(wx, 0, P.W), clamp(wy, 0, P.H)]); S.drag = { kind: 'pen', lx: wx, ly: wy }; updateChrome(); inval(PAINT, false);
    }
  });
  cv.addEventListener('pointermove', (e) => {
    const [sx, sy] = evPos(e), [wx, wy] = s2w(sx, sy), drag = S.drag;
    S.hover = [wx, wy];
    if (['brush', 'erase', 'tear', 'pen'].includes(S.tool)) inval(PAINT, false);
    if (!drag) { cv.style.cursor = S.spaceDown || S.tool === 'pan' ? 'grab' : (S.tool === 'select' || S.tool === 'move') && hit(wx, wy) ? 'move' : S.tool === 'add' || S.tool === 'pen' ? 'crosshair' : ['brush', 'erase', 'tear'].includes(S.tool) ? 'none' : 'default'; return; }
    if (drag.kind === 'pan') { S.cam.x = drag.cx + sx - drag.sx; S.cam.y = drag.cy + sy - drag.sy; inval(PAINT, false); }
    else if (drag.kind === 'move') {
      if (!drag.moved) { snapshot(); drag.moved = true; }
      const dx = wx - drag.wx, dy = wy - drag.wy; drag.wx = wx; drag.wy = wy;
      for (const p of S.points) if (drag.ids.has(p.id)) { p.x = clamp(p.x + dx, 0, P.W); p.y = clamp(p.y + dy, 0, P.H); }
      inval(BUILD);
    } else if (drag.kind === 'marquee') { drag.x1 = wx; drag.y1 = wy; inval(PAINT, false); }
    else if (drag.kind === 'brush') spray(wx, wy, Math.max(1, Math.round(P.brushFlow / 3)));
    else if (drag.kind === 'erase') erase(wx, wy);
    else if (drag.kind === 'tear' || drag.kind === 'mend' || drag.kind === 'pen') {
      const step = drag.kind === 'pen' ? 8 / S.cam.s : Math.max(3 / S.cam.s, P.tearR * 0.4), dist = Math.hypot(wx - drag.lx, wy - drag.ly);
      if (dist < step) return;
      const n = Math.ceil(dist / step);
      for (let i = 1; i <= n; i++) { const x = drag.lx + ((wx - drag.lx) * i) / n, y = drag.ly + ((wy - drag.ly) * i) / n; if (drag.kind === 'tear') S.pins.push({ x, y, r: P.tearR }); else if (drag.kind === 'mend') mendAt(x, y); }
      if (drag.kind === 'pen') S.penPts!.push([clamp(wx, 0, P.W), clamp(wy, 0, P.H)]);
      drag.lx = wx; drag.ly = wy;
      if (drag.kind === 'pen') inval(PAINT, false); else inval(KEEP);
    }
  });
  const endDrag = () => {
    const drag = S.drag;
    if (drag && drag.kind === 'marquee') {
      const x0 = Math.min(drag.x0, drag.x1), x1 = Math.max(drag.x0, drag.x1), y0 = Math.min(drag.y0, drag.y1), y1 = Math.max(drag.y0, drag.y1);
      if (!drag.add && !drag.sub) S.sel.clear();
      for (const p of S.points) if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) drag.sub ? S.sel.delete(p.id) : S.sel.add(p.id);
      inval(PAINT, false);
    }
    if (drag && drag.kind === 'pan') cv.style.cursor = S.tool === 'pan' || S.spaceDown ? 'grab' : 'default';
    S.drag = null; updateChrome();
  };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('dblclick', () => { if (S.tool === 'pen' && S.penPts) { S.penPts.pop(); closePen(); } });
  cv.addEventListener('pointerleave', () => { S.hover = null; inval(PAINT, false); });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault(); const [sx, sy] = evPos(e);
    // Figma convention: wheel pans, Ctrl+wheel (or pinch) zooms, Shift+wheel pans sideways
    const k = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * k * 0.008), sx, sy);
    else if (e.shiftKey) { S.cam.x -= (e.deltaY || e.deltaX) * k; inval(PAINT, false); }
    else { S.cam.x -= e.deltaX * k; S.cam.y -= e.deltaY * k; inval(PAINT, false); }
  }, { passive: false });

  function deleteSel() { if (!S.sel.size) return; snapshot(); const n = S.sel.size; S.points = S.points.filter((p) => !S.sel.has(p.id)); S.sel.clear(); inval(BUILD); toast(`Deleted ${n} point${n > 1 ? 's' : ''}`); }

  const onKey = (e: KeyboardEvent) => {
    const tgt = e.target as HTMLElement, k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (document.querySelector('.scrim, .menu')) return;
    // typing in a text field keeps its own keys; file shortcuts still work everywhere
    const typing = tgt.matches('input:not([type=checkbox]):not([type=range]):not([type=color]),select,textarea');
    if (typing && !(mod && ['s', 'o', 'n', 'e'].includes(k))) return;
    if (e.code === 'Space') { S.spaceDown = true; if (!S.drag) cv.style.cursor = 'grab'; e.preventDefault(); return; }
    if (mod) {
      if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (k === 'y') { e.preventDefault(); redo(); }
      else if (k === 'a') { e.preventDefault(); S.points.forEach((p) => S.sel.add(p.id)); inval(PAINT, false); }
      else if (k === 's') { e.preventDefault(); void (e.shiftKey ? files.saveAs() : files.save()); }
      else if (k === 'o') { e.preventDefault(); files.open(); }
      else if (k === 'n') { e.preventDefault(); files.newCanvas(); }
      else if (k === 'e') { e.preventDefault(); e.shiftKey ? A.exportPNG() : A.exportSVG(); }
      else if (k === '=' || k === '+') { e.preventDefault(); zoomAt(1.25, S.view.w / 2, S.view.h / 2); }
      else if (k === '-') { e.preventDefault(); zoomAt(0.8, S.view.w / 2, S.view.h / 2); }
      else if (k === '0') { e.preventDefault(); const [wx, wy] = s2w(S.view.w / 2, S.view.h / 2); S.cam.s = 1; S.cam.x = S.view.w / 2 - wx; S.cam.y = S.view.h / 2 - wy; inval(PAINT, false); }
      return;
    }
    if (S.tool === 'pen' && S.penPts) {
      if (k === 'enter') { closePen(); return; }
      if (k === 'escape') { S.penPts = null; inval(PAINT, false); updateChrome(); return; }
      if (k === 'backspace') { S.penPts.pop(); inval(PAINT, false); e.preventDefault(); return; }
    }
    if (e.shiftKey && (e.code === 'Digit1')) { fit(); return; }
    if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteSel(); return; }
    if (k === 'escape') { S.sel.clear(); inval(PAINT, false); return; }
    const map: Record<string, string> = { v: 'select', m: 'move', a: 'add', b: 'brush', e: 'erase', h: 'pan', t: 'tear', p: 'pen' };
    if (map[k]) setTool(map[k]);
    if (k === '[' || k === ']') {
      const f = k === '[' ? 0.85 : 1.18;
      if (S.tool === 'tear') P.tearR = clamp(Math.round(P.tearR * f + (k === ']' && P.tearR < 5 ? 6 : 0)), 0, 300); else P.brushR = clamp(P.brushR * f, 5, 600);
      syncInspector(); renderHint(); inval(PAINT, false);
    }
  };
  const onKeyUp = (e: KeyboardEvent) => { if (e.code === 'Space') { S.spaceDown = false; if (!S.drag) cv.style.cursor = S.tool === 'pan' ? 'grab' : 'default'; } };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKeyUp);

  /* ---------- chrome updates ---------- */
  function updateChrome() {
    if (document.activeElement !== nameInp) nameInp.value = S.name;
    dims.textContent = `${P.W} × ${P.H}`;
    dot.hidden = !S.modified;
    undoBtn.toggleAttribute('disabled', !S.undo.length); redoBtn.toggleAttribute('disabled', !S.redo.length);
    const isEmpty = S.points.length === 0;
    empty.hidden = !isEmpty || ['add', 'brush', 'pen'].includes(S.tool) || !!S.penPts;
    stats.hidden = isEmpty;
  }
  function updateStats() {
    const st = S.stats, tot = st.cells || 1, cols = [UI.s3, UI.s4, UI.s5, UI.s6], lab = ['3', '4', '5', '6+'];
    statBar.innerHTML = st.counts.map((n, i) => `<i style="width:${(n / tot) * 100}%;background:${cols[i]}"></i>`).join('');
    statLegend.innerHTML = st.counts.map((n, i) => `<span class="${n ? '' : 'zero'}"><i style="background:${cols[i]}"></i>${lab[i]}-gon ${n}</span>`).join('');
    const limit = P.mode === 'cells' && P.enforce ? (st.over ? ` · <span class="warn">${st.over} over ${P.maxSides}</span>` : ` · <span class="ok">all ≤ ${P.maxSides}</span>`) : '';
    statMeta.innerHTML = `<span><b>${S.points.length}</b> points · <b>${st.cells}</b> cells${limit}</span><span>${st.ms.toFixed(0)} ms</span>`;
  }
  const offChange = onChange(updateChrome);

  /* ---------- frame loop ---------- */
  let raf = 0, alive = true;
  function frame() {
    if (!alive) return;
    if (S.dirty) {
      const ran = compute();
      if (ran > PAINT) { updateStats(); updateChrome(); }
      paintViewport(ctx, layer, lctx);
      zv.textContent = Math.round(S.cam.s * 100) + '%';
    }
    raf = requestAnimationFrame(frame);
  }

  /* ---------- actions ---------- */
  A.generate = (append) => { generate(append); setTool('select'); updateChrome(); };
  A.bake = () => {
    const G = S.G; if (!G || !S.points.length) return;
    snapshot();
    G.siteUser.forEach((ui: number, i: number) => { if (ui >= 0) { S.points[ui].x = G.sites.px[i]; S.points[ui].y = G.sites.py[i]; } });
    P.order = 0; P.chaos = 0; syncInspector(); inval(BUILD); toast('Relaxed positions baked into points');
  };
  A.clearTears = () => { if (!S.pins.length) return; snapshot(); S.pins = []; inval(KEEP); toast('Tears cleared'); };
  A.clearPoints = () => { if (!S.points.length) return; snapshot(); S.points = []; S.sel.clear(); inval(BUILD); updateChrome(); };
  A.syncInspector = syncInspector;
  A.onShapeKind = () => {
    if (P.mKind === 'custom' && P.mPoly.length < 3) { setTool('pen'); toast('Draw the shape on the canvas'); return; }
    if ((P.mKind === 'svg' && !S.svgSrc) || (P.mKind === 'image' && !S.imgSrc)) { A.pickShapeFile(); return; }
    if (P.mKind !== 'none' && P.mSeedInside && S.points.length) A.generate(false);
  };
  A.pickShapeFile = async () => {
    try {
      const f = await pickFile([{ name: 'Shapes', extensions: ['svg', 'png', 'jpg', 'jpeg', 'webp'] }], 'auto');
      if (!f) { if ((P.mKind === 'svg' && !S.svgSrc) || (P.mKind === 'image' && !S.imgSrc)) { P.mKind = 'none'; syncInspector(); } return; }
      if (f.text != null) {
        const s = parseSvgShape(f.text, f.name);
        if (!s) { toast('No filled shapes found in that SVG. Convert strokes and text to outlines first.', true); return; }
        S.svgSrc = s; S.imgSrc = null; P.mKind = 'svg';
      } else { S.imgSrc = await imageShape(f.dataUrl!, f.name); S.svgSrc = null; P.mKind = 'image'; }
      S.maskVer++; syncInspector(); inval(BUILD);
      if (P.mSeedInside) A.generate(false);
      toast('Shape loaded: ' + f.name);
    } catch (err) { toast('Could not read that file: ' + (err as Error).message, true); }
  };
  A.resizeArtboard = (w, hh) => {
    if (w === P.W && hh === P.H) return;
    snapshot();
    const sx = w / P.W, sy = hh / P.H;
    S.points.forEach((p) => { p.x *= sx; p.y *= sy; }); S.pins.forEach((p) => { p.x *= sx; p.y *= sy; }); P.mPoly = P.mPoly.map(([x, y]) => [x * sx, y * sy]);
    P.W = w; P.H = hh; syncInspector(); inval(BUILD); fit(); updateChrome();
  };
  const fileBase = () => (S.name || 'cellmesh').replace(/[\\/:*?"<>|]+/g, '-');
  A.exportSVG = async () => {
    if (S.dirty) compute();
    try { const p = await saveAs(fileBase() + '.svg', [{ name: 'SVG image', extensions: ['svg'] }], buildSVG()); if (p) toast((isDesktop() ? 'Exported ' : 'Downloaded ') + p.split(/[\\/]/).pop()); }
    catch (err) { toast('Export failed: ' + (err as Error).message, true); }
  };
  A.exportPNG = async () => {
    if (S.dirty) compute();
    try { const blob = await renderPNG(P.exportScale); const p = await saveAs(`${fileBase()}@${P.exportScale}x.png`, [{ name: 'PNG image', extensions: ['png'] }], blob); if (p) toast((isDesktop() ? 'Exported ' : 'Downloaded ') + p.split(/[\\/]/).pop()); }
    catch (err) { toast('Export failed: ' + (err as Error).message, true); }
  };
  A.copySVG = async () => {
    if (S.dirty) compute();
    try { await navigator.clipboard.writeText(buildSVG()); toast('SVG copied. Paste it into Figma or Illustrator.'); }
    catch { toast('Could not copy to the clipboard', true); }
  };

  buildInspector(props);
  setTool('select');
  S.dirty = Math.max(S.dirty, BUILD);
  updateChrome();
  raf = requestAnimationFrame(frame);
  emit();

  return () => { alive = false; offChange(); cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp); };
}

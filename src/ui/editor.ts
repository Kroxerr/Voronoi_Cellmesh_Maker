// Editor screen: top bar, floating tool bar, painting and point editing, stats, empty state and properties panel.
import { S, inval, touch, snapshot, undo, redo, emit, onChange, addGroup, groupById, BUILD, LOOK, PAINT } from '../state';
import { compute } from '../engine';
import { AN, freeze, thaw, stale } from '../anim';
import { exportWebM, exportPNGZip, canRecordVideo } from '../animexport';
import { Delaunay } from 'd3-delaunay';
import { paintViewport, s2w, renderPNG, UI } from '../render';
import { buildSVG } from '../exporter';
import { Stroke, eraseAt, paintPath, pushAt, markAt } from '../brush';
import { saveAs, isDesktop } from '../platform';
import { clamp } from '../color';
import { h, icon, toast, popupMenu, MenuItem } from './dom';
import { buildInspector, syncInspector, applyPreset } from './inspector';
import { A } from './actions';

const P = S.P;

export interface FileOps { newCanvas: () => void; open: () => void; save: () => Promise<boolean>; saveAs: () => Promise<boolean>; close: () => void }

const TOOL_ICONS: Record<string, string> = {
  brush: '<path d="M18.4 2.6a2 2 0 012.9 2.9L11 15.8 8.2 13z"/><path d="M8.2 13c-2 0-3.7 1.6-3.7 3.6 0 1.6-1 2.6-2.5 2.9 1.2 1.2 2.9 1.9 4.8 1.9 3 0 5.2-2.3 5.2-5L11 15.8"/>',
  erase: '<path d="M4.5 15.5l8-8 6 6-5 5h-5z"/><path d="M13.5 18.5H20"/>',
  select: '<path d="M5 3.5l12.5 7-5.3 1.4L9.6 17z"/>',
  add: '<circle cx="12" cy="12" r="2.6"/><path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4"/>',
  push: '<path d="M4 12h11"/><path d="M11 7l5 5-5 5"/><circle cx="19" cy="12" r="1.6"/><path d="M4 7.5h3M4 16.5h3"/>',
  mark: '<rect x="5" y="5" width="9" height="9" rx="1" transform="rotate(-8 9.5 9.5)"/><path d="M15 15l5 5M17.5 20H20v-2.5"/>',
  pin: '<circle cx="12" cy="9" r="4.5"/><path d="M12 13.5V21"/><circle cx="12" cy="9" r="1.2" fill="currentColor"/>',
  pan: '<path d="M8 12V6a1.5 1.5 0 013 0v5V4.5a1.5 1.5 0 013 0V11V6a1.5 1.5 0 013 0v7a6 6 0 01-6 6h-1a6 6 0 01-5-3l-2.5-4a1.4 1.4 0 012.3-1.6z"/>',
};
const TOOLS: [string, string, string][] = [['brush', 'Paint points', 'B'], ['erase', 'Erase points', 'E'], ['push', 'Push points', 'P'], ['mark', 'Paint markers', 'M'], ['select', 'Select and move', 'V'], ['add', 'Add single point', 'A'], ['pan', 'Hand', 'H']];
const ANIM_TOOLS: [string, string, string][] = [['pin', 'Pin points', 'P'], ['pan', 'Hand', 'H']];

export function mountEditor(root: HTMLElement, files: FileOps) {
  root.innerHTML = '';
  /* ---------- DOM ---------- */
  const cv = h('canvas', { 'aria-label': 'Canvas' }) as HTMLCanvasElement;
  const ctx = cv.getContext('2d')!;
  const menuBtn = h('button', { class: 'menu-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'Main menu', html: `<img src="${import.meta.env.BASE_URL}icon.png" alt="Cellmesh"><svg viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3"/></svg>` });
  const undoBtn = h('button', { class: 'icon-btn', type: 'button', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', html: icon('undo'), onclick: () => undo() });
  const redoBtn = h('button', { class: 'icon-btn', type: 'button', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', html: icon('redo'), onclick: () => redo() });
  const nameInp = h('input', { 'aria-label': 'Document name', spellcheck: 'false' }) as HTMLInputElement;
  const dot = h('span', { class: 'dot', title: 'Unsaved changes' });
  const dims = h('span', { class: 'dim' });
  const zv = h('button', { class: 'zv', type: 'button', title: 'Zoom to fit (Shift+1)', onclick: () => fit() });
  const exportBtn = h('button', { class: 'btn primary', type: 'button', 'aria-haspopup': 'menu' }, 'Export');
  // Design / Animate switch
  const modeSeg = h('div', { class: 'seg mode-seg', role: 'group', 'aria-label': 'Mode' },
    h('button', { type: 'button', 'data-mode': 'design', onclick: () => setMode('design') }, 'Design'),
    h('button', { type: 'button', 'data-mode': 'animate', onclick: () => setMode('animate') }, 'Animate'));
  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'tb-left' }, menuBtn, undoBtn, redoBtn, modeSeg),
    h('div', { class: 'doc-title' }, dot, nameInp, dims),
    h('div', { class: 'tb-right' },
      h('div', { class: 'zoom-pill' }, h('button', { type: 'button', 'aria-label': 'Zoom out', onclick: () => zoomAt(0.8, S.view.w / 2, S.view.h / 2) }, '−'), zv, h('button', { type: 'button', 'aria-label': 'Zoom in', onclick: () => zoomAt(1.25, S.view.w / 2, S.view.h / 2) }, '+')),
      exportBtn));
  const toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Tools', 'aria-orientation': 'vertical' });
  function buildToolbar() {
    toolbar.innerHTML = '';
    const list = S.mode === 'animate' ? ANIM_TOOLS : TOOLS;
    list.forEach(([id, label, key], i) => {
      if (S.mode === 'design' && i === 4) toolbar.append(h('div', { class: 'sep' }));
      toolbar.append(h('button', { class: 'tool', type: 'button', 'data-tool': id, 'data-tip': `${label}  ${key}`, 'aria-label': `${label} (${key})`, html: `<svg viewBox="0 0 24 24" aria-hidden="true">${TOOL_ICONS[id]}</svg>`, onclick: () => setTool(id) }));
    });
  }
  buildToolbar();
  // playback bar (Animate mode)
  const playBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Pause', title: 'Play / pause (K)' }) as HTMLButtonElement;
  const scrub = h('input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Time in the loop' }) as HTMLInputElement;
  const timeLbl = h('span', { class: 'tlabel' });
  const playbar = h('div', { class: 'playbar' }, playBtn, scrub, timeLbl);
  const setPlayIcon = () => { playBtn.innerHTML = AN.playing ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M7 4.5l12 7.5-12 7.5z"/></svg>'; playBtn.setAttribute('aria-label', AN.playing ? 'Pause' : 'Play'); };
  const togglePlay = () => { AN.playing = !AN.playing; setPlayIcon(); };
  playBtn.onclick = togglePlay;
  scrub.oninput = () => { AN.playing = false; setPlayIcon(); AN.t = (+scrub.value / 1000) * P.aLoop; inval(LOOK, false); };
  const syncPlaybar = () => { scrub.value = String(Math.round((AN.t / P.aLoop) * 1000)); scrub.style.setProperty('--fill', (AN.t / P.aLoop) * 100 + '%'); timeLbl.textContent = `${AN.t.toFixed(1)} / ${P.aLoop.toFixed(1)} s`; };
  const busy = h('div', { class: 'busy', hidden: true });
  const hint = h('div', { class: 'hint-bar' });
  const statMeta = h('div', { class: 'meta' }), statBar = h('div', { class: 'bar' }), statLegend = h('div', { class: 'legend' });
  const stats = h('div', { class: 'statbar', 'aria-live': 'polite' }, statMeta, statBar, statLegend);
  let emptyClosed = false;
  const empty = h('div', { class: 'empty-card' },
    h('button', { class: 'icon-btn sm close', type: 'button', title: 'Close', 'aria-label': 'Close and start painting', html: icon('close'), onclick: () => { emptyClosed = true; updateChrome(); } }),
    h('div', { class: 'ic', html: `<svg viewBox="0 0 24 24">${TOOL_ICONS.brush}</svg>` }),
    h('div', {}, h('h3', {}, 'Paint points to grow a mesh'), h('p', {}, 'Drag on the canvas with the brush. Points connect to their neighbours as you paint. Pick a colour in Colours on the right before painting each area.')),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => A.example() }, 'Try an example')));
  const viewport = h('main', { class: 'viewport' }, cv, toolbar, hint, stats, empty, playbar, busy);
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
    { label: 'Select all points', kbd: 'Ctrl+A', run: () => { setTool('select'); S.points.forEach((p) => S.sel.add(p.id)); emit(); inval(PAINT, false); } },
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
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    inval(PAINT, false);
  }
  function fit() {
    const { w, h: vh } = S.view, pad = 64, left = 56;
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
    S.tool = t;
    if (t === 'mark' && (!P.mkOn || P.mkPlace === 'random')) { P.mkOn = true; if (P.mkPlace === 'random') P.mkPlace = 'both'; syncInspector(); inval(LOOK); }
    toolbar.querySelectorAll('.tool').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.tool === t)));
    if (t !== 'select' && S.sel.size) S.sel.clear();
    renderHint(); updateChrome(); inval(PAINT, false);
  }
  A.setTool = setTool;
  function renderHint() {
    const t = S.tool, g = groupById(S.activeGroup);
    const chip = g ? `<span class="chip-col"><i style="background:${g.color}"></i>${g.name}</span>` : '';
    if (t === 'brush') {
      hint.innerHTML = `${chip}<div class="seg" role="group"><button type="button" data-m="scatter" aria-pressed="${P.bMode === 'scatter'}">Scatter</button><button type="button" data-m="line" aria-pressed="${P.bMode === 'line'}">Line</button></div>
        <label>Size <input type="range" id="hb-s" min="10" max="800" value="${P.bSize}"></label><label>Spacing <input type="range" id="hb-p" min="4" max="200" value="${P.bSpacing}"></label><span><b>Alt</b> erases · <b>[ ]</b> size</span>`;
      hint.querySelectorAll('[data-m]').forEach((b) => ((b as HTMLElement).onclick = () => { P.bMode = (b as HTMLElement).dataset.m!; syncInspector(); renderHint(); }));
      (hint.querySelector('#hb-s') as HTMLInputElement).oninput = (e) => { P.bSize = +(e.target as HTMLInputElement).value; syncInspector(); inval(PAINT, false); };
      (hint.querySelector('#hb-p') as HTMLInputElement).oninput = (e) => { P.bSpacing = +(e.target as HTMLInputElement).value; syncInspector(); };
    } else if (t === 'erase') {
      hint.innerHTML = `<label>Size <input type="range" id="hb-e" min="10" max="600" value="${P.eraseSize}"></label><label>Strength <input type="range" id="hb-es" min="0" max="100" value="${Math.round(P.eraseStrength * 100)}"><span id="hb-esv">${Math.round(P.eraseStrength * 100)}%</span></label><span><b>Shift</b> erases only ${g ? g.name : 'the active colour'}</span>`;
      (hint.querySelector('#hb-e') as HTMLInputElement).oninput = (e) => { P.eraseSize = +(e.target as HTMLInputElement).value; syncInspector(); inval(PAINT, false); };
      (hint.querySelector('#hb-es') as HTMLInputElement).oninput = (e) => { P.eraseStrength = +(e.target as HTMLInputElement).value / 100; (hint.querySelector('#hb-esv') as HTMLElement).textContent = Math.round(P.eraseStrength * 100) + '%'; syncInspector(); };
    } else if (t === 'push') {
      hint.innerHTML = `<label>Size <input type="range" id="hb-u" min="20" max="800" value="${P.pushSize}"></label><label>Strength <input type="range" id="hb-us" min="5" max="100" value="${Math.round(P.pushStrength * 100)}"></label><span><b>Drag</b> to push points along</span>`;
      (hint.querySelector('#hb-u') as HTMLInputElement).oninput = (e) => { P.pushSize = +(e.target as HTMLInputElement).value; syncInspector(); inval(PAINT, false); };
      (hint.querySelector('#hb-us') as HTMLInputElement).oninput = (e) => { P.pushStrength = +(e.target as HTMLInputElement).value / 100; syncInspector(); };
    } else if (t === 'mark') {
      hint.innerHTML = `<label>Size <input type="range" id="hb-m" min="4" max="600" value="${P.markSize}"></label><span><b>Drag</b> over points to give them a marker · <b>Alt</b> removes</span>`;
      (hint.querySelector('#hb-m') as HTMLInputElement).oninput = (e) => { P.markSize = +(e.target as HTMLInputElement).value; syncInspector(); inval(PAINT, false); };
    } else if (t === 'select') hint.innerHTML = '<span><b>Click</b> a point · <b>Shift</b> adds · <b>Drag</b> empty space for a marquee · <b>Drag</b> a selected point to move · <b>Del</b> removes</span>';
    else if (t === 'add') hint.innerHTML = `${chip}<span><b>Click</b> to place a point, keep holding to position it</span>`;
    else if (t === 'pin') hint.innerHTML = `<span><b>Click</b> a point to pin it in place · <b>Drag</b> across points to pin several · <b>Alt</b> unpins · <b>K</b> plays and pauses</span>`;
    else hint.innerHTML = '<span><b>Drag</b> to pan · <b>Ctrl</b>+scroll zooms · <b>Shift+1</b> fits the canvas</span>';
  }
  A.refreshHint = renderHint;

  const evPos = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const pressureOf = (e: PointerEvent) => (e.pointerType === 'pen' && e.pressure > 0 ? clamp(e.pressure * 1.4, 0.1, 1.4) : 1);
  function hit(wx: number, wy: number) { const R = 9 / S.cam.s; let best = null, bd = R * R; for (const p of S.points) { const d = (p.x - wx) ** 2 + (p.y - wy) ** 2; if (d < bd) { bd = d; best = p; } } return best; }
  /** Points under a radius at their animated positions. */
  function animPointsNear(wx: number, wy: number, R: number) {
    const out: any[] = [], g = S.G?.graph; if (!g) return out;
    S.G.pts.forEach((p: any, i: number) => { if ((g.X[i] - wx) ** 2 + (g.Y[i] - wy) ** 2 <= R * R) out.push(p); });
    return out;
  }
  function pinAt(wx: number, wy: number, on: boolean | null, R: number) {
    const near = animPointsNear(wx, wy, R); if (!near.length) return 0;
    // a click toggles the closest point; a drag sets every point it crosses
    if (on === null) { const g = S.G.graph; let best = near[0], bd = Infinity; for (const p of near) { const i = S.G.pts.indexOf(p), d = (g.X[i] - wx) ** 2 + (g.Y[i] - wy) ** 2; if (d < bd) { bd = d; best = p; } } best.pin = best.pin ? 0 : 1; return 1; }
    let n = 0; for (const p of near) if (!!p.pin !== on) { p.pin = on ? 1 : 0; n++; } return n;
  }

  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    const [sx, sy] = evPos(e), [wx, wy] = s2w(sx, sy);
    const t = S.spaceDown || e.button === 1 ? 'pan' : S.tool;
    if (t === 'pan') { S.drag = { kind: 'pan', sx, sy, cx: S.cam.x, cy: S.cam.y }; cv.style.cursor = 'grabbing'; return; }
    if (e.button !== 0) return;
    if (t === 'pin') { snapshot(); const on = e.altKey ? false : null; const n = pinAt(wx, wy, on, 12 / S.cam.s); S.drag = { kind: 'pin', on: e.altKey ? false : true, moved: false }; if (n) { inval(LOOK); touch(); updateAnimPanel(); } else S.undo.pop(); return; }
    if (S.mode === 'animate') return;
    if ((t === 'brush' && e.altKey) || t === 'erase') {
      snapshot(); const only = e.shiftKey ? S.activeGroup : undefined, tested = new Set<number>();
      S.drag = { kind: 'erase', only, tested }; if (eraseAt(wx, wy, P.eraseSize / 2, P.eraseStrength, tested, only)) inval(BUILD); updateChrome(); return;
    }
    if (t === 'push') { snapshot(); S.drag = { kind: 'push', lx: wx, ly: wy }; return; }
    if (t === 'mark') { snapshot(); S.drag = { kind: 'mark', on: !e.altKey }; if (markAt(wx, wy, P.markSize / 2, !e.altKey)) inval(LOOK); return; }
    if (t === 'brush') { snapshot(); S.drag = { kind: 'paint', stroke: new Stroke(wx, wy, pressureOf(e)) }; inval(BUILD); updateChrome(); return; }
    if (t === 'select') {
      const hp = hit(wx, wy);
      if (hp) { if (e.shiftKey) { S.sel.has(hp.id) ? S.sel.delete(hp.id) : S.sel.add(hp.id); emit(); inval(PAINT, false); return; } if (!S.sel.has(hp.id)) { S.sel.clear(); S.sel.add(hp.id); } S.drag = { kind: 'move', wx, wy, ids: new Set(S.sel), moved: false }; emit(); }
      else S.drag = { kind: 'marquee', x0: wx, y0: wy, x1: wx, y1: wy, add: e.shiftKey, sub: e.altKey };
      inval(PAINT, false); return;
    }
    if (t === 'add') {
      if (wx < 0 || wy < 0 || wx > P.W || wy > P.H) return;
      snapshot(); const p = { x: wx, y: wy, id: S.nextId++, g: S.activeGroup, r: Math.random() }; S.points.push(p);
      S.drag = { kind: 'move', wx, wy, ids: new Set([p.id]), moved: true }; inval(BUILD); updateChrome();
    }
  });
  cv.addEventListener('pointermove', (e) => {
    const [sx, sy] = evPos(e), [wx, wy] = s2w(sx, sy), drag = S.drag;
    S.hover = [wx, wy];
    if (['brush', 'erase', 'push', 'mark'].includes(S.tool)) inval(PAINT, false);
    if (!drag) { cv.style.cursor = S.spaceDown || S.tool === 'pan' ? 'grab' : S.tool === 'select' && hit(wx, wy) ? 'move' : S.tool === 'add' ? 'crosshair' : ['brush', 'erase', 'push', 'mark'].includes(S.tool) ? 'none' : 'default'; return; }
    if (drag.kind === 'pan') { S.cam.x = drag.cx + sx - drag.sx; S.cam.y = drag.cy + sy - drag.sy; inval(PAINT, false); }
    else if (drag.kind === 'pin') { if (pinAt(wx, wy, drag.on, 14 / S.cam.s)) { inval(LOOK); touch(); updateAnimPanel(); } }
    else if (drag.kind === 'paint') {
      // coalesced events keep fast strokes smooth
      const evs = (e as any).getCoalescedEvents ? (e as any).getCoalescedEvents() : [e];
      for (const ce of evs.length ? evs : [e]) { const [cx, cy] = evPos(ce), [px, py] = s2w(cx, cy); drag.stroke.to(px, py, pressureOf(ce)); }
      inval(BUILD);
    } else if (drag.kind === 'erase') { if (eraseAt(wx, wy, P.eraseSize / 2, P.eraseStrength, drag.tested, drag.only)) inval(BUILD); }
    else if (drag.kind === 'push') { if (pushAt(wx, wy, wx - drag.lx, wy - drag.ly, P.pushSize / 2, P.pushStrength)) inval(BUILD); drag.lx = wx; drag.ly = wy; }
    else if (drag.kind === 'mark') { if (markAt(wx, wy, P.markSize / 2, drag.on)) inval(LOOK); }
    else if (drag.kind === 'move') {
      if (!drag.moved) { snapshot(); drag.moved = true; }
      const dx = wx - drag.wx, dy = wy - drag.wy; drag.wx = wx; drag.wy = wy;
      for (const p of S.points) if (drag.ids.has(p.id)) { p.x = clamp(p.x + dx, 0, P.W); p.y = clamp(p.y + dy, 0, P.H); }
      inval(BUILD);
    } else if (drag.kind === 'marquee') { drag.x1 = wx; drag.y1 = wy; inval(PAINT, false); }
  });
  const endDrag = () => {
    const drag = S.drag;
    if (drag && drag.kind === 'marquee') {
      const x0 = Math.min(drag.x0, drag.x1), x1 = Math.max(drag.x0, drag.x1), y0 = Math.min(drag.y0, drag.y1), y1 = Math.max(drag.y0, drag.y1);
      if (!drag.add && !drag.sub) S.sel.clear();
      for (const p of S.points) if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) drag.sub ? S.sel.delete(p.id) : S.sel.add(p.id);
      emit(); inval(PAINT, false);
    }
    if (drag && drag.kind === 'paint' && drag.stroke.added === 0) S.undo.pop(); // nothing painted, nothing to undo
    if (drag && drag.kind === 'pan') cv.style.cursor = S.tool === 'pan' || S.spaceDown ? 'grab' : 'default';
    S.drag = null; updateChrome(); emit();
  };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('pointerleave', () => { S.hover = null; inval(PAINT, false); });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault(); const [sx, sy] = evPos(e);
    // Figma convention: wheel pans, Ctrl+wheel (or pinch) zooms, Shift+wheel pans sideways
    const k = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * k * 0.008), sx, sy);
    else if (e.shiftKey) { S.cam.x -= (e.deltaY || e.deltaX) * k; inval(PAINT, false); }
    else { S.cam.x -= e.deltaX * k; S.cam.y -= e.deltaY * k; inval(PAINT, false); }
  }, { passive: false });

  function deleteSel() { if (!S.sel.size) return; snapshot(); const n = S.sel.size; S.points = S.points.filter((p) => !S.sel.has(p.id)); S.sel.clear(); inval(BUILD); emit(); toast(`Deleted ${n} point${n > 1 ? 's' : ''}`); }

  const onKey = (e: KeyboardEvent) => {
    const tgt = e.target as HTMLElement, k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (document.querySelector('.scrim, .menu, .cpick')) return;
    const typing = tgt.matches('input:not([type=checkbox]):not([type=range]):not([type=color]),select,textarea');
    if (typing && !(mod && ['s', 'o', 'n', 'e'].includes(k))) return;
    if (e.code === 'Space') { S.spaceDown = true; if (!S.drag) cv.style.cursor = 'grab'; e.preventDefault(); return; }
    if (mod) {
      if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (k === 'y') { e.preventDefault(); redo(); }
      else if (k === 'a' && S.mode === 'design') { e.preventDefault(); setTool('select'); S.points.forEach((p) => S.sel.add(p.id)); emit(); inval(PAINT, false); }
      else if (k === 's') { e.preventDefault(); void (e.shiftKey ? files.saveAs() : files.save()); }
      else if (k === 'o') { e.preventDefault(); files.open(); }
      else if (k === 'n') { e.preventDefault(); files.newCanvas(); }
      else if (k === 'e') { e.preventDefault(); e.shiftKey ? A.exportPNG() : A.exportSVG(); }
      else if (k === '=' || k === '+') { e.preventDefault(); zoomAt(1.25, S.view.w / 2, S.view.h / 2); }
      else if (k === '-') { e.preventDefault(); zoomAt(0.8, S.view.w / 2, S.view.h / 2); }
      else if (k === '0') { e.preventDefault(); const [wx, wy] = s2w(S.view.w / 2, S.view.h / 2); S.cam.s = 1; S.cam.x = S.view.w / 2 - wx; S.cam.y = S.view.h / 2 - wy; inval(PAINT, false); }
      return;
    }
    if (e.shiftKey && e.code === 'Digit1') { fit(); return; }
    if (S.mode === 'animate') {
      if (k === 'k') togglePlay();
      else if (k === 'p') setTool('pin');
      else if (k === 'h') setTool('pan');
      return;
    }
    if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteSel(); return; }
    if (k === 'escape') { S.sel.clear(); emit(); inval(PAINT, false); return; }
    const map: Record<string, string> = { b: 'brush', e: 'erase', p: 'push', m: 'mark', v: 'select', a: 'add', h: 'pan' };
    if (map[k]) { setTool(map[k]); return; }
    if (k === '[' || k === ']') {
      const f = k === '[' ? 0.85 : 1.18;
      if (S.tool === 'erase') P.eraseSize = clamp(Math.round(P.eraseSize * f), 10, 600);
      else if (S.tool === 'push') P.pushSize = clamp(Math.round(P.pushSize * f), 20, 800);
      else if (S.tool === 'mark') P.markSize = clamp(Math.round(P.markSize * f), 4, 600);
      else P.bSize = clamp(Math.round(P.bSize * f), 10, 800);
      syncInspector(); renderHint(); inval(PAINT, false);
    }
    // 1–9 pick a colour group
    if (/^[1-9]$/.test(e.key)) { const g = S.groups[+e.key - 1]; if (g) { S.activeGroup = g.id; syncInspector(); renderHint(); inval(PAINT, false); } }
  };
  const onKeyUp = (e: KeyboardEvent) => { if (e.code === 'Space') { S.spaceDown = false; if (!S.drag) cv.style.cursor = S.tool === 'pan' ? 'grab' : 'default'; } };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKeyUp);

  /* ---------- chrome ---------- */
  function updateChrome() {
    if (document.activeElement !== nameInp) nameInp.value = S.name;
    dims.textContent = `${P.W} × ${P.H}`;
    dot.hidden = !S.modified;
    undoBtn.toggleAttribute('disabled', !S.undo.length); redoBtn.toggleAttribute('disabled', !S.redo.length);
    const isEmpty = S.points.length === 0, anim = S.mode === 'animate';
    empty.hidden = emptyClosed || !isEmpty || !!S.drag || anim;
    stats.hidden = isEmpty || anim;
    playbar.hidden = !anim;
    modeSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.mode === S.mode)));
  }
  function updateStats() {
    const st = S.stats, faces = st.faces || 1, cols = [UI.s3, UI.s4, UI.s5], lab = ['3', '4', '5'];
    statBar.innerHTML = st.counts.map((n, i) => `<i style="width:${(n / faces) * 100}%;background:${cols[i]}"></i>`).join('');
    statLegend.innerHTML = st.counts.map((n, i) => `<span class="${n ? '' : 'zero'}"><i style="background:${cols[i]}"></i>${lab[i]}-gon ${n}</span>`).join('');
    statMeta.innerHTML = `<span><b>${st.points}</b> points · <b>${st.faces}</b> faces · <b>${st.edges}</b> lines${st.islands > 1 ? ` · ${st.islands} clusters` : ''}</span><span>${st.ms.toFixed(0)} ms</span>`;
  }
  const offChange = onChange(() => { updateChrome(); syncInspector(); });

  /* ---------- frame loop ---------- */
  let raf = 0, alive = true;
  let lastT = performance.now();
  function frame() {
    if (!alive) return;
    const now = performance.now(), dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
    if (S.mode === 'animate' && AN.playing && !exporting) { AN.t = (AN.t + dt) % Math.max(0.5, P.aLoop); inval(LOOK, false); }
    if (S.mode === 'animate' && (S.dirty || AN.playing)) syncPlaybar();
    if (S.dirty) {
      const ran = compute();
      if (ran > PAINT) updateStats();
      paintViewport(ctx);
      zv.textContent = Math.round(S.cam.s * 100) + '%';
    }
    raf = requestAnimationFrame(frame);
  }

  /* ---------- Design / Animate ---------- */
  let exporting = false;
  function updateAnimPanel() { const n = S.points.filter((p) => p.pin).length; const el = document.getElementById('pinNote'); if (el) el.innerHTML = n ? `<b>${n}</b> pinned point${n > 1 ? 's' : ''}. Movement fades in with distance from them.` : 'No pins yet: everything moves. Click points with the <b>Pin</b> tool to hold them still.'; }
  function setMode(m: 'design' | 'animate') {
    if (m === S.mode) return;
    if (m === 'animate') {
      if (S.dirty) compute();
      if (!S.points.length) { toast('Paint a mesh first, then switch to Animate.'); return; }
      AN.on = false; S.dirty = Math.max(S.dirty, LOOK); compute(); freeze(); AN.on = true; AN.playing = true; AN.t = 0;
      S.sel.clear(); S.mode = 'animate';
      buildToolbar(); setTool(S.points.some((p) => p.pin) ? 'pan' : 'pin');
      if (!S.points.some((p) => p.pin)) toast('Click points to pin them in place. Everything else starts to move.');
    } else {
      thaw(); S.mode = 'design'; buildToolbar(); setTool('brush');
    }
    setPlayIcon(); buildInspector(props); updateAnimPanel(); updateChrome(); inval(LOOK, false);
  }
  A.setMode = setMode;
  A.clearPins = () => { if (!S.points.some((p) => p.pin)) return; snapshot(); S.points.forEach((p) => (p.pin = 0)); inval(LOOK); touch(); updateAnimPanel(); };
  A.pinOuter = () => {
    const pts = S.G?.pts; if (!pts || pts.length < 3) return;
    snapshot();
    const del = new Delaunay(Float64Array.from({ length: pts.length * 2 }, (_, k) => (k & 1 ? AN.restY[k >> 1] : AN.restX[k >> 1])));
    for (const i of del.hull) pts[i].pin = 1;
    inval(LOOK); touch(); updateAnimPanel(); toast(`Pinned ${del.hull.length} points on the outline`);
  };
  async function runExport(kind: 'video' | 'frames') {
    if (exporting) return;
    if (kind === 'video' && !canRecordVideo()) { toast('This browser can’t record video. Export PNG frames instead.', true); return; }
    exporting = true; const wasPlaying = AN.playing; AN.playing = false; setPlayIcon();
    let cancel = false;
    const bar = h('i'), label = h('span', {}, kind === 'video' ? 'Recording video…' : 'Rendering frames…');
    busy.innerHTML = ''; busy.append(label, h('div', { class: 'pbar' }, bar), h('button', { class: 'btn', type: 'button', onclick: () => { cancel = true; } }, 'Cancel'));
    busy.hidden = false;
    const progress = (f: number) => { bar.style.width = Math.round(f * 100) + '%'; };
    try {
      const scale = P.exportScale, name = `${fileBase()}-loop-${P.aLoop}s-${P.aFps}fps`;
      const blob = kind === 'video' ? await exportWebM(scale, progress, () => cancel) : await exportPNGZip(scale, fileBase(), progress, () => cancel);
      busy.hidden = true;
      if (blob) {
        const p = await saveAs(name + (kind === 'video' ? '.webm' : '-png.zip'), kind === 'video' ? [{ name: 'WebM video', extensions: ['webm'] }] : [{ name: 'Zip of PNG frames', extensions: ['zip'] }], blob);
        if (p) toast((isDesktop() ? 'Exported ' : 'Downloaded ') + p.split(/[\\/]/).pop());
      } else toast('Export cancelled');
    } catch (err) { busy.hidden = true; toast('Export failed: ' + (err as Error).message, true); }
    exporting = false; AN.playing = wasPlaying; setPlayIcon(); inval(LOOK, false);
  }
  A.exportVideo = () => runExport('video');
  A.exportFrames = () => runExport('frames');

  /* ---------- actions ---------- */
  A.clearPoints = () => { if (!S.points.length) return; snapshot(); S.points = []; S.sel.clear(); inval(BUILD); emit(); };
  A.syncInspector = syncInspector;
  A.example = () => {
    // a spiral painted in four colours, like the circle reference
    snapshot();
    const cx = P.W / 2, cy = P.H / 2, m = Math.min(P.W, P.H), path: number[][] = [];
    for (let a = 0.9 * Math.PI; a <= 3.6 * Math.PI; a += 0.05) { const r = m * (0.07 + 0.38 * ((a - 0.9 * Math.PI) / (2.7 * Math.PI))); path.push([cx + Math.cos(a) * r * 1.05, cy + Math.sin(a) * r]); }
    while (S.groups.length < 4) addGroup();
    const ids = S.groups.slice(0, 4).map((g) => g.id), seg = Math.ceil(path.length / ids.length);
    const keepSpacing = P.bSpacing; P.bSpacing = Math.round(m / 26);
    ids.forEach((id, i) => paintPath(path.slice(Math.max(0, i * seg - 1), (i + 1) * seg), id, 'scatter', m * 0.17));
    P.bSpacing = keepSpacing;
    S.activeGroup = ids[0];
    applyPreset(2); // Nodes look, but on warm off-white paper with dark lines
    Object.assign(P, { bg: '#f6f4ef', transparent: false, lColor: '#1e1e1e', lAlpha: 0.8 });
    syncInspector(); inval(BUILD); emit(); renderHint();
    toast('Example painted. Try the looks in the panel.');
  };
  A.resizeArtboard = (w, hh) => {
    if (w === P.W && hh === P.H) return;
    snapshot();
    const sx = w / P.W, sy = hh / P.H;
    S.points.forEach((p) => { p.x *= sx; p.y *= sy; });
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

  S.mode = 'design'; AN.on = false;
  buildInspector(props);
  setTool('brush');
  S.dirty = Math.max(S.dirty, BUILD);
  updateChrome();
  raf = requestAnimationFrame(frame);

  return () => { if (AN.on) thaw(); S.mode = 'design'; alive = false; offChange(); cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp); };
}

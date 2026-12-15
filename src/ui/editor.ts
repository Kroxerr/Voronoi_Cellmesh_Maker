// Editor screen: top bar, floating tool bar, painting and point editing, stats, empty state and properties panel.
import { S, inval, touch, snapshot, undo, redo, noteSettings, emit, onChange, addGroup, groupById, withObject, is3D, makeObject, addObject, setActive, syncObj, BUILD, LOOK, PAINT } from '../state';
import { textBounds, regenText, moveLoaded } from '../text';
import { compute, computeAll, invalAll, objModel } from '../engine';
import { AN, freeze, thaw } from '../anim';
import { makeView } from '../core/space';
import { exportWebM, exportMP4, exportPNGZip, canRecordVideo, canEncodeMP4 } from '../animexport';
import { Delaunay } from 'd3-delaunay';
import { paintViewport, s2w, w2s, renderPNG, UI } from '../render';
import { buildSVG } from '../exporter';
import { Stroke, eraseAt, paintPath, pushAt, markAt, Stroke3, eraseAt3, pushAt3, markAt3, addPoint3, fillSurface } from '../brush';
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
  ball: '<circle cx="9" cy="9" r="5"/><circle cx="16.5" cy="7" r="2"/><path d="M15 15l5 5M17.5 20H20v-2.5"/>',
  mark: '<rect x="5" y="5" width="9" height="9" rx="1" transform="rotate(-8 9.5 9.5)"/><path d="M15 15l5 5M17.5 20H20v-2.5"/>',
  pin: '<circle cx="12" cy="9" r="4.5"/><path d="M12 13.5V21"/><circle cx="12" cy="9" r="1.2" fill="currentColor"/>',
  path: '<circle cx="17" cy="7" r="3.5"/><path d="M3.5 20c3-1 4.5-4 6-7.5s3.5-4.5 4.5-4.5" stroke-dasharray="2.5 2.5"/>',
  orbit: '<ellipse cx="12" cy="12" rx="8.5" ry="3.6"/><path d="M12 3.5a8.5 8.5 0 010 17"/><path d="M15.6 6.2l1.6 2.3-2.7.4"/>',
  text: '<path d="M5 7V4.5h14V7M12 4.5v15M9 19.5h6"/>',
  pan: '<path d="M8 12V6a1.5 1.5 0 013 0v5V4.5a1.5 1.5 0 013 0V11V6a1.5 1.5 0 013 0v7a6 6 0 01-6 6h-1a6 6 0 01-5-3l-2.5-4a1.4 1.4 0 012.3-1.6z"/>',
};
const TOOLS: [string, string, string][] = [['brush', 'Paint points', 'B'], ['erase', 'Erase points', 'E'], ['push', 'Push points', 'P'], ['mark', 'Paint markers', 'M'], ['ball', 'Paint balls', 'C'], ['select', 'Select and move', 'V'], ['add', 'Add single point', 'A'], ['text', 'Text', 'T'], ['pan', 'Hand', 'H']];
const TOOLS3: [string, string, string][] = [['brush', 'Paint points', 'B'], ['erase', 'Erase points', 'E'], ['push', 'Push points', 'P'], ['mark', 'Paint markers', 'M'], ['ball', 'Paint balls', 'C'], ['orbit', 'Orbit (Shift moves)', 'O'], ['add', 'Add single point', 'A'], ['text', 'Text', 'T'], ['pan', 'Hand', 'H']];
const ANIM_TOOLS: [string, string, string][] = [['pin', 'Pin points', 'P'], ['path', 'Draw ball path (Push)', 'D'], ['pan', 'Hand', 'H']];

export function mountEditor(root: HTMLElement, files: FileOps) {
  root.innerHTML = '';
  /* ---------- DOM ---------- */
  const cv = h('canvas', { 'aria-label': 'Canvas' }) as HTMLCanvasElement;
  const ctx = cv.getContext('2d')!;
  const menuBtn = h('button', { class: 'menu-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'Main menu', html: `<img src="${import.meta.env.BASE_URL}icon.png" alt="Cellmesh"><svg viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3"/></svg>` });
  const doUndo = (r = false) => { const id = S.activeId, n = S.objects.length; r ? redo() : undo(); invalAll(BUILD); if (S.activeId !== id || S.objects.length !== n) A.objectChanged(); syncInspector(); updateChrome(); };
  const undoBtn = h('button', { class: 'icon-btn', type: 'button', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', html: icon('undo'), onclick: () => doUndo() });
  const redoBtn = h('button', { class: 'icon-btn', type: 'button', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', html: icon('redo'), onclick: () => doUndo(true) });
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
    const list = S.mode === 'animate' ? ANIM_TOOLS : is3D() ? TOOLS3 : TOOLS;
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
  scrub.oninput = () => { AN.playing = false; setPlayIcon(); AN.t = (+scrub.value / 1000) * P.aLoop; invalAll(LOOK); };
  const syncPlaybar = () => { scrub.value = String(Math.round((AN.t / P.aLoop) * 1000)); scrub.style.setProperty('--fill', (AN.t / P.aLoop) * 100 + '%'); timeLbl.textContent = `${AN.t.toFixed(1)} / ${P.aLoop.toFixed(1)} s`; };
  const busy = h('div', { class: 'busy', hidden: true });
  const hint = h('div', { class: 'hint-bar' });
  const statMeta = h('div', { class: 'meta' }), statBar = h('div', { class: 'bar' }), statLegend = h('div', { class: 'legend' });
  const stats = h('div', { class: 'statbar', 'aria-live': 'polite' }, statMeta, statBar, statLegend);
  let emptyClosed = false;
  const empty = h('div', { class: 'empty-card' },
    h('button', { class: 'icon-btn sm close', type: 'button', title: 'Close', 'aria-label': 'Close and start painting', html: icon('close'), onclick: () => { emptyClosed = true; updateChrome(); } }),
    h('div', { class: 'ic', html: `<svg viewBox="0 0 24 24">${TOOL_ICONS.brush}</svg>` }),
    h('div', { class: 'empty-text' }),
    h('div', { class: 'row' }, h('button', { class: 'btn ex-btn', type: 'button', onclick: () => A.example() }, 'Try an example')));
  const emptyText = empty.querySelector('.empty-text') as HTMLElement;
  const exBtn = empty.querySelector('.ex-btn') as HTMLElement;
  const viewport = h('main', { class: 'viewport' }, cv, toolbar, hint, stats, empty, playbar, busy);
  const props = h('aside', { class: 'props', 'aria-label': 'Properties' });
  root.append(h('div', { class: 'editor' }, topbar, h('div', { class: 'work' }, viewport, props)));

  /* ---------- top bar ---------- */
  menuBtn.onclick = () => popupMenu(menuBtn, [
    { label: 'New canvas…', kbd: isDesktop() ? 'Ctrl+N' : undefined, run: files.newCanvas },
    { label: 'Open project…', kbd: 'Ctrl+O', run: files.open },
    'sep',
    { label: isDesktop() ? 'Save project' : 'Save project (download)', kbd: 'Ctrl+S', run: () => void files.save() },
    { label: 'Save project as…', kbd: 'Ctrl+Shift+S', run: () => void files.saveAs() },
    'sep',
    { label: 'Export SVG…', kbd: 'Ctrl+E', run: () => A.exportSVG() },
    { label: 'Export PNG…', kbd: 'Ctrl+Shift+E', run: () => A.exportPNG() },
    { label: 'Copy SVG', run: () => A.copySVG() },
    'sep',
    { label: 'Undo', kbd: 'Ctrl+Z', run: () => doUndo(), disabled: !S.undo.length },
    { label: 'Redo', kbd: 'Ctrl+Shift+Z', run: () => doUndo(true), disabled: !S.redo.length },
    { label: 'Select all points', kbd: 'Ctrl+A', disabled: is3D(), run: () => { setTool('select'); S.points.forEach((p) => S.sel.add(p.id)); emit(); inval(PAINT, false); } },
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
    // the ball brush only means something when circles go on painted points
    if (t === 'ball' && (!P.cOn || P.cPlace !== 'painted')) {
      const had = P.cOn && P.cPlace === 'all';
      P.cOn = true; P.cPlace = 'painted'; syncInspector(); inval(LOOK);
      if (had) toast('Circles now show only on points you paint with the ball brush. Circles › Placement switches back.');
    }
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
    } else if (t === 'ball') {
      hint.innerHTML = `<label>Size <input type="range" id="hb-c" min="4" max="600" value="${P.markSize}"></label><span><b>Drag</b> over points to give them a ball · <b>Alt</b> removes</span>`;
      (hint.querySelector('#hb-c') as HTMLInputElement).oninput = (e) => { P.markSize = +(e.target as HTMLInputElement).value; syncInspector(); inval(PAINT, false); };
    } else if (t === 'mark') {
      hint.innerHTML = `<label>Size <input type="range" id="hb-m" min="4" max="600" value="${P.markSize}"></label><span><b>Drag</b> over points to give them a marker · <b>Alt</b> removes</span>`;
      (hint.querySelector('#hb-m') as HTMLInputElement).oninput = (e) => { P.markSize = +(e.target as HTMLInputElement).value; syncInspector(); inval(PAINT, false); };
    } else if (t === 'select') hint.innerHTML = '<span><b>Click</b> a point · <b>Shift</b> adds · <b>Drag</b> empty space for a marquee · <b>Drag</b> a selected point to move · <b>Del</b> removes</span>';
    else if (t === 'add') hint.innerHTML = `${chip}<span><b>Click</b> to place a point, keep holding to position it</span>`;
    else if (t === 'text') hint.innerHTML = '<span><b>Click</b> the canvas to write new text · <b>Click</b> text to edit it · <b>Drag</b> text to move it · the mesh grows as you type</span>';
    else if (t === 'orbit') hint.innerHTML = '<span><b>Drag</b> to turn the shape · <b>Shift</b>+drag moves it · <b>Alt</b>+scroll resizes it · <b>Ctrl</b>+right-drag turns it with any tool</span>';
    else if (t === 'path') hint.innerHTML = '<span><b>Drag</b> to draw the path the balls follow (Push motion) · <b>Straight path</b> in the panel resets it</span>';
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
    // Ctrl + right-drag turns a 3D shape with any tool (Shift as well moves it)
    if (e.button === 2 && (e.ctrlKey || e.metaKey) && is3D() && S.mode === 'design') { S.drag = { kind: 'orbit3', x: e.clientX, y: e.clientY, move: e.shiftKey }; cv.style.cursor = 'grabbing'; return; }
    const t = S.spaceDown || e.button === 1 ? 'pan' : S.tool;
    if (t === 'pan') { S.drag = { kind: 'pan', sx, sy, cx: S.cam.x, cy: S.cam.y }; cv.style.cursor = 'grabbing'; return; }
    if (e.button !== 0) return;
    if (t === 'path') { S.drag = { kind: 'path', pts: [[wx, wy]] }; if (P.aMode !== 'push') { P.aMode = 'push'; syncInspector(); A.refreshAnim(); } return; }
    if (t === 'pin') { snapshot(); const on = e.altKey ? false : null; const n = pinAt(wx, wy, on, 12 / S.cam.s); S.drag = { kind: 'pin', on: e.altKey ? false : true, moved: false }; if (n) { inval(LOOK); touch(); updateAnimPanel(); } else S.undo.pop(); return; }
    if (S.mode === 'animate') return;
    if (t === 'text') { e.preventDefault(); textDown(wx, wy); return; }
    // SVG layers only show their file: nothing on them is painted, moved or erased
    if (S.obj.kind === 'svg') { if (['brush', 'erase', 'push', 'mark', 'ball', 'add', 'select'].includes(t)) toast('SVG layers can’t be edited here. Pick a mesh in Objects to paint.'); return; }
    if (is3D()) { down3(t, e, wx, wy); return; }
    if ((t === 'brush' && e.altKey) || t === 'erase') {
      snapshot(); const only = e.shiftKey ? S.activeGroup : undefined, tested = new Set<number>();
      S.drag = { kind: 'erase', only, tested }; if (eraseAt(wx, wy, P.eraseSize / 2, P.eraseStrength, tested, only)) inval(BUILD); updateChrome(); return;
    }
    if (t === 'push') { snapshot(); S.drag = { kind: 'push', lx: wx, ly: wy }; return; }
    if (t === 'mark' || t === 'ball') { const key = t === 'ball' ? 'b' : 'm'; snapshot(); S.drag = { kind: 'mark', key, on: !e.altKey }; if (markAt(wx, wy, P.markSize / 2, !e.altKey, key)) inval(LOOK); return; }
    if (t === 'brush') { snapshot(); S.drag = { kind: 'paint', stroke: new Stroke(wx, wy, pressureOf(e)) }; inval(BUILD); updateChrome(); return; }
    if (t === 'select') {
      const hp = hit(wx, wy);
      if (hp) { if (e.shiftKey) { S.sel.has(hp.id) ? S.sel.delete(hp.id) : S.sel.add(hp.id); emit(); inval(PAINT, false); return; } if (!S.sel.has(hp.id)) { S.sel.clear(); S.sel.add(hp.id); } S.drag = { kind: 'move', wx, wy, ids: new Set(S.sel), moved: false }; emit(); }
      else S.drag = { kind: 'marquee', x0: wx, y0: wy, x1: wx, y1: wy, add: e.shiftKey, sub: e.altKey };
      inval(PAINT, false); return;
    }
    if (t === 'add') {
      if (!P.cvOut && (wx < 0 || wy < 0 || wx > P.W || wy > P.H)) return;
      snapshot(); const p = { x: wx, y: wy, id: S.nextId++, g: S.activeGroup, r: Math.random() }; S.points.push(p);
      S.drag = { kind: 'move', wx, wy, ids: new Set([p.id]), moved: true }; inval(BUILD); updateChrome();
    }
  });
  cv.addEventListener('pointermove', (e) => {
    const [sx, sy] = evPos(e), [wx, wy] = s2w(sx, sy), drag = S.drag;
    S.hover = [wx, wy];
    if (['brush', 'erase', 'push', 'mark', 'ball'].includes(S.tool)) inval(PAINT, false);
    if (!drag) { cv.style.cursor = S.spaceDown || S.tool === 'pan' || S.tool === 'orbit' ? 'grab' : S.tool === 'text' && S.mode === 'design' ? (textAt(wx, wy) ? 'move' : 'text') : S.tool === 'select' && hit(wx, wy) ? 'move' : S.tool === 'add' ? 'crosshair' : ['brush', 'erase', 'push', 'mark', 'ball'].includes(S.tool) ? 'none' : 'default'; return; }
    if (drag.kind === 'pan') { S.cam.x = drag.cx + sx - drag.sx; S.cam.y = drag.cy + sy - drag.sy; inval(PAINT, false); }
    else if (drag.kind === 'textmove') {
      if (!drag.moved && Math.hypot(wx - drag.x0, wy - drag.y0) * S.cam.s < 4) return;
      if (!drag.moved) { snapshot(); drag.moved = true; closeTextEdit(); }
      P.tX = Math.round(drag.tx + wx - drag.x0); P.tY = Math.round(drag.ty + wy - drag.y0); moveLoaded(); touch(); syncInspector();
    }
    else if (drag.kind.endsWith('3')) move3(drag, e, wx, wy);
    else if (drag.kind === 'path') { const l = drag.pts[drag.pts.length - 1]; if (Math.hypot(wx - l[0], wy - l[1]) > 10 / S.cam.s) { drag.pts.push([wx, wy]); inval(PAINT, false); } }
    else if (drag.kind === 'pin') { if (pinAt(wx, wy, drag.on, 14 / S.cam.s)) { inval(LOOK); touch(); updateAnimPanel(); } }
    else if (drag.kind === 'paint') {
      // coalesced events keep fast strokes smooth
      const evs = (e as any).getCoalescedEvents ? (e as any).getCoalescedEvents() : [e];
      for (const ce of evs.length ? evs : [e]) { const [cx, cy] = evPos(ce), [px, py] = s2w(cx, cy); drag.stroke.to(px, py, pressureOf(ce)); }
      inval(BUILD);
    } else if (drag.kind === 'erase') { if (eraseAt(wx, wy, P.eraseSize / 2, P.eraseStrength, drag.tested, drag.only)) inval(BUILD); }
    else if (drag.kind === 'push') { if (pushAt(wx, wy, wx - drag.lx, wy - drag.ly, P.pushSize / 2, P.pushStrength)) inval(BUILD); drag.lx = wx; drag.ly = wy; }
    else if (drag.kind === 'mark') { if (markAt(wx, wy, P.markSize / 2, drag.on, drag.key)) inval(LOOK); }
    else if (drag.kind === 'move') {
      if (!drag.moved) { snapshot(); drag.moved = true; }
      const dx = wx - drag.wx, dy = wy - drag.wy; drag.wx = wx; drag.wy = wy;
      for (const p of S.points) if (drag.ids.has(p.id)) { p.x += dx; p.y += dy; if (!P.cvOut) { p.x = clamp(p.x, 0, P.W); p.y = clamp(p.y, 0, P.H); } }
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
    if (drag && (drag.kind === 'paint' || drag.kind === 'paint3') && drag.stroke.added === 0) S.undo.pop(); // nothing painted, nothing to undo
    if (drag && drag.kind === 'orbit3') cv.style.cursor = S.tool === 'orbit' ? 'grab' : 'default';
    if (drag && drag.kind === 'path' && drag.pts.length >= 2) {
      // light smoothing so a hand-drawn path gives an even glide
      const p = drag.pts.map((q: number[], i: number, a: number[][]) => i === 0 || i === a.length - 1 ? q : [(a[i - 1][0] + q[0] * 2 + a[i + 1][0]) / 4, (a[i - 1][1] + q[1] * 2 + a[i + 1][1]) / 4]);
      P.aPath = p.map((q: number[]) => [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]); touch(); syncInspector(); invalAll(LOOK);
    }
    if (drag && drag.pending) inval(BUILD);
    if (drag && drag.kind === 'textmove' && !drag.moved) { S.drag = null; openTextEdit(false); }
    if (drag && drag.kind === 'pan') cv.style.cursor = S.tool === 'pan' || S.spaceDown ? 'grab' : 'default';
    S.drag = null; updateChrome(); emit();
  };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('pointerleave', () => { S.hover = null; inval(PAINT, false); });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault(); const [sx, sy] = evPos(e);
    // Figma convention: wheel pans, Ctrl+wheel (or pinch) zooms, Shift+wheel pans sideways
    const k = e.deltaMode === 1 ? 16 : 1;
    if (e.altKey && is3D() && S.mode === 'design') { P.oSize = clamp(Math.round(P.oSize * Math.exp(-e.deltaY * k * 0.002)), 40, 20000); inval(LOOK); touch(); syncInspector(); return; }
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * k * 0.008), sx, sy);
    else if (e.shiftKey) { S.cam.x -= (e.deltaY || e.deltaX) * k; inval(PAINT, false); }
    else { S.cam.x -= e.deltaX * k; S.cam.y -= e.deltaY * k; inval(PAINT, false); }
  }, { passive: false });

  /* ---------- 3D objects ---------- */
  const view3 = () => { const v = S.G?.view; return { m: objModel(), V: makeView(P), Z: v ? v.Z : null }; };
  function down3(t: string, e: PointerEvent, wx: number, wy: number) {
    const { m, V, Z } = view3();
    if (t === 'orbit') { S.drag = { kind: 'orbit3', x: e.clientX, y: e.clientY, move: e.shiftKey }; cv.style.cursor = 'grabbing'; return; }
    if ((t === 'brush' && e.altKey) || t === 'erase') {
      snapshot(); const only = e.shiftKey ? S.activeGroup : undefined, tested = new Set<number>();
      S.drag = { kind: 'erase3', only, tested }; if (eraseAt3(V, Z, wx, wy, P.eraseSize / 2, P.eraseStrength, tested, only)) inval(BUILD); updateChrome(); return;
    }
    if (t === 'push') { snapshot(); S.drag = { kind: 'push3', lx: wx, ly: wy }; return; }
    if (t === 'mark' || t === 'ball') { const key = t === 'ball' ? 'b' : 'm'; snapshot(); S.drag = { kind: 'mark3', key, on: !e.altKey }; if (markAt3(V, Z, wx, wy, P.markSize / 2, !e.altKey, key)) inval(LOOK); return; }
    if (t === 'brush') { snapshot(); S.drag = { kind: 'paint3', stroke: new Stroke3(m, V, wx, wy, pressureOf(e)) }; inval(BUILD); updateChrome(); return; }
    if (t === 'add') { snapshot(); if (addPoint3(m, V, wx, wy)) { inval(BUILD); updateChrome(); } else S.undo.pop(); }
  }
  /** Rebuild a dense 3D mesh at most every so often while dragging; the stroke end always rebuilds. */
  function buildSoon(drag: any) {
    const now = performance.now(), ms = S.stats.ms;
    if (ms < 35 || now - (drag.lastB || 0) > Math.max(120, ms * 2)) { inval(BUILD); drag.lastB = now; drag.pending = false; }
    else { drag.pending = true; touch(); inval(PAINT, false); }
  }
  function move3(drag: any, e: PointerEvent, wx: number, wy: number) {
    if (drag.kind === 'orbit3') {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      if (drag.move || e.shiftKey) { P.oX += dx / S.cam.s; P.oY += dy / S.cam.s; }
      else { const wrap = (v: number) => ((v + 540) % 360) - 180; P.oRy = Math.round(wrap(P.oRy + dx * 0.4) * 10) / 10; P.oRx = Math.round(wrap(P.oRx + dy * 0.4) * 10) / 10; }
      inval(LOOK); touch(); syncInspector(); return;
    }
    const { m, V, Z } = view3();
    if (drag.kind === 'paint3') {
      const evs = (e as any).getCoalescedEvents ? (e as any).getCoalescedEvents() : [e];
      const before = drag.stroke.added;
      for (const ce of evs.length ? evs : [e]) { const [cx, cy] = evPos(ce), [px, py] = s2w(cx, cy); drag.stroke.to(px, py, pressureOf(ce)); }
      if (drag.stroke.added !== before) buildSoon(drag);
    } else if (drag.kind === 'erase3') { if (eraseAt3(V, Z, wx, wy, P.eraseSize / 2, P.eraseStrength, drag.tested, drag.only)) buildSoon(drag); }
    else if (drag.kind === 'push3') { if (pushAt3(m, V, Z, wx, wy, wx - drag.lx, wy - drag.ly, P.pushSize / 2, P.pushStrength)) buildSoon(drag); drag.lx = wx; drag.ly = wy; }
    else if (drag.kind === 'mark3') { if (markAt3(V, Z, wx, wy, P.markSize / 2, drag.on, drag.key)) inval(LOOK); }
  }

  /* ---------- text objects ---------- */
  /** The front-most visible text object under a canvas position. */
  function textAt(wx: number, wy: number) {
    const pad = 8 / S.cam.s;
    for (const o of [...S.objects].reverse()) {
      if (o.kind !== 'text' || !o.visible) continue;
      const b = textBounds(o);
      if (wx >= b.x - pad && wx <= b.x + b.w + pad && wy >= b.y - pad && wy <= b.y + b.h + pad) return o;
    }
    return null;
  }
  function textDown(wx: number, wy: number) {
    const o = textAt(wx, wy);
    if (!o) { closeTextEdit(); A.addText(wx, wy); return; }
    if (o.id !== S.activeId) { closeTextEdit(); setActive(o.id); A.objectChanged(); }
    S.drag = { kind: 'textmove', x0: wx, y0: wy, tx: P.tX, ty: P.tY, moved: false };
  }
  // the on-canvas text box: typing updates the text (and its mesh) live
  let textEd: { ta: HTMLTextAreaElement; obj: any; created: boolean } | null = null;
  function placeTextEdit() {
    if (!textEd) return;
    if (textEd.obj !== S.obj || S.mode !== 'design') { closeTextEdit(); return; }
    const b = textBounds(), [sx, sy] = w2s(b.x, b.y + b.h);
    const ta = textEd.ta, w = Math.max(160, Math.min(420, b.w * S.cam.s));
    ta.style.left = Math.max(8, Math.min(S.view.w - w - 8, sx)) + 'px';
    ta.style.top = Math.max(8, Math.min(S.view.h - ta.offsetHeight - 8, sy + 10)) + 'px';
    ta.style.width = w + 'px';
  }
  function openTextEdit(created: boolean) {
    if (S.obj.kind !== 'text') return;
    closeTextEdit();
    const ta = h('textarea', { class: 'text-edit', rows: 1, spellcheck: 'false', 'aria-label': 'Text', placeholder: 'Type here' }) as HTMLTextAreaElement;
    ta.value = P.txt;
    const fitRows = () => { ta.rows = Math.min(8, Math.max(1, ta.value.split('\n').length)); };
    fitRows();
    ta.oninput = () => { P.txt = ta.value; fitRows(); A.textRegen(); };
    ta.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); closeTextEdit(); } };
    ta.onblur = () => setTimeout(() => { if (textEd && textEd.ta === ta && document.activeElement !== ta) closeTextEdit(); }, 0);
    viewport.append(ta);
    textEd = { ta, obj: S.obj, created };
    placeTextEdit();
    ta.focus(); ta.select();
  }
  function closeTextEdit() {
    if (!textEd) return;
    const { ta, obj, created } = textEd; textEd = null; ta.remove();
    // a new text box left empty is removed again
    if (created && obj === S.obj && !String(P.txt).trim() && S.objects.length > 1 && S.objects.includes(obj)) {
      syncObj(); const i = S.objects.indexOf(obj); S.objects.splice(i, 1); setActive(S.objects[Math.max(0, i - 1)].id); A.objectChanged();
    }
    syncInspector();
  }
  A.editText = () => openTextEdit(false);
  A.addText = (x?: number, y?: number) => {
    snapshot();
    const o = makeObject('text', undefined, x != null && y != null ? { tX: Math.round(x), tY: Math.round(y) } : {});
    addObject(o); touch(); A.objectChanged();
    if (S.tool !== 'text') setTool('text');
    void regenText(o, () => { emit(); placeTextEdit(); });
    setTimeout(() => openTextEdit(true), 0);
  };
  A.convertText = () => {
    if (S.obj.kind !== 'text') return;
    closeTextEdit(); snapshot();
    S.obj.kind = '2d'; for (const p of S.points) delete p.t;
    inval(BUILD); touch(); A.objectChanged(); toast('Converted to a 2D mesh. Every point is yours to edit now.');
  };

  function deleteSel() { if (!S.sel.size || is3D()) return; snapshot(); const n = S.sel.size; S.points = S.points.filter((p) => !S.sel.has(p.id)); S.sel.clear(); inval(BUILD); emit(); toast(`Deleted ${n} point${n > 1 ? 's' : ''}`); }

  const onKey = (e: KeyboardEvent) => {
    const tgt = e.target as HTMLElement, k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (document.querySelector('.scrim, .menu, .cpick')) return;
    const typing = tgt.matches('input:not([type=checkbox]):not([type=range]):not([type=color]),select,textarea');
    if (typing && !(mod && ['s', 'o', 'n', 'e'].includes(k))) return;
    if (e.code === 'Space') { S.spaceDown = true; if (!S.drag) cv.style.cursor = 'grab'; e.preventDefault(); return; }
    if (mod) {
      if (k === 'z') { e.preventDefault(); doUndo(e.shiftKey); }
      else if (k === 'y') { e.preventDefault(); doUndo(true); }
      else if (k === 'a' && S.mode === 'design' && !is3D()) { e.preventDefault(); setTool('select'); S.points.forEach((p) => S.sel.add(p.id)); emit(); inval(PAINT, false); }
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
      else if (k === 'd') setTool('path');
      else if (k === 'h') setTool('pan');
      return;
    }
    if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteSel(); return; }
    if (k === 'escape') { S.sel.clear(); emit(); inval(PAINT, false); return; }
    const map: Record<string, string> = is3D() ? { b: 'brush', e: 'erase', p: 'push', m: 'mark', c: 'ball', o: 'orbit', a: 'add', t: 'text', h: 'pan' } : { b: 'brush', e: 'erase', p: 'push', m: 'mark', c: 'ball', v: 'select', a: 'add', t: 'text', h: 'pan' };
    if (map[k]) { setTool(map[k]); return; }
    if (k === '[' || k === ']') {
      const f = k === '[' ? 0.85 : 1.18;
      if (S.tool === 'erase') P.eraseSize = clamp(Math.round(P.eraseSize * f), 10, 600);
      else if (S.tool === 'push') P.pushSize = clamp(Math.round(P.pushSize * f), 20, 800);
      else if (S.tool === 'mark' || S.tool === 'ball') P.markSize = clamp(Math.round(P.markSize * f), 4, 600);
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
    const isEmpty = S.points.length === 0, anim = S.mode === 'animate', svgL = S.obj.kind === 'svg';
    empty.hidden = emptyClosed || !isEmpty || !!S.drag || anim || (svgL && !!S.obj.svg);
    emptyText.innerHTML = svgL
      ? '<h3>Add an SVG</h3><p><b>Import SVG…</b> in SVG layer on the right, or drop an .svg file on the window. It shows as it is, on top of the meshes below it in Objects.</p>'
      : S.obj.kind === 'img'
      ? (S.obj.image ? '<h3>No points yet</h3><p>No part of the picture passes the threshold. Move <b>Threshold</b> in Image on the right, or switch between Brightest and Darkest areas.</p>' : '<h3>Start from a picture</h3><p><b>Import image…</b> in Image on the right, or drop a picture on the window. Points spread over its brightest or darkest areas and you can move, add or erase them after.</p>')
      : is3D()
      ? '<h3>Paint points onto the shape</h3><p>Drag over the model with the brush and the mesh wraps around it. Turn it with <b>Ctrl</b>+right-drag or the <b>Orbit</b> tool (O), or <b>Fill surface</b> in 3D shape on the right to cover it all.</p>'
      : '<h3>Paint points to grow a mesh</h3><p>Drag on the canvas with the brush. Points connect to their neighbours as you paint. Pick a colour in Colours on the right before painting each area.</p>';
    exBtn.textContent = svgL ? 'Import SVG…' : S.obj.kind === 'img' ? 'Import image…' : 'Try an example';
    exBtn.hidden = S.obj.kind === 'img' && !!S.obj.image;
    stats.hidden = isEmpty || anim || svgL;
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
  let raf = 0, alive = true, pointersDown = 0;
  const onPDown = () => { pointersDown++; }, onPUp = () => { pointersDown = 0; };
  window.addEventListener('pointerdown', onPDown, true); window.addEventListener('pointerup', onPUp, true); window.addEventListener('pointercancel', onPUp, true);
  let lastT = performance.now();
  function frame() {
    if (!alive) return;
    const now = performance.now(), dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
    // settings changes become undo steps once they settle (not while a slider or colour is still being dragged)
    if (!exporting) noteSettings(false, pointersDown > 0 || !!S.drag);
    if (S.mode === 'animate' && AN.playing && !exporting) { AN.t = (AN.t + dt) % Math.max(0.5, P.aLoop); invalAll(LOOK); }
    if (S.mode === 'animate' && (S.dirty || AN.playing)) syncPlaybar();
    if (S.dirty || S.objects.some((o) => o !== S.obj && o.dirty)) {
      const ran = computeAll();
      if (ran > PAINT) updateStats();
      paintViewport(ctx);
      placeTextEdit();
      zv.textContent = Math.round(S.cam.s * 100) + '%';
    }
    raf = requestAnimationFrame(frame);
  }

  /* ---------- Design / Animate ---------- */
  let exporting = false;
  function updateAnimPanel() {
    const n = S.points.filter((p) => p.pin).length, el = document.getElementById('pinNote'); if (!el) return;
    const starts = P.aMode === 'signal' || P.aMode === 'build', pl = `<b>${n}</b> pinned point${n > 1 ? 's' : ''}`;
    el.innerHTML = starts
      ? (n ? `${pl} are the start points.` : 'Pin points with the <b>Pin</b> tool to choose where it starts. Otherwise it starts from spread-out points.')
      : (n ? `${pl}. Movement fades in with distance from them.` : 'No pins yet: everything moves. Click points with the <b>Pin</b> tool to hold them still.');
  }
  A.refreshAnim = () => { updateAnimPanel(); syncInspector(); };
  function setMode(m: 'design' | 'animate') {
    if (m === S.mode) return;
    if (m === 'animate') {
      if (!S.objects.some((o) => (o === S.obj ? S.points : o.points).length)) { toast('Paint a mesh first, then switch to Animate.'); return; }
      AN.on = false;
      for (const o of S.objects) withObject(o, () => { if (S.dirty) compute(); S.dirty = LOOK; compute(); if (S.G.pts.length) freeze(); else S.AD = {}; });
      AN.on = true; AN.playing = true; AN.t = 0;
      S.sel.clear(); S.mode = 'animate';
      buildToolbar(); setTool('pan');
    } else {
      for (const o of S.objects) withObject(o, () => thaw());
      AN.on = false; S.mode = 'design'; buildToolbar(); setTool('brush');
    }
    invalAll(LOOK);
    setPlayIcon(); buildInspector(props); updateAnimPanel(); updateChrome(); inval(LOOK, false);
  }
  A.setMode = setMode;
  A.clearPins = () => { if (!S.points.some((p) => p.pin)) return; snapshot(); S.points.forEach((p) => (p.pin = 0)); inval(LOOK); touch(); updateAnimPanel(); };
  A.pinOuter = () => {
    const pts = S.G?.pts; if (!pts || pts.length < 3) return;
    snapshot();
    const del = new Delaunay(Float64Array.from({ length: pts.length * 2 }, (_, k) => (k & 1 ? S.AD.restY[k >> 1] : S.AD.restX[k >> 1])));
    for (const i of del.hull) pts[i].pin = 1;
    inval(LOOK); touch(); updateAnimPanel(); toast(`Pinned ${del.hull.length} points on the outline`);
  };
  async function runExport(kind: 'video' | 'mp4' | 'frames') {
    if (exporting) return;
    if (kind === 'video' && !canRecordVideo()) { toast('This browser can’t record video. Export PNG frames instead.', true); return; }
    if (kind === 'mp4' && !canEncodeMP4()) { toast('This browser can’t encode MP4. Export WebM or PNG frames instead.', true); return; }
    exporting = true; const wasPlaying = AN.playing; AN.playing = false; setPlayIcon();
    let cancel = false;
    const bar = h('i'), label = h('span', {}, kind === 'video' ? 'Recording video…' : kind === 'mp4' ? 'Encoding MP4…' : 'Rendering frames…');
    busy.innerHTML = ''; busy.append(label, h('div', { class: 'pbar' }, bar), h('button', { class: 'btn', type: 'button', onclick: () => { cancel = true; } }, 'Cancel'));
    busy.hidden = false;
    const progress = (f: number) => { bar.style.width = Math.round(f * 100) + '%'; };
    try {
      const scale = P.exportScale, name = `${fileBase()}-loop-${P.aLoop}s-${P.aFps}fps`;
      const blob = kind === 'video' ? await exportWebM(scale, progress, () => cancel) : kind === 'mp4' ? await exportMP4(scale, progress, () => cancel) : await exportPNGZip(scale, fileBase(), progress, () => cancel);
      busy.hidden = true;
      if (typeof blob === 'string') toast(blob, true);
      else if (blob) {
        const [ext, filter] = kind === 'video' ? ['.webm', { name: 'WebM video', extensions: ['webm'] }] : kind === 'mp4' ? ['.mp4', { name: 'MP4 video', extensions: ['mp4'] }] : ['-png.zip', { name: 'Zip of PNG frames', extensions: ['zip'] }];
        const p = await saveAs(name + ext, [filter as { name: string; extensions: string[] }], blob);
        if (p) toast((isDesktop() ? 'Exported ' : 'Downloaded ') + p.split(/[\\/]/).pop());
      } else toast('Export cancelled');
    } catch (err) { busy.hidden = true; toast('Export failed: ' + (err as Error).message, true); }
    exporting = false; AN.playing = wasPlaying; setPlayIcon(); inval(LOOK, false);
  }
  A.exportVideo = () => runExport('video');
  A.exportMP4 = () => runExport('mp4');
  A.exportFrames = () => runExport('frames');

  /* ---------- actions ---------- */
  A.clearPoints = () => { if (!S.points.length) return; snapshot(); S.points = []; S.sel.clear(); inval(BUILD); emit(); };
  A.syncInspector = syncInspector;
  A.example = () => {
    if (S.obj.kind === 'svg') { A.importSvg(); return; }
    if (S.obj.kind === 'img') { A.importImage(); return; }
    if (is3D()) {
      // two colours wrapped round the shape
      snapshot();
      while (S.groups.length < 2) addGroup();
      const m = objModel(), V = makeView(P), keep = P.bSpacing;
      P.bSpacing = Math.round(P.oSize / 16);
      fillSurface(m, V, S.groups[0].id);
      for (const p of S.points) if ((p.y || 0) > 0.18) p.g = S.groups[1].id;
      P.bSpacing = keep;
      applyPreset(1);
      syncInspector(); inval(BUILD); emit(); renderHint();
      toast('Example painted. Turn it with Orbit (O).');
      return;
    }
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
    for (const o of S.objects) withObject(o, () => {
      if (o.kind === '3d') { P.oX *= sx; P.oY *= sy; P.oSize *= Math.min(sx, sy); }
      else { S.points.forEach((p) => { p.x *= sx; p.y *= sy; }); if (o.kind === 'img') { P.iX *= sx; P.iY *= sy; P.iSize *= Math.min(sx, sy); } }
      if (o.kind === 'text') { P.tX *= sx; P.tY *= sy; P.tSize *= Math.min(sx, sy); P.tSpacing *= Math.min(sx, sy); P.tEdge *= Math.min(sx, sy); o.tAt = [P.tX, P.tY]; }
      S.dirty = BUILD;
    });
    P.W = w; P.H = hh; syncInspector(); invalAll(BUILD); fit(); updateChrome();
    for (const o of S.objects) if (o.kind === 'text') void regenText(o, () => emit());
  };
  A.fillSurface = () => {
    if (!is3D()) return;
    snapshot();
    const n = fillSurface(objModel(), makeView(P), S.activeGroup);
    if (!n) { S.undo.pop(); toast('The surface is already full at this spacing.'); return; }
    inval(BUILD); emit(); toast(`Added ${n} points. Brush spacing sets how close they are.`);
  };
  /** The active object changed (picked in Objects, added, deleted, undo…). */
  A.objectChanged = () => {
    const tools = (S.mode === 'animate' ? ANIM_TOOLS : is3D() ? TOOLS3 : TOOLS).map((x) => x[0]);
    buildToolbar(); setTool(tools.includes(S.tool) ? S.tool : 'brush');
    buildInspector(props); updateAnimPanel(); updateChrome(); invalAll(PAINT);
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
  invalAll(BUILD);
  buildInspector(props);
  setTool('brush');
  S.dirty = Math.max(S.dirty, BUILD);
  updateChrome();
  raf = requestAnimationFrame(frame);

  return () => { closeTextEdit(); if (AN.on) { for (const o of S.objects) withObject(o, () => thaw()); AN.on = false; } S.mode = 'design'; alive = false; offChange(); cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('pointerdown', onPDown, true); window.removeEventListener('pointerup', onPUp, true); window.removeEventListener('pointercancel', onPUp, true); };
}

// Document and editor state shared by every module.
// `S.P` is never replaced (only mutated) so modules may keep a reference to it.
//
// A document holds Cellmesh objects (2D or 3D), drawn bottom to top like layers. Each object has its own
// points, colour groups and look settings. The object being worked on is "loaded" into the live fields
// (S.P's per-object keys, S.points, S.groups, S.G, S.L…), so the mesh/look/render code only ever sees one
// object. withObject() loads another object temporarily to compute or draw it.

import type { ImgSrc } from './core/imagemask';
import type { SvgSrc } from './core/svglayer';

export const PAINT = 1, LOOK = 2, BUILD = 3;

/** A painted point: position, colour group, and a random seed `r` used for size variation. */
export interface Pt { x: number; y: number; id: number; g: number; r: number; m?: number; pin?: number;
  /** 1 for points given a ball with the ball brush (circles placed on painted points only) */
  b?: number;
  /** 3D objects: position on the model (model space, unit size) and the surface normal there */
  z?: number; nx?: number; ny?: number; nz?: number;
  /** Text objects: 1 for points generated from the text (replaced when the text changes) */
  t?: number }
export interface Group { id: number; name: string; color: string; visible: boolean }

export const GROUP_COLORS = ['#1f45e6', '#e83c9e', '#0f7a33', '#ef4a5c', '#8a6414', '#ff5a1f', '#00a3c4', '#7b3fe4', '#1e1e1e', '#ffffff'];

export const DEFAULTS = {
  W: 1920, H: 1080,
  bg: '#ffffff', transparent: false,
  // working outside the canvas (editor only, never exported)
  cvOut: false, cvShow: true, cvAlpha: 0.4,
  // brush
  bMode: 'scatter', bSize: 90, bSpacing: 34, bVar: 0.35, bPressure: true, eraseSize: 60, eraseStrength: 1,
  pushSize: 160, pushStrength: 0.6, markSize: 80,
  // mesh
  reach: 1.9, maxEdge: 0, sliver: 14, crossGroups: true, loose: true, bridges: false, bridgeReach: 6,
  quadAmt: 0.6, pentAmt: 0.2, mergeChaos: 0.2, seed: 7, relax: 0,
  // circles
  cOn: true, cPlace: 'all', cSizeMode: 'fit', cSize: 10, cFit: 0.75, cVar: 0.35, cGap: 4, cMaxR: 0, cGrowVar: 0.3, cColorMode: 'group', cColor: '#1e1e1e', cAlpha: 0.9, cBlend: 'source-over', cRing: 0, cOrder: 'below',
  // lines
  lOn: true, lColorMode: 'solid', lColor: '#1e1e1e', lWidth: 1.25, lAlpha: 1, lBridgeDash: true,
  // faces
  fFill: 'none', fColor: '#e8ebf0', fAlpha: 0.9, round: 0, roundMax: 60, inset: 0,
  // markers (shapes with vertex numbers on top)
  mkOn: false, mkPlace: 'painted', mkDensity: 0.08, mkShape: 'square', mkSize: 34, mkRot: 10,
  mkFill: true, mkFillColor: '#a9d8ff', mkStroke: 0, mkStrokeColor: '#1e1e1e',
  mkNum: true, mkNumColor: '#1e1e1e', mkNumSize: 0.5, mkWeight: 400, mkRotateNum: true,
  // 3D objects: shape, placement on the canvas, viewport model and culling
  shape: 'sphere', oX: 960, oY: 540, oSize: 700, oRx: 22, oRy: 28, oRz: 0, oPersp: 0.35,
  m3Show: true, m3Alpha: 1, cullAlpha: 0.12,
  // image objects: placement, the black-and-white mask, and how points are spread over it
  iX: 960, iY: 540, iSize: 1920, iShow: true, iAlpha: 0.5, iExport: false, iMaskShow: 'tint',
  iMode: 'bright', iThresh: 0.6, iSoft: 1, iSpacing: 18, iVar: 0.4, iEdge: true, iSeed: 1, iAuto: true,
  // animation (seamless loop)
  aMode: 'signal', aLoop: 6, aCycles: 1, aSeed: 1, aFps: 30, aMbps: 20,
  aHi: '#ff4d2e', aDim: 0.55, aGlow: 0.8, aBump: 0.6,                  // highlight look (signal, flow)
  aSources: 2, aWidth: 0.22, aSpread: 1,                               // signal
  aHold: 0.3, aEdgeDur: 0.15, aArrive: 'grow', aTug: 0.6, aBounce: 0.5, aSnapHz: 2.2, aCurve: [0.6, 0, 0.4, 1] as number[], // build
  aDensity: 0.4, aTail: 6,                                             // edge flow
  aBeats: 4, aShare: 0.5, aSnap: 0.35, aOvershoot: true,               // step
  aPath: [] as number[][], aAngle: 0, aBallR: 120, aBalls: 1, aTravel: 0.45, aBack: 0.3, aBreak: 1.6, aCollide: true, aGap: 2, // push
  aBallShow: 'none', aBallColor: '#1e1e1e', aBallAlpha: 1, aBallLine: 4, aBallSvg: '', aBallSvgName: '', aBallIconColor: '#ffffff', aBallIconSize: 0.6, // push: the ball's look
  aSpin: 'off', aSpinAxis: 'turn', aSpinTurns: 1, aSpinDir: 'r', aSpinEase: false, aSwing: 30, // rotation (3D shapes)
  aAmp: 14, aScale: 420, aBreath: 0.03, aJitter: 0.3, aStiff: 0, aReach: 400, aPulse: 0.08, // drift (+ step distance, stiffness, pin falloff)
  // gradient used by the gradient colour modes
  grad: [{ p: 0, c: '#1f45e6' }, { p: 0.5, c: '#e83c9e' }, { p: 1, c: '#ff5a1f' }],
  steps: 0, gradSrc: 'x',
  // text objects: the text, its type settings, where it sits, and how points fill the letters
  txt: 'Type', tFont: 'Inter Variable', tWeight: 800, tItalic: false, tSize: 360, tLead: 1, tTrack: 0, tAlign: 'center',
  tX: 960, tY: 540, tFill: 'both', tSpacing: 26, tEdge: 16, tInset: 0, tVar: 0.3, tSeed: 1, tClip: true, tGroup: 1,
  // SVG layers: where the imported SVG sits (centre, width) and its opacity
  vX: 960, vY: 540, vW: 1920, vAlpha: 1,
  // overlays / misc
  showHandles: false, exportScale: 2,
};
export type Settings = typeof DEFAULTS;

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
export const newGroups = (): Group[] => [{ id: 1, name: 'Blue', color: GROUP_COLORS[0], visible: true }];

/** Settings shared by the whole document; every other key in DEFAULTS belongs to each object. */
export const DOC_KEYS = ['W', 'H', 'bg', 'transparent', 'cvOut', 'cvShow', 'cvAlpha', 'bMode', 'bSize', 'bSpacing', 'bVar', 'bPressure', 'eraseSize', 'eraseStrength', 'pushSize', 'pushStrength', 'markSize', 'aLoop', 'aFps', 'aMbps', 'exportScale', 'showHandles'];
export const OBJ_KEYS = Object.keys(DEFAULTS).filter((k) => !DOC_KEYS.includes(k));

/** 2D mesh, 3D shape, text, a 2D mesh grown from an image's bright or dark areas, or an imported SVG shown as it is. */
export type Kind = '2d' | '3d' | 'text' | 'img' | 'svg';
export interface Obj {
  id: number; name: string; kind: Kind; visible: boolean;
  look: Record<string, any>;           // this object's per-object settings (live in S.P while loaded)
  points: Pt[]; groups: Group[]; activeGroup: number; markShape: any;
  custom: { name: string; v: number[]; f: number[] } | null; // imported OBJ model (3D)
  image: ImgSrc | null;                // source picture (image objects)
  svg?: SvgSrc | null;                 // the imported SVG (SVG layers)
  // caches, rebuilt as needed
  G: any; L: any; dirty: number; stats: any; AD: any; model: any;
  /** Text objects: the position the generated points were made at (moving the text shifts them by the difference) */
  tAt?: number[];
  /** Text objects: the text settings the current points were made from (what undo restores with them) */
  tDone?: Record<string, any>;
}
const newStats = () => ({ points: 0, faces: 0, counts: [0, 0, 0], edges: 0, islands: 0, ms: 0 });

export const S = {
  P: clone(DEFAULTS) as Settings,
  objects: [] as Obj[],
  obj: null as unknown as Obj,         // the object loaded into the live fields
  activeId: 0,                          // the object the user is working on
  nextObjId: 1,
  points: [] as Pt[],
  groups: newGroups(),
  activeGroup: 1,
  nextId: 1,
  sel: new Set<number>(),
  undo: [] as any[],
  redo: [] as any[],
  dirty: BUILD,
  G: null as any, // graph + index mapping
  L: null as any, // look: colours and paths
  AD: {} as any,  // animation data of the loaded object
  markShape: null as any, // custom SVG marker shape
  stats: newStats(),
  // document
  name: 'Untitled',
  filePath: null as string | null,
  modified: false,
  // viewport / interaction
  cam: { s: 1, x: 0, y: 0 },
  view: { w: 0, h: 0, dpr: 1 },
  tool: 'brush',
  viewportDraw: false, // true while drawing the editor viewport (the 3D model only shows there)
  mode: 'design' as 'design' | 'animate',
  hover: null as number[] | null,
  drag: null as any,
  spaceDown: false,
};

const listeners = new Set<() => void>();
/** UI subscribers (stats, title, empty-state) are notified on document changes. */
export const onChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const emit = () => listeners.forEach((f) => f());

export function inval(level: number, edit = true) {
  if (level > S.dirty) S.dirty = level;
  if (edit && level > PAINT && !S.modified) { S.modified = true; emit(); }
}
/** Mark the document as changed (for the unsaved indicator). */
export function touch() { if (!S.modified) { S.modified = true; emit(); } }

/* ---------- objects ---------- */
/** Copy the live fields back into object o (o must be the loaded object). */
function store(o: Obj) {
  const P: any = S.P;
  for (const k of OBJ_KEYS) o.look[k] = P[k];
  o.points = S.points; o.groups = S.groups; o.activeGroup = S.activeGroup; o.markShape = S.markShape;
  o.G = S.G; o.L = S.L; o.dirty = S.dirty; o.stats = S.stats; o.AD = S.AD;
}
/** Make o the loaded object. */
function load(o: Obj) {
  const P: any = S.P;
  for (const k of OBJ_KEYS) if (k in o.look) P[k] = o.look[k];
  S.points = o.points; S.groups = o.groups; S.activeGroup = o.activeGroup; S.markShape = o.markShape;
  S.G = o.G; S.L = o.L; S.dirty = o.dirty; S.stats = o.stats; S.AD = o.AD;
  S.obj = o;
}
/** Run fn with o loaded, then put the previously loaded object back. */
export function withObject<T>(o: Obj, fn: () => T): T {
  if (o === S.obj) return fn();
  const prev = S.obj;
  store(prev); load(o);
  try { return fn(); } finally { store(o); load(prev); }
}
/** Save the loaded object's live state into its record (before serialising, snapshotting…). */
export const syncObj = () => { if (S.obj) store(S.obj); };
export const activeObj = () => S.objects.find((o) => o.id === S.activeId) || S.objects[0];
export const is3D = () => S.obj?.kind === '3d';

/** Switch which object the user is working on. */
export function setActive(id: number) {
  const o = S.objects.find((x) => x.id === id); if (!o) return;
  if (S.obj && S.objects.includes(S.obj)) store(S.obj);
  S.activeId = id; load(o); S.sel.clear();
  if (!o.G) S.dirty = Math.max(S.dirty, BUILD);
  emit();
}
const OBJ_NAMES: Record<Kind, string> = { '2d': 'Mesh', '3d': 'Shape', text: 'Text', img: 'Image', svg: 'SVG' };
/** A new object with default look settings. Not added to the document. */
export function makeObject(kind: Kind, name?: string, look: Record<string, any> = {}): Obj {
  const d: any = clone(DEFAULTS), P = S.P, lk: Record<string, any> = {};
  for (const k of OBJ_KEYS) lk[k] = d[k];
  // 3D shapes start as a wireframe with small joints, which reads best wrapped round a form
  if (kind === '3d') Object.assign(lk, { oX: P.W / 2, oY: P.H / 2, oSize: Math.round(Math.min(P.W, P.H) * 0.62), cSizeMode: 'fixed', cSize: 3.5, cColorMode: 'solid', cOrder: 'above', lWidth: 1.2 });
  // image meshes start as fine lines with small dots, the poster look over the picture
  if (kind === 'img') Object.assign(lk, { iX: P.W / 2, iY: P.H / 2, iSize: P.W, cSizeMode: 'fixed', cSize: 2.5, cVar: 0, cColorMode: 'solid', cOrder: 'above', lWidth: 1 });
  // text starts in the middle of the canvas, sized to it, with spacing to suit the size
  if (kind === 'text') Object.assign(lk, { tX: P.W / 2, tY: P.H / 2, tSize: Math.round(Math.min(P.W, P.H) / 3), tSpacing: Math.max(4, Math.round(Math.min(P.W, P.H) / 66)), tEdge: Math.max(3, Math.round(Math.min(P.W, P.H) / 90)), cSizeMode: 'fixed', cSize: 3, cColorMode: 'solid', cOrder: 'above' });
  if (kind === 'svg') Object.assign(lk, { vX: P.W / 2, vY: P.H / 2, vW: P.W });
  Object.assign(lk, look);
  const id = S.nextObjId++;
  const n = S.objects.filter((o) => o.kind === kind).length + 1;
  return { id, name: name || `${OBJ_NAMES[kind]} ${n}`, kind, visible: true, look: lk, points: [], groups: newGroups(), activeGroup: 1, markShape: null, custom: null, image: null, svg: null, G: null, L: null, dirty: BUILD, stats: newStats(), AD: {}, model: null, tAt: kind === 'text' ? [lk.tX, lk.tY] : undefined };
}
/** Add an object above the active one and make it active. */
export function addObject(o: Obj) {
  syncObj();
  const i = S.objects.findIndex((x) => x.id === S.activeId);
  S.objects.splice(i < 0 ? S.objects.length : i + 1, 0, o);
  setActive(o.id);
}

/* ---------- undo: points, colour groups, settings, text and the object list ---------- */
export const TEXT_KEYS = Object.keys(DEFAULTS).filter((k) => k === 'txt' || (/^t[A-Z]/.test(k) && k !== 'tClip'));
/** Document settings that are tools or view preferences rather than part of the artwork: undo leaves them alone. */
const NO_UNDO = new Set(['bMode', 'bSize', 'bSpacing', 'bVar', 'bPressure', 'eraseSize', 'eraseStrength', 'pushSize', 'pushStrength', 'markSize', 'showHandles', 'cvShow', 'cvAlpha']);
const UNDO_DOC = () => DOC_KEYS.filter((k) => !NO_UNDO.has(k));
/** Everything about the document that isn't points: settings, each object's look, name, visibility, colours and sources. */
function settingsState() {
  const P: any = S.P, doc: Record<string, any> = {};
  for (const k of UNDO_DOC()) doc[k] = clone(P[k]);
  const objs: Record<number, any> = {};
  for (const o of S.objects) objs[o.id] = { look: clone(o.look), name: o.name, visible: o.visible, groups: o.groups.map((g) => ({ ...g })), ag: o.activeGroup, markShape: o.markShape, custom: o.custom, image: o.image, svg: o.svg, tAt: o.tAt && o.tAt.slice() };
  return { doc, objs };
}
/** A cheap fingerprint of settingsState(): sources (pictures, models, SVGs) are compared by identity. */
const refs = new WeakMap<object, number>(); let refN = 0;
const refId = (v: any) => (v && typeof v === 'object' ? refs.get(v) ?? (refs.set(v, ++refN), refN) : v ?? 0);
function settingsKey() {
  const P: any = S.P, o2 = S.objects.map((o) => [o.id, o.name, o.visible, o.activeGroup, refId(o.markShape), refId(o.custom), refId(o.image), refId(o.svg), o.look, o.groups]);
  return JSON.stringify([UNDO_DOC().map((k) => P[k]), o2]);
}
function applySettings(st: { doc: Record<string, any>; objs: Record<number, any> }) {
  Object.assign(S.P, clone(st.doc));
  for (const o of S.objects) {
    const e = st.objs[o.id]; if (!e) continue;
    Object.assign(o, { look: clone(e.look), name: e.name, visible: e.visible, groups: e.groups.map((g: Group) => ({ ...g })), activeGroup: e.ag, markShape: e.markShape, custom: e.custom, image: e.image, svg: e.svg, tAt: e.tAt && e.tAt.slice(), model: null });
  }
}
const snap = () => {
  syncObj();
  return { active: S.activeId, settings: settingsState(), list: S.objects.map((o) => ({ o, points: o.points.map((p) => ({ ...p })), groups: o.groups.map((g) => ({ ...g })), ag: o.activeGroup, kind: o.kind,
    text: o.kind === 'text' ? { ...(o.tDone || Object.fromEntries(TEXT_KEYS.map((k) => [k, o.look[k]]))) } : null })) };
};
/**
 * Settings changes (sliders, colours, checkboxes, renaming, hiding…) don't call snapshot(); instead the settings
 * last written to history are kept here, and noteSettings() turns any difference into an undo step once the
 * change has settled, so one slider drag or one burst of typing is one step.
 */
const H = { base: null as ReturnType<typeof settingsState> | null, baseKey: '', seenKey: '', seenAt: 0 };
/** Forget pending settings changes: what is there now counts as already in history. */
export function settingsSaved() { syncObj(); H.base = settingsState(); H.baseKey = H.seenKey = settingsKey(); }
/** Write a settled settings change to history. `now` skips the wait (before another step or an undo). */
export function noteSettings(now = false, busy = false) {
  if (!S.objects.length) return;
  syncObj();
  const key = settingsKey(), t = performance.now();
  if (!H.base) { settingsSaved(); return; }
  if (key !== H.seenKey) { H.seenKey = key; H.seenAt = t; }
  if (key === H.baseKey) return;
  if (!now && (busy || t - H.seenAt < 400)) return;
  const s = snap(); s.settings = H.base!;
  // the object list itself only changes through snapshot(), so take each object's settings from before the change
  for (const o of S.objects) if (!s.settings.objs[o.id]) s.settings.objs[o.id] = settingsState().objs[o.id];
  S.undo.push(s); if (S.undo.length > 150) S.undo.shift(); S.redo.length = 0;
  H.base = settingsState(); H.baseKey = H.seenKey = key;
}
export function snapshot() { noteSettings(true); S.undo.push(snap()); if (S.undo.length > 150) S.undo.shift(); S.redo.length = 0; H.base = null; }
export function restore(from: any[], to: any[]) {
  noteSettings(true);
  if (!from.length) return;
  to.push(snap());
  const s = from.pop();
  S.objects = s.list.map((e: any) => { e.o.points = e.points; e.o.groups = e.groups; e.o.activeGroup = e.ag; e.o.dirty = BUILD; e.o.kind = e.kind; return e.o; });
  if (s.settings) applySettings(s.settings);
  for (const e of s.list) if (e.text) { Object.assign(e.o.look, e.text); e.o.tAt = [e.text.tX, e.text.tY]; e.o.tDone = { ...e.text }; }
  const o = S.objects.find((x) => x.id === s.active) || S.objects[0];
  S.activeId = o.id; load(o);
  for (const id of [...S.sel]) if (!S.points.some((p) => p.id === id)) S.sel.delete(id);
  settingsSaved();
  inval(BUILD); emit();
}
export const undo = () => restore(S.undo, S.redo);
export const redo = () => restore(S.redo, S.undo);

export const groupById = (id: number) => S.groups.find((g) => g.id === id);
export function addGroup() {
  const id = Math.max(0, ...S.groups.map((g) => g.id)) + 1;
  const used = new Set(S.groups.map((g) => g.color));
  const color = GROUP_COLORS.find((c) => !used.has(c)) || GROUP_COLORS[id % GROUP_COLORS.length];
  const names: Record<string, string> = { '#1f45e6': 'Blue', '#e83c9e': 'Pink', '#0f7a33': 'Green', '#ef4a5c': 'Red', '#8a6414': 'Brown', '#ff5a1f': 'Orange', '#00a3c4': 'Cyan', '#7b3fe4': 'Violet', '#1e1e1e': 'Black', '#ffffff': 'White' };
  S.groups.push({ id, name: names[color] || `Group ${id}`, color, visible: true });
  S.activeGroup = id;
  return id;
}

/** Reset everything for a new canvas, with one empty 2D object. */
export function resetDocument(over: Partial<Settings> & { name?: string }) {
  const { name, ...rest } = over as any;
  Object.assign(S.P, clone(DEFAULTS), rest);
  S.sel.clear(); S.undo.length = 0; S.redo.length = 0; S.nextId = 1; S.nextObjId = 1; H.base = null;
  S.objects = []; S.obj = null as any;
  const o = makeObject('2d'); S.objects.push(o); S.activeId = o.id; load(o);
  S.name = name || 'Untitled'; S.filePath = null; S.modified = false;
  S.dirty = BUILD;
}
// start with a valid document so modules can rely on S.obj
resetDocument({});

// Document and editor state shared by every module.
// `S.P` is never replaced (only mutated) so modules may keep a reference to it.

export const PAINT = 1, LOOK = 2, KEEP = 3, BUILD = 4;

export interface Pt { x: number; y: number; id: number; fixed?: boolean }
export interface Pin { x: number; y: number; r: number }

export const DEFAULTS = {
  W: 1920, H: 1080,
  gen: 'uniform', count: 400, seed: 7,
  order: 0.35, chaos: 0,
  mode: 'cells',
  enforce: true, maxSides: 5, splitBias: 0.3, simplify: 0.25,
  quadAmt: 1, pentAmt: 0.45, noise: 0.15, frame: true,
  smooth: 0.15,
  // shape
  mKind: 'none', mSize: 0.82, mCorners: 6, mHole: 0.5, mWobble: 0.35, mText: 'MESH', mFont: 'Arial Black', mFontCustom: '',
  mInvert: false, mMode: 'clip', mInclude: 0.5, mConform: true, mSpacing: 0.9, mSeedInside: true, mOutline: false, mPoly: [] as number[][],
  // corners
  round: 0, roundMax: 60, inset: 0, gapFill: false, gapColor: '#1e1e1e',
  // tears
  tearR: 0, holes: 0,
  // colour
  fill: 'none', solid: '#e8ebf0', palette: ['#ffcd29', '#14ae5c', '#9747ff', '#f24822'],
  grad: [{ p: 0, c: '#0b2a6f' }, { p: 0.55, c: '#2f6fe0' }, { p: 1, c: '#cfe0ff' }],
  steps: 0, densSrc: 'cells', densR: 2.5, blur: 1, curve: 0, invert: false, angle: 0, rcx: 0.5, rcy: 0.5, spread: 1, noiseSize: 0.35, jitter: 0, fillA: 1,
  bg: '#ffffff', transparent: false,
  // lines
  stroke: '#1e1e1e', strokeW: 1.25, strokeA: 1, outline: 'edges', dots: 0, lineSrc: 'solid', lineShade: 0, lineInvert: false,
  // pixel
  pixel: false, pixelSize: 8, pixelLine: 1,
  // overlays / misc
  showHandles: true, showSites: false, tint: false, poles: false,
  brushR: 60, brushFlow: 4, exportScale: 2,
};
export type Settings = typeof DEFAULTS;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export const S = {
  P: clone(DEFAULTS) as Settings,
  points: [] as Pt[],
  pins: [] as Pin[],
  nextId: 1,
  sel: new Set<number>(),
  undo: [] as any[],
  redo: [] as any[],
  dirty: BUILD,
  // computed
  G: null as any, // geometry: mesh, kept faces, edges
  L: null as any, // look: colours, paths, pixel buffer
  M: { active: false, key: '' } as any, // shape mask
  svgSrc: null as any,
  imgSrc: null as any,
  maskVer: 0,
  stats: { counts: [0, 0, 0, 0], cells: 0, over: 0, ms: 0 },
  // document
  name: 'Untitled',
  filePath: null as string | null,
  modified: false,
  // viewport / interaction
  cam: { s: 1, x: 0, y: 0 },
  view: { w: 0, h: 0, dpr: 1 },
  tool: 'select',
  hover: null as number[] | null,
  drag: null as any,
  penPts: null as number[][] | null,
  spaceDown: false,
};

const listeners = new Set<() => void>();
/** UI subscribers (stats, title, empty-state) are notified after each recompute. */
export const onChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const emit = () => listeners.forEach((f) => f());

export function inval(level: number, edit = true) {
  if (level > S.dirty) S.dirty = level;
  if (edit && level > PAINT && !S.modified) { S.modified = true; emit(); }
}

/** Mark the document as changed (for the unsaved indicator). */
export function touch() { if (!S.modified) { S.modified = true; emit(); } }

const snap = () => ({ points: S.points.map((p) => ({ ...p })), pins: S.pins.map((p) => ({ ...p })) });
export function snapshot() { S.undo.push(snap()); if (S.undo.length > 150) S.undo.shift(); S.redo.length = 0; }
export function restore(from: any[], to: any[]) {
  if (!from.length) return;
  to.push(snap());
  const s = from.pop();
  S.points = s.points; S.pins = s.pins;
  for (const id of [...S.sel]) if (!S.points.some((p) => p.id === id)) S.sel.delete(id);
  inval(BUILD);
}
export const undo = () => restore(S.undo, S.redo);
export const redo = () => restore(S.redo, S.undo);

/** Reset everything for a new canvas. */
export function resetDocument(over: Partial<Settings> & { name?: string }) {
  const { name, ...rest } = over as any;
  Object.assign(S.P, clone(DEFAULTS), rest);
  S.points = []; S.pins = []; S.sel.clear(); S.undo.length = 0; S.redo.length = 0; S.nextId = 1;
  S.svgSrc = null; S.imgSrc = null; S.maskVer++; S.M = { active: false, key: '' };
  S.name = name || 'Untitled'; S.filePath = null; S.modified = false;
  S.dirty = BUILD;
}

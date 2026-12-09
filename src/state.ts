// Document and editor state shared by every module.
// `S.P` is never replaced (only mutated) so modules may keep a reference to it.

export const PAINT = 1, LOOK = 2, BUILD = 3;

/** A painted point: position, colour group, and a random seed `r` used for size variation. */
export interface Pt { x: number; y: number; id: number; g: number; r: number; m?: number; pin?: number }
export interface Group { id: number; name: string; color: string; visible: boolean }

export const GROUP_COLORS = ['#1f45e6', '#e83c9e', '#0f7a33', '#ef4a5c', '#8a6414', '#ff5a1f', '#00a3c4', '#7b3fe4', '#1e1e1e', '#ffffff'];

export const DEFAULTS = {
  W: 1920, H: 1080,
  bg: '#ffffff', transparent: false,
  // brush
  bMode: 'scatter', bSize: 90, bSpacing: 34, bVar: 0.35, bPressure: true, eraseSize: 60, eraseStrength: 1,
  pushSize: 160, pushStrength: 0.6, markSize: 80,
  // mesh
  reach: 1.9, maxEdge: 0, sliver: 14, crossGroups: true, loose: true, bridges: false, bridgeReach: 6,
  quadAmt: 0.6, pentAmt: 0.2, mergeChaos: 0.2, seed: 7, relax: 0,
  // circles
  cOn: true, cSizeMode: 'fit', cSize: 10, cFit: 0.75, cVar: 0.35, cGap: 4, cMaxR: 0, cGrowVar: 0.3, cColorMode: 'group', cColor: '#1e1e1e', cAlpha: 0.9, cBlend: 'source-over', cRing: 0, cOrder: 'below',
  // lines
  lOn: true, lColorMode: 'solid', lColor: '#1e1e1e', lWidth: 1.25, lAlpha: 1, lBridgeDash: true,
  // faces
  fFill: 'none', fColor: '#e8ebf0', fAlpha: 0.9, round: 0, roundMax: 60, inset: 0,
  // markers (shapes with vertex numbers on top)
  mkOn: false, mkPlace: 'painted', mkDensity: 0.08, mkShape: 'square', mkSize: 34, mkRot: 10,
  mkFill: true, mkFillColor: '#a9d8ff', mkStroke: 0, mkStrokeColor: '#1e1e1e',
  mkNum: true, mkNumColor: '#1e1e1e', mkNumSize: 0.5, mkWeight: 400, mkRotateNum: true,
  // animation (idle loop)
  aLoop: 6, aCycles: 1, aAmp: 14, aScale: 420, aBreath: 0.03, aJitter: 0.3, aStiff: 0, aReach: 400, aPulse: 0.08, aSeed: 1, aFps: 30,
  // gradient used by the gradient colour modes
  grad: [{ p: 0, c: '#1f45e6' }, { p: 0.5, c: '#e83c9e' }, { p: 1, c: '#ff5a1f' }],
  steps: 0, gradSrc: 'x',
  // overlays / misc
  showHandles: false, exportScale: 2,
};
export type Settings = typeof DEFAULTS;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
export const newGroups = (): Group[] => [{ id: 1, name: 'Blue', color: GROUP_COLORS[0], visible: true }];

export const S = {
  P: clone(DEFAULTS) as Settings,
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
  markShape: null as any, // custom SVG marker shape
  stats: { points: 0, faces: 0, counts: [0, 0, 0], edges: 0, islands: 0, ms: 0 },
  // document
  name: 'Untitled',
  filePath: null as string | null,
  modified: false,
  // viewport / interaction
  cam: { s: 1, x: 0, y: 0 },
  view: { w: 0, h: 0, dpr: 1 },
  tool: 'brush',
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

const snap = () => ({ points: S.points.map((p) => ({ ...p })), groups: S.groups.map((g) => ({ ...g })), active: S.activeGroup });
export function snapshot() { S.undo.push(snap()); if (S.undo.length > 150) S.undo.shift(); S.redo.length = 0; }
export function restore(from: any[], to: any[]) {
  if (!from.length) return;
  to.push(snap());
  const s = from.pop();
  S.points = s.points; S.groups = s.groups; S.activeGroup = s.active;
  for (const id of [...S.sel]) if (!S.points.some((p) => p.id === id)) S.sel.delete(id);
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

/** Reset everything for a new canvas. */
export function resetDocument(over: Partial<Settings> & { name?: string }) {
  const { name, ...rest } = over as any;
  Object.assign(S.P, clone(DEFAULTS), rest);
  S.points = []; S.groups = newGroups(); S.activeGroup = 1; S.markShape = null; S.sel.clear(); S.undo.length = 0; S.redo.length = 0; S.nextId = 1;
  S.name = name || 'Untitled'; S.filePath = null; S.modified = false;
  S.dirty = BUILD;
}

// .cellmesh project files: document settings and the objects (each with its settings, colour groups and points), as JSON.
// Everything a project needs travels inside the file: pictures of image objects, SVG layers and imported 3D models are embedded,
// and so are font files loaded for text objects and for the vertex numbers (base64), so a project opens the same anywhere.
// Version 2 files (one mesh per document) open as a document with a single 2D object.
import { S, DEFAULTS, BUILD, DOC_KEYS, OBJ_KEYS, inval, settingsSaved, newGroups, makeObject, syncObj, setActive, clone, Obj } from './state';
import { parseSvg, labelFont, useFontFile } from './markers';
import { prepareTextObjects, textFontFile, loadTextFont } from './text';
import { prepareSvg } from './core/svglayer';

export const PROJECT_FILTER = [{ name: 'Cellmesh project', extensions: ['cellmesh'] }];
const VERSION = 3;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

function toBase64(buf: ArrayBuffer) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000) as unknown as number[]);
  return btoa(s);
}
function fromBase64(b64: string) {
  const s = atob(b64), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
}

/** Font files the project uses: text objects' loaded fonts, and the vertex-number font. */
function embeddedFonts() {
  const fonts: { family: string; file: string; data: string }[] = [];
  for (const o of S.objects) {
    if (o.kind !== 'text' || fonts.some((f) => f.family === o.look.tFont)) continue;
    const f = textFontFile(o.look.tFont);
    if (f) fonts.push({ family: o.look.tFont, file: f.file, data: toBase64(f.buf) });
  }
  const label = labelFont.loaded && labelFont.buf ? { file: labelFont.file, data: toBase64(labelFont.buf) } : null;
  return { fonts, label };
}

/** Register the fonts carried by a project. Returns how saved family names map to the ones in use now. */
async function restoreFonts(data: any) {
  const map: Record<string, string> = {};
  for (const f of Array.isArray(data.fonts) ? data.fonts : []) {
    try { map[f.family] = await loadTextFont(fromBase64(f.data), f.file || f.family); } catch { /* broken font: text falls back to Inter */ }
  }
  if (data.labelFont?.data) { try { await useFontFile(fromBase64(data.labelFont.data), data.labelFont.file || 'Label font'); } catch { /* keep the current label font */ } }
  return map;
}

export function serialize() {
  syncObj();
  const doc: Record<string, any> = {}; for (const k of DOC_KEYS) doc[k] = (S.P as any)[k];
  const { fonts, label } = embeddedFonts();
  return JSON.stringify({
    app: 'cellmesh', version: VERSION, name: S.name, settings: doc, active: S.objects.findIndex((o) => o.id === S.activeId),
    fonts, labelFont: label,
    objects: S.objects.map((o) => ({
      name: o.name, kind: o.kind, visible: o.visible, settings: o.look,
      groups: o.groups, activeGroup: o.activeGroup,
      // 2D: [x, y, group, size seed, marked (1 marker, 2 ball, 3 both), pinned]; 3D adds [z, nx, ny, nz] on the model; text adds [made from the text]
      points: o.points.map((p) => o.kind === '3d'
        ? [r5(p.x), r5(p.y), p.g, Math.round(p.r * 1000) / 1000, (p.m ? 1 : 0) | (p.b ? 2 : 0), p.pin ? 1 : 0, r5(p.z || 0), r5(p.nx || 0), r5(p.ny || 0), r5(p.nz || 0)]
        : o.kind === 'text'
          ? [r2(p.x), r2(p.y), p.g, Math.round(p.r * 1000) / 1000, (p.m ? 1 : 0) | (p.b ? 2 : 0), p.pin ? 1 : 0, p.t ? 1 : 0]
          : [r2(p.x), r2(p.y), p.g, Math.round(p.r * 1000) / 1000, (p.m ? 1 : 0) | (p.b ? 2 : 0), p.pin ? 1 : 0]),
      markShape: o.markShape ? { name: o.markShape.name, text: o.markShape.txt } : null,
      custom: o.custom,
      image: o.image,
      ...(o.kind === 'svg' ? { svg: o.svg || null } : {}),
    })),
  });
}

function readPoints(list: any[], groups: any[], kind: string) {
  return (list || []).map(([x, y, g, r, m, pin, z, nx, ny, nz]: number[]) => {
    const p: any = { x, y, g: g ?? groups[0].id, r: r ?? Math.random(), m: m & 1, b: m & 2 ? 1 : 0, pin: pin ? 1 : 0, id: S.nextId++ };
    if (kind === 'text') { if (z) p.t = 1; }
    else if (z !== undefined) Object.assign(p, { z, nx, ny, nz });
    return p;
  });
}

/** Load a project into the current document. Throws with a readable message on bad files. */
export async function deserialize(text: string, path: string | null, fileName: string) {
  let data: any;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not a Cellmesh project.'); }
  if (!data || data.app !== 'cellmesh') throw new Error('This file is not a Cellmesh project.');
  if ((data.version || 1) < 2) throw new Error('This project was made with the earlier full-canvas version of Cellmesh and can’t be opened by the painting version.');
  // fonts first, so nothing below runs half-loaded
  const fontMap = await restoreFonts(data);
  const P: any = S.P, defs: any = clone(DEFAULTS);
  Object.assign(P, defs);
  for (const k of DOC_KEYS) if (data.settings && k in data.settings) P[k] = data.settings[k];
  S.nextId = 1; S.nextObjId = 1; S.objects = []; S.obj = null as any;
  const objs: any[] = data.version >= 3 ? data.objects || [] : [{ name: 'Mesh 1', kind: '2d', visible: true, settings: data.settings, groups: data.groups, activeGroup: data.activeGroup, points: data.points, markShape: data.markShape }];
  for (const d of objs) {
    const look: Record<string, any> = {};
    for (const k of OBJ_KEYS) if (d.settings && k in d.settings) look[k] = d.settings[k];
    if (typeof look.tFont === 'string' && fontMap[look.tFont]) look.tFont = fontMap[look.tFont];
    const kind = d.kind === '3d' || d.kind === 'text' || d.kind === 'img' || d.kind === 'svg' ? d.kind : '2d';
    const o: Obj = makeObject(kind, d.name, look);
    o.visible = d.visible !== false;
    o.groups = Array.isArray(d.groups) && d.groups.length ? d.groups : newGroups();
    o.activeGroup = o.groups.some((g: any) => g.id === d.activeGroup) ? d.activeGroup : o.groups[0].id;
    o.points = readPoints(d.points, o.groups, kind);
    o.markShape = d.markShape ? parseSvg(d.markShape.text, d.markShape.name) : null;
    o.custom = d.custom || null;
    o.image = d.image && typeof d.image.src === 'string' && /^data:image\//.test(d.image.src) ? d.image : null;
    if (kind === 'svg' && d.svg && typeof d.svg.text === 'string') {
      try { o.svg = prepareSvg(d.svg.text, d.svg.name || o.name); } catch { o.svg = null; }
    }
    S.objects.push(o);
  }
  if (!S.objects.length) S.objects.push(makeObject('2d'));
  const act = S.objects[Math.max(0, Math.min(S.objects.length - 1, data.active ?? 0))];
  setActive(act.id);
  S.sel.clear(); S.undo.length = 0; S.redo.length = 0; settingsSaved();
  S.name = data.name || fileName.replace(/\.cellmesh$/i, '');
  S.filePath = path; S.modified = false;
  inval(BUILD, false);
  // text objects keep their saved points; their fonts load in the background for cutting lines between letters
  void prepareTextObjects(() => {});
}

/* ---------- recent files (desktop only) ---------- */
export interface Recent { path: string; name: string; when: number; w: number; h: number }
export function recents(): Recent[] { try { return JSON.parse(localStorage.getItem('cm-recent') || '[]'); } catch { return []; } }
export function addRecent(path: string) {
  try {
    const list = recents().filter((r) => r.path !== path);
    list.unshift({ path, name: S.name, when: Date.now(), w: S.P.W, h: S.P.H });
    localStorage.setItem('cm-recent', JSON.stringify(list.slice(0, 8)));
  } catch { /* storage unavailable */ }
}
export function removeRecent(path: string) { try { localStorage.setItem('cm-recent', JSON.stringify(recents().filter((r) => r.path !== path))); } catch { /* ignore */ } }

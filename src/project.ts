// .cellmesh project files: settings, points, tears and any imported shape file, as JSON.
import { S, DEFAULTS, BUILD, inval } from './state';
import { parseSvgShape, imageShape } from './mask';

export const PROJECT_FILTER = [{ name: 'Cellmesh project', extensions: ['cellmesh'] }];
const VERSION = 1;

export function serialize() {
  return JSON.stringify({
    app: 'cellmesh', version: VERSION, name: S.name,
    settings: S.P,
    points: S.points.map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]),
    pins: S.pins.map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100, p.r]),
    shapeFile: S.svgSrc ? { kind: 'svg', name: S.svgSrc.name, text: S.svgSrc.txt } : S.imgSrc ? { kind: 'image', name: S.imgSrc.name, dataUrl: S.imgSrc.url } : null,
  });
}

/** Load a project into the current document. Throws with a readable message on bad files. */
export async function deserialize(text: string, path: string | null, fileName: string) {
  let data: any;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not a Cellmesh project.'); }
  if (!data || data.app !== 'cellmesh') throw new Error('This file is not a Cellmesh project.');
  const P = S.P;
  // start from defaults so settings added in later versions get sensible values
  Object.assign(P, JSON.parse(JSON.stringify(DEFAULTS)));
  for (const k of Object.keys(DEFAULTS)) if (k in data.settings) (P as any)[k] = data.settings[k];
  S.nextId = 1;
  S.points = (data.points || []).map(([x, y]: number[]) => ({ x, y, id: S.nextId++ }));
  S.pins = (data.pins || []).map(([x, y, r]: number[]) => ({ x, y, r: r || 0 }));
  S.sel.clear(); S.undo.length = 0; S.redo.length = 0;
  S.svgSrc = null; S.imgSrc = null;
  const sf = data.shapeFile;
  if (sf?.kind === 'svg') S.svgSrc = parseSvgShape(sf.text, sf.name);
  if (sf?.kind === 'image') S.imgSrc = await imageShape(sf.dataUrl, sf.name);
  S.maskVer++; S.M = { active: false, key: '' };
  S.name = data.name || fileName.replace(/\.cellmesh$/i, '');
  S.filePath = path; S.modified = false;
  inval(BUILD, false);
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

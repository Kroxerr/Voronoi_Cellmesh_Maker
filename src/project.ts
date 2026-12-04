// .cellmesh project files: settings, colour groups and painted points, as JSON.
import { S, DEFAULTS, BUILD, inval, newGroups } from './state';
import { parseSvg } from './markers';

export const PROJECT_FILTER = [{ name: 'Cellmesh project', extensions: ['cellmesh'] }];
const VERSION = 2;
const r2 = (v: number) => Math.round(v * 100) / 100;

export function serialize() {
  return JSON.stringify({
    app: 'cellmesh', version: VERSION, name: S.name,
    settings: S.P,
    groups: S.groups, activeGroup: S.activeGroup,
    // [x, y, group, size seed, marked, pinned]
    points: S.points.map((p) => [r2(p.x), r2(p.y), p.g, Math.round(p.r * 1000) / 1000, p.m ? 1 : 0, p.pin ? 1 : 0]),
    markShape: S.markShape ? { name: S.markShape.name, text: S.markShape.txt } : null,
  });
}

/** Load a project into the current document. Throws with a readable message on bad files. */
export async function deserialize(text: string, path: string | null, fileName: string) {
  let data: any;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not a Cellmesh project.'); }
  if (!data || data.app !== 'cellmesh') throw new Error('This file is not a Cellmesh project.');
  if ((data.version || 1) < 2) throw new Error('This project was made with the earlier full-canvas version of Cellmesh and can’t be opened by the painting version.');
  const P = S.P;
  Object.assign(P, JSON.parse(JSON.stringify(DEFAULTS)));
  for (const k of Object.keys(DEFAULTS)) if (data.settings && k in data.settings) (P as any)[k] = data.settings[k];
  S.groups = Array.isArray(data.groups) && data.groups.length ? data.groups : newGroups();
  S.activeGroup = S.groups.some((g: any) => g.id === data.activeGroup) ? data.activeGroup : S.groups[0].id;
  S.nextId = 1;
  S.points = (data.points || []).map(([x, y, g, r, m, pin]: number[]) => ({ x, y, g: g ?? S.groups[0].id, r: r ?? Math.random(), m: m ? 1 : 0, pin: pin ? 1 : 0, id: S.nextId++ }));
  S.markShape = data.markShape ? parseSvg(data.markShape.text, data.markShape.name) : null;
  S.sel.clear(); S.undo.length = 0; S.redo.length = 0;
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

// App shell: switches between the start screen and the editor, and owns file operations.
import '@fontsource-variable/inter';
import './styles.css';
import { S, resetDocument, emit, onChange, inval, LOOK } from './state';
import { restoreFont } from './markers';
import { mountStart, NewCanvas } from './ui/start';
import { mountEditor, FileOps } from './ui/editor';
import { modal, toast } from './ui/dom';
import { A } from './ui/actions';
import { serialize, deserialize, PROJECT_FILTER, addRecent, removeRecent, Recent } from './project';
import { isDesktop, saveAs, writeTo, pickFile, readPath } from './platform';

const root = document.getElementById('app')!;
let unmount: (() => void) | null = null;
let screen: 'start' | 'editor' = 'start';

async function setWindowTitle() {
  const t = screen === 'editor' ? `${S.modified ? '● ' : ''}${S.name} — Cellmesh` : 'Cellmesh';
  document.title = t;
  if (isDesktop()) { try { const { getCurrentWindow } = await import('@tauri-apps/api/window'); await getCurrentWindow().setTitle(t); } catch { /* ignore */ } }
}

/** Ask to save unsaved work. Resolves true when it is fine to continue. */
async function confirmDiscard(): Promise<boolean> {
  if (screen !== 'editor' || !S.modified) return true;
  const r = await modal(`Save changes to “${S.name}”?`, 'Your changes will be lost if you don’t save them.', [{ key: 'discard', label: 'Don’t save' }, { key: 'cancel', label: 'Cancel' }, { key: 'save', label: 'Save', kind: 'primary' }]);
  if (r === 'cancel') return false;
  if (r === 'save') return files.save();
  return true;
}

const files: FileOps = {
  newCanvas: async () => { if (await confirmDiscard()) showStart(); },
  close: async () => { if (await confirmDiscard()) showStart(); },
  open: async () => {
    if (!(await confirmDiscard())) return;
    try { const f = await pickFile(PROJECT_FILTER, 'text'); if (f) await loadProject(f.text!, f.path, f.name); }
    catch (err) { toast('Could not open the file: ' + (err as Error).message, true); }
  },
  save: async () => {
    if (!S.filePath) return files.saveAs();
    try { await writeTo(S.filePath, serialize()); S.modified = false; addRecent(S.filePath); refresh(); toast('Saved'); return true; }
    catch (err) { toast('Could not save: ' + (err as Error).message, true); return false; }
  },
  saveAs: async () => {
    try {
      const name = (S.name || 'Untitled').replace(/[\\/:*?"<>|]+/g, '-') + '.cellmesh';
      const p = await saveAs(name, PROJECT_FILTER, serialize());
      if (!p) return false;
      if (isDesktop()) { S.filePath = p; addRecent(p); }
      S.modified = false; refresh(); toast((isDesktop() ? 'Saved ' : 'Downloaded ') + p.split(/[\\/]/).pop());
      return true;
    } catch (err) { toast('Could not save: ' + (err as Error).message, true); return false; }
  },
};

async function loadProject(text: string, path: string | null, name: string) {
  await deserialize(text, path, name);
  if (path) addRecent(path);
  showEditor();
  toast('Opened ' + name);
}

function showStart() {
  unmount?.(); unmount = null; screen = 'start';
  mountStart(root, {
    create: (c: NewCanvas) => { resetDocument({ name: c.name, W: c.W, H: c.H, bg: c.bg, transparent: c.transparent }); showEditor(); },
    open: files.open,
    openRecent: async (r: Recent) => {
      try { const f = await readPath(r.path, 'text'); await loadProject(f.text!, r.path, f.name); }
      catch { removeRecent(r.path); toast(`Couldn’t find “${r.name}”. It may have been moved or deleted.`, true); showStart(); }
    },
  });
  setWindowTitle();
}
function showEditor() {
  unmount?.(); screen = 'editor';
  S.cam = { s: 1, x: 0, y: 0 }; S.view = { w: 0, h: 0, dpr: 1 }; S.tool = 'brush'; S.drag = null;
  unmount = mountEditor(root, files);
  setWindowTitle();
}
function refresh() { A.syncInspector?.(); emit(); setWindowTitle(); }

// keep the window title in sync with the unsaved marker
onChange(() => setWindowTitle());

// warn before closing the window with unsaved work
if (isDesktop()) {
  import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
    const win = getCurrentWindow();
    win.onCloseRequested(async (e) => {
      if (screen === 'editor' && S.modified) { e.preventDefault(); if (await confirmDiscard()) await win.destroy(); }
    });
  });
} else {
  window.addEventListener('beforeunload', (e) => { if (screen === 'editor' && S.modified) { e.preventDefault(); e.returnValue = ''; } });
}
// files dropped on the window: open projects, add SVG layers, start image meshes from pictures, ignore the rest
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0]; if (!f) return;
  // an SVG dropped on the editor becomes an SVG layer
  if (screen === 'editor' && S.mode === 'design' && (f.type === 'image/svg+xml' || /\.svg$/i.test(f.name))) {
    A.dropSvg(await f.text(), f.name);
    return;
  }
  // a picture dropped on the editor starts an image mesh
  if (screen === 'editor' && S.mode === 'design' && /^image\//.test(f.type)) {
    const r = new FileReader(); r.onload = () => A.dropImage(String(r.result), f.name); r.readAsDataURL(f);
    return;
  }
  if (!/\.cellmesh$/i.test(f.name)) return;
  if (await confirmDiscard()) loadProject(await f.text(), null, f.name).catch((err) => toast(err.message, true));
});

// bring back the label font remembered in this browser
restoreFont().then((ok) => { if (ok) { inval(LOOK, false); A.syncInspector?.(); } });

showStart();

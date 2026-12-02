// File IO: native dialogs and disk access in the desktop app, download/upload fallback in a browser.
import { invoke } from '@tauri-apps/api/core';
import { save as saveDialog, open as openDialog } from '@tauri-apps/plugin-dialog';

export const isDesktop = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export interface Filter { name: string; extensions: string[] }
export interface Opened { name: string; path: string | null; text?: string; dataUrl?: string }

const baseName = (p: string) => p.split(/[\\/]/).pop() || p;
const blobToBase64 = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(b); });

function browserDownload(name: string, data: Blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Ask where to save, then write. Returns the chosen path (or the file name in a browser), null if cancelled. */
export async function saveAs(defaultName: string, filters: Filter[], data: string | Blob): Promise<string | null> {
  if (!isDesktop()) { browserDownload(defaultName, typeof data === 'string' ? new Blob([data], { type: 'text/plain' }) : data); return defaultName; }
  const path = await saveDialog({ defaultPath: defaultName, filters });
  if (!path) return null;
  await writeTo(path, data);
  return path;
}

export async function writeTo(path: string, data: string | Blob) {
  if (typeof data === 'string') await invoke('write_text', { path, contents: data });
  else await invoke('write_base64', { path, data: await blobToBase64(data) });
}

/** Pick a file and read it as text or as a data URL. */
export async function pickFile(filters: Filter[], as: 'text' | 'dataurl' | 'auto' = 'text'): Promise<Opened | null> {
  if (isDesktop()) {
    const path = await openDialog({ multiple: false, directory: false, filters });
    if (!path || Array.isArray(path)) return null;
    return readPath(path as string, as);
  }
  return new Promise((res) => {
    const inp = document.createElement('input'); inp.type = 'file';
    inp.accept = filters.flatMap((f) => f.extensions.map((e) => '.' + e)).join(',');
    inp.onchange = async () => {
      const f = inp.files?.[0]; if (!f) return res(null);
      const mode = as === 'auto' ? (/\.(svg|cellmesh|json|txt)$/i.test(f.name) ? 'text' : 'dataurl') : as;
      if (mode === 'text') res({ name: f.name, path: null, text: await f.text() });
      else { const r = new FileReader(); r.onload = () => res({ name: f.name, path: null, dataUrl: String(r.result) }); r.readAsDataURL(f); }
    };
    inp.click();
  });
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
export async function readPath(path: string, as: 'text' | 'dataurl' | 'auto' = 'text'): Promise<Opened> {
  const name = baseName(path);
  const mode = as === 'auto' ? (/\.(svg|cellmesh|json|txt)$/i.test(name) ? 'text' : 'dataurl') : as;
  if (mode === 'text') return { name, path, text: await invoke<string>('read_text', { path }) };
  const ext = (name.split('.').pop() || '').toLowerCase();
  const b64 = await invoke<string>('read_base64', { path });
  return { name, path, dataUrl: `data:${MIME[ext] || 'application/octet-stream'};base64,${b64}` };
}

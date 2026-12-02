// Start screen: choose a canvas size and background, or open a project.
import { h, icon } from './dom';
import { recents, Recent } from '../project';
import { isDesktop } from '../platform';
import { clamp } from '../color';

export interface NewCanvas { name: string; W: number; H: number; bg: string; transparent: boolean }

const PRESETS: { name: string; w: number; h: number; note: string }[] = [
  { name: 'Full HD', w: 1920, h: 1080, note: 'Screens' },
  { name: '4K UHD', w: 3840, h: 2160, note: 'Big screens' },
  { name: 'Square', w: 1080, h: 1080, note: 'Social post' },
  { name: 'Portrait 4:5', w: 1080, h: 1350, note: 'Social post' },
  { name: 'Story 9:16', w: 1080, h: 1920, note: 'Stories' },
  { name: 'Banner 3:1', w: 1500, h: 500, note: 'Headers' },
  { name: 'A4 · 300 dpi', w: 2480, h: 3508, note: 'Print' },
  { name: 'A3 · 300 dpi', w: 3508, h: 4961, note: 'Posters' },
];

const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`; const hh = Math.round(m / 60); if (hh < 24) return `${hh} h ago`; const d = Math.round(hh / 24); return d === 1 ? 'yesterday' : `${d} days ago`; };

export function mountStart(root: HTMLElement, on: { create: (c: NewCanvas) => void; open: () => void; openRecent: (r: Recent) => void }) {
  root.innerHTML = '';
  let W = 1920, H = 1080;
  const wIn = h('input', { class: 'inp num', type: 'number', min: 16, max: 16000, value: W, 'aria-label': 'Width in pixels' }) as HTMLInputElement;
  const hIn = h('input', { class: 'inp num', type: 'number', min: 16, max: 16000, value: H, 'aria-label': 'Height in pixels' }) as HTMLInputElement;
  const nameIn = h('input', { class: 'inp', value: 'Untitled', 'aria-label': 'Canvas name', spellcheck: 'false', style: { width: '100%' } }) as HTMLInputElement;
  const bgIn = h('input', { type: 'color', value: '#ffffff', 'aria-label': 'Background colour' }) as HTMLInputElement;
  const bgHex = h('input', { class: 'hex', value: 'FFFFFF', 'aria-label': 'Background hex', spellcheck: 'false' }) as HTMLInputElement;
  const transIn = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const grid = h('div', { class: 'presets', role: 'group', 'aria-label': 'Canvas size presets' });

  const thumb = (w: number, hh: number) => { const s = 64 / Math.max(w, hh); return h('i', { style: { width: Math.max(6, w * s) + 'px', height: Math.max(6, hh * s) + 'px' } }); };
  const cards = PRESETS.map((p) => {
    const b = h('button', { class: 'preset', type: 'button', 'aria-pressed': 'false', onclick: () => { W = p.w; H = p.h; sync(); }, ondblclick: () => create() },
      h('div', { class: 'thumb' }, thumb(p.w, p.h)), h('div', {}, h('b', {}, p.name), h('br'), h('span', {}, `${p.w} × ${p.h} · ${p.note}`)));
    grid.append(b); return { b, p };
  });
  function sync() {
    wIn.value = String(W); hIn.value = String(H);
    for (const { b, p } of cards) b.setAttribute('aria-pressed', String(p.w === W && p.h === H));
  }
  const readSize = () => { W = clamp(Math.round(+wIn.value || W), 16, 16000); H = clamp(Math.round(+hIn.value || H), 16, 16000); sync(); };
  wIn.onchange = readSize; hIn.onchange = readSize;
  bgIn.oninput = () => { bgHex.value = bgIn.value.slice(1).toUpperCase(); };
  bgHex.onchange = () => { const v = '#' + bgHex.value.replace('#', ''); if (/^#[0-9a-f]{6}$/i.test(v)) bgIn.value = v.toLowerCase(); else bgHex.value = bgIn.value.slice(1).toUpperCase(); };
  const create = () => { readSize(); on.create({ name: nameIn.value.trim() || 'Untitled', W, H, bg: bgIn.value, transparent: transIn.checked }); };
  const swap = h('button', { class: 'icon-btn', type: 'button', title: 'Swap width and height', 'aria-label': 'Swap width and height', html: icon('swap'), onclick: () => { [W, H] = [H, W]; sync(); } });

  const rec = recents();
  const side = h('aside', { class: 'start-side' },
    h('button', { class: 'btn block lg', type: 'button', onclick: on.open, html: `${icon('folder')}<span>Open project…</span>` }),
    ...(isDesktop()
      ? [h('h2', {}, 'Recent'), rec.length
        ? h('div', { class: 'recent' }, ...rec.map((r) => h('button', { type: 'button', title: r.path, onclick: () => on.openRecent(r) }, h('span', { class: 'rn' }, r.name), h('span', { class: 'rs' }, ago(r.when)), h('span', { class: 'rd' }, `${r.w} × ${r.h} · ${r.path}`))))
        : h('p', { class: 'empty-note' }, 'Projects you save or open appear here.')]
      : [h('p', { class: 'empty-note' }, 'Saving a project downloads a .cellmesh file. Open it here, or drop it anywhere on this window, to carry on where you left off.')]));

  root.append(h('div', { class: 'start' },
    h('div', { class: 'start-main' },
      h('div', { class: 'brand' }, h('img', { src: `${import.meta.env.BASE_URL}icon.png`, alt: '' }), 'Cellmesh'),
      h('div', {}, h('h1', {}, 'Create a canvas'), h('p', { class: 'lede' }, 'Pick a size to start from a blank canvas. You can generate the mesh or place points by hand once it opens, and change the size later.')),
      grid,
      h('div', { class: 'setup' },
        h('div', { class: 'field grow' }, h('label', {}, 'Name'), nameIn),
        h('div', { class: 'field' }, h('label', {}, 'Size (px)'), h('div', { class: 'size-inputs' }, wIn, h('span', { style: { color: 'var(--fg-3)' } }, '×'), hIn, swap)),
        h('div', { class: 'field' }, h('label', {}, 'Background'), h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, h('div', { class: 'swatch-inp', style: { width: '112px' } }, bgIn, bgHex), h('label', { class: 'check' }, transIn, 'Transparent'))),
        h('button', { class: 'btn primary lg', type: 'button', onclick: create }, 'Create canvas'))),
    side));
  sync();
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
}

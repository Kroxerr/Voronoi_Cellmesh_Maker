// Custom colour picker: a swatch button that opens a Figma-style popover
// (saturation/brightness square, hue strip, eyedropper, Hex/RGB/HSB fields, document and recent colours).
// The swatch behaves like <input type=color>: it has a `value` (#rrggbb) and fires `input` while
// dragging and `change` when the popover closes with a new colour, so callers can use oninput/onchange.
import { S } from '../state';
import { hexRGB, rgbHex, clamp } from '../color';
import { h, icon } from './dom';

type HSV = [number, number, number]; // hue 0–360, saturation 0–1, brightness 0–1

function rgb2hsv([r, g, b]: number[]): HSV {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hu = 0;
  if (d) hu = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(hu * 60 + 360) % 360, mx ? d / mx : 0, mx];
}
function hsv2rgb([hu, s, v]: HSV) {
  const f = (n: number) => { const k = (n + hu / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))); };
  return [f(5), f(3), f(1)];
}
const hsvHex = (c: HSV) => { const [r, g, b] = hsv2rgb(c); return rgbHex(r, g, b); };
const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);
/** Accepts "f80", "#ff8800", "FF8800"; returns #rrggbb or null. */
function parseHex(v: string) {
  v = v.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(v)) v = v.replace(/./g, (c) => c + c);
  return /^[0-9a-f]{6}$/i.test(v) ? '#' + v.toLowerCase() : null;
}

/* ---------- recent and document colours ---------- */
const RECENT_KEY = 'cellmesh.recentColors';
function recentColors(): string[] {
  try { const a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(a) ? a.filter(isHex).slice(0, 16) : []; } catch { return []; }
}
function pushRecent(c: string) {
  const a = [c, ...recentColors().filter((x) => x !== c)].slice(0, 16);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(a)); } catch { /* storage unavailable */ }
}
function documentColors(): string[] {
  const P: any = S.P, out: string[] = [];
  const add = (c: any) => { if (typeof c === 'string' && isHex(c) && !out.includes(c.toLowerCase())) out.push(c.toLowerCase()); };
  S.groups.forEach((g) => add(g.color));
  ['bg', 'lColor', 'cColor', 'fColor', 'mkFillColor', 'mkStrokeColor', 'mkNumColor'].forEach((k) => add(P[k]));
  (P.grad || []).forEach((s: any) => add(s.c));
  return out.slice(0, 24);
}

/* ---------- swatch button ---------- */
/** A swatch that opens the picker. Use like an <input type=color>: read/write `.value`, listen with oninput/onchange. */
export function colorInput(label: string, value = '#000000', attrs: Record<string, any> = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'cswatch', 'aria-label': label, 'aria-haspopup': 'dialog', 'aria-expanded': 'false', ...attrs }) as HTMLButtonElement;
  let v = parseHex(value) || '#000000';
  Object.defineProperty(b, 'value', { get: () => v, set: (x: string) => { const p = parseHex(x); if (p) { v = p; b.style.setProperty('--c', v); } } });
  b.style.setProperty('--c', v);
  b.addEventListener('click', (e) => { e.stopPropagation(); if (cur?.anchor === b) closePicker(); else openPicker(b, label); });
  return b;
}

/* ---------- popover ---------- */
let mode: 'hex' | 'rgb' | 'hsb' = 'hex';
let cur: { anchor: HTMLButtonElement; close: () => void } | null = null;
export const closePicker = () => cur?.close();

function openPicker(anchor: HTMLButtonElement, label: string) {
  closePicker();
  const start = anchor.value;
  let hsv = rgb2hsv(hexRGB(start));
  let sampling = false;

  const sv = h('div', { class: 'sv' });
  const svKnob = h('div', { class: 'knob', role: 'slider', tabindex: 0, 'aria-label': 'Saturation and brightness' });
  sv.append(svKnob);
  const hue = h('div', { class: 'hue' });
  const hueKnob = h('div', { class: 'knob', role: 'slider', tabindex: 0, 'aria-label': 'Hue', 'aria-valuemin': 0, 'aria-valuemax': 360 });
  hue.append(hueKnob);
  const native = 'EyeDropper' in window;
  const dropBtn = h('button', { class: 'icon-btn sm', type: 'button', title: native ? 'Pick a colour from the screen' : 'Pick a colour from the canvas', 'aria-label': 'Eyedropper', html: '<svg viewBox="0 0 24 24"><path d="M19.4 4.6a2.2 2.2 0 00-3.1 0l-2.4 2.4-1.2-1.2-1.4 1.4 1.2 1.2-7.2 7.2L5 19l3.4-.3 7.2-7.2 1.2 1.2 1.4-1.4-1.2-1.2 2.4-2.4a2.2 2.2 0 000-3.1z"/></svg>' }) as HTMLButtonElement;
  const modeSel = h('select', { class: 'inp mode', 'aria-label': 'Colour format' },
    h('option', { value: 'hex' }, 'Hex'), h('option', { value: 'rgb' }, 'RGB'), h('option', { value: 'hsb' }, 'HSB')) as HTMLSelectElement;
  const fields = h('div', { class: 'fields' });
  const docSw = h('div', { class: 'cswatches', role: 'group', 'aria-label': 'Document colours' });
  const recSw = h('div', { class: 'cswatches', role: 'group', 'aria-label': 'Recent colours' });
  const recHead = h('div', { class: 'csub' }, 'Recent');
  const el = h('div', { class: 'cpick', role: 'dialog', 'aria-label': label },
    h('header', {}, h('span', {}, label), h('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', html: icon('close'), onclick: () => close() })),
    sv,
    h('div', { class: 'crow' }, dropBtn, hue),
    h('div', { class: 'crow' }, modeSel, fields),
    h('div', { class: 'csub' }, 'Document colours'), docSw,
    recHead, recSw);

  /* fields */
  let inputs: HTMLInputElement[] = [];
  function buildFields() {
    fields.innerHTML = ''; modeSel.value = mode;
    if (mode === 'hex') {
      const i = h('input', { class: 'inp hexf', spellcheck: 'false', 'aria-label': 'Hex' }) as HTMLInputElement;
      i.onchange = () => { const p = parseHex(i.value); if (p) setHex(p); else syncFields(); };
      inputs = [i];
    } else {
      const names = mode === 'rgb' ? ['R', 'G', 'B'] : ['H', 'S', 'B'], max = mode === 'rgb' ? [255, 255, 255] : [360, 100, 100];
      inputs = names.map((n, k) => {
        const i = h('input', { class: 'inp num', type: 'number', min: 0, max: max[k], step: 1, 'aria-label': n, title: n }) as HTMLInputElement;
        i.onchange = () => {
          const vals = inputs.map((x, j) => clamp(Math.round(+x.value || 0), 0, max[j]));
          if (mode === 'rgb') setHex(rgbHex(vals[0], vals[1], vals[2]));
          else set([vals[0] % 360, vals[1] / 100, vals[2] / 100]);
        };
        return i;
      });
    }
    inputs.forEach((i) => { i.onkeydown = (e) => { if (e.key === 'Enter') { i.dispatchEvent(new Event('change')); i.select(); } }; fields.append(i); });
    syncFields();
  }
  function syncFields() {
    const hex = hsvHex(hsv);
    if (mode === 'hex') { if (document.activeElement !== inputs[0]) inputs[0].value = hex.slice(1).toUpperCase(); return; }
    const vals = mode === 'rgb' ? hexRGB(hex) : [Math.round(hsv[0]), Math.round(hsv[1] * 100), Math.round(hsv[2] * 100)];
    inputs.forEach((i, k) => { if (document.activeElement !== i) i.value = String(vals[k]); });
  }
  modeSel.onchange = () => { mode = modeSel.value as any; buildFields(); };

  /* swatches */
  const swatch = (c: string) => h('button', { type: 'button', class: 'cs', title: c.toUpperCase(), 'aria-label': c.toUpperCase(), style: { background: c }, onclick: () => setHex(c) });
  function buildSwatches() {
    docSw.replaceChildren(...documentColors().map(swatch));
    const rec = recentColors(); recSw.replaceChildren(...rec.map(swatch));
    recHead.hidden = recSw.hidden = !rec.length;
  }

  /* state */
  function paint() {
    const hex = hsvHex(hsv);
    el.style.setProperty('--h', `hsl(${hsv[0]} 100% 50%)`);
    el.style.setProperty('--c', hex);
    svKnob.style.left = hsv[1] * 100 + '%'; svKnob.style.top = (1 - hsv[2]) * 100 + '%';
    svKnob.setAttribute('aria-valuetext', `Saturation ${Math.round(hsv[1] * 100)}%, brightness ${Math.round(hsv[2] * 100)}%`);
    hueKnob.style.left = `calc(7px + (100% - 14px) * ${hsv[0] / 360})`;
    hueKnob.setAttribute('aria-valuenow', String(Math.round(hsv[0])));
    syncFields();
  }
  function set(c: HSV) {
    hsv = c; paint();
    const hex = hsvHex(hsv);
    if (hex !== anchor.value) { anchor.value = hex; anchor.dispatchEvent(new Event('input', { bubbles: true })); }
  }
  // keep the hue when the colour is grey, so dragging back out of grey doesn't jump to red
  const setHex = (hex: string) => { const n = rgb2hsv(hexRGB(hex)); if (n[1] === 0 || n[2] === 0) n[0] = hsv[0]; if (n[2] === 0) n[1] = hsv[1]; set(n); };

  /* dragging */
  const drag = (area: HTMLElement, knob: HTMLElement, fn: (x: number, y: number) => void) => {
    area.onpointerdown = (e) => {
      e.preventDefault(); area.setPointerCapture(e.pointerId); knob.focus({ preventScroll: true });
      const move = (ev: PointerEvent) => { const r = area.getBoundingClientRect(); fn(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)); };
      move(e);
      area.onpointermove = move;
      area.onpointerup = area.onpointercancel = () => { area.onpointermove = area.onpointerup = area.onpointercancel = null; };
    };
  };
  drag(sv, svKnob, (x, y) => set([hsv[0], x, 1 - y]));
  drag(hue, hueKnob, (x) => set([x * 360 === 360 ? 359.9 : x * 360, hsv[1], hsv[2]]));
  svKnob.onkeydown = (e) => {
    const st = e.shiftKey ? 0.1 : 0.01, d: Record<string, number[]> = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] };
    if (d[e.key]) { e.preventDefault(); set([hsv[0], clamp(hsv[1] + d[e.key][0], 0, 1), clamp(hsv[2] + d[e.key][1], 0, 1)]); }
  };
  hueKnob.onkeydown = (e) => {
    const st = e.shiftKey ? 10 : 1, d = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -st : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? st : 0;
    if (d) { e.preventDefault(); set([(hsv[0] + d + 360) % 360, hsv[1], hsv[2]]); }
  };

  /* eyedropper: the browser's own where it exists (Chrome, Edge), otherwise click any canvas in the app (Firefox, Safari) */
  const stopSampling = () => { sampling = false; document.body.classList.remove('sampling'); dropBtn.setAttribute('aria-pressed', 'false'); window.removeEventListener('pointerdown', sample, true); };
  const sample = (e: PointerEvent) => {
    if (el.contains(e.target as Node)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const t = e.target as HTMLElement;
    if (t instanceof HTMLCanvasElement) {
      const r = t.getBoundingClientRect(), x = Math.floor(((e.clientX - r.left) / r.width) * t.width), y = Math.floor(((e.clientY - r.top) / r.height) * t.height);
      try { const d = t.getContext('2d')!.getImageData(x, y, 1, 1).data; if (d[3] > 0) setHex(rgbHex(d[0], d[1], d[2])); } catch { /* unreadable canvas */ }
    }
    stopSampling();
  };
  dropBtn.onclick = async () => {
    if (native) {
      try { const r = await new (window as any).EyeDropper().open(); const p = parseHex(r.sRGBHex); if (p) setHex(p); } catch { /* cancelled */ }
      return;
    }
    if (sampling) { stopSampling(); return; }
    sampling = true; document.body.classList.add('sampling'); dropBtn.setAttribute('aria-pressed', 'true');
    window.addEventListener('pointerdown', sample, true);
  };

  /* open / close */
  const outside = (e: PointerEvent) => { if (!el.contains(e.target as Node) && e.target !== anchor) close(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation(); e.preventDefault();
    if (sampling) stopSampling(); else { close(); anchor.focus(); }
  };
  function close() {
    if (cur?.close !== close) return;
    cur = null; stopSampling(); el.remove(); anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', close);
    if (anchor.value !== start) { pushRecent(anchor.value); anchor.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  cur = { anchor, close };

  buildFields(); buildSwatches(); paint();
  document.body.append(el); anchor.setAttribute('aria-expanded', 'true');

  // place it beside the properties panel like Figma, otherwise under the swatch; keep it on screen
  const ar = anchor.getBoundingClientRect(), pw = el.offsetWidth, ph = el.offsetHeight, panel = anchor.closest('.props');
  let left: number, top: number;
  if (panel) { left = panel.getBoundingClientRect().left - pw - 8; top = ar.top - 48; }
  else { left = ar.left; top = ar.bottom + 6; if (top + ph > innerHeight - 8) top = ar.top - ph - 6; }
  el.style.left = clamp(left, 8, innerWidth - pw - 8) + 'px';
  el.style.top = clamp(top, 8, innerHeight - ph - 8) + 'px';

  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', onKey, true); window.addEventListener('resize', close); });
  svKnob.focus({ preventScroll: true });
}

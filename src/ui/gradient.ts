// Gradient editor: click the bar to add a stop, drag stops to move, drag down to remove.
import { S, inval, LOOK } from '../state';
import { gradLUT, GRAD_PRESETS, clamp } from '../color';
import { h } from './dom';

const P = S.P;
let gSel = 0;

export function gradientEditor(register: (f: () => void) => void) {
  const cnv = h('canvas', { width: 256, height: 1, 'aria-label': 'Gradient. Click to add a colour stop.' });
  const track = h('div', { class: 'gtrack' }, cnv);
  const col = h('input', { type: 'color', 'aria-label': 'Stop colour' }) as HTMLInputElement;
  const hex = h('input', { class: 'hex', 'aria-label': 'Stop colour hex', spellcheck: 'false' }) as HTMLInputElement;
  const pos = h('input', { class: 'inp num', type: 'number', min: 0, max: 100, step: 1, 'aria-label': 'Stop position in percent' }) as HTMLInputElement;
  const del = h('button', { class: 'icon-btn', type: 'button', title: 'Remove stop', 'aria-label': 'Remove stop', html: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>' }) as HTMLButtonElement;
  const presets = h('div', { class: 'gpresets', role: 'group', 'aria-label': 'Gradient presets' });
  const el = h('div', { class: 'gred' }, track,
    h('div', { class: 'gstop-row' }, h('div', { class: 'swatch-inp' }, col, hex), pos, del),
    h('div', { class: 'btns' }, h('button', { class: 'btn', type: 'button', onclick: () => { P.grad = P.grad.map((s) => ({ c: s.c, p: 1 - s.p })); changed(); } }, 'Reverse'), h('button', { class: 'btn', type: 'button', onclick: () => { P.grad.sort((a, b) => a.p - b.p).forEach((s, i, a) => (s.p = i / (a.length - 1))); changed(); } }, 'Even spacing')),
    presets,
    h('p', { class: 'hint' }, 'Click the bar to add a stop. Drag a stop down to remove it.'));
  const gc = cnv.getContext('2d')!;
  for (const [name, st] of GRAD_PRESETS) presets.append(h('button', { type: 'button', title: name, 'aria-label': name + ' gradient', style: { background: `linear-gradient(90deg,${st.map(([c, p]) => `${c} ${p * 100}%`).join(',')})` }, onclick: () => { P.grad = st.map(([c, p]) => ({ c, p })); gSel = 0; changed(); } }));

  const paintBar = () => { const l = gradLUT(P.grad, P.steps), d = gc.createImageData(256, 1); for (let k = 0; k < 256; k++) { d.data[k * 4] = l.rgb[k * 3]; d.data[k * 4 + 1] = l.rgb[k * 3 + 1]; d.data[k * 4 + 2] = l.rgb[k * 3 + 2]; d.data[k * 4 + 3] = 255; } gc.putImageData(d, 0, 0); };
  const changed = () => { render(); inval(LOOK); };
  function render() {
    gSel = clamp(gSel, 0, P.grad.length - 1);
    paintBar();
    track.querySelectorAll('.gstop').forEach((n) => n.remove());
    P.grad.forEach((s, i) => {
      const b = h('button', { type: 'button', class: 'gstop', 'aria-label': `Stop ${i + 1} at ${Math.round(s.p * 100)}%`, 'aria-pressed': String(i === gSel), style: { left: `calc(7px + (100% - 14px) * ${s.p})`, background: s.c } }) as HTMLButtonElement;
      b.onpointerdown = (e) => {
        e.preventDefault(); gSel = i; b.setAttribute('aria-pressed', 'true');
        track.querySelectorAll('.gstop').forEach((n) => n !== b && n.setAttribute('aria-pressed', 'false'));
        b.setPointerCapture(e.pointerId); syncFields();
        const rect = cnv.getBoundingClientRect(); let removing = false;
        b.onpointermove = (ev) => { s.p = clamp((ev.clientX - rect.left) / rect.width, 0, 1); removing = P.grad.length > 2 && ev.clientY - rect.bottom > 36; b.classList.toggle('removing', removing); b.style.left = `calc(7px + (100% - 14px) * ${s.p})`; pos.value = String(Math.round(s.p * 100)); paintBar(); inval(LOOK); };
        b.onpointerup = () => { b.onpointermove = b.onpointerup = null; if (removing) { P.grad.splice(i, 1); gSel = 0; } changed(); };
      };
      b.onkeydown = (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { s.p = clamp(s.p + (e.key === 'ArrowLeft' ? -0.01 : 0.01), 0, 1); changed(); (track.querySelectorAll('.gstop')[i] as HTMLElement).focus(); e.preventDefault(); } if ((e.key === 'Delete' || e.key === 'Backspace') && P.grad.length > 2) { P.grad.splice(i, 1); gSel = 0; changed(); e.preventDefault(); e.stopPropagation(); } };
      track.append(b);
    });
    syncFields();
  }
  function syncFields() { const s = P.grad[gSel]; col.value = s.c; hex.value = s.c.slice(1); pos.value = String(Math.round(s.p * 100)); del.disabled = P.grad.length <= 2; }
  cnv.onpointerdown = (e) => {
    const rect = cnv.getBoundingClientRect(), p = clamp((e.clientX - rect.left) / rect.width, 0, 1), lut = gradLUT(P.grad, 0);
    P.grad.push({ p, c: lut.hex[Math.round(p * 255)] }); gSel = P.grad.length - 1; changed();
  };
  col.oninput = () => { P.grad[gSel].c = col.value; changed(); };
  hex.onchange = () => { const v = '#' + hex.value.replace('#', ''); if (/^#[0-9a-f]{6}$/i.test(v)) { P.grad[gSel].c = v.toLowerCase(); changed(); } else syncFields(); };
  pos.onchange = () => { P.grad[gSel].p = clamp(+pos.value / 100, 0, 1); changed(); };
  del.onclick = () => { if (P.grad.length > 2) { P.grad.splice(gSel, 1); gSel = 0; changed(); } };
  register(render);
  return el;
}

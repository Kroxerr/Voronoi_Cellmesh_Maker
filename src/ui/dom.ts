// Small DOM helpers: element builder, icons, toast, modal, popup menu.

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...kids: (Node | string | null | false | undefined)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') (el as any)[k.toLowerCase()] = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c != null && c !== false) el.append(c as any);
  return el;
}

export const ICONS: Record<string, string> = {
  select: '<path d="M5 3.5l12.5 7-5.3 1.4L9.6 17z"/>',
  move: '<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>',
  add: '<circle cx="12" cy="12" r="2.6"/><path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4"/>',
  brush: '<circle cx="12" cy="12" r="8" stroke-dasharray="2 3"/><circle cx="10" cy="10" r=".9" fill="currentColor"/><circle cx="14.5" cy="11" r=".9" fill="currentColor"/><circle cx="11" cy="14.5" r=".9" fill="currentColor"/>',
  erase: '<path d="M4.5 15.5l8-8 6 6-5 5h-5z"/><path d="M13.5 18.5H20"/>',
  tear: '<path d="M4 4h16v16H4z" stroke-dasharray="2.5 2.5"/><path d="M8.5 4l3 5-2 3 4 4-1 4"/>',
  pen: '<path d="M12 19l7-7 3 3-7 7z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/>',
  pan: '<path d="M8 12V6a1.5 1.5 0 013 0v5V4.5a1.5 1.5 0 013 0V11V6a1.5 1.5 0 013 0v7a6 6 0 01-6 6h-1a6 6 0 01-5-3l-2.5-4a1.4 1.4 0 012.3-1.6z"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/>',
  trash: '<path d="M4 7h16M10 7V4h4v3M6.5 7l1 13h9l1-13"/>',
  chevron: '<path d="M2 3.5l3 3 3-3"/>',
  mesh: '<path d="M3 5l6-2 7 3 5-1-1 7 1 7-7 1-6-2-5 1 1-7z"/><path d="M9 3l1 8-7-1M10 11l6-5M10 11l4 6M10 11l-5 7M14 17l6-5M16 6l4 6"/>',
  swap: '<path d="M7 4L4 7l3 3M4 7h12M17 20l3-3-3-3M20 17H8"/>',
  folder: '<path d="M3 6.5A1.5 1.5 0 014.5 5H9l2 2h8.5A1.5 1.5 0 0121 8.5v9a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 17.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};
export const icon = (name: string, vb = '0 0 24 24') => `<svg viewBox="${vb}" aria-hidden="true">${ICONS[name]}</svg>`;

let toastEl: HTMLDivElement | null = null, toastT = 0;
export function toast(msg: string, err = false) {
  if (!toastEl) { toastEl = h('div', { class: 'toast', role: 'status' }); document.body.append(toastEl); }
  toastEl.textContent = msg; toastEl.classList.toggle('err', err); toastEl.classList.add('on');
  clearTimeout(toastT); toastT = window.setTimeout(() => toastEl!.classList.remove('on'), err ? 4000 : 2000);
}

/** In-app modal with up to three buttons; resolves with the chosen key, or 'cancel' on Escape / backdrop. */
export function modal(title: string, text: string, buttons: { key: string; label: string; kind?: string }[]): Promise<string> {
  return new Promise((res) => {
    const close = (k: string) => { scrim.remove(); document.removeEventListener('keydown', onKey, true); res(k); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close('cancel'); } };
    const btns = buttons.map((b) => h('button', { class: 'btn ' + (b.kind || ''), type: 'button', onclick: () => close(b.key) }, b.label));
    const scrim = h('div', { class: 'scrim', onmousedown: (e: MouseEvent) => { if (e.target === scrim) close('cancel'); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h3', {}, title), h('p', {}, text), h('div', { class: 'row-end' }, ...btns)));
    document.body.append(scrim); document.addEventListener('keydown', onKey, true);
    (btns[btns.length - 1] as HTMLButtonElement).focus();
  });
}

export type MenuItem = { label: string; kbd?: string; run: () => void; disabled?: boolean } | 'sep';
/** Dark popup menu anchored under an element. */
export function popupMenu(anchor: HTMLElement, items: MenuItem[]) {
  const r = anchor.getBoundingClientRect();
  const close = () => { m.remove(); anchor.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', onKey, true); };
  const outside = (e: MouseEvent) => { if (!m.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(); };
  const onKey = (e: KeyboardEvent) => {
    const bs = [...m.querySelectorAll('button:not(:disabled)')] as HTMLButtonElement[], i = bs.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.stopPropagation(); close(); anchor.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
  };
  const m = h('div', { class: 'menu', role: 'menu', style: { left: r.left + 'px', top: r.bottom + 4 + 'px' } },
    ...items.map((it) => it === 'sep' ? h('div', { class: 'sep' }) : h('button', { role: 'menuitem', type: 'button', disabled: it.disabled, onclick: () => { close(); it.run(); } }, h('span', {}, it.label), it.kbd ? h('kbd', {}, it.kbd) : null)));
  document.body.append(m); anchor.setAttribute('aria-expanded', 'true');
  setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', onKey, true); (m.querySelector('button:not(:disabled)') as HTMLElement)?.focus(); });
  return close;
}

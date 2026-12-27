// Diálogos modales basados en promesas.

import { h, iconEl } from './dom.js';

const stack = [];

function onKey(e) {
  const top = stack[stack.length - 1];
  if (!top) return;
  if (top.minimized) {
    // Minimizado: Escape lo vuelve a abrir (no se pierde lo escrito); el resto de teclas, libres.
    if (e.key === 'Escape') {
      e.preventDefault();
      top.restore();
    }
    return;
  }
  if (e.key === 'Escape' && top.dismissible) {
    e.preventDefault();
    top.close(top.cancelValue);
  } else if (e.key === 'Enter' && top.enterValue !== undefined && !e.shiftKey) {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'BUTTON') return;
    e.preventDefault();
    const value = typeof top.enterValue === 'function' ? top.enterValue() : top.enterValue;
    if (value !== false) top.close(value); // false = falta algo por corregir: no se cierra
  }
}

/**
 * openModal({ title, body, buttons: [{ label, value, variant, icon }], wide, dismissible, cancelValue, onOpen })
 * Devuelve { promise, close, el }.
 */
/**
 * `minimizable`: botón «Minimizar» en la cabecera. El diálogo se esconde (sin perder nada) y deja una
 * pastilla flotante para volver; mientras, la hoja de detrás se puede mover, ampliar y mirar.
 */
export function openModal({ title, body, buttons = [], wide = false, xwide = false, dismissible = true, cancelValue = null, enterValue, onOpen, headerExtra, minimizable = false } = {}) {
  const root = document.getElementById('modal-root');
  let resolveFn;
  const promise = new Promise(r => { resolveFn = r; });
  const backdrop = h('div.modal-backdrop');
  const dialog = h(`div.modal${wide ? '.wide' : ''}${xwide ? '.xwide' : ''}`, { role: 'dialog', 'aria-modal': 'true' });
  const header = h('div.modal-header', h('h2', title || ''));
  if (headerExtra) header.appendChild(headerExtra);
  if (minimizable) {
    const min = h('button.btn.btn-ghost.btn-sm.modal-min', { type: 'button', title: 'Minimizar para ver la hoja', on: { click: () => minimize() } }, iconEl('chevronDown'), 'Minimizar');
    header.appendChild(min);
  }
  if (dismissible) {
    const x = h('button.btn.btn-icon', { type: 'button', 'aria-label': 'Cerrar', on: { click: () => close(cancelValue) } }, iconEl('x'));
    header.appendChild(x);
  }
  const bodyEl = h('div.modal-body');
  if (typeof body === 'string') bodyEl.appendChild(h('p', body));
  else if (body) bodyEl.appendChild(body);
  dialog.append(header, bodyEl);
  let footer = null;
  if (buttons.length) {
    footer = h('div.modal-footer');
    for (const b of buttons) {
      if (b === 'spacer') {
        footer.appendChild(h('span.spacer'));
        continue;
      }
      const el = h(`button.btn${b.variant ? '.' + b.variant : ''}`, { type: 'button', disabled: !!b.disabled });
      if (b.icon) el.appendChild(iconEl(b.icon));
      el.appendChild(document.createTextNode(b.label));
      el.addEventListener('click', async () => {
        if (b.onClick) {
          const r = await b.onClick(el);
          if (r === false) return;
        }
        close(typeof b.value === 'function' ? b.value() : b.value);
      });
      if (b.id) el.dataset.id = b.id;
      footer.appendChild(el);
    }
    dialog.appendChild(footer);
  }
  backdrop.appendChild(dialog);
  backdrop.addEventListener('pointerdown', e => {
    if (e.target === backdrop && dismissible) backdrop._downOnBackdrop = true;
  });
  backdrop.addEventListener('click', e => {
    if (e.target === backdrop && dismissible && backdrop._downOnBackdrop) close(cancelValue);
    backdrop._downOnBackdrop = false;
  });
  root.appendChild(backdrop);
  const entry = { dismissible, cancelValue, enterValue, close: null, minimized: false, restore: () => restore() };
  let pill = null;
  function minimize() {
    entry.minimized = true;
    backdrop.classList.add('minimized');
    if (document.activeElement && dialog.contains(document.activeElement)) document.activeElement.blur();
    pill = h('button.modal-pill', { type: 'button', title: 'Volver a abrir' }, iconEl('chevronUp'), h('span', title || 'Volver'));
    pill.addEventListener('click', restore);
    backdrop.appendChild(pill);
  }
  function restore() {
    if (!entry.minimized) return;
    entry.minimized = false;
    backdrop.classList.remove('minimized');
    if (pill) pill.remove();
    pill = null;
    if (api.onRestore) api.onRestore();
  }
  let closed = false;
  function close(value) {
    if (closed) return;
    closed = true;
    const i = stack.indexOf(entry);
    if (i !== -1) stack.splice(i, 1);
    if (!stack.length) document.removeEventListener('keydown', onKey);
    backdrop.remove();
    resolveFn(value);
  }
  entry.close = close;
  if (!stack.length) document.addEventListener('keydown', onKey);
  stack.push(entry);
  if (onOpen) onOpen({ dialog, body: bodyEl, footer, close });
  const autofocus = dialog.querySelector('[autofocus]');
  if (autofocus) setTimeout(() => autofocus.focus(), 30);
  const api = { promise, close, el: dialog, body: bodyEl, footer, minimize, restore, onRestore: null };
  return api;
}

export function isModalOpen() {
  return stack.length > 0;
}

export function alertDialog(message, title = 'Aviso') {
  return openModal({ title, body: message, buttons: [{ label: 'Entendido', value: true, variant: 'btn-primary' }], enterValue: true }).promise;
}

export function confirmDialog(message, { title = '¿Seguro?', confirmLabel = 'Aceptar', cancelLabel = 'Cancelar', danger = false } = {}) {
  return openModal({
    title,
    body: message,
    cancelValue: false,
    enterValue: true,
    buttons: [
      { label: cancelLabel, value: false, variant: 'btn-ghost' },
      { label: confirmLabel, value: true, variant: danger ? 'btn-danger' : 'btn-primary' }
    ]
  }).promise;
}

export function promptDialog({ title, label, value = '', placeholder = '', confirmLabel = 'Guardar', hint = '' }) {
  const input = h('input.text-input', { type: 'text', value, placeholder, autofocus: true, autocomplete: 'off', enterkeyhint: 'done' });
  const body = h('div', h('label.field', h('span', label || ''), input), hint ? h('div.hint', hint) : null);
  const m = openModal({
    title,
    body,
    cancelValue: null,
    enterValue: () => input.value,
    buttons: [
      { label: 'Cancelar', value: null, variant: 'btn-ghost' },
      { label: confirmLabel, value: () => input.value, variant: 'btn-primary' }
    ]
  });
  setTimeout(() => {
    input.focus();
    input.select();
  }, 40);
  return m.promise;
}

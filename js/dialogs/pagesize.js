// Tamaño de la hoja a medida: campos de ancho × alto en la unidad que se quiera, y diálogo para
// cambiar el tamaño de las páginas de un documento ya creado.

import { PAPER_SIZES, SIZE_UNITS, PAGE_MIN, PAGE_MAX, clampPageSide } from '../model/paper.js';
import { h, iconEl } from '../ui/dom.js';
import { openModal } from '../ui/modal.js';
import { toast } from '../ui/toast.js';

const show = (px, unit) => {
  const u = SIZE_UNITS[unit];
  return String(Math.round((px / u.px) * 10 ** u.decimals) / 10 ** u.decimals).replace('.', ',');
};

/**
 * Campos «ancho × alto + unidad». `state` = { w, h, unit } con w y h en px de página (se modifica).
 * Devuelve { el, valid(), refresh() }; onChange se llama al escribir un valor válido.
 */
export function sizeFields(state, onChange = () => {}) {
  if (!SIZE_UNITS[state.unit]) state.unit = 'mm';
  const err = h('div.hint.size-error', { role: 'alert' });
  const bad = new Set();
  const field = key => {
    const input = h('input.text-input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': key === 'w' ? 'Ancho' : 'Alto' });
    input.addEventListener('input', () => {
      const v = parseFloat(input.value.trim().replace(',', '.')) * SIZE_UNITS[state.unit].px;
      const ok = /^\d+([.,]\d*)?$/.test(input.value.trim()) && v >= PAGE_MIN - 0.01 && v <= PAGE_MAX + 0.01;
      input.classList.toggle('invalid', !ok);
      if (ok) {
        bad.delete(key);
        state[key] = clampPageSide(v);
      } else bad.add(key);
      err.textContent = bad.size ? `Escribe un número entre ${show(PAGE_MIN, state.unit)} y ${show(PAGE_MAX, state.unit)} ${SIZE_UNITS[state.unit].label}.` : '';
      if (!bad.size) onChange();
    });
    return input;
  };
  const w = field('w');
  const hh = field('h');
  const refresh = () => {
    bad.clear();
    err.textContent = '';
    for (const [input, key] of [[w, 'w'], [hh, 'h']]) {
      input.value = show(state[key], state.unit);
      input.classList.remove('invalid');
    }
  };
  const unit = h('select.text-input', { 'aria-label': 'Unidad' }, ...Object.entries(SIZE_UNITS).map(([id, u]) => h('option', { value: id }, u.name)));
  unit.value = state.unit;
  unit.addEventListener('change', () => {
    state.unit = unit.value;
    refresh();
  });
  const swap = h('button.btn.btn-icon.btn-sm', { type: 'button', title: 'Intercambiar ancho y alto', 'aria-label': 'Intercambiar ancho y alto' }, iconEl('swap'));
  swap.addEventListener('click', () => {
    [state.w, state.h] = [state.h, state.w];
    refresh();
    onChange();
  });
  refresh();
  const el = h('div',
    h('div.page-size-row', h('label', h('span', 'Ancho'), w), swap, h('label', h('span', 'Alto'), hh), h('label', h('span', 'Unidad'), unit)),
    err);
  return { el, valid: () => !bad.size, refresh };
}

/**
 * Cambiar el tamaño de la página `index` o de todas las del documento. Se puede deshacer.
 * Con `add`, en vez de cambiarla añade después una página nueva con ese tamaño y el mismo papel.
 */
export async function openPageSizeDialog(pane, index = pane.viewer.currentPage, { add = false } = {}) {
  const session = pane.session;
  const ref = session.node.pages[index];
  if (!ref || session.readOnly) return null;
  const state = { w: ref.w, h: ref.h, unit: session.node.paper?.unit || 'mm', scope: 'page' };
  const fields = sizeFields(state, () => markPreset());
  const presets = h('div.segmented');
  const presetBtns = [];
  const markPreset = () => presetBtns.forEach(([b, p]) => b.classList.toggle('active', Math.abs(state.w - p.w) < 1 && Math.abs(state.h - p.h) < 1));
  for (const id of ['a6', 'a5', 'a4', 'a3', 'letter', 'square']) {
    const p = PAPER_SIZES[id];
    const b = h('button', { type: 'button' }, p.name);
    b.addEventListener('click', () => {
      state.w = p.w;
      state.h = p.h;
      fields.refresh();
      markPreset();
    });
    presetBtns.push([b, p]);
    presets.appendChild(b);
  }
  markPreset();
  const scope = h('div.segmented');
  for (const [id, label] of [['page', `Solo página ${index + 1}`], ['all', 'Todas las páginas']]) {
    const b = h('button', { type: 'button' }, label);
    b.classList.toggle('active', state.scope === id);
    b.addEventListener('click', () => {
      state.scope = id;
      scope.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
    });
    scope.appendChild(b);
  }
  return openModal({
    title: add ? 'Añadir página con otro tamaño' : 'Tamaño de la hoja',
    body: h('div',
      h('div.field', h('span', 'Medidas'), fields.el),
      h('div.field', h('span', 'O usa un tamaño normal'), presets),
      add ? null : h('div.field', h('span', 'Aplicar a'), scope),
      add ? null : h('div.hint', 'Lo que has escrito no cambia de tamaño. Si la hoja queda más pequeña, lo que no quepa se oculta, pero no se borra: vuelve al agrandarla.')),
    buttons: [
      { label: 'Cancelar', value: null, variant: 'btn-ghost' },
      { label: add ? 'Añadir página' : 'Aplicar', variant: 'btn-primary', value: true, onClick: async () => {
        if (!fields.valid()) return false;
        if (add) {
          const page = await session.getPage(ref.id);
          session.insertPage(index + 1, { w: state.w, h: state.h, bg: { ...page.bg } });
          requestAnimationFrame(() => pane.viewer.scrollToPage(index + 1, { smooth: true }));
          return undefined;
        }
        const ids = state.scope === 'all' ? session.node.pages.map(p => p.id) : [ref.id];
        const n = await session.setPagesSize(ids, state.w, state.h);
        if (n) toast(n === 1 ? 'Tamaño de la hoja cambiado' : `Tamaño cambiado en ${n} páginas`, { type: 'success', action: { label: 'Deshacer', fn: () => session.undo() } });
        return undefined;
      } }
    ]
  }).promise;
}

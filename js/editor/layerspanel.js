// Panel de capas: lista de arriba abajo, con ver/ocultar, bloquear, renombrar, ordenar, opacidad y eliminar.

import { MAX_LAYERS } from '../model/layers.js';
import { h, iconEl, clear } from '../ui/dom.js';
import { openPopover } from '../ui/popover.js';
import { openModal, promptDialog } from '../ui/modal.js';
import { toast } from '../ui/toast.js';

export function openLayersPanel(editor, anchor) {
  const pane = editor.activePane;
  if (!pane) return;
  editor.selection.clear();
  const session = pane.session;
  const ro = session.readOnly;
  const list = h('div.layer-list');
  const reopen = () => {
    if (editor.activePane && editor.activePane.session === session) openLayersPanel(editor, anchor);
  };
  const iconBtn = (name, title, onClick, { on = false, disabled = false, danger = false } = {}) => {
    const b = h(`button.btn.btn-icon${danger ? '.btn-danger-ghost' : ''}`, { type: 'button', title, 'aria-label': title, disabled }, iconEl(name));
    b.classList.toggle('layer-on', on);
    b.addEventListener('click', onClick);
    return b;
  };

  const render = () => {
    clear(list);
    const layers = session.layers;
    const active = session.activeLayer;
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      const isActive = l.id === active.id;
      const name = h('button.layer-name', { type: 'button', 'aria-pressed': isActive ? 'true' : 'false', title: 'Escribir en esta capa' }, h('span', l.name));
      name.addEventListener('click', () => session.setActiveLayer(l.id));
      const row = h('div.layer-row', { 'data-layer': l.id },
        iconBtn(l.hidden ? 'eyeOff' : 'eye', l.hidden ? `Mostrar «${l.name}»` : `Ocultar «${l.name}»`, () => session.updateLayer(l.id, { hidden: !l.hidden }), { disabled: ro }),
        name,
        iconBtn(l.locked ? 'lock' : 'unlock', l.locked ? `Desbloquear «${l.name}»` : `Bloquear «${l.name}»`, () => session.updateLayer(l.id, { locked: !l.locked }), { on: l.locked, disabled: ro }));
      row.classList.toggle('is-hidden', l.hidden);
      const item = h('div.layer-item', row);
      if (isActive) {
        item.classList.add('active');
        if (!ro) item.appendChild(details(l, i, layers.length));
      }
      list.appendChild(item);
    }
    add.disabled = ro || layers.length >= MAX_LAYERS;
  };

  function details(l, i, n) {
    const slider = h('input', { type: 'range', min: 5, max: 100, step: 5, value: Math.round(l.opacity * 100), 'aria-label': 'Opacidad de la capa' });
    const val = h('span.size-value', `${Math.round(l.opacity * 100)} %`);
    slider.addEventListener('input', () => { val.textContent = `${slider.value} %`; });
    slider.addEventListener('change', () => session.updateLayer(l.id, { opacity: slider.value / 100 }));
    return h('div.layer-details',
      h('div.size-row', h('span.layer-label', 'Opacidad'), slider, val),
      h('div.layer-actions',
        iconBtn('edit', 'Cambiar el nombre', async () => {
          const name = await promptDialog({ title: 'Nombre de la capa', label: 'Nombre', value: l.name });
          if (name && name.trim()) session.updateLayer(l.id, { name });
          reopen();
        }),
        iconBtn('chevronUp', 'Subir la capa', () => session.moveLayer(l.id, i + 1), { disabled: i === n - 1 }),
        iconBtn('chevronDown', 'Bajar la capa', () => session.moveLayer(l.id, i - 1), { disabled: i === 0 }),
        iconBtn('trash', 'Eliminar la capa', async () => {
          await deleteLayerDialog(session, l);
          reopen();
        }, { disabled: n === 1, danger: true })));
  }

  const add = h('button.btn.btn-ghost.btn-block', { type: 'button' }, iconEl('plus'), 'Nueva capa');
  add.addEventListener('click', () => session.addLayer());
  render();
  const off = session.on('layers', render);
  openPopover(anchor, h('div.tool-panel.layers-panel',
    h('h3', 'Capas'),
    list,
    add,
    h('div.hint', 'Las capas son las mismas en todas las páginas. Escribes, borras y seleccionas solo en la capa marcada.')
  ), { onClose: off });
}

/** Eliminar una capa: se elige si lo escrito en ella se conserva (pasa a otra) o se borra. */
async function deleteLayerDialog(session, layer) {
  const count = await session.countLayerItems(layer.id);
  const i = session.layers.findIndex(l => l.id === layer.id);
  const target = session.layers[i > 0 ? i - 1 : 1];
  if (!target) return;
  const choice = !count ? 'delete' : await openModal({
    title: `¿Eliminar la capa «${layer.name}»?`,
    body: `Tiene ${count === 1 ? '1 elemento' : `${count} elementos`} entre todas las páginas. Puedes conservarlo todo pasándolo a la capa «${target.name}», o borrarlo con la capa.`,
    buttons: [
      { label: 'Cancelar', value: null, variant: 'btn-ghost' },
      { label: 'Borrar todo', value: 'delete', variant: 'btn-danger' },
      { label: `Pasar a «${target.name}»`, value: 'move', variant: 'btn-primary' }
    ]
  }).promise;
  if (!choice) return;
  await session.deleteLayer(layer.id, choice === 'move' ? target.id : null);
  toast('Capa eliminada', { type: 'success', action: { label: 'Deshacer', fn: () => session.undo() } });
}

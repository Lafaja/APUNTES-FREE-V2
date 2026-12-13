// Editor de tabla y gráfica: tabla a la izquierda (o arriba en pantallas estrechas), opciones y vista
// previa en vivo. Devuelve la gráfica (ver render/chart.js) o undefined si se cancela.

import { h, iconEl } from '../ui/dom.js';
import { openModal } from '../ui/modal.js';
import { CHART_TYPES, normalizeChart, defaultChart, renderChartCanvas, seriesColor } from '../render/chart.js';

const MAX_ROWS = 100;
const MAX_COLS = 20;

export function chartDialog(initial = null, { title = 'Tabla y gráfica', confirmLabel = 'Insertar' } = {}) {
  const chart = normalizeChart(initial || defaultChart());
  // Copia propia de la tabla (no tocar la del objeto original hasta confirmar).
  chart.table = chart.table.map(r => [...r]);
  chart.colors = [...chart.colors];

  const preview = h('canvas.chart-preview');
  const tableWrap = h('div.chart-table-wrap');
  const xAxisRow = h('div.chart-axis-row');
  const pointsRow = h('label.chart-check');
  const joinRow = h('label.chart-check');

  let timer = 0;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(drawPreview, 60);
  };
  const drawPreview = () => {
    const c = renderChartCanvas(chart, Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)));
    preview.width = c.width;
    preview.height = c.height;
    preview.getContext('2d').drawImage(c, 0, 0);
    c.width = c.height = 0;
    xAxisRow.hidden = chart.type !== 'scatter';
    pointsRow.hidden = chart.type !== 'line';
    joinRow.hidden = chart.type !== 'scatter';
  };

  // ---------------- Tabla ----------------
  const renderTable = () => {
    const t = chart.table;
    const cols = t[0].length;
    const table = h('table.chart-table');
    t.forEach((row, i) => {
      const tr = h('tr');
      row.forEach((val, j) => {
        const input = h('input', {
          type: 'text',
          value: val,
          placeholder: i === 0 ? (j === 0 ? (chart.type === 'scatter' ? 'X' : 'Categoría') : `Serie ${j}`) : '',
          'aria-label': `Fila ${i + 1}, columna ${j + 1}`,
          autocomplete: 'off',
          spellcheck: 'false'
        });
        input.addEventListener('input', () => {
          t[i][j] = input.value;
          refresh();
        });
        input.addEventListener('paste', e => pasteGrid(e, i, j));
        input.addEventListener('keydown', e => moveFocus(e, i, j));
        const td = h(i === 0 ? 'th' : 'td', input);
        if (i === 0 && j > 0) {
          const color = h('input.chart-color', { type: 'color', value: seriesColor(chart, j - 1), title: 'Color de la serie' });
          color.addEventListener('input', () => {
            chart.colors[j - 1] = color.value;
            refresh();
          });
          td.prepend(color);
        }
        if (j === 0) td.classList.add('first-col');
        tr.appendChild(td);
      });
      table.appendChild(tr);
    });
    const btn = (label, ic, fn, disabled) => {
      const b = h('button.btn.btn-sm.btn-ghost', { type: 'button', disabled: !!disabled }, iconEl(ic), label);
      b.addEventListener('click', () => {
        fn();
        renderTable();
        refresh();
      });
      return b;
    };
    const rows = t.length - 1;
    const tools = h('div.chart-table-tools',
      btn('Fila', 'plus', () => t.push(Array.from({ length: cols }, () => '')), rows >= MAX_ROWS),
      btn('Fila', 'minus', () => t.pop(), rows <= 1),
      btn('Serie', 'plus', () => t.forEach((r, i) => r.push(i === 0 ? `Serie ${cols}` : '')), cols - 1 >= MAX_COLS),
      btn('Serie', 'minus', () => {
        t.forEach(r => r.pop());
        chart.colors.length = Math.min(chart.colors.length, cols - 2);
      }, cols <= 2));
    tableWrap.replaceChildren(h('div.chart-table-scroll', table), tools,
      h('p.chart-hint', 'Primera columna: nombres (o valores X en Dispersión XY). Se puede pegar una tabla copiada de Excel.'));
  };

  const cellInput = (i, j) => tableWrap.querySelectorAll('tr')[i]?.querySelectorAll('input[type=text]')[j];

  const moveFocus = (e, i, j) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation(); // que Enter no cierre la ventana
    if (i + 1 >= chart.table.length && chart.table.length - 1 < MAX_ROWS) {
      chart.table.push(Array.from({ length: chart.table[0].length }, () => ''));
      renderTable();
      refresh();
    }
    const next = cellInput(Math.min(i + 1, chart.table.length - 1), j);
    if (next) next.focus();
  };

  /** Pegar varias celdas (tabuladores y saltos de línea, como copia Excel) a partir de la celda (i, j). */
  const pasteGrid = (e, i, j) => {
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    if (!text || (!text.includes('\t') && !text.includes('\n'))) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map(l => l.split('\t'));
    const t = chart.table;
    const needCols = Math.min(MAX_COLS + 1, Math.max(t[0].length, j + Math.max(...lines.map(l => l.length))));
    for (const r of t) while (r.length < needCols) r.push('');
    lines.forEach((cells, di) => {
      const ri = i + di;
      if (ri > MAX_ROWS) return;
      while (t.length <= ri) t.push(Array.from({ length: needCols }, () => ''));
      cells.forEach((v, dj) => {
        if (j + dj < needCols) t[ri][j + dj] = v.trim();
      });
    });
    renderTable();
    refresh();
  };

  // ---------------- Opciones ----------------
  const segmented = (options, get, set) => {
    const seg = h('div.segmented');
    for (const o of options) {
      const b = h('button', { type: 'button' }, o.name);
      if (get() === o.id) b.classList.add('active');
      b.addEventListener('click', () => {
        seg.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
        set(o.id);
        renderTable(); // los textos de ayuda de la tabla cambian con el tipo
        refresh();
      });
      seg.appendChild(b);
    }
    return seg;
  };
  const text = (label, get, set, placeholder = '') => {
    const input = h('input.text-input', { type: 'text', value: get(), placeholder });
    input.addEventListener('input', () => {
      set(input.value);
      refresh();
    });
    return h('label.chart-field', h('span', label), input);
  };
  const check = (el, label, key) => {
    const input = h('input', { type: 'checkbox' });
    input.checked = !!chart[key];
    input.addEventListener('change', () => {
      chart[key] = input.checked;
      refresh();
    });
    el.replaceChildren(input, h('span', label));
    return el;
  };
  const axis = (row, label, ax) => {
    const f = key => {
      const input = h('input.text-input', { type: 'text', value: chart[ax][key], placeholder: 'auto', inputmode: 'decimal' });
      input.addEventListener('input', () => {
        chart[ax][key] = input.value;
        refresh();
      });
      return h('label.chart-field.small', h('span', key === 'min' ? 'Mínimo' : key === 'max' ? 'Máximo' : 'Paso'), input);
    };
    row.replaceChildren(h('div.chart-axis-title', label), f('min'), f('max'), f('step'));
    return row;
  };

  const options = h('div.chart-options',
    h('div.chart-field', h('span', 'Tipo'), segmented(CHART_TYPES, () => chart.type, v => (chart.type = v))),
    h('div.chart-field', h('span', 'Mostrar en la hoja'), segmented([{ id: 'chart', name: 'Gráfica' }, { id: 'table', name: 'Tabla' }, { id: 'both', name: 'Las dos' }], () => chart.show, v => (chart.show = v))),
    h('div.chart-field', h('span', 'Forma'), segmented([{ id: 'wide', name: 'Ancha' }, { id: 'square', name: 'Cuadrada' }, { id: 'tall', name: 'Alta' }], () => chart.size, v => (chart.size = v))),
    text('Título', () => chart.title, v => (chart.title = v), 'Sin título'),
    h('div.chart-row', text('Título eje X', () => chart.xLabel, v => (chart.xLabel = v)), text('Título eje Y', () => chart.yLabel, v => (chart.yLabel = v))),
    axis(h('div.chart-axis-row'), 'Escala del eje de valores (Y)', 'y'),
    axis(xAxisRow, 'Escala del eje X', 'x'),
    h('div.chart-checks',
      check(h('label.chart-check'), 'Cuadrícula', 'grid'),
      check(h('label.chart-check'), 'Leyenda', 'legend'),
      check(h('label.chart-check'), 'Valores sobre la gráfica', 'values'),
      check(pointsRow, 'Marcar los puntos', 'points'),
      check(joinRow, 'Unir los puntos', 'joinPoints'))
  );

  renderTable();
  const body = h('div.chart-dialog',
    h('div.chart-left', h('h3', 'Datos'), tableWrap),
    h('div.chart-right', h('div.chart-preview-box', preview), options));

  const result = () => normalizeChart(chart);
  const m = openModal({
    title,
    body,
    xwide: true,
    cancelValue: undefined,
    buttons: [
      { label: 'Cancelar', value: undefined, variant: 'btn-ghost' },
      { label: confirmLabel, value: () => result(), variant: 'btn-primary' }
    ]
  });
  drawPreview();
  return m.promise;
}

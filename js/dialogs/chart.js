// Editor de tabla y gráfica: vista previa en vivo y tabla a la izquierda, ajustes a la derecha (en
// pantallas estrechas, uno debajo de otro). En «Ejes» se elige qué columna va en el eje X, cuáles se
// dibujan en el Y y qué representa cada eje. Devuelve la gráfica (ver render/chart.js) o undefined si se cancela.

import { h, iconEl } from '../ui/dom.js';
import { openModal } from '../ui/modal.js';
import { toChartTable, guessTitles } from '../editor/tableread.js';
import { CHART_TYPES, normalizeChart, defaultChart, renderChartCanvas, seriesColor, colorSlot, plottedCols } from '../render/chart.js';

const MAX_ROWS = 100;
const MAX_COLS = 20;

export function chartDialog(initial = null, { title = 'Tabla y gráfica', confirmLabel = 'Insertar', readFromPage = null, cancelRead = null } = {}) {
  const chart = normalizeChart(initial || defaultChart());
  // Copia propia de la tabla (no tocar la del objeto original hasta confirmar).
  chart.table = chart.table.map(r => [...r]);
  chart.colors = [...chart.colors];

  const preview = h('canvas.chart-preview');
  const tableWrap = h('div.chart-table-wrap');
  const xAxisRow = h('div.chart-axis-row');
  const pointsRow = h('label.chart-check');
  const joinRow = h('label.chart-check');
  const axesBox = h('div.chart-axes');
  // «Leer de la hoja»: última lectura de una tabla escrita a mano (para cambiar «primera fila = títulos»).
  const readBar = h('div.chart-read-bar');
  readBar.hidden = true;
  let lastRead = null;
  let m = null;
  const xyHint = h('p.chart-xy-hint', 'Cada fila es un punto: pon su valor en el eje X y en el eje Y. Arriba de cada columna eliges qué eje es.');
  xyHint.hidden = chart.type !== 'scatter';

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
    if (xyHint) xyHint.hidden = chart.type !== 'scatter';
    pointsRow.hidden = chart.type !== 'line';
    joinRow.hidden = chart.type !== 'scatter';
  };

  // ---------------- Tabla ----------------
  const renderTable = () => {
    const t = chart.table;
    const cols = t[0].length;
    const plotted = new Set(plottedCols(chart));
    const table = h('table.chart-table');
    // Fila de papeles: qué es cada columna (eje X, eje Y o no se dibuja). Se cambia aquí mismo.
    const isXY = chart.type === 'scatter';
    const isPie = chart.type === 'pie';
    const roleRow = h('tr.chart-roles');
    for (let j = 0; j < cols; j++) {
      const role = j === chart.xCol ? 'x' : plotted.has(j) ? 'y' : 'off';
      const sel = h('select.chart-role', { 'aria-label': `Qué es la columna ${j + 1}` });
      const opts = [
        ['x', isXY ? 'Eje X (horizontal)' : isPie ? 'Nombres' : 'Categorías (eje X)'],
        ['y', isXY ? 'Eje Y (vertical)' : isPie ? 'Valores' : 'Serie (eje Y)'],
        ['off', 'No se dibuja']
      ];
      for (const [id, name] of opts) {
        const o = h('option', { value: id }, name);
        if (id === role) o.selected = true;
        sel.appendChild(o);
      }
      sel.classList.add(`is-${role}`);
      sel.addEventListener('change', () => {
        const on = new Set(plottedCols(chart));
        if (sel.value === 'x') {
          on.delete(j);
          if (chart.xCol !== j && role === 'x') on.add(chart.xCol);
          chart.xCol = j;
        } else {
          if (role === 'x') {
            // Quitar el eje X de esta columna: pasa a la primera otra columna.
            chart.xCol = j === 0 ? 1 : 0;
            on.delete(chart.xCol);
          }
          if (sel.value === 'y') on.add(j);
          else on.delete(j);
        }
        chart.yCols = [...on].filter(k => k !== chart.xCol).sort((a, b) => a - b);
        renderTable();
        refresh();
      });
      roleRow.appendChild(h('td.chart-role-cell', sel));
    }
    table.appendChild(roleRow);
    t.forEach((row, i) => {
      const tr = h('tr');
      row.forEach((val, j) => {
        const input = h('input', {
          type: 'text',
          value: val,
          placeholder: i === 0
            ? (chart.type === 'scatter' ? (j === chart.xCol ? 'Nombre del eje X' : 'Nombre del eje Y') : j === chart.xCol ? 'Categoría' : `Serie ${j}`)
            : chart.type === 'scatter' ? (j === chart.xCol ? 'x' : plotted.has(j) ? 'y' : '') : '',
          'aria-label': `Fila ${i + 1}, columna ${j + 1}`,
          autocomplete: 'off',
          spellcheck: 'false'
        });
        input.addEventListener('input', () => {
          t[i][j] = input.value;
          if (i === 0) renderAxes(); // los nombres de las columnas salen en «Ejes»
          refresh();
        });
        input.addEventListener('paste', e => pasteGrid(e, i, j));
        input.addEventListener('keydown', e => moveFocus(e, i, j));
        const td = h(i === 0 ? 'th' : 'td', input);
        if (i === 0 && plotted.has(j)) {
          const color = h('input.chart-color', { type: 'color', value: seriesColor(chart, colorSlot(j)), title: 'Color de la serie' });
          color.addEventListener('input', () => {
            chart.colors[colorSlot(j)] = color.value;
            refresh();
          });
          td.prepend(color);
        }
        if (j === chart.xCol) td.classList.add('first-col', 'is-x');
        else if (!plotted.has(j)) td.classList.add('is-off');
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
        chart.colors[colorSlot(cols - 1)] = '';
        if (chart.xCol >= cols - 1) chart.xCol = 0;
        if (Array.isArray(chart.yCols)) chart.yCols = chart.yCols.filter(j => j < cols - 1 && j !== chart.xCol);
      }, cols <= 2));
    tableWrap.replaceChildren(readBar, xyHint, h('div.chart-table-scroll', table), tools,
      h('p.chart-hint', 'La columna marcada en azul es el eje X; las grises no se dibujan (elígelas en «Ejes»). Se puede pegar una tabla copiada de Excel.'));
    renderAxes();
  };

  // ---------------- Leer una tabla escrita a mano en la hoja ----------------
  const applyRead = titles => {
    chart.table = toChartTable(lastRead, titles);
    chart.xCol = 0;
    chart.yCols = null;
    const box = h('input', { type: 'checkbox' });
    box.checked = titles;
    box.addEventListener('change', () => applyRead(box.checked));
    const unsure = chart.table.flat().some(v => v.includes('?'));
    readBar.replaceChildren(
      h('div.chart-read-msg', unsure
        ? 'Leída de la hoja. Revisa los números: donde pone «?» no la he entendido.'
        : 'Leída de la hoja. Revisa los números y corrige lo que haga falta.'),
      h('label.chart-check', box, h('span', 'La primera fila son títulos')));
    readBar.hidden = false;
    renderTable();
    refresh();
  };
  async function readPage() {
    m.minimize();
    m.onRestore = () => cancelRead && cancelRead(); // tocar la pastilla = dejarlo
    let read = null;
    try {
      read = await readFromPage();
    } catch (err) {
      console.error(err);
    }
    m.onRestore = null;
    m.restore();
    if (!read) return;
    lastRead = read;
    applyRead(guessTitles(read));
  }

  // ---------------- Ejes: qué columna va en X, cuáles en Y y qué es cada eje ----------------
  const colName = j => String(chart.table[0][j] || '').trim() || `Columna ${j + 1}`;
  const renderAxes = () => {
    const cols = chart.table[0].length;
    const isPie = chart.type === 'pie';
    // Eje X: una columna.
    const sel = h('select.text-input', { 'aria-label': 'Columna del eje X' });
    for (let j = 0; j < cols; j++) {
      const o = h('option', { value: String(j) }, colName(j));
      if (j === chart.xCol) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => {
      chart.xCol = Number(sel.value);
      if (Array.isArray(chart.yCols)) chart.yCols = chart.yCols.filter(j => j !== chart.xCol);
      renderTable();
      refresh();
    });
    // Eje Y: las columnas que se dibujan.
    const picks = h('div.chart-checks');
    const on = new Set(plottedCols(chart));
    for (let j = 0; j < cols; j++) {
      if (j === chart.xCol) continue;
      const input = h('input', { type: 'checkbox' });
      input.checked = on.has(j);
      input.addEventListener('change', () => {
        const next = new Set(plottedCols(chart));
        if (input.checked) next.add(j);
        else next.delete(j);
        chart.yCols = [...next].sort((a, b) => a - b);
        renderTable();
        refresh();
      });
      const dot = h('i.chart-dot', { style: { background: seriesColor(chart, colorSlot(j)) } });
      picks.appendChild(h('label.chart-check', input, dot, h('span', colName(j))));
    }
    const axisName = (key, ph) => {
      const input = h('input.text-input', { type: 'text', value: chart[key], placeholder: ph });
      input.addEventListener('input', () => {
        chart[key] = input.value;
        refresh();
      });
      return input;
    };
    axesBox.replaceChildren(
      h('div.chart-axis-block',
        h('div.chart-axis-title', isPie ? 'Nombres de las porciones' : chart.type === 'hbar' ? 'Eje de categorías (vertical)' : 'Eje X (horizontal)'),
        h('label.chart-field', h('span', 'Columna de la tabla'), sel),
        isPie ? '' : h('label.chart-field', h('span', 'Qué representa (p. ej. Deformación (%))'), axisName('xLabel', 'Sin nombre'))),
      h('div.chart-axis-block',
        h('div.chart-axis-title', isPie ? 'Valores' : chart.type === 'hbar' ? 'Eje de valores (horizontal)' : 'Eje Y (vertical)'),
        h('div.chart-field', h('span', isPie ? 'Columna que se reparte (la primera marcada)' : 'Columnas que se dibujan'), picks),
        isPie ? '' : h('label.chart-field', h('span', 'Qué representa (p. ej. Tensión (MPa))'), axisName('yLabel', 'Sin nombre'))));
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
    h('div.chart-field', h('span', 'Tipo'), segmented(CHART_TYPES, () => chart.type, v => {
      chart.type = v;
      // Puntos X‑Y con la tabla de ejemplo (meses): se cambia por una tabla de dos valores por punto.
      if (v === 'scatter' && JSON.stringify(chart.table) === JSON.stringify(defaultChart().table)) {
        chart.table = [['', ''], ...Array.from({ length: 6 }, () => ['', ''])];
        chart.xCol = 0;
        chart.yCols = null;
        chart.colors = [];
        chart.joinPoints = true;
        const join = joinRow.querySelector('input');
        if (join) join.checked = true;
      }
    })),
    h('div.chart-field', h('span', 'Mostrar en la hoja'), segmented([{ id: 'chart', name: 'Gráfica' }, { id: 'table', name: 'Tabla' }, { id: 'both', name: 'Las dos' }], () => chart.show, v => (chart.show = v))),
    h('div.chart-field', h('span', 'Forma'), segmented([{ id: 'wide', name: 'Ancha' }, { id: 'square', name: 'Cuadrada' }, { id: 'tall', name: 'Alta' }], () => chart.size, v => (chart.size = v))),
    text('Título', () => chart.title, v => (chart.title = v), 'Sin título'),
    h('div.chart-section', h('h3', 'Ejes'), axesBox),
    axis(h('div.chart-axis-row'), 'Escala del eje de valores (Y)', 'y'),
    axis(xAxisRow, 'Escala del eje X', 'x'),
    h('div.chart-checks',
      check(h('label.chart-check'), 'Cuadrícula', 'grid'),
      check(h('label.chart-check'), 'Leyenda', 'legend'),
      check(h('label.chart-check'), 'Valores sobre la gráfica', 'values'),
      check(pointsRow, 'Marcar los puntos', 'points'),
      check(joinRow, 'Unir los puntos', 'joinPoints'))
  );

  // «Datos» con el botón «Leer de la hoja» al lado, bien a la vista.
  const dataHead = h('div.chart-data-head', h('h3', 'Datos'));
  if (readFromPage) {
    const rb = h('button.btn.btn-sm.btn-primary.chart-read-btn', { type: 'button', title: 'Marca en la hoja la tabla que has escrito a mano y se rellenan los números' }, iconEl('capture'), 'Leer de la hoja');
    rb.addEventListener('click', readPage);
    dataHead.appendChild(rb);
  }
  renderTable();
  const body = h('div.chart-dialog',
    h('div.chart-left', h('div.chart-preview-box', preview), dataHead, tableWrap),
    h('div.chart-right', options));

  const result = () => normalizeChart(chart);
  m = openModal({
    title,
    body,
    xwide: true,
    minimizable: true,
    cancelValue: undefined,
    buttons: [
      { label: 'Cancelar', value: undefined, variant: 'btn-ghost' },
      { label: confirmLabel, value: () => result(), variant: 'btn-primary' }
    ]
  });
  drawPreview();
  return m.promise;
}

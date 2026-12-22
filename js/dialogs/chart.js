// Editor de tabla y gráfica: vista previa en vivo y tabla a la izquierda, ajustes a la derecha (en
// pantallas estrechas, uno debajo de otro). La tabla es siempre de tres columnas: nombre del punto
// (opcional) · valor en el eje X · valor en el eje Y; los títulos de los ejes se escriben en la cabecera.

import { h, iconEl } from '../ui/dom.js';
import { openModal } from '../ui/modal.js';
import { toChartTable, guessTitles } from '../editor/tableread.js';
import { CHART_TYPES, CHART_COLORS, normalizeChart, defaultChart, renderChartCanvas, seriesColor, COL_NAME, COL_X, COL_Y } from '../render/chart.js';

const MAX_ROWS = 100;
const COLS = 3;

export function chartDialog(initial = null, { title = 'Tabla y gráfica', confirmLabel = 'Insertar', readFromPage = null, cancelRead = null } = {}) {
  const chart = normalizeChart(initial || defaultChart());
  chart.table = chart.table.map(r => [...r]);
  chart.colors = [...chart.colors];

  const preview = h('canvas.chart-preview');
  const tableWrap = h('div.chart-table-wrap');
  const xAxisRow = h('div.chart-axis-row');
  const yAxisRow = h('div.chart-axis-row');
  const xyChecks = [h('label.chart-check'), h('label.chart-check'), h('label.chart-check')];
  const legendRow = h('label.chart-check');
  const colorRow = h('label.chart-field');
  const readBar = h('div.chart-read-bar');
  readBar.hidden = true;
  const typeHint = h('p.chart-xy-hint');
  let lastRead = null;
  let m = null;

  const isXY = () => chart.type === 'scatter';
  const isPie = () => chart.type === 'pie';

  let timer = 0;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(drawPreview, 60);
  };
  const drawPreview = () => {
    chart.table[0] = ['Nombre', chart.xLabel, chart.yLabel];
    const c = renderChartCanvas(chart, Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)));
    preview.width = c.width;
    preview.height = c.height;
    preview.getContext('2d').drawImage(c, 0, 0);
    c.width = c.height = 0;
    xAxisRow.hidden = !isXY();
    yAxisRow.hidden = isPie();
    for (const el of xyChecks) el.hidden = !isXY();
    legendRow.hidden = !isPie();
    colorRow.hidden = isPie();
    typeHint.textContent = isXY()
      ? 'Cada fila es un punto: su valor en el eje X y en el eje Y. El nombre es opcional (sale junto al punto).'
      : isPie()
        ? 'Cada fila es una porción: su nombre y su valor (en la columna del eje Y). El eje X no se usa.'
        : 'Cada fila es una columna de la gráfica: su nombre y su valor (eje Y). Si no tiene nombre, se usa el valor X.';
  };

  // ---------------- Tabla ----------------
  const renderTable = () => {
    const t = chart.table;
    const xUsed = isXY();
    const table = h('table.chart-table');
    // Cabecera: qué es cada columna. Las de los ejes se pueden escribir (son los títulos de los ejes).
    const headInput = (key, placeholder) => {
      const input = h('input', { type: 'text', value: chart[key], placeholder, autocomplete: 'off', spellcheck: 'false', 'aria-label': placeholder });
      input.addEventListener('input', () => {
        chart[key] = input.value;
        refresh();
      });
      return input;
    };
    table.appendChild(h('tr',
      h('th.first-col', h('div.chart-col-name', h('span', 'Nombre del punto'), h('small', 'opcional'))),
      h(`th${xUsed ? '' : '.is-off'}`, h('div.chart-col-tag', isXY() ? 'Eje X' : 'Eje X (no se usa)'), headInput('xLabel', 'p. ej. Deformación (%)')),
      h('th', h('div.chart-col-tag', isPie() ? 'Valor' : 'Eje Y'), headInput('yLabel', 'p. ej. Tensión (MPa)'))));
    for (let i = 1; i < t.length; i++) {
      const tr = h('tr');
      for (let j = 0; j < COLS; j++) {
        const input = h('input', {
          type: 'text',
          value: t[i][j],
          placeholder: j === COL_NAME ? '' : j === COL_X ? 'x' : 'y',
          inputmode: j === COL_NAME ? 'text' : 'decimal',
          'aria-label': `Punto ${i}, ${j === COL_NAME ? 'nombre' : j === COL_X ? 'valor X' : 'valor Y'}`,
          autocomplete: 'off',
          spellcheck: 'false'
        });
        input.addEventListener('input', () => {
          t[i][j] = input.value;
          refresh();
        });
        input.addEventListener('paste', e => pasteGrid(e, i, j));
        input.addEventListener('keydown', e => moveFocus(e, i, j));
        const td = h('td', input);
        if (j === COL_NAME) td.classList.add('first-col');
        if (j === COL_X && !xUsed) td.classList.add('is-off');
        tr.appendChild(td);
      }
      table.appendChild(tr);
    }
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
      btn('Punto', 'plus', () => t.push(['', '', '']), rows >= MAX_ROWS),
      btn('Punto', 'minus', () => t.pop(), rows <= 1),
      btn('Intercambiar X ⇄ Y', 'swap', () => {
        // Por si se han escrito al revés: cambia los valores y los títulos de los dos ejes.
        for (let i = 1; i < t.length; i++) [t[i][COL_X], t[i][COL_Y]] = [t[i][COL_Y], t[i][COL_X]];
        [chart.xLabel, chart.yLabel] = [chart.yLabel, chart.xLabel];
        t[0][COL_X] = chart.xLabel;
        t[0][COL_Y] = chart.yLabel;
        [chart.x, chart.y] = [chart.y, chart.x]; // y sus escalas (mínimo, máximo, paso)
        axis(xAxisRow, 'Escala del eje X', 'x');
        axis(yAxisRow, 'Escala del eje Y', 'y');
      }, !isXY()));
    tableWrap.replaceChildren(readBar, typeHint, h('div.chart-table-scroll', table), tools,
      h('p.chart-hint', 'Intro pasa al punto siguiente. Se puede pegar una tabla copiada de Excel (nombre · X · Y, o solo X · Y).'));
  };

  const cellInput = (i, j) => tableWrap.querySelectorAll('tr')[i]?.querySelectorAll('input[type=text]')[j];

  const moveFocus = (e, i, j) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation(); // que Enter no cierre la ventana
    if (i + 1 >= chart.table.length && chart.table.length - 1 < MAX_ROWS) {
      chart.table.push(['', '', '']);
      renderTable();
      refresh();
    }
    const next = cellInput(Math.min(i + 1, chart.table.length - 1), j);
    if (next) next.focus();
  };

  /** Pegar varias celdas (como copia Excel) a partir de la celda (i, j). Dos columnas desde el nombre = X · Y. */
  const pasteGrid = (e, i, j) => {
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    if (!text || (!text.includes('\t') && !text.includes('\n'))) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map(l => l.split('\t'));
    const width = Math.max(...lines.map(l => l.length));
    const start = j === COL_NAME && width === 2 ? COL_X : j;
    const t = chart.table;
    lines.forEach((cells, di) => {
      const ri = i + di;
      if (ri > MAX_ROWS) return;
      while (t.length <= ri) t.push(['', '', '']);
      cells.forEach((v, dj) => {
        if (start + dj < COLS) t[ri][start + dj] = v.trim();
      });
    });
    renderTable();
    refresh();
  };

  // ---------------- Leer una tabla escrita a mano en la hoja ----------------
  /** Lectura (filas × columnas) → tabla de tres columnas. Con dos columnas se entiende X · Y. */
  const applyRead = titles => {
    const raw = toChartTable(lastRead, titles);
    const w = raw[0].length;
    const pick = r => (w >= 3 ? [r[0], r[1], r[2]] : ['', r[0], r[1]]);
    const [head, ...rows] = raw.map(pick);
    if (titles) {
      if (head[COL_X]) chart.xLabel = head[COL_X];
      if (head[COL_Y]) chart.yLabel = head[COL_Y];
    }
    chart.table = [['Nombre', chart.xLabel, chart.yLabel], ...(rows.length ? rows : [['', '', '']])];
    const box = h('input', { type: 'checkbox' });
    box.checked = titles;
    box.addEventListener('change', () => applyRead(box.checked));
    const unsure = rows.flat().some(v => v.includes('?'));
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

  // ---------------- Opciones ----------------
  const segmented = (options, get, set) => {
    const seg = h('div.segmented');
    for (const o of options) {
      const b = h('button', { type: 'button' }, o.name);
      if (get() === o.id) b.classList.add('active');
      b.addEventListener('click', () => {
        seg.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
        set(o.id);
        renderTable(); // la cabecera y la ayuda cambian con el tipo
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
  // Color de la línea, los puntos o las columnas.
  const colorInput = h('input.chart-color', { type: 'color', value: seriesColor(chart, 0), title: 'Color' });
  colorInput.addEventListener('input', () => {
    chart.colors[0] = colorInput.value;
    refresh();
  });
  const swatches = h('div.chart-swatches');
  for (const c of CHART_COLORS.slice(0, 8)) {
    const sw = h('button.swatch', { type: 'button', style: { background: c }, title: c });
    sw.addEventListener('click', () => {
      chart.colors[0] = c;
      colorInput.value = c;
      refresh();
    });
    swatches.appendChild(sw);
  }
  colorRow.replaceChildren(h('span', 'Color'), h('div.chart-color-row', swatches, colorInput));

  const options = h('div.chart-options',
    h('div.chart-field', h('span', 'Tipo'), segmented(CHART_TYPES, () => chart.type, v => (chart.type = v))),
    h('div.chart-field', h('span', 'Mostrar en la hoja'), segmented([{ id: 'chart', name: 'Gráfica' }, { id: 'table', name: 'Tabla' }, { id: 'both', name: 'Las dos' }], () => chart.show, v => (chart.show = v))),
    h('div.chart-field', h('span', 'Forma'), segmented([{ id: 'wide', name: 'Ancha' }, { id: 'square', name: 'Cuadrada' }, { id: 'tall', name: 'Alta' }], () => chart.size, v => (chart.size = v))),
    text('Título', () => chart.title, v => (chart.title = v), 'Sin título'),
    colorRow,
    axis(xAxisRow, 'Escala del eje X', 'x'),
    axis(yAxisRow, 'Escala del eje Y', 'y'),
    h('div.chart-checks',
      check(h('label.chart-check'), 'Cuadrícula', 'grid'),
      check(h('label.chart-check'), 'Valores sobre la gráfica', 'values'),
      check(xyChecks[0], 'Unir los puntos', 'joinPoints'),
      check(xyChecks[1], 'Marcar los puntos', 'points'),
      check(xyChecks[2], 'Nombres de los puntos', 'labels'),
      check(legendRow, 'Leyenda', 'legend'))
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

  const result = () => {
    chart.table[0] = ['Nombre', chart.xLabel, chart.yLabel];
    return normalizeChart(chart);
  };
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

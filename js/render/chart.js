// Tablas y gráficas (estilo Excel, básico). Se guardan en la página como una imagen normal con un
// campo `chart` que tiene la tabla y las opciones; así se mueven, escalan, exportan y copian como
// cualquier imagen, y al tocar «Editar gráfica» se vuelve a abrir el editor con los datos.

export const CHART_TYPES = [
  { id: 'scatter', name: 'Puntos X‑Y' },
  { id: 'bar', name: 'Columnas' },
  { id: 'hbar', name: 'Barras' },
  { id: 'pie', name: 'Circular' }
];
export const CHART_COLORS = ['#2563eb', '#dc2626', '#16a34a', '#f59e0b', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#475569', '#ea580c'];
export const CHART_SIZES = { wide: [800, 500], square: [600, 600], tall: [560, 700] };

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// La tabla es siempre de tres columnas: nombre del punto (opcional) · valor en el eje X · valor en el
// eje Y. La primera fila guarda los títulos (['Nombre', título del eje X, título del eje Y]).
export const COL_NAME = 0;
export const COL_X = 1;
export const COL_Y = 2;

export function defaultChart() {
  return {
    v: 2,
    type: 'scatter',
    title: '',
    xLabel: '',
    yLabel: '',
    table: [
      ['Nombre', '', ''],
      ['', '0', '0'],
      ['', '1', '2'],
      ['', '2', '3'],
      ['', '3', '5'],
      ['', '4', '4']
    ],
    colors: [],
    x: { min: '', max: '', step: '' },
    y: { min: '', max: '', step: '' },
    grid: true,
    legend: false, // solo en Circular
    values: false,
    points: true, // marcar los puntos
    joinPoints: true, // unir los puntos con una línea (en el orden de la tabla)
    labels: true, // escribir el nombre de cada punto a su lado
    show: 'chart', // 'chart' | 'table' | 'both'
    size: 'wide'
  };
}

const str = (v, max = 200) => (v == null ? '' : String(v).slice(0, max));

/** Gráficas de antes (v1: una columna de nombres y varias series) → tabla de tres columnas. */
function migrateV1(c) {
  const rows = Array.isArray(c.table) ? c.table.filter(Array.isArray) : [];
  if (!rows.length) return null;
  const head = rows[0];
  const n = Math.max(...rows.map(r => r.length));
  const xc = Number.isInteger(c.xCol) && c.xCol < n ? c.xCol : 0;
  let yc = Array.isArray(c.yCols) && c.yCols.length ? c.yCols[0] : -1;
  if (!(yc >= 0 && yc < n && yc !== xc)) yc = xc === 0 ? 1 : 0;
  const type = c.type === 'line' ? 'scatter' : c.type;
  const xy = c.type === 'scatter';
  const body = rows.slice(1).map((r, i) => {
    if (xy) return ['', str(r[xc], 80), str(r[yc], 80)];
    if (c.type === 'line') return [str(r[xc], 80), String(i + 1), str(r[yc], 80)];
    return [str(r[xc], 80), '', str(r[yc], 80)];
  });
  const xLabel = str(c.xLabel) || (xy ? str(head[xc]) : '');
  const yLabel = str(c.yLabel) || (head.length > 2 ? '' : str(head[yc]));
  return { type, xLabel, yLabel, table: [['Nombre', xLabel, yLabel], ...body], colors: [Array.isArray(c.colors) ? c.colors[yc === 0 ? 20 : yc - 1] || '' : ''], joinPoints: c.type === 'line' ? true : !!c.joinPoints };
}

/** Datos guardados (posiblemente viejos o dañados) → gráfica válida. Nunca lanza. */
export function normalizeChart(c) {
  const d = defaultChart();
  if (!c || typeof c !== 'object') return d;
  if (c.v !== 2) {
    const m = migrateV1(c);
    c = m ? { ...c, ...m, v: 2 } : { ...c, v: 2, table: d.table };
  }
  const out = { ...d };
  out.type = CHART_TYPES.some(t => t.id === c.type) ? c.type : d.type;
  out.title = str(c.title);
  out.xLabel = str(c.xLabel);
  out.yLabel = str(c.yLabel);
  if (Array.isArray(c.table) && c.table.length > 1) {
    const rows = c.table.slice(0, 101).filter(Array.isArray);
    out.table = rows.map(r => [0, 1, 2].map(i => str(r[i], 80)));
  }
  out.table[0] = ['Nombre', out.xLabel, out.yLabel];
  if (out.table.length < 2) out.table.push(['', '', '']);
  out.colors = Array.isArray(c.colors) ? c.colors.slice(0, 4).map(x => (/^#[0-9a-f]{3,8}$/i.test(x) ? x : '')) : [];
  for (const ax of ['x', 'y']) {
    const a = c[ax] && typeof c[ax] === 'object' ? c[ax] : {};
    out[ax] = { min: str(a.min, 20), max: str(a.max, 20), step: str(a.step, 20) };
  }
  for (const k of ['grid', 'legend', 'values', 'points', 'joinPoints', 'labels']) out[k] = typeof c[k] === 'boolean' ? c[k] : d[k];
  out.show = ['chart', 'table', 'both'].includes(c.show) ? c.show : d.show;
  out.size = CHART_SIZES[c.size] ? c.size : d.size;
  return out;
}

/** «3,5» o «3.5» → 3.5; vacío o texto → null. */
export function parseNum(s) {
  if (s == null) return null;
  const t = String(s).trim().replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function fmtNum(n) {
  if (!Number.isFinite(n)) return '';
  const a = Math.abs(n);
  const digits = a >= 1000 ? 0 : a >= 10 ? 2 : a >= 1 ? 3 : 4;
  return n.toLocaleString('es-ES', { maximumFractionDigits: digits });
}

export function seriesColor(chart, i = 0) {
  return chart.colors[i] || CHART_COLORS[i % CHART_COLORS.length];
}

/** Puntos de la tabla: nombres, valores X e Y. `cats` = nombre del punto o, si no tiene, su valor X. */
function readData(chart) {
  const body = chart.table.slice(1).filter(r => r.some(c => String(c).trim() !== ''));
  const names = body.map(r => String(r[COL_NAME]).trim());
  const xs = body.map(r => parseNum(r[COL_X]));
  const ys = body.map(r => parseNum(r[COL_Y]));
  const cats = body.map((r, i) => names[i] || String(r[COL_X]).trim());
  const series = [{ name: chart.yLabel.trim() || 'Valores', col: 0, values: ys }];
  return { cats, series, xs, names };
}

/** Escala «bonita» (pasos 1, 2, 5 × 10ⁿ) o la que haya puesto el usuario. */
function scale(axis, dataMin, dataMax, includeZero = true) {
  let lo = dataMin;
  let hi = dataMax;
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = 0; hi = 1; }
  if (includeZero) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  if (hi === lo) { hi = lo + 1; }
  const umin = parseNum(axis.min);
  const umax = parseNum(axis.max);
  const ustep = parseNum(axis.step);
  const raw = (hi - lo) / 5;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  let step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  let min = umin != null ? umin : Math.floor(lo / step) * step;
  let max = umax != null ? umax : Math.ceil(hi / step) * step;
  if (max <= min) max = min + step;
  if (ustep != null && ustep > 0 && (max - min) / ustep <= 60) step = ustep;
  else if (umin != null || umax != null) {
    const r2 = (max - min) / 5;
    const p2 = Math.pow(10, Math.floor(Math.log10(r2)));
    const m2 = r2 / p2;
    step = (m2 <= 1 ? 1 : m2 <= 2 ? 2 : m2 <= 5 ? 5 : 10) * p2;
  }
  const ticks = [];
  const first = Math.ceil((min - 1e-9 * step) / step) * step;
  for (let v = first; v <= max + 1e-9 * step && ticks.length < 61; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return { min, max, step, ticks };
}

function textFit(ctx, text, maxW) {
  let t = String(text);
  if (ctx.measureText(t).width <= maxW) return t;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

/** Tamaño en píxeles lógicos del dibujo completo (gráfica, tabla o ambas). */
export function chartPixelSize(chart) {
  const [w, h] = CHART_SIZES[chart.size] || CHART_SIZES.wide;
  if (chart.show === 'chart') return { w, h };
  const rows = sheetTable(chart).length;
  const tableH = 24 + rows * 30;
  if (chart.show === 'table') return { w, h: Math.max(80, tableH) };
  return { w, h: h + tableH };
}

/** Dibuja en un canvas nuevo a `pxRatio` píxeles por unidad. */
export function renderChartCanvas(raw, pxRatio = 2) {
  const chart = normalizeChart(raw);
  const { w, h } = chartPixelSize(chart);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * pxRatio);
  canvas.height = Math.round(h * pxRatio);
  const ctx = canvas.getContext('2d');
  ctx.scale(pxRatio, pxRatio);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  const [cw, chh] = CHART_SIZES[chart.size];
  if (chart.show === 'table') drawTable(ctx, chart, 0, 0, w);
  else {
    drawChart(ctx, chart, 0, 0, cw, chh);
    if (chart.show === 'both') drawTable(ctx, chart, 0, chh, w);
  }
  return canvas;
}

/** Tabla tal como sale en la hoja: sin filas vacías, sin la columna de nombres si no hay ninguno y sin
 *  la de X en columnas/barras/circular si está vacía. */
function sheetTable(chart) {
  const body = chart.table.slice(1).filter(r => r.some(c => String(c).trim() !== ''));
  const cols = [];
  if (body.some(r => String(r[COL_NAME]).trim())) cols.push(COL_NAME);
  if (chart.type === 'scatter' || body.some(r => String(r[COL_X]).trim())) cols.push(COL_X);
  cols.push(COL_Y);
  const head = { [COL_NAME]: 'Nombre', [COL_X]: chart.xLabel.trim() || 'X', [COL_Y]: chart.yLabel.trim() || 'Y' };
  return [cols.map(j => head[j]), ...body.map(r => cols.map(j => r[j]))];
}

function drawTable(ctx, chart, x0, y0, w) {
  const rows = sheetTable(chart);
  const cols = rows[0].length;
  const pad = 16;
  const rowH = 30;
  const cw = (w - pad * 2) / cols;
  const nameCol = rows[0][0] === 'Nombre';
  ctx.save();
  ctx.translate(x0, y0 + 12);
  ctx.textBaseline = 'middle';
  for (let i = 0; i < rows.length; i++) {
    const y = i * rowH;
    if (i === 0) {
      ctx.fillStyle = '#e5edff';
      ctx.fillRect(pad, y, w - pad * 2, rowH);
    } else if (i % 2 === 0) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(pad, y, w - pad * 2, rowH);
    }
    for (let j = 0; j < cols; j++) {
      const v = rows[i][j];
      const isName = nameCol && j === 0;
      const num = i > 0 && !isName && parseNum(v) != null;
      ctx.font = `${i === 0 || isName ? 700 : 400} 15px ${FONT}`;
      ctx.fillStyle = '#0f172a';
      const txt = textFit(ctx, num ? fmtNum(parseNum(v)) : v, cw - 12);
      ctx.textAlign = num ? 'right' : 'left';
      ctx.fillText(txt, num ? pad + (j + 1) * cw - 6 : pad + j * cw + 6, y + rowH / 2);
    }
  }
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1;
  ctx.strokeRect(pad + 0.5, 0.5, w - pad * 2 - 1, rows.length * rowH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  for (let i = 1; i < rows.length; i++) { ctx.moveTo(pad, i * rowH + 0.5); ctx.lineTo(w - pad, i * rowH + 0.5); }
  for (let j = 1; j < cols; j++) { const x = Math.round(pad + j * cw) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, rows.length * rowH); }
  ctx.stroke();
  ctx.restore();
}

function drawChart(ctx, chart, x0, y0, W, H) {
  const { cats, series, xs, names } = readData(chart);
  ctx.save();
  ctx.translate(x0, y0);
  let top = 16;
  if (chart.title.trim()) {
    ctx.font = `700 22px ${FONT}`;
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(textFit(ctx, chart.title, W - 40), W / 2, top);
    top += 36;
  }
  // Leyenda (arriba, en una o varias líneas).
  const legendItems = chart.type === 'pie' ? cats.map((c, i) => ({ name: c, color: CHART_COLORS[i % CHART_COLORS.length] })) : series.map(s => ({ name: s.name, color: seriesColor(chart, s.col) }));
  if (chart.legend && chart.type === 'pie' && legendItems.length) {
    ctx.font = `500 14px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const lines = [[]];
    let lw = 0;
    for (const it of legendItems) {
      const iw = 22 + Math.min(160, ctx.measureText(it.name).width) + 16;
      if (lw + iw > W - 40 && lines[lines.length - 1].length) { lines.push([]); lw = 0; }
      lines[lines.length - 1].push({ ...it, iw });
      lw += iw;
    }
    for (const line of lines.slice(0, 3)) {
      const total = line.reduce((a, b) => a + b.iw, 0);
      let x = (W - total) / 2;
      for (const it of line) {
        ctx.fillStyle = it.color;
        ctx.fillRect(x, top + 3, 14, 14);
        ctx.fillStyle = '#334155';
        ctx.fillText(textFit(ctx, it.name, 160), x + 20, top + 10);
        x += it.iw;
      }
      top += 22;
    }
    top += 6;
  }
  if (chart.type === 'pie') drawPie(ctx, chart, cats, series, 16, top, W - 32, H - top - 16);
  else drawAxes(ctx, chart, cats, series, xs, names, top, W, H);
  ctx.restore();
}

function drawPie(ctx, chart, cats, series, x, y, w, h) {
  const s = series[0];
  const vals = s ? s.values.map(v => (v != null && v > 0 ? v : 0)) : [];
  const total = vals.reduce((a, b) => a + b, 0);
  const r = Math.max(10, Math.min(w, h) / 2 - 30);
  const cx = x + w / 2;
  const cy = y + h / 2;
  if (!total) {
    ctx.font = `500 15px ${FONT}`;
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.fillText('Escribe números positivos en la columna del eje Y', cx, cy);
    return;
  }
  let a = -Math.PI / 2;
  vals.forEach((v, i) => {
    if (!v) return;
    const da = (v / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, a, a + da);
    ctx.closePath();
    ctx.fillStyle = CHART_COLORS[i % CHART_COLORS.length];
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();
    const mid = a + da / 2;
    const pct = (v / total) * 100;
    if (pct >= 4) {
      ctx.font = `700 14px ${FONT}`;
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = chart.values ? fmtNum(v) : `${fmtNum(Math.round(pct * 10) / 10)} %`;
      ctx.fillText(label, cx + Math.cos(mid) * r * 0.65, cy + Math.sin(mid) * r * 0.65);
    }
    a += da;
  });
}

function drawAxes(ctx, chart, cats, series, xs, names, top, W, H) {
  const horizontal = chart.type === 'hbar';
  const isXY = chart.type === 'scatter';
  const xLab = chart.xLabel.trim();
  const yLab = chart.yLabel.trim();
  const vals = series.flatMap(s => s.values).filter(v => v != null);
  const vs = scale(chart.y, Math.min(...vals), Math.max(...vals), chart.type === 'bar' || chart.type === 'hbar');
  const xVals = xs.filter(v => v != null);
  const xsScale = isXY ? scale(chart.x, Math.min(...xVals), Math.max(...xVals), false) : null;

  ctx.font = `400 13px ${FONT}`;
  const valueLabelW = Math.max(...vs.ticks.map(t => ctx.measureText(fmtNum(t)).width), 10);
  const catLabelW = horizontal ? Math.min(140, Math.max(10, ...cats.map(c => ctx.measureText(String(c)).width))) : 0;
  const left = 16 + (yLab ? 26 : 0) + (horizontal ? catLabelW : valueLabelW) + 10;
  const right = W - 24;
  const bottom = H - 16 - (xLab ? 26 : 0) - 24;
  const plotW = Math.max(10, right - left);
  const plotH = Math.max(10, bottom - top);

  // Posición de un valor en el eje de valores.
  const vPos = v => (horizontal ? left + ((v - vs.min) / (vs.max - vs.min)) * plotW : bottom - ((v - vs.min) / (vs.max - vs.min)) * plotH);
  const xPos = v => left + ((v - xsScale.min) / (xsScale.max - xsScale.min)) * plotW;

  // Cuadrícula y números del eje de valores.
  ctx.lineWidth = 1;
  ctx.textBaseline = 'middle';
  for (const t of vs.ticks) {
    const p = Math.round(vPos(t)) + 0.5;
    if (chart.grid) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      if (horizontal) { ctx.moveTo(p, top); ctx.lineTo(p, bottom); } else { ctx.moveTo(left, p); ctx.lineTo(right, p); }
      ctx.stroke();
    }
    ctx.fillStyle = '#475569';
    if (horizontal) { ctx.textAlign = 'center'; ctx.fillText(fmtNum(t), p, bottom + 14); } else { ctx.textAlign = 'right'; ctx.fillText(fmtNum(t), left - 8, p); }
  }
  if (isXY) {
    for (const t of xsScale.ticks) {
      const p = Math.round(xPos(t)) + 0.5;
      if (chart.grid) {
        ctx.strokeStyle = '#e2e8f0';
        ctx.beginPath();
        ctx.moveTo(p, top);
        ctx.lineTo(p, bottom);
        ctx.stroke();
      }
      ctx.fillStyle = '#475569';
      ctx.textAlign = 'center';
      ctx.fillText(fmtNum(t), p, bottom + 14);
    }
  }

  // Ejes.
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.stroke();
  // Línea del cero si el eje no empieza en 0.
  if (vs.min < 0 && vs.max > 0) {
    const z = Math.round(vPos(0)) + 0.5;
    ctx.beginPath();
    if (horizontal) { ctx.moveTo(z, top); ctx.lineTo(z, bottom); } else { ctx.moveTo(left, z); ctx.lineTo(right, z); }
    ctx.stroke();
  }

  // Títulos de los ejes.
  ctx.fillStyle = '#0f172a';
  ctx.font = `600 14px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (xLab) ctx.fillText(textFit(ctx, xLab, plotW), left + plotW / 2, H - 14);
  if (yLab) {
    ctx.save();
    ctx.translate(30, top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(textFit(ctx, yLab, plotH), 0, -4);
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(left - 6, top - 6, plotW + 12, plotH + 12);
  ctx.clip();
  const n = cats.length;
  ctx.font = `600 12px ${FONT}`;
  if (isXY) {
    for (const s of series) {
      const color = seriesColor(chart, s.col);
      // En el orden de la tabla (así se pueden dibujar curvas que vuelven hacia atrás).
      const pts = s.values.map((v, i) => (v != null && xs[i] != null ? [xPos(xs[i]), vPos(v), v, names[i], xs[i]] : null)).filter(Boolean);
      if (chart.joinPoints && pts.length > 1) strokePath(ctx, pts, color);
      if (chart.points || !chart.joinPoints) for (const p of pts) dot(ctx, p[0], p[1], color);
      if (chart.values) for (const p of pts) valueLabel(ctx, `(${fmtNum(p[4])}; ${fmtNum(p[2])})`, p[0], p[1] - 10, 'center');
      if (chart.labels) {
        ctx.font = `700 13px ${FONT}`;
        for (const p of pts) {
          if (!p[3]) continue;
          // Cerca del borde derecho, el nombre va a la izquierda del punto.
          const toLeft = p[0] + 8 + ctx.measureText(p[3]).width > right;
          valueLabel(ctx, p[3], toLeft ? p[0] - 8 : p[0] + 8, p[1] + (chart.values ? 12 : -10), toLeft ? 'right' : 'left');
        }
        ctx.font = `600 12px ${FONT}`;
      }
    }
  } else if (chart.type === 'line') {
    const slot = plotW / Math.max(1, n);
    for (const s of series) {
      const color = seriesColor(chart, s.col);
      const pts = s.values.map((v, i) => (v != null ? [left + slot * (i + 0.5), vPos(v), v] : null));
      // Huecos sin dato cortan la línea.
      let run = [];
      for (const p of [...pts, null]) {
        if (p) run.push(p);
        else { if (run.length > 1) strokePath(ctx, run, color); run = []; }
      }
      if (chart.points) for (const p of pts) if (p) dot(ctx, p[0], p[1], color);
      if (chart.values) for (const p of pts) if (p) valueLabel(ctx, fmtNum(p[2]), p[0], p[1] - 10, 'center');
    }
  } else {
    const slot = (horizontal ? plotH : plotW) / Math.max(1, n);
    const k = Math.max(1, series.length);
    const barW = (slot * 0.75) / k;
    const base = vPos(Math.max(vs.min, Math.min(vs.max, 0)));
    series.forEach((s, si) => {
      ctx.fillStyle = seriesColor(chart, s.col);
      s.values.forEach((v, i) => {
        if (v == null) return;
        const off = slot * i + slot * 0.125 + barW * si;
        const p = vPos(v);
        if (horizontal) {
          const y = top + off;
          ctx.fillStyle = seriesColor(chart, s.col);
          ctx.fillRect(Math.min(base, p), y, Math.abs(p - base), barW - 1);
          if (chart.values) valueLabel(ctx, fmtNum(v), v >= 0 ? p + 4 : p - 4, y + barW / 2, v >= 0 ? 'left' : 'right');
        } else {
          const x = left + off;
          ctx.fillStyle = seriesColor(chart, s.col);
          ctx.fillRect(x, Math.min(base, p), barW - 1, Math.abs(p - base));
          if (chart.values) valueLabel(ctx, fmtNum(v), x + barW / 2, v >= 0 ? p - 9 : p + 11, 'center');
        }
      });
    });
  }
  ctx.restore();

  // Nombres de las categorías.
  if (!isXY) {
    ctx.font = `400 13px ${FONT}`;
    ctx.fillStyle = '#334155';
    ctx.textBaseline = 'middle';
    const slot = (horizontal ? plotH : plotW) / Math.max(1, n);
    const every = horizontal ? 1 : Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 46))));
    cats.forEach((c, i) => {
      if (i % every) return;
      if (horizontal) {
        ctx.textAlign = 'right';
        ctx.fillText(textFit(ctx, c, catLabelW), left - 8, top + slot * (i + 0.5));
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(textFit(ctx, c, slot * every - 4), left + slot * (i + 0.5), bottom + 14);
      }
    });
  }
}

function strokePath(ctx, pts, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.stroke();
}

function dot(ctx, x, y, color) {
  ctx.beginPath();
  ctx.arc(x, y, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function valueLabel(ctx, text, x, y, align) {
  ctx.font = `600 12px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#fff';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = '#0f172a';
  ctx.fillText(text, x, y);
}

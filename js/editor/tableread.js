// Lectura de tablas escritas a mano con el lápiz (sin internet): de los trazos de una zona de la
// página saca filas, columnas y el número de cada celda. Reconoce cifras 0–9, coma/punto decimal y
// signo menos con el reconocedor $P (nube de puntos: da igual el orden y el sentido de los trazos).
// Lo que no se parece a ninguna cifra sale como «?» para que el usuario lo corrija.

const N = 32; // puntos por figura al comparar

// ---------------------------------------------------------------------------
// Plantillas (coordenadas 0–100, y hacia abajo). Cada cifra con varias formas de escribirla.
// ---------------------------------------------------------------------------

const ellipse = (cx, cy, rx, ry, from = -Math.PI / 2, turns = 1, n = 24) => {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = from + (i / n) * Math.PI * 2 * turns;
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return out;
};

const TEMPLATES = {
  0: [[ellipse(50, 50, 35, 50)], [ellipse(50, 50, 25, 50)], [ellipse(50, 50, 42, 50)]],
  1: [
    [[[50, 0], [50, 100]]],
    [[[28, 25], [50, 0], [50, 100]]],
    [[[28, 25], [50, 0], [50, 100]], [[28, 100], [72, 100]]],
    [[[35, 15], [55, 0], [45, 100]]]
  ],
  2: [
    [[[15, 25], [25, 8], [50, 0], [75, 8], [85, 28], [75, 50], [15, 100], [85, 100]]],
    [[[15, 20], [35, 2], [65, 2], [80, 20], [70, 45], [20, 95], [15, 100], [50, 92], [88, 98]]]
  ],
  3: [
    [[[15, 10], [50, 0], [80, 15], [75, 40], [45, 50], [80, 60], [85, 80], [70, 97], [40, 100], [15, 90]]],
    [[[15, 0], [80, 0], [45, 42], [78, 55], [85, 78], [70, 97], [40, 100], [15, 90]]]
  ],
  4: [
    [[[60, 0], [10, 65], [90, 65]], [[65, 30], [65, 100]]],
    [[[20, 0], [12, 60], [90, 60]], [[70, 0], [70, 100]]],
    [[[65, 100], [65, 0], [10, 65], [90, 65]]],
    [[[20, 0], [12, 60], [70, 60], [70, 0], [70, 100]]]
  ],
  5: [
    [[[80, 0], [25, 0], [20, 45], [50, 38], [78, 50], [85, 72], [72, 95], [45, 100], [15, 90]]],
    [[[22, 0], [18, 45], [50, 38], [78, 50], [85, 72], [72, 95], [45, 100], [15, 90]], [[22, 0], [80, 0]]]
  ],
  6: [
    [[[75, 5], [50, 0], [25, 15], [12, 50], [15, 80], [35, 100], [65, 100], [85, 82], [82, 62], [60, 50], [35, 52], [15, 70]]],
    [[[65, 0], [30, 40], [15, 72], [25, 95], [50, 100], [75, 92], [82, 72], [65, 55], [40, 55], [18, 70]]]
  ],
  7: [
    [[[10, 0], [90, 0], [40, 100]]],
    [[[10, 0], [90, 0], [40, 100]], [[30, 50], [75, 50]]],
    [[[10, 12], [12, 0], [90, 0], [50, 55], [40, 100]]]
  ],
  8: [
    [[[75, 15], [50, 0], [25, 10], [25, 35], [50, 48], [78, 65], [78, 90], [50, 100], [22, 90], [22, 65], [50, 48], [75, 33], [75, 15]]],
    [ellipse(50, 25, 25, 25, Math.PI / 2), ellipse(50, 74, 30, 26, -Math.PI / 2)],
    [[[70, 12], [45, 0], [25, 18], [48, 45], [80, 70], [55, 100], [22, 78], [52, 48], [72, 25], [70, 12]]]
  ],
  9: [
    [[[80, 25], [65, 5], [40, 0], [20, 15], [20, 40], [40, 52], [65, 48], [82, 25], [80, 100]]],
    [[...ellipse(50, 25, 30, 25, 0)], [[80, 10], [80, 100]]],
    [[[80, 25], [65, 5], [40, 0], [20, 15], [20, 40], [40, 52], [65, 48], [82, 25], [78, 70], [60, 95], [35, 100]]]
  ]
};

// Letras habituales en títulos («Tiempo», «Temp», «Ene»…): si una figura se parece más a una de estas
// que a una cifra, no es un número («?»). Se dejan fuera las que se confunden con cifras (o, l, s, z, g, q, b).
const LETTERS = [
  [[[50, 0], [10, 100]], [[50, 0], [90, 100]], [[28, 60], [72, 60]]], // A
  [[[80, 0], [20, 0], [20, 100], [80, 100]], [[20, 50], [65, 50]]], // E
  [[[80, 0], [20, 0], [20, 100]], [[20, 50], [65, 50]]], // F
  [[[20, 0], [20, 100]], [[80, 0], [80, 100]], [[20, 50], [80, 50]]], // H
  [[[10, 100], [15, 0], [50, 70], [85, 0], [90, 100]]], // M
  [[[15, 100], [15, 0], [85, 100], [85, 0]]], // N
  [[[20, 100], [20, 0], [65, 0], [80, 25], [65, 50], [20, 50], [80, 100]]], // R
  [[[20, 100], [20, 0], [65, 0], [82, 25], [65, 50], [20, 50]]], // P
  [[[10, 0], [90, 0]], [[50, 0], [50, 100]]], // T
  [[[10, 0], [50, 100], [90, 0]]], // V
  [[[5, 0], [27, 100], [50, 30], [73, 100], [95, 0]]], // W
  [[[10, 0], [90, 100]], [[90, 0], [10, 100]]], // X
  [[[10, 0], [50, 50], [90, 0]], [[50, 50], [50, 100]]], // Y
  [[[20, 0], [20, 100]], [[80, 0], [20, 55], [80, 100]]], // K
  [[...ellipse(45, 62, 32, 36, 0)], [[78, 28], [80, 100]]], // a
  [[[80, 35], [55, 25], [25, 40], [18, 70], [35, 95], [60, 100], [82, 88]]], // c
  [[[18, 60], [82, 58], [75, 32], [50, 25], [22, 40], [15, 70], [35, 95], [62, 100], [82, 88]]], // e
  [[[20, 0], [20, 100]], [[20, 55], [45, 35], [75, 42], [80, 100]]], // h
  [[[15, 100], [15, 30]], [[15, 50], [40, 30], [75, 35], [80, 100]]], // n
  [[[10, 100], [10, 30]], [[10, 45], [30, 28], [45, 45], [45, 100]], [[45, 45], [65, 28], [85, 45], [88, 100]]], // m
  [[[15, 100], [15, 30]], [[15, 55], [40, 32], [75, 30]]], // r
  [[[15, 25], [18, 80], [40, 100], [65, 95], [82, 70]], [[82, 25], [85, 100]]], // u
  [[[15, 25], [50, 100], [85, 25]]], // v
  [[[45, 0], [42, 85], [55, 100], [80, 92]], [[15, 30], [80, 30]]], // t
  [[[20, 30], [20, 130]], [[20, 45], [45, 28], [75, 38], [80, 65], [60, 92], [20, 85]]], // p
  [[[15, 40], [30, 25], [50, 40], [50, 100]], [[50, 40], [70, 25], [85, 40], [85, 100]]] // m de dos arcos
];

// ---------------------------------------------------------------------------
// $P (Vatavu, Anthony y Wobbrock, 2012)
// ---------------------------------------------------------------------------

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function pathLength(pts) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].id === pts[i - 1].id) d += dist(pts[i - 1], pts[i]);
  return d;
}

function resample(input, n) {
  const pts = input.map(p => ({ ...p }));
  const I = pathLength(pts) / (n - 1);
  if (!(I > 0)) return null;
  let D = 0;
  const out = [{ ...pts[0] }];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].id !== pts[i - 1].id) continue;
    const d = dist(pts[i - 1], pts[i]);
    if (D + d >= I && d > 0) {
      const t = (I - D) / d;
      const q = { x: pts[i - 1].x + t * (pts[i].x - pts[i - 1].x), y: pts[i - 1].y + t * (pts[i].y - pts[i - 1].y), id: pts[i].id };
      out.push(q);
      pts.splice(i, 0, q);
      D = 0;
    } else D += d;
  }
  while (out.length < n) out.push({ ...pts[pts.length - 1] });
  return out.slice(0, n);
}

function normalize(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const size = Math.max(maxX - minX, maxY - minY) || 1;
  let cx = 0, cy = 0;
  const s = pts.map(p => ({ x: (p.x - minX) / size, y: (p.y - minY) / size, id: p.id }));
  for (const p of s) { cx += p.x; cy += p.y; }
  cx /= s.length;
  cy /= s.length;
  return s.map(p => ({ x: p.x - cx, y: p.y - cy, id: p.id }));
}

function cloudDistance(a, b, start) {
  const matched = new Array(b.length).fill(false);
  let sum = 0;
  let i = start;
  do {
    let index = -1;
    let min = Infinity;
    for (let j = 0; j < b.length; j++) {
      if (matched[j]) continue;
      const d = dist(a[i], b[j]);
      if (d < min) { min = d; index = j; }
    }
    matched[index] = true;
    sum += (1 - ((i - start + a.length) % a.length) / a.length) * min;
    i = (i + 1) % a.length;
  } while (i !== start);
  return sum;
}

function cloudMatch(a, b) {
  const step = Math.max(1, Math.floor(Math.pow(a.length, 0.5)));
  let min = Infinity;
  for (let i = 0; i < a.length; i += step) min = Math.min(min, cloudDistance(a, b, i), cloudDistance(b, a, i));
  return min;
}

/** Trazos [[[x,y],...], ...] → nube normalizada de N puntos (o null si no tiene longitud). */
export function toCloud(strokes) {
  const pts = [];
  strokes.forEach((s, id) => s.forEach(([x, y]) => pts.push({ x, y, id })));
  if (pts.length < 2) return null;
  const r = resample(pts, N);
  return r ? normalize(r) : null;
}

let CLOUDS = null;
function templates() {
  if (CLOUDS) return CLOUDS;
  CLOUDS = [];
  for (const [digit, variants] of Object.entries(TEMPLATES)) {
    for (const v of variants) {
      const c = toCloud(v);
      if (c) CLOUDS.push({ digit, cloud: c });
    }
  }
  for (const v of LETTERS) {
    const c = toCloud(v);
    if (c) CLOUDS.push({ digit: '?', cloud: c });
  }
  return CLOUDS;
}

/** Peor parecido que aún se acepta como cifra (por encima → «?»). */
export const REJECT = 4.2;

/** Cifra más parecida a unos trazos: { ch, d } (d = distancia; menos es mejor). */
export function recognizeDigit(strokes) {
  const c = toCloud(strokes);
  if (!c) return { ch: '?', d: Infinity };
  let best = { ch: '?', d: Infinity };
  for (const t of templates()) {
    const d = cloudMatch(c, t.cloud);
    if (d < best.d) best = { ch: t.digit, d };
  }
  if (best.d > REJECT) best = { ch: '?', d: best.d };
  return best;
}

// ---------------------------------------------------------------------------
// De trazos de la página a tabla
// ---------------------------------------------------------------------------

function strokeLines(s) {
  const p = s.pts;
  const line = [];
  for (let i = 0; i + 1 < p.length; i += 3) line.push([p[i], p[i + 1]]);
  return line;
}

function boxOf(lines) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of lines) for (const [x, y] of l) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

const percentile = (arr, q) => {
  const a = [...arr].sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : 0;
};

/** Agrupa intervalos [a, b] que se solapan; devuelve las bandas [{a, b}] ordenadas. */
function bands(intervals, minOverlap = 0) {
  const s = [...intervals].sort((x, y) => x.a - y.a);
  const out = [];
  for (const iv of s) {
    const last = out[out.length - 1];
    if (last && iv.a < last.b - minOverlap * Math.min(iv.b - iv.a, last.b - last.a)) last.b = Math.max(last.b, iv.b);
    else out.push({ a: iv.a, b: iv.b });
  }
  return out;
}

/**
 * Trazos de la página (los de la zona marcada) → { rows: [[{ text, bad }]], H } o null si no hay nada.
 * `bad` = la celda tiene alguna figura que no se parece a una cifra.
 */
export function readTableFromStrokes(strokes) {
  let items = strokes
    .filter(s => s && s.pts && s.pts.length >= 3 && s.t !== 'shape' && s.t !== 'highlighter')
    .map(s => {
      const lines = [strokeLines(s)];
      return { lines, b: boxOf(lines) };
    });
  if (!items.length) return null;
  // Altura típica de una cifra (los puntos y guiones bajan la mediana: se coge algo por encima).
  let H = percentile(items.map(i => i.b.h), 0.65);
  if (!(H > 0)) H = percentile(items.map(i => Math.max(i.b.w, i.b.h)), 0.65) || 10;
  // Fuera las líneas de la cuadrícula dibujada a mano (muy largas respecto a una cifra).
  items = items.filter(({ b }) => !((b.w > 3.5 * H && b.h < 1.3 * H) || (b.h > 2.6 * H && b.w < 1.3 * H) || (b.w > 3.5 * H && b.h > 2.6 * H)));
  if (!items.length) return null;
  H = percentile(items.map(i => i.b.h), 0.65) || H;
  const small = it => Math.max(it.b.w, it.b.h) < 0.3 * H;

  // Figuras: trazos que se solapan en horizontal (el 4 o el 5 de dos trazos). Los puntos van aparte.
  const parent = items.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < items.length; i++) {
    if (small(items[i])) continue;
    for (let j = i + 1; j < items.length; j++) {
      if (small(items[j])) continue;
      const a = items[i].b, b = items[j].b;
      const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
      const narrow = Math.max(0.15 * H, Math.min(a.w, b.w));
      const gapY = Math.max(a.minY, b.minY) - Math.min(a.maxY, b.maxY);
      // El estrecho (el palo de un 4, la barra de un 7) cae dentro del ancho del otro.
      const [n, wde] = a.w < b.w ? [a, b] : [b, a];
      const inside = n.cx >= wde.minX - 0.05 * H && n.cx <= wde.maxX + 0.05 * H;
      if ((ox >= 0.4 * narrow || inside) && gapY < 0.4 * H) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  items.forEach((it, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(...it.lines);
  });
  const glyphs = [...groups.values()].map(lines => ({ lines, b: boxOf(lines) }));

  // Filas: bandas verticales de las figuras grandes; las pequeñas van a la fila más cercana.
  const big = glyphs.filter(g => g.b.h >= 0.45 * H);
  const rowBands = bands((big.length ? big : glyphs).map(g => ({ a: g.b.minY, b: g.b.maxY })), 0.3);
  const rows = rowBands.map(() => []);
  for (const g of glyphs) {
    let best = 0, bd = Infinity;
    rowBands.forEach((r, i) => {
      const d = g.b.cy < r.a ? r.a - g.b.cy : g.b.cy > r.b ? g.b.cy - r.b : 0;
      if (d < bd) { bd = d; best = i; }
    });
    rows[best].push(g);
  }

  // Celdas: dentro de cada fila, un hueco horizontal grande separa celdas.
  const cellRows = rows.map(gs => {
    gs.sort((a, b) => a.b.minX - b.b.minX);
    const cells = [];
    let cur = null;
    let prev = null;
    const tiny = g => Math.max(g.b.w, g.b.h) < 0.3 * H; // coma o punto: va pegado a su número
    for (const g of gs) {
      const limit = prev && (tiny(g) || tiny(prev)) ? 1.5 * H : 0.9 * H;
      prev = g;
      if (cur && g.b.minX - cur.maxX <= limit) {
        cur.glyphs.push(g);
        cur.maxX = Math.max(cur.maxX, g.b.maxX);
      } else {
        cur = { glyphs: [g], minX: g.b.minX, maxX: g.b.maxX };
        cells.push(cur);
      }
    }
    return cells;
  }).filter(r => r.length);
  if (!cellRows.length) return null;

  // Columnas: bandas horizontales de las celdas (sin la primera fila si hay más, que suele llevar
  // títulos largos que unirían columnas); luego cada celda a la columna con la que más se solapa.
  const src = cellRows.length >= 3 ? cellRows.slice(1) : cellRows;
  const colBands = bands(src.flat().map(c => ({ a: c.minX, b: c.maxX })));
  const colOf = c => {
    let best = 0, bo = -Infinity;
    colBands.forEach((band, i) => {
      const o = Math.min(band.b, c.maxX) - Math.max(band.a, c.minX);
      const d = o > 0 ? o : -Math.min(Math.abs(c.minX - band.b), Math.abs(band.a - c.maxX));
      if (d > bo) { bo = d; best = i; }
    });
    return best;
  };

  const readCell = cell => {
    let text = '';
    let bad = 0;
    let n = 0;
    for (const g of cell.glyphs) {
      const { w, h } = g.b;
      let ch;
      if (Math.max(w, h) < 0.3 * H) ch = ','; // punto o coma decimal
      else if (h < 0.3 * H && w >= 0.25 * H) ch = '-';
      else if (g.lines.length === 1 && w < 0.22 * h && h > 0.5 * H) ch = '1';
      else ch = recognizeDigit(g.lines).ch;
      if (ch === '?') bad++;
      n++;
      text += ch;
    }
    // Separadores sueltos al principio o al final no tienen sentido en un número.
    text = text.replace(/^,+|,+$/g, '');
    return { text, bad: bad > 0, mostlyBad: bad * 2 > n };
  };

  const out = cellRows.map(cells => {
    const row = colBands.map(() => ({ text: '', bad: false, mostlyBad: false }));
    for (const c of cells) {
      const k = colOf(c);
      const r = readCell(c);
      if (row[k].text) {
        row[k].text += ' ' + r.text;
        row[k].bad = row[k].bad || r.bad;
        row[k].mostlyBad = row[k].mostlyBad || r.mostlyBad;
      } else row[k] = r;
    }
    return row;
  });
  return { rows: out, H };
}

/**
 * Resultado de la lectura → tabla de la gráfica (primera fila = títulos).
 * `firstRowTitles`: la primera fila escrita son títulos (si son palabras, se dejan en blanco para
 * escribirlos). Las celdas que casi no se reconocen quedan vacías; las dudosas, con «?».
 */
export function toChartTable(read, firstRowTitles) {
  const cols = Math.max(2, ...read.rows.map(r => r.length));
  const cellText = c => (c.mostlyBad ? '' : c.text);
  const pad = r => Array.from({ length: cols }, (_, j) => (r[j] ? cellText(r[j]) : ''));
  let head;
  let body = read.rows;
  if (firstRowTitles) {
    head = Array.from({ length: cols }, (_, j) => {
      const c = read.rows[0][j];
      return c && !c.bad ? c.text : '';
    });
    body = read.rows.slice(1);
  } else head = Array.from({ length: cols }, () => '');
  const rows = body.map(pad).filter(r => r.some(v => v)); // filas que no se han entendido nada, fuera
  if (!rows.length) rows.push(Array.from({ length: cols }, () => ''));
  return [head, ...rows];
}

/** ¿Parece que la primera fila son títulos? (figuras que no son cifras o muchas celdas vacías). */
export function guessTitles(read) {
  if (read.rows.length < 2) return false;
  const first = read.rows[0];
  return first.some(c => c.bad) || first.filter(c => !c.text).length > first.length / 2;
}

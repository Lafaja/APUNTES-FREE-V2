// Herramientas de dibujo: pluma/subrayador, borrador y formas.
// Todas dibujan la vista previa en la capa superpuesta (overlay) del visor y, al terminar,
// confirman el cambio en la sesión (que lo guarda y lo añade al historial).

import { makeStroke, strokeBBox, strokeHitByEraser, splitStrokeByEraser, rectsIntersect, pointInPolygon } from '../model/stroke.js';
import { drawLiveStroke, liveStrokePainter, drawStroke, BRUSHES, thinningFor } from '../render/ink.js';
import { settings, timing } from '../core/settings.js';
import { visibleGroups, setItemLayer } from '../model/layers.js';
import { recognizeShape } from './recognize.js';
import { findRegion, flatArea } from './fill.js';
import { withCopies } from './symmetry.js';

// Formas perfectas: si el lápiz se queda quieto `shapeSnapDelay` ms al final de un trazo (moviéndose
// menos de `shapeSnapTolerance` píxeles de pantalla), se intenta reconocer. Ambos en Ajustes → Tiempos.
const SNAP_MIN_PX = 30; // tamaño mínimo en pantalla para convertir (evita convertir letras)

/** Pinta en la capa superpuesta con coordenadas de página; `copies` repite el dibujo en el modo simetría. */
function withPageClip(viewer, pageIndex, fn, copies = false) {
  const ctx = viewer.octx;
  const m = viewer.overlayTransform(pageIndex);
  ctx.save();
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  const ref = viewer.session.node.pages[pageIndex];
  if (ref) {
    ctx.beginPath();
    ctx.rect(0, 0, ref.w, ref.h);
    ctx.clip();
  }
  try {
    fn(ctx);
    for (const m of copies ? viewer.guides.symMats(pageIndex) : []) {
      ctx.save();
      ctx.transform(...m);
      fn(ctx);
      ctx.restore();
    }
  } finally {
    ctx.restore();
  }
}

/**
 * Trazo "perfecto" (forma reconocida, arco del compás…) con el color y grosor de la pluma `preset`.
 * `xy` = [x, y, x, y, …] en coordenadas de página.
 */
/** Añade a la página lo dibujado y, en el modo simetría, sus copias (un solo deshacer). */
export function addDrawn(viewer, pageIndex, strokes, label) {
  const ref = viewer.session.node.pages[pageIndex];
  const mats = viewer.guides.symMats(pageIndex);
  viewer.session.addStrokes(ref.id, mats.length ? withCopies(strokes, mats, ref) : strokes, { origin: viewer, label });
}

export function presetShapeStroke(preset, xy, closed, sh, zoom) {
  const b = BRUSHES[preset.t] || BRUSHES.pen;
  const flat = [];
  for (let i = 0; i + 1 < xy.length; i += 2) flat.push(xy[i], xy[i + 1], 0.5);
  if (preset.t === 'highlighter') {
    // El subrayador conserva su aspecto (translúcido y por debajo de la tinta).
    return makeStroke({ t: 'highlighter', c: preset.c, w: preset.w, pts: densifyFlat(flat, closed, 3 / zoom), np: true });
  }
  const extra = { sh };
  if (closed) extra.closed = 1;
  if (b.alpha < 1) extra.a = b.alpha;
  if (preset.ds && preset.ds !== 'solid') extra.ds = preset.ds;
  // perfect-freehand dibuja un grosor de ~√2 × tamaño con presión media: la forma usa el mismo grosor visual.
  const w = Math.max(0.5, preset.w * b.sizeMul * Math.SQRT2 * (b.simulate ? 0.8 : 1));
  return makeStroke({ t: 'shape', c: preset.c, w, pts: flat, np: true, extra });
}

const CURVE_GAP_PX = 3; // separación en pantalla entre muestras a partir de la cual se rellena con curva
const CORNER_COS = 0.5; // giro de más de 60° = esquina hecha a propósito: no se redondea

/**
 * Si el lápiz entrega pocas muestras (trazo rápido, tablet ocupada), el trazo salía a tramos rectos.
 * Rellena los huecos con una curva que pasa por todas las muestras. `pts` = [x, y, p, …].
 */
export function fillSparse(pts, gap) {
  const n = pts.length / 3;
  if (n < 3) return pts;
  const X = i => pts[i * 3];
  const Y = i => pts[i * 3 + 1];
  const len = i => Math.hypot(X(i + 1) - X(i), Y(i + 1) - Y(i));
  // Dirección de la curva en la muestra i (unitaria), o null en los extremos y en las esquinas.
  const tangent = i => {
    if (i <= 0 || i >= n - 1) return null;
    const a = len(i - 1);
    const b = len(i);
    if (!a || !b) return null;
    const ux = (X(i) - X(i - 1)) / a, uy = (Y(i) - Y(i - 1)) / a;
    const vx = (X(i + 1) - X(i)) / b, vy = (Y(i + 1) - Y(i)) / b;
    if (ux * vx + uy * vy < CORNER_COS) return null;
    // El tramo corto pesa más: es el que mejor indica la dirección en ese punto.
    const tx = ux * b + vx * a, ty = uy * b + vy * a;
    const m = Math.hypot(tx, ty);
    return m ? [tx / m, ty / m] : null;
  };
  const out = [pts[0], pts[1], pts[2]];
  for (let i = 0; i < n - 1; i++) {
    const L = len(i);
    if (L > gap) {
      const t0 = tangent(i);
      const t1 = tangent(i + 1);
      if (t0 || t1) {
        const cx = (X(i + 1) - X(i)) / L, cy = (Y(i + 1) - Y(i)) / L;
        // Extremo sin dirección propia: la simétrica de la otra punta respecto al tramo (arco), salvo esquina.
        const mirror = t => {
          const k = 2 * (t[0] * cx + t[1] * cy);
          return [k * cx - t[0], k * cy - t[1]];
        };
        const a = t0 || (i === 0 ? mirror(t1) : [cx, cy]);
        const b = t1 || (i === n - 2 ? mirror(t0) : [cx, cy]);
        const steps = Math.min(24, Math.ceil(L / gap));
        for (let k = 1; k < steps; k++) {
          const u = k / steps, u2 = u * u, u3 = u2 * u;
          const h0 = 2 * u3 - 3 * u2 + 1, h1 = u3 - 2 * u2 + u, h2 = 3 * u2 - 2 * u3, h3 = u3 - u2;
          out.push(
            h0 * X(i) + h1 * L * a[0] + h2 * X(i + 1) + h3 * L * b[0],
            h0 * Y(i) + h1 * L * a[1] + h2 * Y(i + 1) + h3 * L * b[1],
            pts[i * 3 + 2] * (1 - u) + pts[i * 3 + 5] * u
          );
        }
      }
    }
    out.push(pts[i * 3 + 3], pts[i * 3 + 4], pts[i * 3 + 5]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pluma / subrayador
// ---------------------------------------------------------------------------

export class PenTool {
  constructor(editor) {
    this.editor = editor;
    this.modifies = true;
    // Sin puntos predichos: se dibujaban como un tramo recto por delante de la punta.
    this.usesPrediction = false;
    this.live = null;
    this.raf = 0;
  }

  begin(ctx) {
    const preset = this.editor.activePreset();
    this.ctx = ctx;
    this.minDist = 0.4 / ctx.viewer.zoom;
    // Junto al borde de una regla, escuadra… el trazo sigue ese borde.
    this.guide = ctx.viewer.guides ? ctx.viewer.guides.snapper(ctx.pageIndex, ctx.clientX, ctx.clientY) : null;
    if (this.guide) {
      const g = this.guide({ x: ctx.x, y: ctx.y, p: ctx.p });
      ctx = { ...ctx, x: g.x, y: g.y };
      this.ctx = ctx;
    }
    this.live = { t: preset.t, c: preset.c, w: preset.w, np: ctx.np ? 1 : 0, pts: [ctx.x, ctx.y, ctx.p] };
    const th = thinningFor(preset.t, settings.get('pressure'));
    if (th !== undefined) this.live.th = th;
    if (preset.ds && preset.ds !== 'solid' && preset.t !== 'highlighter') this.live.ds = preset.ds;
    this.predicted = null;
    this.startTime = performance.now();
    this.snapped = null;
    this.snapEdit = null;
    this.holdAnchor = { x: ctx.x, y: ctx.y };
    if (!this.guide) this.armHold();
    this.render();
  }

  // ---------------- Formas perfectas (mantener el lápiz quieto) ----------------

  armHold() {
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
    if (!settings.get('shapeSnap')) return;
    this.holdTimer = setTimeout(() => this.onHold(), timing('shapeSnapDelay'));
  }

  onHold() {
    this.holdTimer = null;
    if (!this.live || this.snapped) return;
    const zoom = this.ctx.viewer.zoom;
    const shape = recognizeShape(this.live.pts, { minSize: SNAP_MIN_PX / zoom });
    if (!shape) return;
    this.snapEdit = editableShape(shape);
    this.snapped = this.shapeStroke(shape);
    if (navigator.vibrate) try { navigator.vibrate(10); } catch {}
    this.render();
  }

  /** Trazo "perfecto" con el mismo color y grosor que la pluma activa. */
  shapeStroke(shape) {
    return presetShapeStroke(this.live, shape.pts, shape.closed, shape.type, this.ctx.viewer.zoom);
  }

  move(points, predicted) {
    if (!this.live) return;
    const pts = this.live.pts;
    if (this.guide) {
      points = points.map(this.guide);
      predicted = null;
    }
    // Si el lápiz se mueve de verdad, se sigue dibujando a mano (y se deshace la forma si la había).
    const tol = timing('shapeSnapTolerance') / this.ctx.viewer.zoom;
    // Línea o círculo ya perfectos: seguir moviendo el lápiz los ajusta (ángulo/largo o tamaño).
    if (this.snapped && this.snapEdit && points.length) {
      const p = points[points.length - 1];
      if (Math.hypot(p.x - this.holdAnchor.x, p.y - this.holdAnchor.y) > tol || this.snapEdit.moved) {
        this.snapEdit.moved = true;
        this.snapped = this.shapeStroke(adjustShape(this.snapEdit, p));
        this.scheduleRender();
      }
      return;
    }
    for (const p of points) {
      if (!this.guide && Math.hypot(p.x - this.holdAnchor.x, p.y - this.holdAnchor.y) > tol) {
        this.holdAnchor = { x: p.x, y: p.y };
        if (this.snapped) this.snapped = null;
        this.snapEdit = null;
        this.armHold();
      }
    }
    for (const p of points) {
      const n = pts.length;
      const dx = p.x - pts[n - 3];
      const dy = p.y - pts[n - 2];
      if (dx * dx + dy * dy < this.minDist * this.minDist) {
        // Mismo sitio: actualizar la presión para que la punta responda.
        pts[n - 1] = Math.max(pts[n - 1], p.p);
        continue;
      }
      pts.push(p.x, p.y, p.p);
    }
    this.predicted = predicted;
    this.scheduleRender();
  }

  /** Muestras del trazo sin tramos rectos (junto a una regla o con grosor según la velocidad, tal cual). */
  smooth(s) {
    if (this.guide || (s.np && BRUSHES[s.t]?.simulate)) return s.pts;
    return fillSparse(s.pts, CURVE_GAP_PX / this.ctx.viewer.zoom);
  }

  scheduleRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  render() {
    const { viewer, pageIndex } = this.ctx;
    viewer.clearOverlay();
    if (!this.live) return;
    let s = this.live;
    if (this.predicted && this.predicted.length) {
      const extra = [];
      for (const p of this.predicted) extra.push(p.x, p.y, s.pts[s.pts.length - 1]);
      s = { ...s, pts: s.pts.concat(extra) };
    }
    if (this.snapped) {
      withPageClip(viewer, pageIndex, c => drawLiveStroke(c, this.snapped), true);
      if (this.snapEdit) drawSnapLabel(viewer, pageIndex, this.snapEdit);
      return;
    }
    s = { ...s, pts: this.smooth(s) };
    // Un solo punto: dibujar un punto visible.
    if (s.pts.length === 3) s.pts = [s.pts[0], s.pts[1], s.pts[2], s.pts[0] + 0.01, s.pts[1] + 0.01, s.pts[2]];
    withPageClip(viewer, pageIndex, liveStrokePainter(s), true);
  }

  end(lastPoint) {
    if (!this.live) return;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
    const { viewer, pageIndex } = this.ctx;
    const live = this.live;
    this.live = null;
    if (this.snapped) {
      const shape = this.snapped;
      this.snapped = null;
      this.snapEdit = null;
      addDrawn(viewer, pageIndex, [shape], 'Forma');
      this.editor.afterStroke(viewer, pageIndex, strokeBBox(shape));
      requestAnimationFrame(() => {
        if (!this.live) viewer.clearOverlay();
      });
      return;
    }
    if (lastPoint && this.guide) lastPoint = this.guide(lastPoint);
    if (lastPoint) {
      const n = live.pts.length;
      const dx = lastPoint.x - live.pts[n - 3];
      const dy = lastPoint.y - live.pts[n - 2];
      if (dx * dx + dy * dy >= this.minDist * this.minDist) live.pts.push(lastPoint.x, lastPoint.y, live.pts[n - 1]);
    }
    let pts = this.smooth(live);
    if (pts.length === 3) pts = [pts[0], pts[1], pts[2], pts[0] + 0.05, pts[1] + 0.05, pts[2]];
    const extra = {};
    if (live.th !== undefined) extra.th = live.th;
    if (live.ds) extra.ds = live.ds;
    const stroke = makeStroke({ t: live.t, c: live.c, w: live.w, pts, np: !!live.np, extra });
    addDrawn(viewer, pageIndex, [stroke], 'Trazo');
    this.editor.afterStroke(viewer, pageIndex, strokeBBox(stroke));
    // Borrar la vista previa en el siguiente frame (evita parpadeos con canvas desincronizado).
    requestAnimationFrame(() => {
      if (!this.live) viewer.clearOverlay();
    });
  }

  cancel() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.live = null;
    this.snapped = null;
    this.snapEdit = null;
    if (this.ctx) this.ctx.viewer.clearOverlay();
  }
}

// ---------------- Ajuste de la forma perfecta tras reconocerla ----------------

const DEG = Math.PI / 180;
const ANGLE_MAGNET = 3; // grados: cerca de un múltiplo de 45° se queda exacto

/** Estado editable de una línea (primer punto fijo) o un círculo (centro fijo); null para el resto. */
function editableShape(shape) {
  const P = shape.pts;
  if (shape.type === 'line') return { type: 'line', ax: P[0], ay: P[1], bx: P[2], by: P[3], moved: false };
  if (shape.type === 'circle') {
    let cx = 0, cy = 0;
    const n = P.length / 2;
    for (let i = 0; i < P.length; i += 2) { cx += P[i]; cy += P[i + 1]; }
    cx /= n;
    cy /= n;
    return { type: 'circle', cx, cy, r: Math.hypot(P[0] - cx, P[1] - cy), moved: false };
  }
  return null;
}

/** Ángulo de la línea en grados (0 = hacia la derecha, en sentido antihorario, 0–359). */
function lineAngle(e) {
  const a = Math.atan2(-(e.by - e.ay), e.bx - e.ax) / DEG;
  return (Math.round(a) + 360) % 360;
}

/** Recalcula la forma con el lápiz en `p`: la línea apunta al lápiz, el círculo pasa por él. */
function adjustShape(e, p) {
  if (e.type === 'line') {
    const len = Math.hypot(p.x - e.ax, p.y - e.ay);
    let ang = Math.atan2(p.y - e.ay, p.x - e.ax);
    const snap = Math.round(ang / (45 * DEG)) * 45 * DEG;
    if (Math.abs(ang - snap) < ANGLE_MAGNET * DEG) ang = snap;
    e.bx = e.ax + Math.cos(ang) * len;
    e.by = e.ay + Math.sin(ang) * len;
    return { type: 'line', pts: [e.ax, e.ay, e.bx, e.by], closed: false };
  }
  e.r = Math.max(1, Math.hypot(p.x - e.cx, p.y - e.cy));
  return { type: 'circle', pts: circlePoints(e.cx, e.cy, e.r), closed: true };
}

function circlePoints(cx, cy, r) {
  const n = Math.max(40, Math.min(120, Math.round(r / 1.5)));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push(cx + r * Math.cos(t), cy + r * Math.sin(t));
  }
  return pts;
}

/** Etiqueta junto a la forma: el ángulo de la línea o «Círculo perfecto» (con el centro marcado). */
function drawSnapLabel(viewer, pageIndex, e) {
  const ctx = viewer.octx;
  const m = viewer.overlayTransform(pageIndex);
  const d = viewer.dpr;
  const toScreen = (x, y) => [m[0] * x + m[4], m[3] * y + m[5]];
  let text;
  let x;
  let y;
  if (e.type === 'line') {
    const ang = lineAngle(e);
    text = ang % 90 === 0 ? `${ang}° ${ang % 180 === 0 ? 'horizontal' : 'vertical'}` : `${ang}°`;
    [x, y] = toScreen(e.bx, e.by);
    x += 18 * d;
    y -= 22 * d;
  } else {
    text = 'Círculo perfecto';
    const [cx, cy] = toScreen(e.cx, e.cy);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5 * d, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    x = cx;
    y = cy - m[3] * e.r - 20 * d;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = `600 ${13 * d}px system-ui, sans-serif`;
  const w = ctx.measureText(text).width + 18 * d;
  const hgt = 24 * d;
  x = Math.max(4 * d, Math.min(viewer.overlay.width - w - 4 * d, x - (e.type === 'circle' ? w / 2 : 0)));
  y = Math.max(hgt / 2 + 4 * d, Math.min(viewer.overlay.height - hgt / 2 - 4 * d, y));
  ctx.fillStyle = 'rgba(37, 99, 235, 0.92)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y - hgt / 2, w, hgt, hgt / 2);
  else ctx.rect(x, y - hgt / 2, w, hgt);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 9 * d, y + 0.5 * d);
  ctx.restore();
}

/** Añade puntos intermedios (cada `step`) a una polilínea plana [x, y, p, ...]. */
function densifyFlat(flat, closed, step) {
  const n = flat.length / 3;
  const out = [];
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const ax = flat[i * 3], ay = flat[i * 3 + 1];
    const j = (i + 1) % n;
    const bx = flat[j * 3], by = flat[j * 3 + 1];
    const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(0.5, step)));
    for (let t = 0; t < k; t++) out.push(ax + ((bx - ax) * t) / k, ay + ((by - ay) * t) / k, 0.5);
  }
  const endI = closed ? 0 : n - 1;
  out.push(flat[endI * 3], flat[endI * 3 + 1], 0.5);
  return out;
}

// ---------------------------------------------------------------------------
// Borrador (trazo completo o precisión)
// ---------------------------------------------------------------------------

const ERASE_TAP_PX = 12; // mover menos que esto cuenta como un toque

export class EraserTool {
  constructor(editor) {
    this.editor = editor;
    this.modifies = true;
    this.usesPrediction = false;
  }

  radius(viewer) {
    const size = settings.get('eraser').size || 18;
    return size / 2 / viewer.zoom;
  }

  begin(ctx) {
    this.ctx = ctx;
    this.ops = [];
    this.last = this.start = { x: ctx.x, y: ctx.y };
    this.eraseSegment(this.last, this.last);
    this.drawCursor(this.last);
  }

  move(points) {
    for (const p of points) {
      this.eraseSegment(this.last, p);
      this.last = { x: p.x, y: p.y };
    }
    this.drawCursor(this.last);
  }

  eraseSegment(a, b) {
    const { viewer, pageId } = this.ctx;
    const session = viewer.session;
    const page = session.getPageSync(pageId);
    if (!page) return;
    const r = this.radius(viewer);
    const precision = settings.get('eraser').mode === 'precision';
    const ops = [];
    for (let i = page.strokes.length - 1; i >= 0; i--) {
      const s = page.strokes[i];
      if (!session.isEditable(s) || s.sh === 'fill') continue; // los rellenos, solo con un toque (ver end)
      if (precision) {
        const frags = splitStrokeByEraser(s, a.x, a.y, b.x, b.y, r);
        if (frags) ops.push({ key: 'strokes', index: i, removed: [s], added: frags });
      } else if (strokeHitByEraser(s, a.x, a.y, b.x, b.y, r)) {
        ops.push({ key: 'strokes', index: i, removed: [s], added: [] });
      }
    }
    if (!ops.length) return;
    // Índices descendentes: cada operación no afecta a las anteriores.
    session.commit(pageId, ops, { record: false, origin: viewer });
    this.ops.push(...ops);
  }

  drawCursor(p) {
    const { viewer, pageIndex } = this.ctx;
    viewer.clearOverlay();
    const ctx = viewer.octx;
    const m = viewer.overlayTransform(pageIndex);
    ctx.save();
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    const r = this.radius(viewer);
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(148,163,184,0.18)';
    ctx.fill();
    ctx.lineWidth = 1.5 / viewer.zoom;
    ctx.strokeStyle = 'rgba(71,85,105,0.85)';
    ctx.stroke();
    ctx.restore();
  }

  end() {
    const { viewer, pageId } = this.ctx;
    if (this.ops.length) viewer.session.recordOps(pageId, this.ops, 'Borrar');
    else this.eraseFill();
    this.ops = [];
    viewer.clearOverlay();
  }

  /**
   * Relleno del bote: se borra tocándolo donde no haya nada más. Así, borrar lo escrito encima no se
   * lleva por delante el relleno.
   */
  eraseFill() {
    const { viewer, pageId } = this.ctx;
    const session = viewer.session;
    const page = session.getPageSync(pageId);
    const { x, y } = this.start;
    if (!page || Math.hypot(this.last.x - x, this.last.y - y) * viewer.zoom > ERASE_TAP_PX) return;
    for (let i = page.strokes.length - 1; i >= 0; i--) {
      const s = page.strokes[i];
      if (s.sh !== 'fill' || !session.isEditable(s) || !insideStroke(s, x, y)) continue;
      session.commit(pageId, [{ key: 'strokes', index: i, removed: [s], added: [] }], { label: 'Borrar', origin: viewer });
      return;
    }
  }

  cancel() {
    this.start = { x: Infinity, y: Infinity }; // cancelado: no cuenta como toque
    this.end();
  }
}

// ---------------------------------------------------------------------------
// Bote de pintura
// ---------------------------------------------------------------------------

/** ¿El punto está dentro del polígono del trazo? */
function insideStroke(s, x, y) {
  const b = strokeBBox(s);
  if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) return false;
  const flat = [];
  for (let i = 0; i < s.pts.length; i += 3) flat.push(s.pts[i], s.pts[i + 1]);
  return pointInPolygon(x, y, flat);
}

/** Tocar dentro de una zona cerrada por líneas la rellena (color y tipo en `settings.fill`). */
export class FillTool {
  constructor(editor) {
    this.editor = editor;
    this.modifies = true;
    this.usesPrediction = false;
  }

  begin(ctx) {
    this.ctx = ctx;
  }

  move() {}

  end() {
    const { viewer, pageId, pageIndex, x, y } = this.ctx;
    const session = viewer.session;
    const page = session.getPageSync(pageId);
    const ref = session.node.pages[pageIndex];
    if (!page || !ref) return;
    const visible = visibleGroups(page, session.layers).flatMap(g => g.strokes);
    const pts = findRegion(visible, { x, y }, ref.w, ref.h);
    if (!pts) {
      this.editor.toast('Esa zona no está cerrada: tiene que quedar rodeada de líneas', 'info');
      return;
    }
    const cfg = settings.get('fill');
    const fill = makeStroke({ t: 'shape', c: cfg.color, w: 0.5, pts, np: true, extra: { sh: 'fill', closed: 1, ns: 1, fill: cfg.mode, fc: cfg.color } });
    const layer = session.activeLayer;
    setItemLayer(fill, layer.id);

    // Lo que ya rellenaba esta misma zona (otro relleno o una forma con relleno) cambia de color.
    const box = strokeBBox(fill);
    const area = Math.abs(flatArea(pts));
    const same = s => {
      const b = strokeBBox(s);
      const tol = 4 + s.w;
      return ['minX', 'minY', 'maxX', 'maxY'].every(k => Math.abs(b[k] - box[k]) <= tol) &&
        Math.abs(Math.abs(flatArea(s.pts)) - area) <= area * 0.04 + (tol * (box.maxX - box.minX + box.maxY - box.minY)) / 2;
    };
    let index = -1;
    let under = -1; // relleno más alto que hay debajo del toque
    page.strokes.forEach((s, i) => {
      if (!session.isEditable(s)) return;
      if (s.closed && s.fill && s.fill !== 'none') {
        if (insideStroke(s, x, y)) under = i;
      } else if (index < 0 && s.t !== 'highlighter' && rectsIntersect(strokeBBox(s), box)) index = i;
    });
    const old = page.strokes[under];
    let op;
    if (old && same(old)) {
      const next = old.sh === 'fill' ? fill : { ...old, id: fill.id, fill: cfg.mode, fc: cfg.color };
      op = { key: 'strokes', index: under, removed: [old], added: [next] };
    } else {
      // Debajo de las líneas de la zona (no las tapa) pero encima de lo que ya hubiera relleno.
      op = { key: 'strokes', index: Math.max(index < 0 ? page.strokes.length : index, under + 1), removed: [], added: [fill] };
    }
    session.commit(pageId, [op], { label: 'Relleno', origin: viewer });
  }

  cancel() {}
}

// ---------------------------------------------------------------------------
// Formas geométricas
// ---------------------------------------------------------------------------

/** Rectángulo con sombra: cuántas veces más gruesas son las aristas derecha e inferior. */
const HEAVY_EDGE = 3;

export const SHAPES = [
  { id: 'line', name: 'Línea', icon: 'line' },
  { id: 'arrow', name: 'Flecha', icon: 'arrow' },
  { id: 'rect', name: 'Rectángulo', icon: 'rect' },
  { id: 'rect-heavy', name: 'Rectángulo con sombra', icon: 'rectHeavy' },
  { id: 'circle', name: 'Círculo (desde el centro)', icon: 'circle' },
  { id: 'concentric', name: 'Círculos concéntricos (desde el centro)', icon: 'concentric' },
  { id: 'ellipse', name: 'Elipse (desde el centro)', icon: 'ellipse' },
  { id: 'triangle', name: 'Triángulo', icon: 'triangle' },
  { id: 'star', name: 'Estrella', icon: 'star' },
  { id: 'hexagon', name: 'Hexágono', icon: 'hexagon' },
  { id: 'polygon', name: 'Polígono regular (desde el centro)', icon: 'polygon' },
  { id: 'parallelogram', name: 'Paralelogramo (tres puntos)', icon: 'parallelogram' },
  { id: 'cube', name: 'Cubo', icon: 'cube', solid: true },
  { id: 'box', name: 'Prisma (ortoedro)', icon: 'box3d', solid: true },
  { id: 'cylinder', name: 'Cilindro', icon: 'cylinder', solid: true },
  { id: 'cone', name: 'Cono', icon: 'cone', solid: true },
  { id: 'pyramid', name: 'Pirámide', icon: 'pyramid', solid: true },
  { id: 'sphere', name: 'Esfera (desde el centro)', icon: 'sphere', solid: true }
];

/** Lados del polígono regular. */
export const POLY_SIDES = { min: 3, max: 24, def: 5 };
/** Formas que se dibujan desde el centro (se marca el centro mientras se dibuja). */
const FROM_CENTER = new Set(['circle', 'concentric', 'ellipse', 'polygon', 'sphere']);
const CENTER_SNAP_PX = 18; // un círculo que empieza a menos de esto del centro de otro se engancha a él

const circleCache = new WeakMap(); // trazo -> { x, y } (centro) o null si no es un círculo

/** Centro de un trazo si es un círculo cerrado (dibujado con Formas, compás o «formas perfectas»). */
export function circleCenter(s) {
  if (s.t !== 'shape' || !s.closed || s.sh === 'fill' || s.pts.length < 72) return null;
  if (circleCache.has(s)) return circleCache.get(s);
  const p = s.pts;
  const n = p.length / 3;
  let x = 0, y = 0;
  for (let i = 0; i < p.length; i += 3) { x += p[i] / n; y += p[i + 1] / n; }
  let min = Infinity, max = 0;
  for (let i = 0; i < p.length; i += 3) {
    const r = Math.hypot(p[i] - x, p[i + 1] - y);
    min = Math.min(min, r);
    max = Math.max(max, r);
  }
  const c = max > 0 && min / max > 0.98 ? { x, y } : null;
  circleCache.set(s, c);
  return c;
}

/** Centro de círculo visible más cercano a `p` (a menos de `tol`), o null. */
export function nearestCircleCenter(page, layers, p, tol) {
  let best = null;
  let bestD = tol;
  for (const g of visibleGroups(page, layers)) {
    for (const s of g.strokes) {
      const c = circleCenter(s);
      if (!c) continue;
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
  }
  return best;
}

const POLY_MAGNET = 6 * DEG; // cerca de una orientación «recta» se queda exacto

function clampSides(n) {
  n = Math.round(Number(n));
  return Number.isFinite(n) ? Math.min(POLY_SIDES.max, Math.max(POLY_SIDES.min, n)) : POLY_SIDES.def;
}

/** Polígono regular de `n` lados: centro en a, un vértice hacia b (con imán a orientaciones rectas). */
function polygonPoints(n, a, b) {
  n = clampSides(n);
  const R = Math.hypot(b.x - a.x, b.y - a.y);
  let ang = Math.atan2(b.y - a.y, b.x - a.x);
  const step = Math.PI / n; // vértice arriba o lado abajo, alternando
  const snap = -Math.PI / 2 + Math.round((ang + Math.PI / 2) / step) * step;
  if (Math.abs(ang - snap) < POLY_MAGNET) ang = snap;
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = ang + (i / n) * Math.PI * 2;
    out.push(a.x + R * Math.cos(t), a.y + R * Math.sin(t), 0.5);
  }
  return out;
}

/** Arco de elipse (centro cx, cy) entre los ángulos t0 y t1 como lista [[x, y], ...]. */
function arc(cx, cy, rx, ry, t0, t1) {
  const n = Math.max(8, Math.min(90, Math.round(((rx + ry) / 4) * (Math.abs(t1 - t0) / Math.PI))));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return out;
}

/**
 * Cuerpos 3D en perspectiva caballera (fondo hacia arriba y a la derecha).
 * Devuelve { fills: [[x,y]...][], edges: [{ pts, closed }], hidden: [{ pts, closed }] }:
 * caras visibles a rellenar, aristas visibles y aristas ocultas (se dibujan discontinuas).
 */
export function solidParts(type, a, b) {
  const P = (x, y) => [x, y];
  if (type === 'sphere') {
    const R = Math.hypot(b.x - a.x, b.y - a.y);
    const ry = R * 0.3;
    const outline = arc(a.x, a.y, R, R, 0, Math.PI * 2);
    outline.pop();
    return {
      fills: [outline],
      edges: [{ pts: outline, closed: true }, { pts: arc(a.x, a.y, R, ry, 0, Math.PI), closed: false }],
      hidden: [{ pts: arc(a.x, a.y, R, ry, Math.PI, Math.PI * 2), closed: false }]
    };
  }
  let x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
  let y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  if (type === 'cube') {
    // Cuadrado: el lado lo marca la mayor de las dos distancias, desde el primer punto.
    const s = Math.max(x1 - x0, y1 - y0);
    x0 = b.x < a.x ? a.x - s : a.x;
    y0 = b.y < a.y ? a.y - s : a.y;
    x1 = x0 + s;
    y1 = y0 + s;
  }
  const w = x1 - x0, h = y1 - y0;
  if (type === 'cube' || type === 'box') {
    const d = Math.min(w, h) * (type === 'cube' ? 0.35 : 0.3);
    const FTL = P(x0, y0 + d), FTR = P(x1 - d, y0 + d), FBR = P(x1 - d, y1), FBL = P(x0, y1);
    const BTL = P(x0 + d, y0), BTR = P(x1, y0), BBR = P(x1, y1 - d), BBL = P(x0 + d, y1 - d);
    return {
      fills: [[FTL, FTR, FBR, FBL], [FTL, BTL, BTR, FTR], [FTR, BTR, BBR, FBR]],
      edges: [{ pts: [FTL, FTR, FBR, FBL], closed: true }, { pts: [FTL, BTL, BTR, BBR, FBR], closed: false }, { pts: [FTR, BTR], closed: false }],
      hidden: [{ pts: [BTL, BBL, BBR], closed: false }, { pts: [BBL, FBL], closed: false }]
    };
  }
  if (type === 'pyramid') {
    const d = Math.min(w * 0.3, h * 0.35);
    const FL = P(x0, y1), FR = P(x1 - d, y1), BR = P(x1, y1 - d), BL = P(x0 + d, y1 - d);
    const A = P(x0 + w / 2, y0);
    return {
      fills: [[A, FL, FR], [A, FR, BR]],
      edges: [{ pts: [A, FL, FR, BR, A], closed: false }, { pts: [A, FR], closed: false }],
      hidden: [{ pts: [FL, BL, BR], closed: false }, { pts: [A, BL], closed: false }]
    };
  }
  const cx = x0 + w / 2, rx = w / 2;
  const ry = Math.max(1, Math.min(h * 0.18, w * 0.22));
  if (type === 'cylinder') {
    const ty = y0 + ry, by = y1 - ry;
    const top = arc(cx, ty, rx, ry, 0, Math.PI * 2);
    top.pop();
    const front = arc(cx, by, rx, ry, 0, Math.PI);
    return {
      fills: [[P(x0, ty), ...arc(cx, by, rx, ry, Math.PI, 0), ...arc(cx, ty, rx, ry, 0, -Math.PI)], top],
      edges: [{ pts: top, closed: true }, { pts: [P(x1, ty), ...front, P(x0, ty)], closed: false }],
      hidden: [{ pts: arc(cx, by, rx, ry, Math.PI, Math.PI * 2), closed: false }]
    };
  }
  if (type === 'cone') {
    const by = y1 - ry;
    const H = Math.max(by - y0, ry + 1);
    // Puntos de tangencia de las generatrices con la base (desde el vértice).
    const t0 = Math.asin(-ry / H);
    const A = P(cx, y0);
    const front = arc(cx, by, rx, ry, t0, Math.PI - t0);
    return {
      fills: [[A, ...front]],
      edges: [{ pts: [A, ...front, A], closed: false }],
      hidden: [{ pts: arc(cx, by, rx, ry, Math.PI - t0, Math.PI * 2 + t0), closed: false }]
    };
  }
  return null;
}

const flat3 = list => {
  const out = [];
  for (const [x, y] of list) out.push(x, y, 0.5);
  return out;
};

/** Genera los vértices de una forma entre dos puntos (a, b). */
export function shapePoints(type, a, b) {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  const w = maxX - minX;
  const h = maxY - minY;
  const cx = minX + w / 2;
  const cy = minY + h / 2;
  const out = [];
  let closed = false;
  if (type === 'line' || type === 'arrow') {
    out.push(a.x, a.y, 0.5, b.x, b.y, 0.5);
  } else if (type === 'rect') {
    out.push(minX, minY, 0.5, maxX, minY, 0.5, maxX, maxY, 0.5, minX, maxY, 0.5);
    closed = true;
  } else if (type === 'rect-heavy') {
    // De esquina a esquina, como el rectángulo normal.
    out.push(minX, minY, 0.5, maxX, minY, 0.5, maxX, maxY, 0.5, minX, maxY, 0.5);
    closed = true;
  } else if (type === 'circle' || type === 'ellipse') {
    // El primer punto es el centro. Círculo: siempre perfecto (radio = distancia al lápiz).
    // Elipse: cada radio sale de la distancia horizontal y vertical al lápiz.
    const r = Math.hypot(b.x - a.x, b.y - a.y);
    const rx = type === 'circle' ? r : Math.abs(b.x - a.x);
    const ry = type === 'circle' ? r : Math.abs(b.y - a.y);
    const n = Math.max(32, Math.min(160, Math.round((rx + ry) / 3)));
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      out.push(a.x + rx * Math.cos(t), a.y + ry * Math.sin(t), 0.5);
    }
    closed = true;
  } else if (type === 'triangle') {
    out.push(cx, minY, 0.5, maxX, maxY, 0.5, minX, maxY, 0.5);
    closed = true;
  } else if (type === 'star') {
    const R = Math.min(w, h) / 2;
    const r = R * 0.45;
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? R : r;
      const t = (i / 10) * Math.PI * 2 - Math.PI / 2;
      out.push(cx + rad * Math.cos(t), cy + rad * Math.sin(t), 0.5);
    }
    closed = true;
  } else if (type === 'polygon') {
    out.push(...polygonPoints(settings.get('shape').sides, a, b));
    closed = true;
  } else if (type === 'hexagon') {
    const R = Math.min(w, h) / 2;
    for (let i = 0; i < 6; i++) {
      const t = (i / 6) * Math.PI * 2;
      out.push(cx + R * Math.cos(t), cy + R * Math.sin(t), 0.5);
    }
    closed = true;
  }
  return { pts: out, closed };
}

/**
 * Paralelogramo en tres pasos: primer punto, segundo punto (un lado) y tercer punto (el otro lado).
 * Cada paso puede ser un toque o un arrastre (arrastrar del 1.º al 2.º hace los dos primeros a la vez).
 * El cuarto vértice sale solo: D = A + C − B.
 */
const PARA_TAP_PX = 6;

export class ShapeTool {
  constructor(editor) {
    this.editor = editor;
    this.modifies = true;
    this.usesPrediction = false;
    this.para = null; // { pageId, pageIndex, viewer, pts: [A] | [A, B] }
  }

  begin(ctx) {
    this.ctx = ctx;
    this.a = { x: ctx.x, y: ctx.y };
    this.b = { x: ctx.x, y: ctx.y };
    const type = settings.get('shape').type;
    this.exact = type === 'concentric' && settings.get('rings').mode === 'exact';
    this.snapped = false;
    if (type === 'circle' || type === 'concentric') this.a = this.snapCenter(this.a);
    if (this.exact) this.preview(); // radios escritos: basta con tocar el centro
    if (settings.get('shape').type === 'parallelogram') {
      // Otra página u otro visor: se empieza de nuevo.
      if (this.para && (this.para.pageId !== ctx.pageId || this.para.viewer !== ctx.viewer)) this.para = null;
      this.paraDraw();
    } else this.para = null;
  }

  /** Engancha un centro al de un círculo que ya haya cerca (así salen concéntricos). */
  snapCenter(p) {
    const { viewer, pageId } = this.ctx;
    const page = viewer.session.getPageSync(pageId);
    const c = page && nearestCircleCenter(page, viewer.session.layers, p, CENTER_SNAP_PX / viewer.zoom);
    this.snapped = !!c;
    return c ? { x: c.x, y: c.y } : p;
  }

  /** Puntos del paralelogramo según el paso actual y el lápiz en `p`. */
  paraPoints(p) {
    const pts = this.para ? this.para.pts : [];
    if (!pts.length) return [this.a, p]; // arrastre: lado A→B
    if (pts.length === 1) return [pts[0], p];
    const [A, B] = pts;
    return [A, B, p, { x: A.x + p.x - B.x, y: A.y + p.y - B.y }];
  }

  /** Vista previa: lado o paralelogramo provisional y los puntos ya marcados. */
  paraDraw(p = this.b) {
    const { viewer, pageIndex } = this.ctx;
    const cfg = settings.get('shape');
    const P = this.paraPoints(p);
    viewer.clearOverlay();
    withPageClip(viewer, pageIndex, c => {
      if (P.length === 4 || Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y) > 0.5) {
        const flat = [];
        for (const q of P) flat.push(q.x, q.y, 0.5);
        const extra = { sh: P.length === 4 ? 'polygon' : 'line' };
        if (P.length === 4) extra.closed = 1;
        if (cfg.ds && cfg.ds !== 'solid') extra.ds = cfg.ds;
        drawStroke(c, makeStroke({ t: 'shape', c: cfg.color, w: cfg.w, pts: flat, np: true, extra }));
      }
      c.fillStyle = '#2563eb';
      for (const q of (this.para ? this.para.pts : [this.a])) {
        c.beginPath();
        c.arc(q.x, q.y, 4 / viewer.zoom, 0, Math.PI * 2);
        c.fill();
      }
    }, true);
  }

  paraEnd() {
    const { viewer, pageId, pageIndex } = this.ctx;
    const tap = Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y) * viewer.zoom < PARA_TAP_PX;
    const pts = this.para ? this.para.pts : [];
    const p = { x: this.b.x, y: this.b.y };
    if (!pts.length) {
      this.para = { pageId, pageIndex, viewer, pts: tap ? [{ ...this.a }] : [{ ...this.a }, p] };
    } else if (pts.length === 1) {
      if (Math.hypot(p.x - pts[0].x, p.y - pts[0].y) * viewer.zoom >= PARA_TAP_PX) pts.push(p);
    } else {
      const P = this.paraPoints(p);
      const [A, B, C] = P;
      // Tercer punto en la recta del primer lado: no hay paralelogramo, se espera otro.
      const area = Math.abs((B.x - A.x) * (C.y - B.y) - (B.y - A.y) * (C.x - B.x));
      if (area * viewer.zoom * viewer.zoom < 40) {
        this.paraDraw(p);
        return;
      }
      const flat = [];
      for (const q of P) flat.push(q.x, q.y, 0.5);
      const cfg = settings.get('shape');
      const extra = { sh: 'polygon', closed: 1 };
      if (cfg.fill && cfg.fill !== 'none') {
        extra.fill = cfg.fill;
        extra.fc = cfg.color;
      }
      if (cfg.ds && cfg.ds !== 'solid') extra.ds = cfg.ds;
      this.para = null;
      viewer.clearOverlay();
      addDrawn(viewer, pageIndex, [makeStroke({ t: 'shape', c: cfg.color, w: cfg.w, pts: flat, np: true, extra })], 'Forma');
      return;
    }
    this.paraDraw(p);
    const n = this.para.pts.length;
    // Cada aviso solo la primera vez (luego el paso ya se ve por los puntos azules).
    this.paraHints = this.paraHints || new Set();
    if (!this.paraHints.has(n)) {
      this.paraHints.add(n);
      this.editor.toast(n === 1 ? 'Marca el segundo punto (primer lado)' : 'Marca el tercer punto (el otro lado)', 'info');
    }
  }

  /** Quita el paralelogramo a medias (al cambiar de herramienta o de forma). */
  reset() {
    if (!this.para) return;
    this.para.viewer.clearOverlay();
    this.para = null;
  }

  /** Círculos concéntricos, del más grande al más pequeño. El relleno, solo en el exterior (si no, taparía los demás). */
  buildRings(cfg) {
    const { n, mode, radii } = settings.get('rings');
    const R = Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y);
    const list = mode === 'exact' ? [...new Set(radii)] : Array.from({ length: n }, (_, i) => (R * (i + 1)) / n);
    list.sort((p, q) => q - p);
    return list.map((r, i) => {
      const { pts } = shapePoints('circle', this.a, { x: this.a.x + r, y: this.a.y });
      const extra = { sh: 'circle', closed: 1 };
      if (i === 0 && cfg.fill && cfg.fill !== 'none') {
        extra.fill = cfg.fill;
        extra.fc = cfg.color;
      }
      if (cfg.ds && cfg.ds !== 'solid') extra.ds = cfg.ds;
      return makeStroke({ t: 'shape', c: cfg.color, w: cfg.w, pts, np: true, extra });
    });
  }

  /** Devuelve los trazos de la forma (el rectángulo con sombra son dos: marco + aristas gruesas). */
  build() {
    const cfg = settings.get('shape');
    if (SHAPES.find(x => x.id === cfg.type)?.solid) return this.buildSolid(cfg);
    if (cfg.type === 'concentric') return this.buildRings(cfg);
    const { pts, closed } = shapePoints(cfg.type, this.a, this.b);
    if (!pts.length) return [];
    const extra = { sh: cfg.type === 'rect-heavy' ? 'rect' : cfg.type };
    if (closed) extra.closed = 1;
    if (closed && cfg.fill && cfg.fill !== 'none') {
      extra.fill = cfg.fill;
      extra.fc = cfg.color;
    }
    if (cfg.ds && cfg.ds !== 'solid') extra.ds = cfg.ds;
    const out = [makeStroke({ t: 'shape', c: cfg.color, w: cfg.w, pts, np: true, extra })];
    if (cfg.type === 'rect-heavy') {
      // Aristas derecha e inferior HEAVY_EDGE veces más gruesas. Se desplazan hacia fuera
      // (d) para que el borde interior coincida con el del marco y los extremos no sobresalgan.
      const W = cfg.w * HEAVY_EDGE;
      const d = (W - cfg.w) / 2;
      const x0 = pts[0], y0 = pts[1], x1 = pts[3], y1 = pts[7];
      const edge = [x1 + d, y0 + d, 0.5, x1 + d, y1 + d, 0.5, x0 + d, y1 + d, 0.5];
      const ex = { sh: 'line' };
      if (extra.ds) ex.ds = extra.ds;
      out.push(makeStroke({ t: 'shape', c: cfg.color, w: W, pts: edge, np: true, extra: ex }));
    }
    return out;
  }

  /** Cuerpo 3D: caras rellenas (sin borde), aristas visibles y aristas ocultas discontinuas. */
  buildSolid(cfg) {
    const parts = solidParts(cfg.type, this.a, this.b);
    if (!parts) return [];
    const out = [];
    const ds = cfg.ds && cfg.ds !== 'solid' ? cfg.ds : null;
    if (cfg.fill && cfg.fill !== 'none') {
      for (const f of parts.fills) {
        const extra = { sh: 'polygon', closed: 1, fill: cfg.fill, fc: cfg.color, ns: 1 };
        out.push(makeStroke({ t: 'shape', c: cfg.color, w: cfg.w, pts: flat3(f), np: true, extra }));
      }
    }
    // Ocultas: guiones (o puntos, si la forma ya va con guiones) y algo más finas.
    const hiddenDs = ds === 'dash' ? 'dot' : 'dash';
    for (const e of parts.hidden) {
      const extra = { sh: 'polyline', ds: hiddenDs };
      out.push(makeStroke({ t: 'shape', c: cfg.color, w: Math.max(0.5, cfg.w * 0.75), pts: flat3(e.pts), np: true, extra }));
    }
    for (const e of parts.edges) {
      const extra = { sh: e.closed ? 'polygon' : 'polyline' };
      if (e.closed) extra.closed = 1;
      if (ds) extra.ds = ds;
      out.push(makeStroke({ t: 'shape', c: cfg.color, w: cfg.w, pts: flat3(e.pts), np: true, extra }));
    }
    return out;
  }

  move(points) {
    const p = points[points.length - 1];
    if (!p) return;
    this.b = { x: p.x, y: p.y };
    if (settings.get('shape').type === 'parallelogram') {
      this.paraDraw();
      return;
    }
    if (this.exact) this.a = this.snapCenter(this.b); // el centro sigue al lápiz hasta soltar
    this.preview();
  }

  preview() {
    const list = this.build();
    const { viewer, pageIndex } = this.ctx;
    viewer.clearOverlay();
    const type = settings.get('shape').type;
    if (list.length) withPageClip(viewer, pageIndex, c => {
      for (const s of list) drawStroke(c, s);
      // Formas desde el centro: se marca el centro mientras se dibuja.
      if (FROM_CENTER.has(type)) {
        c.beginPath();
        // Azul y más grande: enganchado al centro de otro círculo.
        c.arc(this.a.x, this.a.y, (this.snapped ? 5 : 3) / viewer.zoom, 0, Math.PI * 2);
        c.fillStyle = this.snapped ? '#2563eb' : list[0].c;
        c.fill();
      }
    }, true);
  }

  end(last) {
    if (last) this.b = { x: last.x, y: last.y };
    if (settings.get('shape').type === 'parallelogram') {
      this.paraEnd();
      return;
    }
    if (this.exact) this.a = this.snapCenter(this.b);
    const { viewer } = this.ctx;
    viewer.clearOverlay();
    const size = Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y) * viewer.zoom;
    if (size < 6 && !this.exact) return;
    const list = this.build();
    if (!list.length) return;
    addDrawn(viewer, this.ctx.pageIndex, list, 'Forma');
  }

  cancel() {
    if (this.para) {
      this.paraDraw(this.para.pts[this.para.pts.length - 1]);
      return;
    }
    if (this.ctx) this.ctx.viewer.clearOverlay();
  }
}

// ---------------------------------------------------------------------------
// Captura: arrastrar un rectángulo sobre la página → imagen en el portapapeles del lazo
// ---------------------------------------------------------------------------

const CAPTURE_MIN_PX = 12; // lado mínimo en pantalla; menos es un toque sin querer
const CAPTURE_MAX_SIDE = 2400; // píxeles de la imagen resultante (como al insertar fotos)

export class CaptureTool {
  constructor(editor) {
    this.editor = editor;
    this.modifies = false; // también vale en documentos de solo lectura
    this.usesPrediction = false;
  }

  begin(ctx) {
    this.ctx = ctx;
    this.a = { x: ctx.x, y: ctx.y };
    this.b = { x: ctx.x, y: ctx.y };
    this.draw();
  }

  move(points) {
    const p = points[points.length - 1];
    if (!p) return;
    this.b = { x: p.x, y: p.y };
    this.draw();
  }

  /** Rectángulo marcado, recortado a la página. */
  rect() {
    const ref = this.ctx.viewer.session.node.pages[this.ctx.pageIndex];
    const W = ref ? ref.w : Infinity;
    const H = ref ? ref.h : Infinity;
    const x0 = Math.max(0, Math.min(this.a.x, this.b.x));
    const y0 = Math.max(0, Math.min(this.a.y, this.b.y));
    const x1 = Math.min(W, Math.max(this.a.x, this.b.x));
    const y1 = Math.min(H, Math.max(this.a.y, this.b.y));
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  draw() {
    const { viewer, pageIndex } = this.ctx;
    viewer.clearOverlay();
    const r = this.rect();
    withPageClip(viewer, pageIndex, ctx => {
      const z = viewer.zoom;
      ctx.fillStyle = 'rgba(37,99,235,0.08)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.lineWidth = 1.6 / z;
      ctx.setLineDash([6 / z, 5 / z]);
      ctx.strokeStyle = '#2563eb';
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    });
  }

  end() {
    const { viewer, pageId } = this.ctx;
    viewer.clearOverlay();
    const r = this.rect();
    if (r.w * viewer.zoom < CAPTURE_MIN_PX || r.h * viewer.zoom < CAPTURE_MIN_PX) {
      this.editor.toast('Arrastra para marcar la zona que quieres capturar', 'info');
      return;
    }
    // Alguien espera una zona (p. ej. «Leer de la hoja» en el editor de gráficas): se la damos.
    if (this.editor.regionPick) {
      this.editor.finishRegionPick({ viewer, pageId, rect: r });
      return;
    }
    // Nitidez como la que se ve en pantalla (mínimo 2×), sin pasar de CAPTURE_MAX_SIDE.
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    let scale = Math.min(4, Math.max(2, viewer.zoom * dpr));
    scale = Math.min(scale, CAPTURE_MAX_SIDE / Math.max(r.w, r.h));
    this.editor.finishCapture(viewer, pageId, r, scale);
  }

  cancel() {
    if (this.ctx) this.ctx.viewer.clearOverlay();
  }
}

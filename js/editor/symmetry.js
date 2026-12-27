// Modo simetría: lo que se dibuja se repite reflejado (o girado) alrededor de un centro. El estado vive en
// `Guides` de cada visor (`sym` = { mode, n } o null); aquí solo está la geometría.

import { strokeBBox, transformStroke, rotationAbout, distSqPointSeg, rectsIntersect } from '../model/stroke.js';
import { uid } from '../core/util.js';

export const SYMMETRY = [
  { id: 'v', name: 'Izquierda y derecha', icon: 'symV' },
  { id: 'h', name: 'Arriba y abajo', icon: 'symH' },
  { id: 'cross', name: 'En cruz', hint: '4 partes', icon: 'symCross' },
  { id: 'radial', name: 'Radial', hint: 'Mandala', icon: 'symRadial' }
];
export const SYM_PARTS = { min: 3, max: 24 };

/** Matrices de las copias (sin contar el original) alrededor del centro `c`. */
export function symmetryMats({ mode, n }, c) {
  const v = [-1, 0, 0, 1, 2 * c.x, 0];
  const h = [1, 0, 0, -1, 0, 2 * c.y];
  if (mode === 'v') return [v];
  if (mode === 'h') return [h];
  if (mode === 'cross') return [v, h, [-1, 0, 0, -1, 2 * c.x, 2 * c.y]];
  return Array.from({ length: n - 1 }, (_, i) => rotationAbout(((i + 1) * 2 * Math.PI) / n, c.x, c.y));
}

/** ¿Dos formas ocupan lo mismo? (p. ej. un círculo centrado en el eje y su reflejo) */
function overlaps(a, b) {
  if (a.t !== 'shape' || a.pts.length !== b.pts.length) return false;
  const A = strokeBBox(a), B = strokeBBox(b);
  if (['minX', 'minY', 'maxX', 'maxY'].some(k => Math.abs(A[k] - B[k]) > 0.75)) return false;
  const n = b.pts.length / 3;
  const segs = b.closed ? n : n - 1;
  const step = Math.max(1, Math.floor(n / 32));
  for (let i = 0; i < n; i += step) {
    let d = Infinity;
    for (let j = 0; j < segs; j++) {
      const k = (j + 1) % n;
      d = Math.min(d, distSqPointSeg(a.pts[i * 3], a.pts[i * 3 + 1], b.pts[j * 3], b.pts[j * 3 + 1], b.pts[k * 3], b.pts[k * 3 + 1]));
    }
    if (d > 0.25) return false;
  }
  return true;
}

/** Los trazos y sus copias, sin las que coinciden con otra ni las que caen enteras fuera de la hoja `ref`. */
export function withCopies(strokes, mats, ref) {
  const out = [...strokes];
  const page = { minX: 0, minY: 0, maxX: ref.w, maxY: ref.h };
  for (const m of mats) {
    for (const s of strokes) {
      const c = { ...transformStroke(s, m), id: uid('s') };
      if (rectsIntersect(strokeBBox(c), page) && !out.some(o => overlaps(c, o))) out.push(c);
    }
  }
  return out;
}

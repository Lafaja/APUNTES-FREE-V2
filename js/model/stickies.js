// Pósits del documento: capturas fijadas que flotan sobre la hoja (node.stickies). No son contenido de
// ninguna página: no se exportan ni entran en deshacer, pero viajan con el apunte (copias, compartir…).

import { clamp } from '../core/util.js';

export const MAX_STICKIES = 20;
export const STICKY_MIN_W = 120;
export const STICKY_MAX_W = 2000;

const num = (v, min, max, fallback) => (Number.isFinite(v) ? clamp(v, min, max) : fallback);

/**
 * Lista válida: [{ id, blobId, ar, w, x, y, min }].
 *  ar = alto/ancho de la imagen · w = ancho en px de pantalla · min = minimizado
 *  x, y = sitio que ocupa dentro del hueco libre del visor (0 = izquierda/arriba, 1 = derecha/abajo):
 *  así nunca se queda fuera de la pantalla al girar la tablet o dividirla.
 */
export function normalizeStickies(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const s of list) {
    if (!s || typeof s.id !== 'string' || !s.id || seen.has(s.id) || typeof s.blobId !== 'string' || !s.blobId) continue;
    seen.add(s.id);
    out.push({
      id: s.id,
      blobId: s.blobId,
      ar: num(s.ar, 0.01, 100, 1),
      w: num(s.w, STICKY_MIN_W, STICKY_MAX_W, 260),
      x: num(s.x, 0, 1, 1),
      y: num(s.y, 0, 1, 0),
      min: !!s.min
    });
  }
  return out;
}

/** Binarios que usan los pósits de un documento (para no borrarlos y para incluirlos en las copias). */
export function stickyBlobIds(node) {
  return normalizeStickies(node && node.stickies).map(s => s.blobId);
}

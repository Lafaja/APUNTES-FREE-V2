// Capas del documento: la misma lista vale para todas las páginas (node.layers, de abajo arriba).
// Cada trazo o imagen lleva en `ly` el id de su capa; sin `ly` está en la capa base, así que los
// apuntes anteriores a las capas no cambian. Un `ly` desconocido se ve en la capa de abajo: nunca
// se deja de ver (ni se pierde) algo por no encontrar su capa.

import { uid } from '../core/util.js';

export const BASE_LAYER = 'base';
export const MAX_LAYERS = 20;
const DEFAULT = Object.freeze([Object.freeze({ id: BASE_LAYER, name: 'Capa 1', hidden: false, locked: false, opacity: 1 })]);

const cleanLayerName = (name, fallback) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40) || fallback;

/** Lista de capas válida (siempre al menos una). */
export function normalizeLayers(list) {
  if (!Array.isArray(list)) return DEFAULT;
  const seen = new Set();
  const out = [];
  for (const l of list) {
    if (!l || typeof l.id !== 'string' || !l.id || seen.has(l.id)) continue;
    seen.add(l.id);
    out.push({
      id: l.id,
      name: cleanLayerName(l.name, `Capa ${out.length + 1}`),
      hidden: !!l.hidden,
      locked: !!l.locked,
      opacity: Number.isFinite(l.opacity) ? Math.min(1, Math.max(0.05, l.opacity)) : 1
    });
  }
  return out.length ? out : DEFAULT;
}

/** Capa nueva con un nombre que no se repite. */
export function newLayer(layers) {
  const names = new Set(layers.map(l => l.name));
  let n = layers.length + 1;
  while (names.has(`Capa ${n}`)) n++;
  return { id: uid('l'), name: `Capa ${n}`, hidden: false, locked: false, opacity: 1 };
}

export function layerOf(item, layers) {
  const id = item.ly || BASE_LAYER;
  return layers.find(l => l.id === id) || layers[0];
}

/** Pone un elemento recién creado en una capa (lo modifica). */
export function setItemLayer(item, layerId) {
  if (layerId === BASE_LAYER) delete item.ly;
  else item.ly = layerId;
  return item;
}

/** Contenido visible de una página, capa a capa y de abajo arriba: [{ layer, strokes, images }]. */
export function visibleGroups(page, layers = DEFAULT) {
  const strokes = page.strokes || [];
  const images = page.images || [];
  if (layers.length === 1) return layers[0].hidden ? [] : [{ layer: layers[0], strokes, images }];
  const groups = new Map(layers.map(l => [l.id, { layer: l, strokes: [], images: [] }]));
  const pick = item => groups.get(item.ly || BASE_LAYER) || groups.get(layers[0].id);
  for (const s of strokes) pick(s).strokes.push(s);
  for (const i of images) pick(i).images.push(i);
  return [...groups.values()].filter(g => !g.layer.hidden && (g.strokes.length || g.images.length));
}

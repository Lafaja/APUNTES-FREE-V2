// Bote de pintura: a partir de un toque busca la zona cerrada por líneas que lo rodea y devuelve su contorno.
// Las líneas visibles de la página se pintan en una máscara, se inunda desde el toque y el borde de lo
// inundado se convierte en un polígono (vectorial: se ve nítido a cualquier zoom y en el PDF).

import { strokeSpec } from '../render/ink.js';
import { strokeBBox, rectsIntersect } from '../model/stroke.js';

const MAX_ROUGH = 1e6; // píxeles de la máscara: primera pasada (página entera)…
const MAX_FINE = 1.6e6; // …y segunda (solo la zona encontrada)
const MAX_SCALE = 6;
const GAPS = [0, 1.5, 3, 5]; // huecos que se dan por cerrados: hasta 2 × esto (px de página)
const UNDER = 1.5; // cuánto se mete el relleno por debajo de las líneas (px de página)
const NEAR = 5; // toque justo encima de una línea: se busca un hueco así de cerca

/** ¿Hace de pared? El subrayador, los rellenos y las caras sin borde no cierran zonas. */
const isWall = s => s.t !== 'highlighter' && !(s.t === 'shape' && s.ns);

/** Máscara de paredes (1 = línea) de la zona `clip`; `extra` engorda las líneas por cada lado. */
function wallMask(walls, clip, scale, W, H, extra) {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.setTransform(scale, 0, 0, scale, -clip.minX * scale, -clip.minY * scale);
  ctx.lineCap = ctx.lineJoin = 'round';
  const thin = 1.5 / scale; // las líneas finísimas no deben dejar poros
  for (const s of walls) {
    strokeSpec(s).ops.forEach((op, i) => {
      if (op.kind === 'stroke') {
        ctx.lineWidth = Math.max(thin, op.width) + extra * 2;
        ctx.stroke(op.path2d);
      } else if (!(s.t === 'shape' && s.closed && i === 0)) {
        ctx.fill(op.path2d);
        ctx.lineWidth = thin / 2 + extra * 2;
        ctx.stroke(op.path2d);
      }
    });
  }
  const px = ctx.getImageData(0, 0, W, H).data;
  cv.width = cv.height = 0;
  const m = new Uint8Array(W * H);
  for (let i = 0, j = 3; i < m.length; i++, j += 4) m[i] = px[j] >= 100 ? 1 : 0;
  return m;
}

/** Ensancha `region` hasta `steps` píxeles, solo por donde `mask` vale `value`. */
function grow(region, mask, value, steps, W, H) {
  let front = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (region[i] && ((x && !region[i - 1]) || (x < W - 1 && !region[i + 1]) || (y && !region[i - W]) || (y < H - 1 && !region[i + W]))) front.push(i);
    }
  }
  for (let k = 0; k < steps && front.length; k++) {
    const next = [];
    const add = i => {
      if (!region[i] && mask[i] === value) {
        region[i] = 1;
        next.push(i);
      }
    };
    for (const i of front) {
      const x = i % W, y = (i / W) | 0;
      const l = x > 0, r = x < W - 1, u = y > 0, d = y < H - 1;
      if (l) add(i - 1);
      if (r) add(i + 1);
      if (u) add(i - W);
      if (d) add(i + W);
      if (k % 2) { // alternar 4 y 8 vecinos: crece casi en círculo
        if (l && u) add(i - W - 1);
        if (r && u) add(i - W + 1);
        if (l && d) add(i + W - 1);
        if (r && d) add(i + W + 1);
      }
    }
    front = next;
  }
}

/** Píxel libre de `mask` más cercano a (x, y), a `r` píxeles como mucho; -1 si no hay. */
function nearestFree(mask, x, y, r, W, H) {
  let best = -1;
  let bestD = r * r + 1;
  for (let j = Math.max(0, y - r); j <= Math.min(H - 1, y + r); j++) {
    for (let i = Math.max(0, x - r); i <= Math.min(W - 1, x + r); i++) {
      const d = (i - x) * (i - x) + (j - y) * (j - y);
      if (d < bestD && !mask[j * W + i]) {
        bestD = d;
        best = j * W + i;
      }
    }
  }
  return best;
}

/** Desde `seed`, andando por la zona libre de `base`, primer píxel que también está libre en `fat`; -1 si no hay cerca. */
function stepInside(base, fat, seed, steps, W, H) {
  const seen = new Set([seed]);
  let front = [seed];
  for (let k = 0; k <= steps && front.length; k++) {
    const next = [];
    for (const i of front) {
      if (!fat[i]) return i;
      const x = i % W, y = (i / W) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
        if (j >= 0 && !base[j] && !seen.has(j)) {
          seen.add(j);
          next.push(j);
        }
      }
    }
    front = next;
  }
  return -1;
}

/** Inunda desde `seed`. Devuelve null si llega al borde (zona abierta). */
function flood(mask, seed, W, H) {
  const region = new Uint8Array(W * H);
  const stack = [seed];
  region[seed] = 1;
  while (stack.length) {
    const i = stack.pop();
    const x = i % W;
    if (x === 0 || x === W - 1 || i < W || i >= W * (H - 1)) return null;
    for (const j of [i - 1, i + 1, i - W, i + W]) {
      if (!region[j] && !mask[j]) {
        region[j] = 1;
        stack.push(j);
      }
    }
  }
  return region;
}

/** Busca la zona dentro de `clip`, probando huecos cada vez mayores. */
function solve(walls, p, clip, firstGap, maxPx) {
  const w = clip.maxX - clip.minX;
  const h = clip.maxY - clip.minY;
  const scale = Math.min(MAX_SCALE, Math.sqrt(maxPx / (w * h)));
  const W = Math.max(3, Math.ceil(w * scale));
  const H = Math.max(3, Math.ceil(h * scale));
  const base = wallMask(walls, clip, scale, W, H, 0);
  const sx = Math.min(W - 1, Math.max(0, Math.floor((p.x - clip.minX) * scale)));
  const sy = Math.min(H - 1, Math.max(0, Math.floor((p.y - clip.minY) * scale)));
  const seed = nearestFree(base, sx, sy, Math.ceil(NEAR * scale), W, H);
  if (seed < 0) return null;
  for (let g = firstGap; g < GAPS.length; g++) {
    const gap = GAPS[g];
    const mask = gap ? wallMask(walls, clip, scale, W, H, gap) : base;
    const from = gap ? stepInside(base, mask, seed, Math.ceil(gap * 2 * scale), W, H) : seed;
    if (from < 0) continue;
    const region = flood(mask, from, W, H);
    if (!region) continue;
    if (gap) grow(region, base, 0, Math.ceil(gap * scale), W, H);
    grow(region, base, 1, Math.max(1, Math.round(UNDER * scale)), W, H);
    return { region, W, H, scale, clip, gap: g };
  }
  return null;
}

/** Bordes de la región como anillos de puntos (medios de cada arista de píxel); el exterior con área positiva. */
function contours(region, W, H) {
  const V = W + 1;
  const out = new Uint8Array(V * (H + 1)); // por vértice, qué aristas salen: 1 = E, 2 = S, 4 = O, 8 = N
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!region[i]) continue;
      const v = y * V + x;
      if (!y || !region[i - W]) out[v] |= 1;
      if (x === W - 1 || !region[i + 1]) out[v + 1] |= 2;
      if (y === H - 1 || !region[i + W]) out[v + V + 1] |= 4;
      if (!x || !region[i - 1]) out[v + V] |= 8;
    }
  }
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];
  const rings = [];
  for (let start = 0; start < out.length; start++) {
    while (out[start]) {
      let d = Math.log2(out[start] & -out[start]);
      let x = start % V, y = (start / V) | 0;
      const ring = [];
      for (;;) {
        const v = y * V + x;
        if (!(out[v] & (1 << d))) {
          const turn = [(d + 1) % 4, (d + 3) % 4].find(t => out[v] & (1 << t));
          if (turn === undefined) break; // de vuelta al principio
          d = turn;
        } else if (out[v] & (1 << ((d + 1) % 4))) d = (d + 1) % 4; // dos píxeles en diagonal: no se juntan
        out[v] &= ~(1 << d);
        ring.push([x + DX[d] / 2, y + DY[d] / 2]);
        x += DX[d];
        y += DY[d];
      }
      if (ring.length > 3) rings.push(ring);
    }
  }
  return rings;
}

/** Simplifica un anillo (Ramer-Douglas-Peucker) con tolerancia `eps`. */
function simplify(ring, eps) {
  const n = ring.length;
  let far = 0, farD = -1;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
    if (d > farD) { farD = d; far = i; }
  }
  const at = i => ring[i % n];
  const keep = new Set([0, far]);
  const stack = [[0, far], [far, n]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = at(a), [bx, by] = at(b);
    const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1;
    let m = -1, md = eps;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((ring[i][0] - ax) * dy - (ring[i][1] - ay) * dx) / l;
      if (d > md) { md = d; m = i; }
    }
    if (m > 0) {
      keep.add(m);
      stack.push([a, m], [m, b]);
    }
  }
  return [...keep].sort((a, b) => a - b).map(i => ring[i]);
}

/** Área (con signo) de un polígono plano [x, y, p, …] como el de los trazos. */
export function flatArea(pts) {
  let a = 0;
  const n = pts.length;
  for (let i = 0; i < n; i += 3) {
    const j = (i + 3) % n;
    a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
  }
  return a / 2;
}

/**
 * Zona cerrada alrededor de `p` = { x, y } en una página de `w` × `h` con esos trazos visibles.
 * Devuelve los puntos [x, y, 0.5, …] de un único polígono (los huecos van unidos al borde por un corte
 * de ida y vuelta, que no se ve) o null si la zona no está cerrada.
 */
export function findRegion(strokes, p, w, h) {
  const walls = strokes.filter(isWall);
  if (!walls.length) return null;
  const page = { minX: 0, minY: 0, maxX: w, maxY: h };
  const rough = solve(walls, p, page, 0, MAX_ROUGH);
  if (!rough) return null;
  // Segunda pasada, a más resolución, solo de la zona encontrada.
  let x0 = rough.W, y0 = rough.H, x1 = 0, y1 = 0;
  for (let i = 0; i < rough.region.length; i++) {
    if (!rough.region[i]) continue;
    const x = i % rough.W, y = (i / rough.W) | 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const pad = 8;
  const zone = { minX: x0 / rough.scale - pad, minY: y0 / rough.scale - pad, maxX: (x1 + 1) / rough.scale + pad, maxY: (y1 + 1) / rough.scale + pad };
  const near = walls.filter(s => rectsIntersect(strokeBBox(s), zone));
  const res = solve(near, p, zone, rough.gap, MAX_FINE) || rough;

  const area = r => flatArea(r.flatMap(q => [q[0], q[1], 0]));
  const rings = contours(res.region, res.W, res.H).map(r => simplify(r, 0.7)).filter(r => r.length > 2);
  const outer = rings.find(r => area(r) > 0);
  if (!outer) return null;
  const minHole = (2 * res.scale) ** 2;
  let poly = outer;
  for (const hole of rings) {
    if (hole === outer || -area(hole) < minHole) continue;
    const [hx, hy] = hole[0];
    let k = 0, best = Infinity;
    poly.forEach((q, i) => {
      const d = (q[0] - hx) ** 2 + (q[1] - hy) ** 2;
      if (d < best) { best = d; k = i; }
    });
    poly = [...poly.slice(0, k + 1), ...hole, hole[0], ...poly.slice(k)];
  }
  const pts = [];
  for (const q of poly) pts.push(q[0] / res.scale + res.clip.minX, q[1] / res.scale + res.clip.minY, 0.5);
  return pts;
}

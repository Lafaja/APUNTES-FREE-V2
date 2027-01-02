// Pósits: capturas fijadas que flotan encima de la hoja de un visor. Se arrastran, se agrandan por la
// esquina, se minimizan a una miniatura (tocarla los vuelve a abrir) y se guardan con el apunte.

import * as repo from '../core/repo.js';
import { clamp } from '../core/util.js';
import { STICKY_MIN_W, STICKY_MAX_W } from '../model/stickies.js';
import { h, iconEl } from '../ui/dom.js';
import { toast } from '../ui/toast.js';

const PAD = 8; // margen con el borde del visor
const HEAD_H = 44; // alto de la cabecera (igual que .sticky-head)
const CHIP = 64; // lado de la miniatura (igual que .sticky-chip)
const DRAG_PX = 3; // a partir de aquí el pósit sigue al dedo
const TAP_PX = 8; // en los botones y la miniatura, menos que esto es un toque
const GLIDE_MS = 110; // cuánto sigue al soltarlo en movimiento
const KEY_STEP = 16;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export class StickyLayer {
  constructor(viewer, input) {
    this.viewer = viewer;
    this.input = input;
    this.session = viewer.session;
    this.cards = new Map(); // id -> { el, body, s, url, box, busy }
    this.top = 1;
    this.el = h('div.sticky-layer');
    viewer.el.appendChild(this.el);
    this._off = this.session.on('stickies', () => this.render());
    this._obs = new ResizeObserver(() => this.layoutAll());
    this._obs.observe(viewer.el);
    this.render();
  }

  destroy() {
    this._off();
    this._obs.disconnect();
    for (const id of [...this.cards.keys()]) this.drop(id);
    this.el.remove();
  }

  // ---------------- Pintado ----------------

  render() {
    const list = this.session.stickies;
    for (const id of [...this.cards.keys()]) if (!list.some(s => s.id === id)) this.drop(id);
    list.forEach((s, i) => {
      let c = this.cards.get(s.id);
      if (!c) {
        c = this.build(s, i + 1);
        this.cards.set(s.id, c);
        this.el.appendChild(c.el);
      }
      c.s = s;
      if (!c.busy) this.layout(c);
    });
  }

  drop(id) {
    const c = this.cards.get(id);
    if (!c) return;
    this.cards.delete(id);
    clearTimeout(c.glideTimer);
    c.el.remove();
    if (c.url) URL.revokeObjectURL(c.url);
  }

  build(s, n) {
    const id = s.id;
    const grip = h('button.sticky-grip', { type: 'button', title: 'Arrastra para mover el pósit', 'aria-label': `Mover el pósit ${n} (también con las flechas del teclado)` }, iconEl('grip'));
    const min = h('button.sticky-btn', { type: 'button', title: 'Minimizar', 'aria-label': `Minimizar el pósit ${n}` }, iconEl('minus'));
    const del = h('button.sticky-btn', { type: 'button', title: 'Quitar el pósit', 'aria-label': `Quitar el pósit ${n}` }, iconEl('x'));
    const img = h('img.sticky-img', { alt: `Captura del pósit ${n}`, draggable: 'false' });
    const body = h('div.sticky-body', img);
    const size = h('button.sticky-size', { type: 'button', title: 'Arrastra para cambiar el tamaño', 'aria-label': `Cambiar el tamaño del pósit ${n} (también con las flechas del teclado)` });
    const thumb = h('img', { alt: '', draggable: 'false' });
    const chip = h('button.sticky-chip', { type: 'button', title: 'Abrir el pósit', 'aria-label': `Abrir el pósit ${n}` }, thumb);
    const el = h('div.sticky', { role: 'group', 'aria-label': `Pósit ${n}`, dataset: { sticky: id } }, h('div.sticky-head', grip, min, del), body, size, chip);
    const c = { el, body, s, url: null, box: null, busy: false };

    const setMin = (value, focusTo) => {
      const hadFocus = el.contains(document.activeElement);
      this.session.updateSticky(id, { min: value });
      if (hadFocus) focusTo.focus({ preventScroll: true });
    };
    min.addEventListener('click', () => setMin(true, chip));
    const open = () => setMin(false, min);
    // Con dedo, lápiz o ratón la abre bindPointer al levantar; aquí solo el teclado (detail 0).
    chip.addEventListener('click', e => {
      if (e.detail === 0) open();
    });
    del.addEventListener('click', () => this.remove(id));
    grip.addEventListener('keydown', e => this.onKey(e, c, (dx, dy) => this.place(c, c.box.left + dx, c.box.top + dy)));
    size.addEventListener('keydown', e => this.onKey(e, c, (dx, dy) => this.resize(c, c.box.w + dx + dy)));
    this.bindPointer(c, size, [min, del], chip, open);
    this.loadImage(c, [img, thumb]);
    return c;
  }

  async loadImage(c, imgs) {
    try {
      const rec = await repo.getBlob(c.s.blobId);
      if (!rec) throw new Error('la imagen no está en este dispositivo');
      if (!this.cards.has(c.s.id)) return;
      c.url = URL.createObjectURL(new Blob([rec.data], { type: rec.type || 'image/png' }));
      for (const im of imgs) im.src = c.url;
    } catch (err) {
      console.warn('No se pudo cargar el pósit', err);
      c.body.replaceChildren(h('div.sticky-error', 'No se pudo cargar la imagen de este pósit'));
    }
  }

  // ---------------- Sitio y tamaño ----------------

  area() {
    return { w: this.viewer.el.clientWidth - PAD * 2, h: this.viewer.el.clientHeight - PAD * 2 };
  }

  /** Medidas en pantalla para un ancho dado (se encoge si no cabe; la imagen nunca se deforma). */
  measure(s, w, a = this.area()) {
    if (s.min) return { w: CHIP, h: CHIP };
    const maxBody = Math.max(40, a.h - HEAD_H);
    const fit = Math.max(STICKY_MIN_W, Math.min(w, a.w, maxBody / s.ar));
    return { w: fit, h: HEAD_H + clamp(fit * s.ar, 24, maxBody) };
  }

  layoutAll() {
    for (const c of this.cards.values()) if (!c.busy) this.layout(c);
  }

  layout(c) {
    const a = this.area();
    if (a.w <= 0 || a.h <= 0) return;
    const m = this.measure(c.s, c.s.w, a);
    this.apply(c, { ...m, left: PAD + Math.max(0, a.w - m.w) * c.s.x, top: PAD + Math.max(0, a.h - m.h) * c.s.y });
  }

  apply(c, box) {
    c.box = box;
    c.el.classList.toggle('min', c.s.min);
    Object.assign(c.el.style, { transform: `translate3d(${Math.round(box.left)}px, ${Math.round(box.top)}px, 0)`, width: `${Math.round(box.w)}px`, height: `${Math.round(box.h)}px` });
  }

  place(c, left, top) {
    const a = this.area();
    this.apply(c, { ...c.box, left: clamp(left, PAD, Math.max(PAD, PAD + a.w - c.box.w)), top: clamp(top, PAD, Math.max(PAD, PAD + a.h - c.box.h)) });
  }

  /** Cambia el ancho sin mover la esquina de arriba a la izquierda ni salirse del visor. */
  resize(c, w) {
    const a = this.area();
    const roomW = PAD + a.w - c.box.left;
    const roomH = (PAD + a.h - c.box.top - HEAD_H) / c.s.ar;
    const next = clamp(Math.min(w, roomW, roomH), STICKY_MIN_W, STICKY_MAX_W);
    this.apply(c, { ...c.box, ...this.measure(c.s, next, a) });
  }

  /** Guarda en el apunte el sitio (y el ancho, si cambió) que tiene ahora en pantalla. */
  commit(c, withSize = false) {
    const a = this.area();
    const frac = (v, room) => (room > 0 ? clamp((v - PAD) / room, 0, 1) : 0);
    this.session.updateSticky(c.s.id, {
      x: frac(c.box.left, a.w - c.box.w),
      y: frac(c.box.top, a.h - c.box.h),
      ...(withSize ? { w: c.box.w } : {})
    });
  }

  // ---------------- Dedo, lápiz, ratón y teclado ----------------

  bindPointer(c, sizeBtn, buttons, chip, open) {
    const { el } = c;
    let g = null; // gesto en curso
    el.addEventListener('pointerdown', e => {
      e.stopPropagation();
      // La palma apoyada al escribir no mueve el pósit (un dedo sí, aunque acabes de levantar el lápiz).
      if (g || (e.pointerType === 'mouse' && e.button !== 0) || this.input.isPalm(e)) return;
      el.style.zIndex = String(++this.top);
      this.stopGlide(c);
      const button = buttons.some(b => b.contains(e.target));
      const onChip = chip.contains(e.target);
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, box: c.box, size: sizeBtn.contains(e.target), onChip, slop: button || onChip ? TAP_PX : DRAG_PX, track: [] };
      // Captura desde el principio: un gesto rápido que sale del pósit no se pierde. En los botones se espera
      // a que sea un arrastre, porque con la captura el navegador ya no les haría llegar el toque.
      if (!button) this.capture(el, g.id);
    });
    el.addEventListener('pointermove', e => {
      if (!g || e.pointerId !== g.id) return;
      if (this.input.penDrawing()) {
        // El lápiz ha empezado a escribir: lo que movía el pósit era la mano. Vuelve a su sitio.
        if (c.busy) this.apply(c, g.box);
        finish();
        return;
      }
      if (!c.busy) {
        if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < g.slop) return;
        c.busy = true;
        el.classList.add('dragging');
        this.capture(el, g.id);
      }
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (g.size) this.resize(c, g.box.w + (dx + dy / c.s.ar) / 2);
      else this.place(c, g.box.left + dx, g.box.top + dy);
      g.track.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
      if (g.track.length > 12) g.track.shift();
    });
    const finish = () => {
      g = null;
      c.busy = false;
      el.classList.remove('dragging');
    };
    const end = e => {
      if (!g || e.pointerId !== g.id) return;
      // Al capturar un dedo, el navegador avisa de que lo «pierde» el elemento tocado (la imagen, la cabecera…)
      // y ese aviso sube hasta aquí: no es el final del gesto. Solo cuenta si lo pierde el propio pósit.
      if (e.type === 'lostpointercapture' && e.target !== el) return;
      const done = g;
      const moved = c.busy;
      finish();
      if (moved) {
        if (!done.size && e.type === 'pointerup') this.glide(c, done.track, e.timeStamp);
        this.commit(c, done.size);
      } else if (done.onChip && e.type === 'pointerup') open();
    };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end);
    for (const t of ['contextmenu', 'dragstart']) el.addEventListener(t, e => e.preventDefault());
  }

  capture(el, pointerId) {
    try { el.setPointerCapture(pointerId); } catch {}
  }

  /** Al soltarlo en movimiento, se desliza un poco más y frena (nunca se sale del visor). */
  glide(c, track, now) {
    const last = track[track.length - 1];
    const first = track.find(p => last && last.t - p.t <= 80);
    const dt = last && first ? last.t - first.t : 0;
    if (dt < 8 || now - last.t > 60) return; // parado antes de soltar: se queda justo ahí
    const v = [(last.x - first.x) / dt, (last.y - first.y) / dt];
    const speed = Math.hypot(...v);
    if (speed < 0.3) return;
    const k = (GLIDE_MS * Math.min(1, 2.5 / speed));
    c.el.classList.add('gliding');
    c.glideTimer = setTimeout(() => c.el.classList.remove('gliding'), 300);
    this.place(c, c.box.left + v[0] * k, c.box.top + v[1] * k);
  }

  /** Si se coge mientras aún se desliza, se queda donde se ve. */
  stopGlide(c) {
    clearTimeout(c.glideTimer);
    if (!c.el.classList.contains('gliding')) return;
    const r = c.el.getBoundingClientRect();
    const o = this.el.getBoundingClientRect();
    c.el.classList.remove('gliding');
    this.apply(c, { ...c.box, left: r.left - o.left, top: r.top - o.top });
  }

  onKey(e, c, move) {
    const d = ARROWS[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    move(d[0] * KEY_STEP, d[1] * KEY_STEP);
    this.commit(c, e.currentTarget.classList.contains('sticky-size'));
  }

  // ---------------- Añadir y quitar ----------------

  /** Fija una captura. `cap` = { blobId, w, h } en unidades de página. Devuelve el pósit o null. */
  add(cap) {
    const n = this.session.stickies.length;
    const a = this.area();
    return this.session.addSticky({
      blobId: cap.blobId,
      ar: cap.h / cap.w,
      // Del tamaño al que se veía en la hoja, sin comerse la pantalla.
      w: clamp(cap.w * this.viewer.zoom, 180, Math.max(180, Math.min(420, a.w * 0.45))),
      // Arriba a la derecha; los siguientes, escalonados para que no se tapen del todo.
      x: 1 - (n % 6) * 0.06,
      y: (n % 6) * 0.1
    });
  }

  remove(id) {
    const undo = this.session.removeSticky(id);
    if (undo) toast('Pósit quitado', { duration: 7000, action: { label: 'Deshacer', fn: undo } });
  }
}

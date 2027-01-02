// Pósits: capturas fijadas que flotan encima de la hoja de un visor. Se arrastran, se agrandan por la
// esquina, se minimizan a una miniatura (tocarla los vuelve a abrir) y se guardan con el apunte.

import * as repo from '../core/repo.js';
import { clamp } from '../core/util.js';
import { STICKY_MIN_W, STICKY_MAX_W } from '../model/stickies.js';
import { h, iconEl } from '../ui/dom.js';
import { toast } from '../ui/toast.js';

const PAD = 8; // margen con el borde del visor
const HEAD_H = 40; // alto de la cabecera (igual que .sticky-head)
const CHIP = 60; // lado de la miniatura (igual que .sticky-chip)
const DRAG_PX = 5; // menos que esto es un toque, no un arrastre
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
    chip.addEventListener('click', () => {
      if (!c.dragged) setMin(false, min);
    });
    del.addEventListener('click', () => this.remove(id));
    grip.addEventListener('keydown', e => this.onKey(e, c, (dx, dy) => this.place(c, c.box.left + dx, c.box.top + dy)));
    size.addEventListener('keydown', e => this.onKey(e, c, (dx, dy) => this.resize(c, c.box.w + dx + dy)));
    this.bindPointer(c, size, [min, del]);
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
    Object.assign(c.el.style, { left: `${Math.round(box.left)}px`, top: `${Math.round(box.top)}px`, width: `${Math.round(box.w)}px`, height: `${Math.round(box.h)}px` });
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

  bindPointer(c, sizeBtn, buttons) {
    const { el } = c;
    let g = null; // gesto en curso
    el.addEventListener('pointerdown', e => {
      e.stopPropagation();
      c.dragged = false;
      // La palma apoyada al escribir no mueve el pósit.
      if (g || (e.pointerType === 'mouse' && e.button !== 0) || this.input.isPalm(e)) return;
      el.style.zIndex = String(++this.top);
      if (buttons.some(b => b.contains(e.target))) return;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, box: c.box, size: sizeBtn.contains(e.target) };
    });
    el.addEventListener('pointermove', e => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (!c.busy) {
        if (Math.hypot(dx, dy) < DRAG_PX) return;
        c.busy = true;
        c.dragged = true;
        el.classList.add('dragging');
        try { el.setPointerCapture(g.id); } catch {}
      }
      if (g.size) this.resize(c, g.box.w + (dx + dy / c.s.ar) / 2);
      else this.place(c, g.box.left + dx, g.box.top + dy);
    });
    const end = e => {
      if (!g || e.pointerId !== g.id) return;
      const { size } = g;
      g = null;
      if (!c.busy) return;
      c.busy = false;
      el.classList.remove('dragging');
      this.commit(c, size);
    };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, end);
    // Antes de empezar a arrastrar aún no hay captura: si sale del pósit sin levantar, se olvida el gesto.
    el.addEventListener('pointerleave', e => {
      if (g && !c.busy && e.pointerId === g.id) g = null;
    });
    for (const t of ['contextmenu', 'dragstart']) el.addEventListener(t, e => e.preventDefault());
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

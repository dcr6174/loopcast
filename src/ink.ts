import { h } from './dom';
import { icon } from './icons';

interface Point { x: number; y: number }
interface Stroke { points: Point[]; color: string; width: number }
const palette = { Coral: '#ff755e', Yellow: '#ffdb55', Cyan: '#51dfef', White: '#ffffff' };

// Ink is rasterized once per pointer change. Encoding a frame only copies this layer.
export class RecordingInk {
  readonly layer = document.createElement('canvas');
  private readonly ctx = this.layer.getContext('2d')!;
  private strokes: Stroke[] = [];
  private color: string = palette.Coral;
  private width = 0.009;
  private panel?: HTMLElement;
  private dismiss?: () => void;

  constructor(w: number, h: number, private readonly repaint: () => void) {
    this.layer.width = w;
    this.layer.height = h;
  }

  get visible(): boolean { return this.strokes.length > 0; }

  private segment(s: Stroke, a: Point, b: Point): void {
    const ctx = this.ctx;
    ctx.strokeStyle = ctx.fillStyle = s.color;
    ctx.lineWidth = s.width;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    if (a.x === b.x && a.y === b.y) {
      ctx.arc(a.x, a.y, s.width / 2, 0, 2 * Math.PI);
      ctx.fill();
    } else {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  open(preview: HTMLCanvasElement): void {
    if (this.panel) { this.close(); return; }
    const colors = h('div', { class: 'ink-colors', role: 'group', 'aria-label': 'Pen color' });
    for (const [name, value] of Object.entries(palette)) {
      const b = h('button', { type: 'button', class: 'ink-swatch', title: name, 'aria-label': name, 'aria-pressed': String(this.color === value) });
      b.style.setProperty('--ink', value);
      b.onclick = () => {
        this.color = value;
        for (const swatch of colors.children) swatch.setAttribute('aria-pressed', String(swatch === b));
      };
      colors.append(b);
    }
    const size = h('select', { class: 'select compact', 'aria-label': 'Pen thickness' });
    for (const [n, v] of [['Fine', '.004'], ['Medium', '.009'], ['Bold', '.018']]) {
      const o = h('option', { value: v }, n);
      o.selected = Number(v) === this.width;
      size.append(o);
    }
    size.onchange = () => { this.width = Number(size.value); };
    const undo = h('button', { type: 'button', class: 'btn ghost', disabled: !this.visible }, 'Undo');
    const clear = h('button', { type: 'button', class: 'btn ghost', disabled: !this.visible }, 'Clear');
    const done = h('button', { type: 'button', class: 'btn secondary', onclick: () => this.close() }, 'Done drawing');
    const redraw = () => {
      this.ctx.clearRect(0, 0, this.layer.width, this.layer.height);
      for (const s of this.strokes) s.points.forEach((p, i) => this.segment(s, s.points[Math.max(0, i - 1)], p));
      undo.disabled = clear.disabled = !this.visible;
      this.repaint();
    };
    undo.onclick = () => { this.strokes.pop(); redraw(); };
    clear.onclick = () => { this.strokes = []; redraw(); };
    preview.className = 'ink-preview';
    preview.setAttribute('aria-label', 'Live recording. Draw with your mouse, touch or pen.');
    const panel = this.panel = h('section', { class: 'ink-panel', 'aria-label': 'Drawing on your recording' },
      h('div', { class: 'ink-head' }, h('h2', null, icon('pen'), 'Drawing pen'), done),
      h('div', { class: 'ink-stage' }, preview),
      h('div', { class: 'ink-tools' }, colors, size, undo, clear),
    );
    document.body.append(panel);
    const point = (e: PointerEvent) => {
      const r = preview.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * preview.width,
        y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * preview.height,
      };
    };
    let pointer: number | undefined;
    preview.onpointerdown = (e) => {
      if (pointer !== undefined || e.button !== 0) return;
      e.preventDefault();
      pointer = e.pointerId;
      preview.setPointerCapture(pointer);
      const p = point(e);
      const s = { points: [p], color: this.color, width: Math.max(2, this.width * Math.min(preview.width, preview.height)) };
      this.strokes.push(s);
      this.segment(s, p, p);
      undo.disabled = clear.disabled = false;
      this.repaint();
    };
    preview.onpointermove = (e) => {
      if (e.pointerId !== pointer) return;
      const s = this.strokes.at(-1);
      if (!s) return;
      const p = point(e);
      this.segment(s, s.points[s.points.length - 1], p);
      s.points.push(p);
      this.repaint();
    };
    preview.onpointerup = preview.onpointercancel = preview.onlostpointercapture = (e) => {
      if (e.pointerId === pointer) pointer = undefined;
    };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); this.close(); } };
    document.addEventListener('keydown', escape);
    this.dismiss = () => {
      document.removeEventListener('keydown', escape);
      preview.onpointerdown = preview.onpointermove = preview.onpointerup = preview.onpointercancel = preview.onlostpointercapture = null;
      preview.remove();
      document.querySelector<HTMLButtonElement>('.rec-bar .pen-btn')?.focus();
    };
    done.focus();
  }

  close(): void {
    this.dismiss?.();
    this.dismiss = undefined;
    this.panel?.remove();
    this.panel = undefined;
  }
}

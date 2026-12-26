/**
 * What shows through a sheet that floats over letters. Chrome can blur and bend the page behind it by itself, but then it does so again at every
 * picture, over the whole sheet, for a figure that changes or a hand that moves on it: more work than everything else on the page together. So the
 * sheet gets a small picture of its own ground instead: the liquid as it is drawn, the letters under it as marks of the same weight, all of it
 * blurred, bent at the rim and darkened as the filter did it. Blurred that far, a quarter of the points shows no difference.
 */
import { toPixel } from '../../base/dec.ts';
import { tint } from './tone.ts';

/** `Q`: its points to one px of the page. `OUT`: so far around the sheet it looks, because the blur reaches out. `FILL`: how much of a filled shape shows. */
const Q = 0.25,
  SOFT = 13,
  OUT = 44,
  FILL = 0.1;
type Ctx = CanvasRenderingContext2D;
const canvas = (): { c: HTMLCanvasElement; g: Ctx } => {
  const c = document.createElement('canvas');
  return { c, g: c.getContext('2d')! };
};
const seen = (c: string): boolean => c !== 'transparent' && !/, 0\)$|\/ 0\)$/.test(c);

export class Ghost {
  private readonly under = canvas();
  private readonly marks = canvas();
  private readonly soft = canvas();
  private readonly g: Ctx;
  /** Where the sheet stands when it has arrived, in px of the page. */
  private x = 0;
  private y = 0;
  private w = 0;
  private h = 0;
  private marksH = 0;
  private last = 0;
  private readonly stage: boolean;
  constructor(
    private readonly ink: HTMLCanvasElement,
    private readonly sheet: HTMLElement,
    private readonly pool: HTMLCanvasElement,
    /** How wide its rim is, and how far that bends, in px. */ private readonly edge: number,
    private readonly bend: number,
    /** The room it lies on, where it isn't a part of that room itself. */ private readonly room: Element | null = null,
  ) {
    this.g = ink.getContext('2d')!;
    this.stage = sheet.classList.contains('stage');
  }

  /** Its place by the page's own rules, so that the way it comes in doesn't matter. */
  place(): 'none' | 'size' | 'full' {
    const el = this.sheet,
      w = el.offsetWidth,
      h = el.offsetHeight;
    let x = 0,
      y = 0;
    for (let e: HTMLElement | null = el; e && (this.room || !e.classList.contains('glass')); e = e.offsetParent as HTMLElement | null) {
      x += e.offsetLeft;
      y += e.offsetTop;
    }
    if (this.stage) {
      x -= w / 2;
      y -= h / 2;
    }
    if (x === this.x && y === this.y && w === this.w && h === this.h) return 'none';
    const sameAnchor = this.marksH > 0 && x === this.x && y === this.y && w === this.w && h <= this.marksH;
    Object.assign(this, { x, y, w, h });
    const W = Math.ceil((w + 2 * OUT) * Q),
      H = Math.ceil((h + 2 * OUT) * Q);
    for (const { c } of [this.under, this.soft]) {
      c.width = W;
      c.height = H;
    }
    this.ink.width = Math.ceil(w * Q);
    this.ink.height = Math.ceil(h * Q);
    this.last = 0;
    if (sameAnchor) return 'size';
    // Capture tall enough on open so height changes while typing in ⌘K reuse marks without re-walking the DOM.
    const capH = Math.max(h, Math.min(Math.max(h, innerHeight - y), 640));
    this.marksH = capH;
    this.marks.c.width = W;
    this.marks.c.height = Math.ceil((capH + 2 * OUT) * Q);
    return 'full';
  }

  /** The letters, signs and lines under it, each as a mark of its colour and weight. Asked when the sheet comes and when it has another size. */
  letters(): void {
    const { g, c } = this.marks,
      root = this.room ?? this.sheet.closest('.glass');
    if (!root || !this.w) return;
    const L = this.x - OUT,
      T = this.y - OUT,
      R = this.x + this.w + OUT,
      B = this.y + Math.max(this.h, this.marksH) + OUT,
      range = document.createRange();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.setTransform(Q, 0, 0, Q, -L * Q, -T * Q);
    const inside = (r: DOMRect): boolean => r.width > 0 && r.height > 0 && r.right > L && r.left < R && r.bottom > T && r.top < B;
    const walk = (el: Element): void => {
      const r = el.getBoundingClientRect();
      if (!inside(r)) return;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden') return;
      const was = g.globalAlpha,
        toned = g.filter;
      g.globalAlpha = was * Number(s.opacity);
      // a coin's sign shows through in the page's own tone, never in its maker's orange or olive
      if (s.filter !== 'none') g.filter = s.filter;
      if (el instanceof HTMLCanvasElement || el instanceof HTMLImageElement) {
        try {
          g.drawImage(el, r.x, r.y, r.width, r.height);
        } catch {
          /* not there yet */
        }
        g.globalAlpha = was;
        g.filter = toned;
        return;
      }
      if (el instanceof SVGElement) {
        const v = (el as SVGSVGElement).viewBox?.baseVal;
        if (v?.width)
          for (const p of el.querySelectorAll('path')) {
            const q = getComputedStyle(p);
            if (q.stroke === 'none') continue;
            g.save();
            g.translate(r.x, r.y);
            g.scale(r.width / v.width, r.height / v.height);
            g.strokeStyle = q.stroke;
            g.lineWidth = 1.4 / (r.width / v.width);
            g.stroke(new Path2D(p.getAttribute('d') ?? ''));
            g.restore();
          }
        g.globalAlpha = was;
        g.filter = toned;
        return;
      }
      if (seen(s.backgroundColor)) {
        // A filled shape stays as strong under the blur as it is, where letters thin out: the bars of a market day lay across the
        // coin's own chart as a green and a red smear. It weighs about what a line of letters does.
        g.save();
        g.globalAlpha *= FILL;
        g.fillStyle = s.backgroundColor;
        g.fillRect(r.x, r.y, r.width, r.height);
        g.restore();
      }
      for (const n of el.childNodes)
        if (n.nodeType === 3 && n.textContent!.trim()) {
          range.selectNodeContents(n);
          const q = range.getBoundingClientRect(),
            size = toPixel(s.fontSize.replace('px', ''));
          g.save();
          g.globalAlpha *= 0.4;
          g.fillStyle = s.color;
          g.fillRect(q.x, q.y + q.height / 2 - size * 0.27, q.width, size * 0.54);
          g.restore();
        }
      for (const n of el.children) walk(n);
      g.globalAlpha = was;
      g.filter = toned;
    };
    for (const el of root.querySelectorAll(':scope>main,:scope>.split,:scope>.pane')) walk(el);
  }

  /** The picture itself. Called right after the liquid was drawn: only then its canvas can be read. */
  paint(): void {
    const now = performance.now();
    if (!this.w || (this.last && now - this.last < 95)) return;
    this.last = now;
    const {
        under: { c: a, g: u },
        marks: { c: m },
        soft: { c: b, g: s },
        g,
        ink,
        pool,
      } = this,
      z = pool.width / (pool.clientWidth || 1),
      W = a.width,
      H = a.height;
    u.globalCompositeOperation = 'copy';
    u.drawImage(pool, (this.x - OUT) * z, (this.y - OUT) * z, (W / Q) * z, (H / Q) * z, 0, 0, W, H);
    u.globalCompositeOperation = 'source-over';
    u.drawImage(m, 0, 0);
    if (this.stage || this.room) {
      u.fillStyle = tint('g0', 0.34);
      u.fillRect(0, 0, W, H);
    } // the veil that lies between the page and the sheet
    s.filter = `blur(${SOFT * Q}px) saturate(1.7) brightness(.66)`;
    s.globalCompositeOperation = 'copy';
    s.drawImage(a, 0, 0);
    const o = OUT * Q,
      w = ink.width,
      h = ink.height,
      n = Math.ceil(this.edge * Q);
    g.globalCompositeOperation = 'copy';
    g.drawImage(b, -o, -o);
    g.globalCompositeOperation = 'source-over';
    // At its rim it is a rounded lens: the nearer to the edge, the further inside is what one sees there.
    for (let i = 0; i < n; i++) {
      const d = i + 0.5,
        at = Math.round(this.bend * Q * (1 - d / n) ** 2.2);
      if (!at) continue;
      const f = i + at;
      g.drawImage(b, o + f, o + i, 1, h - 2 * i, i, i, 1, h - 2 * i);
      g.drawImage(b, o + w - 1 - f, o + i, 1, h - 2 * i, w - 1 - i, i, 1, h - 2 * i);
      g.drawImage(b, o + i, o + f, w - 2 * i, 1, i, i, w - 2 * i, 1);
      g.drawImage(b, o + i, o + h - 1 - f, w - 2 * i, 1, i, h - 1 - i, w - 2 * i, 1);
    }
  }
}

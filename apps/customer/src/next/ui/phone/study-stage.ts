/**
 * The desk's chart in a phone: the same candles, sums, lines and indicators, drawn for a narrow glass. Beside it stand only the prices, so the candles get
 * the room, and each name lies on its own line at the left. What a finger does to it is in `study-thumb.ts`; here is how the picture answers.
 */
import { cmp, toPixel } from '../../base/dec.ts';
import { short } from '../../base/format.ts';
import type { Dec } from '../../plug.ts';
import type { Mark as Own } from '../columns/chart.tsx';
import { valuesAt } from '../desk/chart/anchors.ts';
import '../desk/chart/counts.ts';
import { shapeInk } from '../desk/chart/shape-ink.ts';
import {
  grips,
  isAnchor,
  kindOf,
  moved,
  movesBy,
  spotsOf,
  type Drawing,
  type Grip,
  type Shape,
  type Spot,
} from '../desk/chart/drawings.ts';
import { Slot } from '../desk/chart/slot.ts';
import type { Mark } from '../desk/chart/marks.ts';
import { pulled, pushed } from '../desk/chart/scale.ts';
import { placeOf } from '../columns/market-place.ts';
import { WHY_NONE } from '../desk/chart/city-sessions.ts';
import { pricesOf } from '../desk/chart/profile.ts';
import { Stage, type Shown } from '../desk/chart/stage.ts';
import { isHole } from '../desk/chart/steps.ts';
import { figure, nameOf, studyOf, type Used } from '../desk/chart/own-studies.ts';
import { corner, face, faceIs, plotInk as ink, setFace } from '../desk/look/chart.ts';
import { DOWN, UP, look, round } from '../glass/tone.ts';
import type { Hand } from './study-thumb.ts';

const FIRST = 5.2,
  /** Over the candles: what the candle says, and what the indicators say. */ HEAD = 42,
  /** So wide are the presses that lie over the end of the first line. */ TOOLS = 116,
  LEFT = 6,
  /** So far beside a line, an end or a name a finger still means it. */ NEAR = 20;

/** The phone's own inks for the desk's chart, while it is open. Gives back what was there. No yellow: a stop is the colour of a loss, as everywhere on the phone. */
export function phoneInks(): () => void {
  // One chart can go while another already stands: the colours of before come back with the last of them.
  before ??= { ink: { ...ink }, letters: faceIs() };
  lit += 1;
  lightInks();
  return () => {
    lit -= 1;
    if (lit || !before) return;
    Object.assign(ink, before.ink);
    setFace(...before.letters);
    before = null;
  };
}
let lit = 0,
  before: { readonly ink: typeof ink; readonly letters: ReturnType<typeof faceIs> } | null = null;
/** The colours as the look is now. */
export function lightInks(): void {
  const tone = (name: 't1' | 't2' | 't3' | 't4' | 'g1' | 'g2', share = 1): string => {
    const [r, g, b] = look.read().css[`--${name}`]!.split(',').map(Number),
      two = (v: number): string => Math.round(v).toString(16).padStart(2, '0');
    return `#${two(r!)}${two(g!)}${two(b!)}${share < 1 ? two(share * 255) : ''}`;
  };
  setFace('Glass', '', round(4));
  Object.assign(ink, {
    last: '#ffffff',
    onLast: tone('g1'),
    fg: tone('t1'),
    text: tone('t1'),
    soft: tone('t2'),
    dim: tone('t3', 0.56),
    draft: tone('t4'),
    surface: tone('g2'),
    lifted: tone('g2'),
    ground: tone('g1'),
    hair: tone('t3', 0.09),
    cross: tone('t3', 0.5),
    up: UP,
    rise: UP,
    down: DOWN,
    fall: DOWN,
    warn: DOWN,
    risk: DOWN,
    sand: tone('t1'),
    axis: face(500),
  });
}
/** An average price of one day is what everybody means by it. */
const calledOf = (u: Used): string => (u.id === 'vwap' && u.p[0] === 1 ? 'VWAP' : nameOf(u));
/** Where a finger puts a point of a shape: the loupe shows it, because the finger lies over it. */
export interface Aim {
  readonly x: number;
  readonly y: number;
  readonly price: Dec;
  /** The point before it, for how far it is from there. */
  readonly from: Dec | null;
}
type Word = readonly [text: string, font: string, color: string, x: number, y: number];
/** What a price is when a thumb points at it. */
const POINT = 'thumb';

export class PhoneStage extends Stage {
  /** Lines of theirs that the engine doesn't know from this market alone: a coin they own, an order of their wallet, a trade on another market of it. */
  private own: readonly Own[] = [];
  private pointed: Dec | null = null;
  /** The candle a finger reads. */
  private reads: number | null = null;
  /** A finger moves the prices themselves. */
  private scales = false;
  /** Where each name lies. */
  private lie: { l: Shown; left: number; right: number; at: number }[] = [];

  protected override get pitch(): number {
    return FIRST;
  }
  protected override get brief(): boolean {
    return true;
  }
  protected override get writes(): boolean {
    return true;
  }
  protected override get top(): number {
    return (
      HEAD +
      (this.whole ? 14 : 0) +
      (this.setup?.studies.some((u) => !u.hidden && studyOf(u.id)?.on === 'price') || this.setup?.profile || this.visible?.some(isAnchor)
        ? 7
        : 0)
    );
  }
  protected override listen(): () => void {
    return () => {};
  }
  protected override measure(): void {
    // The page it lies on comes up, steps back and grows. Its own pixels say its size, whatever it looks like on the way.
    super.measure(true);
    // A sheet that got another size is empty.
    this.stood = '';
  }
  protected override get pulls(): boolean {
    return this.scales;
  }

  /** It has the page to itself: one press more stands over it, and a price at the top is pulled, so it lies clear of them. */
  whole = false;

  // ---------------------------------------------------------------- what is drawn on it

  readonly aim = new Slot<Aim | null>(null);
  protected override get magnet(): number {
    return 13;
  }
  protected override get knob(): number {
    return 7;
  }
  /** What a finger takes in hand there, once the chart has the page to itself. */
  hand(x: number, y: number): Hand | null {
    if (this.tool) return x < this.X && y < this.floor ? this.draws(this.tool, x, y) : null;
    const line = this.gripped(x, y);
    if (line) return this.pulled(line, y);
    const d = this.drawings.find((one) => one.id === this.picked.read()),
      grip = d && !d.locked && x < this.X && y < this.floor ? grips(d, x, y, this.paper(), NEAR) : null;
    return d && grip !== null && movesBy(d, grip) ? this.bends(d, grip, x, y) : null;
  }
  /** One that a clean tap meant. Null: none, and whatever was picked is let go. */
  pick(x: number, y: number): string | null {
    const id = this.drawingAt(x, y, NEAR * 0.7)?.d.id ?? null;
    this.picked.set(id);
    this.lay('back');
    return id;
  }
  private aimAt(at: Spot | null, from: Spot | null = null): void {
    this.aim.set(
      at
        ? {
            x: Math.max(0, Math.min(this.X - 1, this.xAt(at.t))),
            y: this.yAt(at.p),
            price: this.exact(at.p),
            from: from && this.exact(from.p),
          }
        : null,
    );
    this.lay('over');
  }
  private inside(x: number, y: number): { x: number; y: number } {
    return { x: Math.max(0, Math.min(this.X - 1, x)), y: Math.max(0, Math.min(this.floor - 1, y)) };
  }
  /** A tap puts a point, a pull draws from where it began to where it ends, and a finger that rests aims first. */
  private draws(shape: Shape, x0: number, y0: number): Hand {
    const first = !this.making;
    let pulls = false,
      goes = false;
    const show = (x: number, y: number): void => {
      const p = this.inside(x, y),
        at = this.hit(p.x, p.y);
      if (this.making) this.making = this.grown(this.making, at);
      // The line under a brush is seen as it comes: no point to aim at.
      if (shape === 'brush') return this.lay('over');
      this.aimAt(at, this.making?.at.at(-2) ?? null);
    };
    return {
      rests: () => show(x0, y0),
      go: (x, y, rested) => {
        if (!goes && first && (!rested || shape === 'brush') && spotsOf(shape) > 1) {
          pulls = true;
          this.dot({ x: x0, y: y0 });
        }
        goes = true;
        show(x, y);
      },
      end: (x, y) => {
        const p = this.inside(x, y);
        this.aimAt(null);
        if (pulls) this.finish(this.hit(p.x, p.y));
        else if (shape !== 'brush') this.dot(p);
        this.lay('over');
        return false;
      },
      drop: () => {
        if (pulls) this.making = null;
        this.aimAt(null);
      },
    };
  }
  private bends(d: Drawing, grip: Grip, x0: number, y0: number): Hand {
    const from = this.hit(x0, y0, false, kindOf(d));
    const over = (): void => {
      this.pencil = null;
      this.aimAt(null);
      this.lay('back');
    };
    return {
      go: (x, y) => {
        const p = this.inside(x, y),
          now = moved(d, grip, from, this.hit(p.x, p.y, grip !== 'body', kindOf(d)), (v) => Number(this.exact(v)));
        this.pencil = { grip, from, first: d, now };
        const kind = kindOf(d),
          at = grip === 'body' ? (kind === 'level' || kind === 'hray' ? now.at[0] : undefined) : now.at[grip];
        this.aimAt(
          at ? { t: d.shape === 'level' ? this.hit(p.x, p.y).t : at.t, p: at.p } : null,
          // One that is set with one press has no other end to be far from.
          grip === 'body' || spotsOf(kind) === 1 ? null : (now.at[grip ? 0 : 1] ?? null),
        );
        this.lay('back');
      },
      end: (_x, _y, far) => {
        const now = this.pencil?.now;
        over();
        if (far && now) this.keep((all) => all.map((one) => (one.id === d.id ? { ...one, at: now.at } : one)));
        return !far;
      },
      drop: over,
    };
  }

  // ---------------------------------------------------------------- a line of theirs in the hand

  /** A line that can be moved, by its price at the right or its name at the left. Anywhere else on it the finger moves the candles. */
  private gripped(x: number, y: number): Shown | null {
    let best: Shown | null = null,
      far = NEAR;
    const near = (l: Shown, left: number, right: number, at: number): void => {
      const d = Math.abs(at - y);
      if (d < far && x >= left - 8 && x <= right + 8) {
        far = d;
        best = l;
      }
    };
    for (const l of this.labels) near(l, l.left, l.right, l.at);
    for (const w of this.lie) near(w.l, w.left, w.right, w.at);
    // The nearest counts also when it can't be moved: the one below it isn't meant then.
    return (best as Shown | null)?.drag ? best : null;
  }
  /** It only asks: letting go opens the review of it, and an alert moves. */
  private pulled(mark: Mark, y0: number): Hand {
    this.drag = { mark, from: mark.value, to: mark.value, y: y0, moved: false, move: undefined };
    this.lay('live');
    const over = (): void => {
      this.pointer = null;
      this.keys = false;
      this.card.set(null);
      this.redraw();
    };
    return {
      go: (_x, y) => {
        const d = this.drag;
        if (!d) return;
        d.moved = true;
        d.to = this.tug(y);
        this.pointer = { x: this.X - 1, y };
        this.keys = false;
        this.redraw();
      },
      end: (x, y, far) => {
        if (far) this.dropped({ x, y });
        else this.letGo();
        over();
        return !far;
      },
      drop: () => {
        this.letGo();
        this.manual = null;
        over();
      },
    };
  }

  // ---------------------------------------------------------------- what is theirs

  hear(own: readonly Own[], pointed: Dec | null): void {
    this.own = own;
    this.pointed = pointed;
    this.remark();
  }
  protected override remark(): void {
    super.remark();
    const kinds: Record<Own['kind'], Pick<Mark, 'kind' | 'ink'>> = {
      entry: { kind: 'entry', ink: 'text' },
      stop: { kind: 'stop', ink: 'warn' },
      target: { kind: 'target', ink: 'up' },
      end: { kind: 'liq', ink: 'risk' },
      buy: { kind: 'order', ink: 'up' },
      sell: { kind: 'order', ink: 'down' },
      alert: { kind: 'alert', ink: 'draft' },
      new: { kind: 'draft', ink: 'last' },
    };
    // The engine speaks while its first words are still to come: it is made before this is.
    for (const [i, one] of (this.own ?? []).entries()) {
      const there = this.marks.find(({ kind, value: price }) => kind !== 'last' && cmp(price, one.price) === 0);
      if (!there) this.marks.push({ key: `own-${i}`, value: one.price, name: one.word, firm: true, drag: false, ...kinds[one.kind] });
      // Each line is called what the rest of the phone calls it. What the engine alone knows, such as what the trade makes, stays behind it.
      else if (there.firm && there.kind === kinds[one.kind].kind && one.word) {
        there.name = one.word;
        // The phone's word for a stop already says how it follows and how much it covers.
        if (there.kind === 'order' || there.kind === 'stop') delete there.extra;
      }
    }
    if (this.pointed)
      this.marks.push({ key: POINT, kind: 'draft', value: this.pointed, name: '', ink: 'last', firm: true, drag: false, thumb: true });
  }

  // ---------------------------------------------------------------- what a finger does to it

  get plot(): number {
    return this.X;
  }
  /** Under it no price stands: what was traded, the strips of the indicators, the hours. */
  get floor(): number {
    return this.bottom + 8;
  }
  /** It was on its way, and stands now. */
  halt(): boolean {
    const was = this.throwing !== 0;
    this.throwing = 0;
    return was;
  }
  pan(dx: number, dy: number): void {
    this.slide(dx);
    const now = this.manual ?? this.range;
    this.scales = !!dy;
    if (dy && now) this.manual = pushed(this.setup.scale, now, dy / (this.bottom - this.top));
  }
  fling(speed: number): void {
    this.scales = false;
    if (Math.abs(speed) > 0.12 && !this.ears.still) this.throwing = Math.max(-4, Math.min(4, speed));
    else if (Math.abs(this.right - this.homeRight(this.bar)) < 1.5) this.follow = true;
    this.redraw();
  }
  /** What stands under two fingers, for `spread`. */
  pinched(x: number): { bar: number; place: number } {
    this.throwing = 0;
    return { bar: this.bar, place: this.placeOfX(x) };
  }
  spread(from: { bar: number; place: number }, by: number, x: number): void {
    // The newest candle stays at the edge while they only look closer at now.
    this.bar = this.barTo = Math.max(1, Math.min(42, from.bar * by));
    this.anchor = null;
    this.right = from.place + (this.X - x) / this.bar;
    this.follow = false;
    this.bounds();
    this.redraw();
  }
  squeeze(dy: number): void {
    const now = this.manual ?? this.range;
    this.scales = true;
    if (now) this.manual = pulled(this.setup.scale, now, Math.exp(dy * 0.006));
    this.redraw();
  }
  /** Reads the candle there. Null: the finger is gone. */
  readAt(x: number | null): void {
    if (x === null) {
      delete this.host.dataset['on'];
      this.reads = null;
      this.leave();
      return;
    }
    const n = this.shown.length;
    if (!n) return;
    const place = Math.max(0, Math.min(n - 1, Math.round(this.placeOfX(Math.min(x, this.X - 1)))));
    this.host.dataset['on'] = '';
    this.reads = place;
    this.pointAt(place);
  }
  private pointAt(place: number): void {
    const c = place === this.shown.length - 1 ? this.lastPrice() : (this.shown[place]?.c ?? Number.NaN);
    this.pointer = {
      x: Math.min(this.X - 1, this.xOf(place)),
      y: c === c ? Math.max(this.top, Math.min(this.bottom + 6, this.yAt(c))) : this.bottom,
    };
    this.keys = true;
    this.lay('over');
  }
  /** The height of the pointed line, and where its price is drawn, to the right edge. */
  line(): { y: number; grip: { left: number; top: number; bottom: number } | null } | null {
    if (!this.pointed || !this.range) return null;
    const l = this.labels.find((x) => x.key === POINT);
    return { y: this.yAt(toPixel(this.pointed)), grip: l ? { left: l.left, top: l.at - 11, bottom: l.at + 11 } : null };
  }
  /** While a line is in the hand its prices stand still. */
  private freely = false;
  still(on: boolean): void {
    if (on) {
      this.freely = this.manual === null;
      if (this.range) this.manual ??= { ...this.range };
    } else if (this.freely) {
      this.freely = false;
      this.manual = null;
    }
    this.redraw();
  }
  priceTo(y: number): number {
    return this.ruler.value(y);
  }
  /** A line of theirs under a finger, by its price at the right or its name at the left. */
  tapped(x: number, y: number): Mark | null {
    const word = this.lie.find((w) => x >= w.left - 4 && x <= w.right + 4 && Math.abs(w.at - y) < 13)?.l,
      it = word ?? (x > this.X - 6 ? this.labels.find((l) => x >= l.left - 6 && Math.abs(l.at - y) < 12) : undefined);
    return it && it.key !== POINT && it.kind !== 'last' && !it.key.startsWith('more') ? it : null;
  }
  /** The place of the loupe: a piece of all three sheets around the pointed line, or around the point of a shape. */
  loupe(to: HTMLCanvasElement, price: Dec, x?: number): void {
    const g = to.getContext('2d');
    if (!g) return;
    const k = this.dpr,
      W = to.clientWidth,
      H = to.clientHeight;
    if (to.width !== Math.round(W * k)) {
      to.width = Math.round(W * k);
      to.height = Math.round(H * k);
    }
    const sw = W / 1.7,
      sh = H / 1.7,
      y = this.yAt(toPixel(price));
    g.clearRect(0, 0, to.width, to.height);
    g.imageSmoothingQuality = 'high';
    for (const from of this.sheets)
      g.drawImage(
        from,
        (x === undefined ? Math.max(0, this.X - sw) : x - sw / 2) * k,
        (y - sh / 2) * k,
        sw * k,
        sh * k,
        0,
        0,
        to.width,
        to.height,
      );
  }

  // ---------------------------------------------------------------- how it is drawn

  protected override plate(c: CanvasRenderingContext2D, x: number, y: number, wide: number, tall: number, color: string): string {
    const one = this.hair;
    c.roundRect(x + one / 2, y + one / 2, wide - one, tall - one, corner());
    c.fillStyle = ink.ground;
    c.fill();
    c.strokeStyle = color;
    c.stroke();
    return color;
  }
  /** Each name on its own line, where the price is old. Two that are close stand beside each other. */
  protected override names(c: CanvasRenderingContext2D, all: readonly Shown[]): void {
    const said: { l: Shown; left: number; right: number; at: number }[] = [],
      font = face(540);
    c.font = font;
    c.textAlign = 'left';
    for (const l of all) {
      if (l.quiet || l.kind === 'last' || l.key === POINT || !l.name) continue;
      const off = l.y < this.top - 24 || l.y > this.bottom + 8,
        text = l.extra && !off ? `${l.name} ${l.extra}` : l.name,
        wide = Math.ceil(this.width(text, font)) + 14,
        at = off ? l.at : l.y;
      // One that lies outside the picture says its name beside its price.
      let left = off ? l.left - wide - 3 : LEFT;
      for (const o of said) if (!off && Math.abs(o.at - at) < 19 && left < o.right + 5) left = o.right + 5;
      if (left + wide > this.X && !off) continue;
      said.push({ l, left, right: left + wide, at });
      c.globalAlpha = l.faint ? 0.4 : 0.88;
      c.fillStyle = ink.ground;
      c.beginPath();
      c.roundRect(left, this.crisp(at - 9), wide, 18, corner());
      c.fill();
      c.globalAlpha = l.faint ? 0.42 : 1;
      c.fillStyle = ink[l.ink];
      c.fillText(text, left + 7, this.crisp(at) + 0.5);
      c.globalAlpha = 1;
    }
    this.lie = said;
  }
  protected override paintOver(): void {
    // The candle under the finger stays the one it was, also when a new one comes or the chart is drawn anew.
    if (this.reads !== null && this.reads !== undefined) {
      this.pointAt(this.reads);
      super.paintOver();
      this.write(this.head());
      this.stood = '';
      return;
    }
    if (!this.shown.length || !this.range) {
      this.stood = '';
      return super.paintOver();
    }
    // Something is in the hand: it is drawn over the candles, and the words stay.
    const aim = this.aim?.read();
    if (this.making || this.pencil || this.drag?.moved || aim) {
      super.paintOver();
      if (aim) this.mark(aim);
      this.write(this.head());
      this.stood = '';
      return;
    }
    // Nobody reads: over the candles there are only words, and while they come along under a finger those stay what they are.
    this.read(this.shown.length - 1, false);
    const words = this.head(),
      key = JSON.stringify([this.w, this.h, this.dpr, words]);
    if (key === this.stood) return;
    this.stood = key;
    this.begin(2);
    this.write(words);
  }
  /** Exactly here: two lines that cross in the point and leave it open. */
  private mark({ x, y }: Aim): void {
    const c = this.sheets[2]?.getContext('2d');
    if (!c) return;
    c.strokeStyle = ink.last;
    c.lineWidth = this.hair;
    c.beginPath();
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      c.moveTo(x + dx * 5, y + dy * 5);
      c.lineTo(x + dx * 26, y + dy * 26);
    }
    c.stroke();
  }
  /** The words that stand on the uppermost sheet now. */
  private stood = '';
  override change(next: Parameters<Stage['change']>[0]): void {
    this.stood = '';
    super.change(next);
  }
  override repaint(): void {
    this.stood = '';
    super.repaint();
  }
  private write(words: readonly Word[]): void {
    const c = this.sheets[2]?.getContext('2d');
    if (!c) return;
    c.textAlign = 'left';
    for (const [text, font, color, x, y] of words) {
      c.font = font;
      c.fillStyle = color;
      c.fillText(text, x, y);
    }
  }
  /** What an average since a candle says there. Nothing before its start, and nothing where its candles aren't here. */
  private saidOf(d: Drawing, place: number): { value: number; ink: string }[] {
    const run = this.vwapOf(d);
    return typeof run === 'string'
      ? []
      : valuesAt(d, run, place)
          .slice(0, 1)
          .map((value) => ({ value, ink: shapeInk(d) }));
  }
  /** Over the candles, always: what the candle was, and what each indicator says of it. */
  private head(): readonly Word[] {
    const out: Word[] = [],
      now = this.reading.read(),
      b = now.candle;
    if (!b || !this.shown.length) return out;
    const small = face(500, 10.5),
      strong = face(560, 10.5),
      room = this.w - LEFT - (this.reads === null ? (this.whole ? TOOLS + 36 : TOOLS) : 8);
    if (isHole(b)) return [['No trades here', small, ink.dim, LEFT, 11]];
    const by = (b.c / b.o - 1) * 100,
      way = b.c >= b.o ? ink.up : ink.down,
      all: [string, string, string][] = [
        ['O', this.words(b.o), ink.soft],
        ['H', this.words(b.h), ink.soft],
        ['L', this.words(b.l), ink.soft],
        ['C', this.words(b.c), ink.fg],
        ['', `${by >= 0 ? '+' : '−'}${Math.abs(by).toFixed(2)}%`, way],
        ['V', short(b.v.toFixed(4)), ink.soft],
      ];
    const wide = ([k, v]: [string, string, string]): number => (k ? this.width(k, small) + 3 : 0) + this.width(v, strong) + 8,
      sum = (of: typeof all): number => of.reduce((n, x) => n + wide(x), -8);
    // Where there is no room for all of it the least telling goes first: the volume, the open, the change.
    for (const gone of ['V', 'O', ''])
      if (sum(all) > room)
        all.splice(
          all.findIndex(([k]) => k === gone),
          1,
        );
    let x = LEFT;
    const put = (text: string, font: string, color: string): void => {
      out.push([text, font, color, x, y]);
      x += this.width(text, font);
    };
    let y = 11;
    for (const [k, v, color] of all) {
      if (k) {
        put(k, small, ink.dim);
        x += 3;
      }
      put(v, strong, color);
      x += 8;
    }
    // The indicators on the price in one line, and each of the others in the corner of its own strip.
    x = LEFT;
    y = 26;
    const lanes = this.lanes.read(),
      used = this.setup.studies.filter((u) => !u.hidden && !lanes.some((l) => l.used === u)),
      session = this.setup.profile ? this.sessionAt(now.place) : null,
      prices = session && pricesOf(session.its),
      inked = session ? ink[session.of.of.ink] : ink.soft,
      why = this.noSession.read(),
      over = [
        ...(session && prices
          ? [
              { name: `${session.of.of.name} POC`, values: [{ value: prices.poc, ink: inked }] },
              { name: 'VA', values: [prices.low, prices.high].map((value) => ({ value, ink: inked })) },
              { name: `${session.its.step}, ${placeOf(this.market.id)}`, values: null },
            ]
          : why
            ? [{ name: WHY_NONE[why], values: null }]
            : []),
        ...used.map((u) => ({ name: calledOf(u), values: this.values(u, now.place) })),
        ...this.visible.filter(isAnchor).map((d) => ({ name: 'VWAP', values: this.saidOf(d, now.place) })),
      ];
    for (const [i, { name, values }] of over.entries()) {
      const rest = over.length - i,
        said = values === null ? '' : values.map((v) => (Number.isFinite(v.value) ? this.words(v.value) : '–')).join(' ') || '–';
      if (x + this.width(name, small) + 4 + this.width(said, strong) > this.w - 8 - (rest > 1 ? 24 : 0)) {
        put(`+${rest}`, small, ink.dim);
        break;
      }
      put(name, small, ink.dim);
      x += 4;
      put(said, strong, values?.[0]?.ink ?? ink.soft);
      x += 9;
    }
    for (const l of lanes) {
      x = LEFT;
      y = l.top + 14;
      put(calledOf(l.used), small, ink.dim);
      x += 5;
      const its = studyOf(l.used.id);
      for (const v of this.values(l.used, now.place)) {
        put(its ? figure(its, v.value) : this.loose(v.value), strong, v.ink);
        x += 7;
      }
    }
    return out;
  }
}

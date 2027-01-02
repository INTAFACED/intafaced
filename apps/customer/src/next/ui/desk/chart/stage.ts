/**
 * The chart itself, without React. Three sheets lie on each other: `back` holds what only a move of the view changes, `live` what a
 * tick changes (the last candle, the prices beside the chart), `over` what the pointer changes. One loop draws them all.
 */
import { opensAhead } from '../../../../data/page-away.ts';
import { onBlank } from '../../../base/blank.ts';
import { cmp, fromPixel, toPixel } from '../../../base/dec.ts';
import { drawnOf, pricedOf } from '../../../base/distance.ts';
import { price as stepped } from '../../../base/format.ts';
import { sameKnown } from '../../../base/known.ts';
import { boxOf, pointOf, rollOf, sharpOf } from '../../../base/size.ts';
import type { Candle, Dec, Draft, Fill, Known, Level, Market, MarketId, Plug, Quote, Time } from '../../../plug.ts';
import type { Hands } from '../parts.ts';
import { corner, face, plotInk as ink, thin } from '../look/chart.ts';
import {
  type Drawing,
  type First,
  type Grip,
  type Shape,
  type Drawings,
  type Tool,
  type Spot,
  begun,
  did,
  grips,
  kindOf,
  moved,
  movesBy,
  newId,
  onPaper,
  spotsOf,
  toolFor,
  toolOf,
  stepFrom,
  freshOf,
  nextOf,
  isAnchor,
} from './drawings.ts';
import type { Steps, Way } from '../doing.ts';
import type { Anchors, Ran } from './anchors.ts';
import type { Fit } from './fit.ts';
import { isApple } from '../../../base/keys.ts';
import { Feed } from './feed.ts';
import { type Drawn, rest, wake } from './loop.ts';
import type { Ground, Layer } from './layers.ts';
import { Slot } from './slot.ts';
import { TradedLayer } from './traded-layer.ts';
import { indexByMarket, val } from './by-market.ts';
import { MoneyHand } from './money-hand.ts';
import { type Mark, tagName } from './marks.ts';
import { counts, type Counts } from './counted.ts';
import { type Word, drawWord, makeRoom } from './shape-ink.ts';
import {
  type Kind,
  type Moment,
  type Range,
  Ruler,
  aired,
  between,
  fullTime,
  moment,
  piece,
  pulled,
  inSight,
  pushed,
  reaching,
  readable,
  rounds,
  spacing,
  stack,
  timeLabel,
  tugged,
} from './scale.ts';
import { DAY, type Interval, closes, heikin, isHole, lasts, placeOf, timeAt } from './steps.ts';
import { stroked } from './stroke.ts';
import { evened } from './tools/geometry.ts';
import { planned } from './tools/plan.ts';
import { type Used, drawStudy, loosely, runs, studyOf } from './studies.ts';
import type { Lying, Worked } from './study-draw.ts';

export type Style = 'candles' | 'hollow' | 'bars' | 'line' | 'area' | 'heikin';
export interface Setup {
  iv: Interval;
  style: Style;
  scale: Kind;
  volume: boolean;
  mine: boolean;
  studies: readonly Used[];
  /** Other markets laid over it in percent. */
  vs: readonly MarketId[];
  /** How much was traded at each price: of what is on the screen, or of each day on it. */
  profile?: 'screen' | 'days' | 'sessions' | undefined;
}
/** What stands beside the pointer. */
export type Card =
  | { is: 'point'; x: number; y: number; price: Dec; at: Time }
  | { is: 'drag'; x: number; y: number; price: Dec; mark: Mark; draft: Draft | null; as: 'stop' | 'target' | 'price'; still: boolean }
  | { is: 'fill'; x: number; y: number; fills: readonly Fill[] };
export interface Reading {
  place: number;
  candle: Candle | null;
  /** The pointer or the keys chose it; otherwise it is the last one. */
  chosen: boolean;
}
export interface Ears {
  hands: Hands;
  say(words: string): void;
  menu(x: number, y: number, price: Dec, mark: Mark | null, drawing: Drawing | null): void;
  drawn(next: Drawings): void;
  /** What stands by now, with what another tab drew on this market. */
  latest?(): Drawings;
  /** A shape was finished, or the person gave up. */
  tool(next: Shape | null): void;
  write(drawing: Drawing): void;
  /** It shows another market than the one the desk trades. */
  beside?(): boolean;
  /**
   * On the desk a press among the candles only picks this chart, and a price for the order is pressed on the scale. True: the ticket waits for its stop,
   * and any press names it. Without it every press is a price, as on the phone.
   */
  picks?(): boolean;
  /** The tool stays in hand after a line, for the next one. Escape lays it down. */
  stays?(): boolean;
  still: boolean;
}

/** All that the chart and its drawings know of the app. What can ask for an order, or change one, is in `money-hand.ts` alone. */
type Sees = Pick<Plug, 'candles' | 'quote' | 'book' | 'fills' | 'replayAt' | 'replayUntil'>;
/** One crosshair for all charts: its time on every one of them, its price on those of the same market. */
export const shared = new Slot<{ from: object; market: MarketId; t: Time; price: Dec } | null>(null);

/** The drawing that was copied by key: its name alone. */
let copied: string | null = null;

const PAD = 12,
  AXIS = 26,
  FIRST = 8.25,
  THIN = 0.6,
  WIDE = 64;
/** From the middle of one label beside the chart to the next. */
const GAP = 23;
/** How long the light of a fill lives. */
const LANDS = 950;
const wordWidth = new Map<string, number>();
const fillsForMarket = indexByMarket<Fill>();
const feedState = (is: Feed['state'], at: Time, why: string): Known<null> =>
  is === 'known' || is === 'old' ? { is, value: null, at } : is === 'unknown' ? { is, why } : { is: 'loading' };
export interface Shown extends Mark {
  y: number;
  at: number;
  left: number;
  right: number;
}
interface Lane {
  used: Used;
  top: number;
  bottom: number;
}
export interface Ghost {
  /** Only candles up to this moment stand: a trade is played back. */
  until: Time;
  marks: readonly { t: Time; p: number; side: 'buy' | 'sell' }[];
  trade: { from: Time; to: Time; entry: number; long: boolean };
}

/**
 * So many candles before the first one in sight an indicator needs to say its real number there: a day's average price needs the whole day, and an average
 * of 200 that began just now still carries where it began. Without them two screens say two numbers for one candle.
 */
const MOST = 1440,
  reached = new WeakMap<Setup['studies'], { iv: Interval; far: number }>();
export function reachOf({ studies, iv }: Pick<Setup, 'studies' | 'iv'>): number {
  const was = reached.get(studies);
  if (was?.iv === iv) return was.far;
  const far = studies.reduce((most, u) => {
    if (u.hidden) return most;
    const n = Math.max(0, ...u.p.filter(Number.isFinite)),
      own = studyOf(u.id)?.needs;
    if (own !== undefined) return Math.max(most, Math.min(MOST, own));
    return Math.max(most, Math.min(MOST, u.id === 'vwap' ? Math.ceil((n * DAY) / lasts(iv)) : n > 40 ? n * 3 : 0));
  }, 0);
  reached.set(studies, { iv, far });
  return far;
}
/** Between two candles the close of the one before is still the last trade, for as long as the next one may take to arrive. */
const JUST = 15_000;
/** What draws a shape, kept for every chart once one of them has it. */
let pens: typeof import('./shapes.ts').drawShape | undefined;
const PENS_AGAIN_MS = 5000;
/** What of a chart somebody looked at, so that the page that comes next can show it again. */
export interface Look {
  readonly iv: Interval;
  /** How wide a candle is. */
  readonly bar: number;
  /** The moment at the right edge. Null: it follows the newest candle. */
  readonly until: Time | null;
  /** The prices from top to bottom, where a hand chose them. */
  readonly prices: Range | null;
}
/** A chart that is loaded anew has at least so many candles. */
const LOADED = 200;
export class Stage implements Drawn {
  readonly reading = new Slot<Reading>({ place: 0, candle: null, chosen: false });
  readonly card = new Slot<Card | null>(null);
  readonly away = new Slot(false);
  readonly state = new Slot<{ is: Feed['state']; at: Time; why: string }>({ is: 'loading', at: 0, why: '' });
  readonly lanes = new Slot<readonly Lane[]>([]);
  readonly picked = new Slot<string | null>(null);
  /** When the current candle closes, rendered in its own tiny DOM layer so 1 s ticks never redraw the live canvas. */
  readonly clock = new Slot<Time | null>(null);
  /** What of the chart its layers see. */
  private readonly ground: Ground;
  /** How much was traded at each price. */
  readonly traded: TradedLayer;
  /** What lies with the candles, the lowest first. Another one is a file of its own and a line here. */
  private readonly layers: readonly Layer[];

  protected readonly host: HTMLElement;
  protected readonly sheets: readonly HTMLCanvasElement[];
  protected readonly ink: CanvasRenderingContext2D[];
  protected readonly plug: Sees;
  protected readonly market: Market;
  protected readonly ears: Omit<Ears, 'hands'>;
  /** What stands here of this person, and the only way from this chart to an order. */
  protected readonly money: MoneyHand;
  protected setup: Setup;
  protected feed!: Feed;
  private others = new Map<MarketId, Feed>();
  private readonly ends: (() => void)[] = [];
  private attached = false;
  private fontsDirty = false;

  protected w = 0;
  protected h = 0;
  protected dpr = 1;
  protected gutter = 0;
  /** The place that stands at the right edge, and how wide one is. */
  protected right = 0;
  protected bar = this.pitch;
  protected barTo = this.pitch;
  protected anchor: { x: number; place: number } | null = null;
  protected follow = true;
  protected range: Range | null = null;
  protected manual: Range | null = null;
  protected ruler = new Ruler('linear', { lo: 0, hi: 1 }, 0, 1);
  protected throwing = 0;
  private last = 0;

  protected shown: readonly Candle[] = [];
  private seen = -1;
  private running: ReturnType<typeof runs> = null;
  /** The candles moved since the studies were worked out, and since it was asked whether their lanes still hold them. */
  private stale = true;
  private moved = false;
  /** From where to where each lane below reaches, as it is drawn. */
  private spans = new Map<string, readonly [number, number] | null>();
  private anchorLate = 0;
  private stamps: { key: string; list: { i: number; text: string }[]; upto: number; was: Moment | null } = {
    key: '',
    list: [],
    upto: 0,
    was: null,
  };
  private vmax = 1;
  private anchors: Anchors | null = null;
  private growsLate = 0;

  private quote: Quote | undefined;
  protected fresh = false;
  private fills: readonly Fill[] = [];
  private known: Set<string> | null = null;
  protected marks: Mark[] = [];
  protected labels: Shown[] = [];
  private walls: { bids: readonly { price: number; size: number }[]; asks: readonly { price: number; size: number }[] } | null = null;
  private wallsOf = '';
  private restAt: { x: number; y: number } | null = null;
  private calm = false;
  private restLate = 0;
  private wallsEnd: (() => void) | null = null;
  private price = Number.NaN;
  /** The fill that came in just now: one line of light runs along its price. */
  private landed: { at: number; price: number; up: boolean } | null = null;

  private back = true;
  private live = true;
  private over = true;
  /** Bounds of the moving live strip from the last full live paint so pure price updates avoid clearing the whole canvas. */
  private strip: {
    key: string;
    tipLeft: number;
    lineY: number;
    pillAt: number;
    pillTop: number;
    pillBot: number;
    tickBits: number;
    bracketOpen: boolean;
    lastIndex: number;
  } | null = null;
  private roundTicks: readonly { y: number; text: string }[] = [];
  private choosing: ((closed: Time | null) => void) | null = null;
  /** Where the menu was asked for: when that candle closed. */
  menuAt: Time | null = null;

  protected pointer: { x: number; y: number } | null = null;
  protected keys = false;
  private hover: Shown | null = null;
  private touches = new Map<number, { x: number; y: number }>();
  private hold: Hold | null = null;
  drawings: readonly Drawing[] = [];
  /** Those that aren't hidden. */
  protected visible: readonly Drawing[] = [];
  protected tool: Shape | null = null;
  protected making: Drawing | null = null;
  protected pencil: { grip: Grip; from: Spot; first: Drawing; now: Drawing; /** It isn't among the drawings yet. */ new?: boolean } | null =
    null;
  private ghost: Ghost | null = null;
  /** A quiet band from now to the right: how far this market normally goes. */
  band: { lo: number; hi: number } | null = null;

  constructor(host: HTMLElement, sheets: readonly HTMLCanvasElement[], plug: Plug, market: Market, setup: Setup, ears: Ears) {
    this.host = host;
    this.sheets = sheets;
    this.ink = sheets.map((s) => s.getContext('2d') as CanvasRenderingContext2D);
    this.plug = plug;
    this.market = market;
    this.setup = setup;
    this.ears = ears;
    this.money = new MoneyHand(
      {
        market,
        mark: () => this.quote?.mark,
        exact: (v) => this.exact(v),
        prices: () => this.manual ?? this.range,
        held: () => this.manual,
        hold: (prices) => void (this.manual = prices),
        tugged: (first, from, by) => tugged(this.setup.scale, first, this.top, this.bottom, from, by),
        remark: () => this.remark(),
        redraw: () => this.redraw(),
        say: (words) => ears.say(words),
      },
      plug,
      ears.hands,
    );
    this.ground = this.grounds();
    this.traded = new TradedLayer(this.ground);
    this.layers = [this.traded];
    if (setup.profile) this.counted();
    this.attach();
    void document.fonts?.ready.then(() => {
      if (!this.attached) {
        this.fontsDirty = true;
        return;
      }
      wordWidth.clear();
      this.steppedCache.clear();
      this.gutterKey = '';
      this.needMeasure = true;
      this.redraw();
    });
  }
  private attach(): void {
    if (this.attached) return;
    this.attached = true;
    const { host, sheets, plug, market, setup, ears } = this;
    // A fresh Feed starts its `whole` counter at 0/1; reset `seen` so resumed side charts never keep pre-pause candles.
    this.seen = -1;
    this.feed = new Feed(plug, market.id, setup.iv, (whole) => this.fed(whole));
    this.takeFeed();
    this.compare();
    const follow = (live: { watch(f: () => void): () => void }, take: () => void) => {
      take();
      this.ends.push(live.watch(take));
    };
    const quote = plug.quote(market.id);
    follow(quote, () => {
      const q = quote.read(),
        previous = this.fresh ? this.quote : undefined;
      this.quote = val(q);
      this.fresh = q.is === 'known';
      // The chart follows the last trade. Keep every new mark for the next drag, but a mark or bid
      // changing alone draws nothing on a current candle. The candle feed and the countdown wake it separately.
      if (
        this.quote?.last &&
        previous?.last === this.quote.last &&
        previous.high24h === this.quote.high24h &&
        previous.low24h === this.quote.low24h &&
        this.feed.state === 'known' &&
        this.current &&
        this.reading.read().candle?.c === this.lastPrice() &&
        !this.drag
      )
        return;
      const now = this.stands?.at;
      if (this.fresh && now && this.feed.ahead(Number(now), Date.now())) this.takeFeed();
      this.remark();
    });
    this.ends.push(this.money.follow());
    follow(plug.fills, () => {
      const feed = plug.fills.read(),
        was = this.known;
      this.fills = fillsForMarket(val(feed), market.id);
      if (feed.is === 'known') {
        const recent = Date.now() - 60_000;
        const nextKnown = new Set<string>();
        let news: Fill | undefined;
        for (const f of this.fills) {
          if (f.at >= recent) {
            nextKnown.add(f.id);
            if (!news && was && !was.has(f.id) && Date.now() - f.at < 5_000) news = f;
          }
        }
        this.known = nextKnown;
        if (news && !ears.still && !document.hidden)
          this.landed = { at: performance.now(), price: toPixel(news.price), up: news.side === 'buy' };
      }
      this.redraw();
    });
    let told: Time | null = null;
    this.ends.push(
      shared.watch(() => {
        const o = shared.read(),
          // Up and down on another market is nothing to this one.
          same = !!o && o.market !== market.id && o.t === told;
        told = o?.t ?? null;
        if (!this.pointer && !same) this.lay('over');
      }),
    );
    // It also speaks once at the start. The chart may stand by then: only if its size is another one is it drawn again (`measure`).
    let heard = false;
    const size = new ResizeObserver(() => {
      this.needMeasure = true;
      if (heard) this.redraw();
      else wake(this, this.win);
      heard = true;
    });
    size.observe(host);
    this.ends.push(() => size.disconnect(), this.listen());
    for (const s of sheets)
      this.ends.push(
        onBlank(s, () => {
          this.needMeasure = true;
          this.redraw();
        }),
      );
    wake(this, this.win);
  }
  /** Detaches all feeds, listeners, observers and RAF while hidden in `<Activity>`, preserving pan/zoom and canvases. */
  pause(): void {
    if (!this.attached) return;
    this.attached = false;
    rest(this);
    this.feed.end();
    for (const f of this.others.values()) f.end();
    this.others.clear();
    for (const layer of this.layers) layer.rest();
    this.anchors?.end();
    window.clearTimeout(this.growsLate);
    this.growsLate = 0;
    this.wallsEnd?.();
    this.wallsEnd = null;
    this.wallsOf = '';
    window.clearTimeout(this.restLate);
    this.restLate = 0;
    this.money.rest();
    window.clearTimeout(this.anchorLate);
    this.anchorLate = 0;
    this.clock.set(null);
    this.strip = null;
    this.pointer = null;
    this.hover = null;
    this.hold = null;
    this.touches.clear();
    this.making = null;
    this.pencil = null;
    this.calm = false;
    this.throwing = 0;
    this.card.set(null);
    for (const f of this.ends) f();
    this.ends.length = 0;
    if (shared.read()?.from === this) shared.set(null);
  }
  /** Re-attaches feeds, listeners and RAF when revealed from `<Activity>`. */
  resume(): void {
    if (this.attached) return;
    if (this.fontsDirty) {
      this.fontsDirty = false;
      wordWidth.clear();
      this.steppedCache.clear();
      this.gutterKey = '';
    }
    this.needMeasure = true;
    this.attach();
    this.redraw();
  }
  end(): void {
    this.pause();
  }

  // ---------------------------------------------------------------- what changes from outside

  change(next: Setup): void {
    const was = this.setup;
    this.setup = next;
    if (next.iv !== was.iv) {
      // The next feed may stay empty. Even a full one can have the same time, close, volume and revision as the last.
      if (this.shown.length) for (let i = 0; i < this.ink.length; i++) this.begin(i);
      this.shown = [];
      this.hover = null;
      this.labels = [];
      this.card.set(null);
      this.lanes.set([]);
      this.reading.set({ place: 0, candle: null, chosen: false });
      this.lengthBefore = 0;
      this.firstBefore = 0;
    }
    this.seen = -1;
    if (!this.attached) {
      if (next.iv !== was.iv) {
        this.manual = null;
        this.range = null;
        this.bar = this.barTo = this.pitch;
        this.anchor = null;
        this.follow = true;
      }
      if (next.scale !== was.scale) {
        this.manual = null;
        this.range = null;
      }
      return;
    }
    if (next.iv !== was.iv) {
      this.feed.end();
      const middle = this.follow ? null : this.timeOf(this.X / 2);
      this.feed = new Feed(this.plug, this.market.id, next.iv, (whole) => this.fed(whole));
      this.takeFeed();
      this.manual = null;
      this.range = null;
      this.bar = this.barTo = this.pitch;
      this.anchor = null;
      const [first, last] = [this.feed.list[0], this.feed.list.at(-1)];
      // Room after the last candle is many more of the smaller ones: whoever looked at that sees the newest, and never an empty chart.
      if (middle !== null && first && last && middle > first.t && middle <= last.t) {
        this.right = placeOf(this.feed.list, middle, next.iv) + this.X / 2 / this.bar;
        this.bounds();
      } else this.follow = true;
      this.compare(true);
    } else if (next.vs !== was.vs) this.compare();
    if (next.scale !== was.scale) {
      this.manual = null;
      this.range = null;
    }
    this.redraw();
  }
  draw(next: readonly Drawing[]): void {
    this.drawings = next;
    this.visible = next.filter((d) => !d.hidden);
    const on = this.picked.read();
    if (on && next.some((d) => d.hidden && d.id === on)) this.picked.set(null);
    this.lay('back');
    this.lay('over');
  }
  take(tool: Shape | null): void {
    this.tool = tool;
    this.making = null;
    this.host.style.cursor = tool ? 'crosshair' : '';
    this.lay('over');
  }
  /** The next press chooses a candle and says when it closed. Moving and zooming go on as always, so that one of long ago can be found. Null: no more. */
  askCandle(done: ((closed: Time | null) => void) | null): void {
    this.choosing = done;
    this.making = null;
    this.hover = null;
    this.host.style.cursor = done ? 'crosshair' : '';
    this.card.set(null);
    this.lay('over');
    this.lay('live');
  }
  /** When the candle under a place of the chart closed. Of the one that is still open: when it began, so that nothing of it counts. */
  closedAt(x: number): Time | null {
    const list = this.feed.list,
      c = list[Math.max(0, Math.min(list.length - 1, Math.round(this.placeOfX(x))))];
    if (!c) return null;
    const end = closes(c.t, this.setup.iv);
    return end > Date.now() ? c.t : end;
  }
  play(ghost: Ghost | null, about?: { from: Time; to: Time }): void {
    this.ghost = ghost;
    if (about) this.show(about.from, about.to);
    if (!ghost) this.home();
    this.redraw();
  }
  /** Brings a stretch of time into the middle of the chart. */
  show(from: Time, to: Time): void {
    const list = this.feed.list,
      a = placeOf(list, from, this.setup.iv),
      b = placeOf(list, to, this.setup.iv);
    this.follow = false;
    this.anchor = null;
    this.manual = null;
    const count = Math.max(24, (b - a) * 1.5);
    this.bar = this.barTo = Math.min(18, Math.max(THIN, (this.X - PAD) / count));
    this.right = (a + b) / 2 + (this.X - PAD) / this.bar / 2;
    this.redraw();
  }
  get step(): (near: Dec) => Dec {
    return this.market.priceStep;
  }
  private fed(whole: boolean): void {
    this.takeFeed();
    // Without a last trade of its own the market's candle is what moves the tag.
    if (this.quote && !this.quote.last) this.remark();
    if (whole) this.redraw();
    else this.lay('live');
    // Without finer candles it is the chart's own newest one that grows.
    if (this.layers.some((layer) => layer.grows))
      this.growsLate ||= window.setTimeout(() => {
        this.growsLate = 0;
        this.lay('back');
      }, 1_000);
  }
  /** A chart whose feed already has bars can draw alongside its controls. An outstanding request still uses the normal frame loop. */
  showReady(): void {
    if (this.attached && !this.shown.length && this.feed.list.length && !this.ears.beside?.()) this.frame(this.win.performance.now());
  }
  private lengthBefore = 0;
  private firstBefore: Time = 0;
  private takeFeed(): void {
    const f = this.feed,
      now = this.stands?.at;
    if (this.fresh && now) f.ahead(Number(now), Date.now());
    const list = f.list,
      was = this.state.read(),
      at = f.state === 'known' || f.state === 'old' ? f.at : 0;
    if (!sameKnown(feedState(was.is, was.at, was.why), feedState(f.state, at, f.why))) this.state.set({ is: f.state, at, why: f.why });
    const first = list[0]?.t ?? 0;
    // Older candles came in on the left, or after a sleep the list begins later: what is on the screen stays where it is.
    if (list.length && this.lengthBefore && first !== this.firstBefore) {
      const by = placeOf(list, this.firstBefore, f.iv);
      this.right += by;
      if (this.anchor) this.anchor.place += by;
      if (!this.follow && this.X > PAD) this.bounds();
    }
    if (list.length) {
      this.lengthBefore = list.length;
      this.firstBefore = first;
    }
    this.stale = this.moved = true;
    const last = list.at(-1)?.t ?? 0;
    if (this.drawings.some((d) => (toolFor(d).counts?.(d.at)?.[1] ?? -1) >= last))
      this.anchorLate ||= window.setTimeout(() => {
        this.anchorLate = 0;
        this.lay('back');
      }, 250);
  }
  private compare(anew = false): void {
    for (const [id, f] of this.others)
      if (anew || !this.setup.vs.includes(id)) {
        f.end();
        this.others.delete(id);
      }
    for (const id of this.setup.vs)
      if (!this.others.has(id)) this.others.set(id, new Feed(this.plug, id, this.setup.iv, () => this.lay('back')));
  }
  /** What the ticket holds. It holds nothing at a price that can't stand: a line that is being pulled over one stays under the hand all the same. */
  /** The line in the hand. */
  protected get drag(): MoneyHand['drag'] {
    return this.money.drag;
  }
  moveStop(value: Dec | null): void {
    this.money.moveStop(value);
  }
  protected remark(): void {
    const stands = this.stands;
    this.marks = this.money.marks(this.setup.mine);
    if (stands) this.marks.push({ key: 'last', kind: 'last', value: stands.at, name: stands.name, ink: 'last', firm: true, drag: false });
    this.lay('live');
  }
  private get win(): Window {
    return this.host.ownerDocument.defaultView ?? window;
  }
  /** Another finish: other inks and another face. */
  repaint(): void {
    wordWidth.clear();
    this.redraw();
  }
  protected redraw(): void {
    this.strip = null;
    this.back = this.live = this.over = true;
    if (this.attached) wake(this, this.win);
  }
  protected lay(sheet: 'back' | 'live' | 'over'): void {
    this[sheet] = true;
    if (this.attached) wake(this, this.win);
  }

  // ---------------------------------------------------------------- where things stand

  protected get X(): number {
    return this.w - this.gutter;
  }
  protected get foot(): number {
    return this.h - AXIS;
  }
  private get laneH(): number {
    const n = this.laneCount;
    return n ? Math.floor(Math.min(104, (this.h * 0.55) / n, Math.max(44, this.h * 0.17))) : 0;
  }
  private get laneCount(): number {
    return this.setup.studies.filter((u) => !u.hidden && studyOf(u.id)?.on === 'lane').length;
  }
  protected get top(): number {
    return this.h > 260 ? 34 : 22;
  }
  protected get volBottom(): number {
    return this.foot - this.laneH * this.laneCount;
  }
  private get volH(): number {
    return this.setup.volume && this.h > 200 ? Math.max(18, Math.floor((this.volBottom - this.top) * 0.128)) : 0;
  }
  protected get bottom(): number {
    return this.volBottom - this.volH - 10;
  }
  protected xOf(place: number): number {
    return this.X - (this.right - place) * this.bar;
  }
  protected placeOfX(x: number): number {
    return this.right - (this.X - x) / this.bar;
  }
  protected timeOf(x: number): Time {
    return timeAt(this.feed.list, this.placeOfX(x), this.setup.iv);
  }
  xAt = (t: Time): number => this.xOf(placeOf(this.feed.list, t, this.setup.iv));
  yAt = (p: number): number => this.ruler.y(p);
  /** An exact price of this market for a height on the screen. */
  priceAt(y: number): Dec {
    return this.exact(this.ruler.value(Math.max(this.top - 20, Math.min(this.bottom + 6, y))));
  }
  exact(value: number): Dec {
    const v = Math.max(value, 1e-9),
      text = v.toFixed(12);
    const at = fromPixel(v, this.market.priceStep(text));
    return cmp(at, '0') > 0 ? at : this.market.priceStep(text);
  }
  /** In plain figures, with the decimals of this market. */
  words(value: number): string {
    return Number.isFinite(value) && value > 0 ? stepped(this.exact(value), this.market.priceStep(value.toFixed(12))) : '–';
  }
  protected homeRight(bar = this.barTo): number {
    return this.feed.list.length - 1 + 0.5 + (this.ahead || Math.max(0.6, 11 / bar));
  }
  /** How many candles of a recorded time nobody has shown them yet. */
  private get ahead(): number {
    const { replayAt: at, replayUntil: until } = this.plug;
    return at === undefined || until === undefined ? 0 : (until - at) / lasts(this.setup.iv);
  }
  /** How wide a candle is where nobody chose otherwise. */
  protected get pitch(): number {
    return FIRST;
  }
  /** Beside the chart stand only the prices. The names have a place of their own (`names`). */
  protected get brief(): boolean {
    return false;
  }
  /** A hand moves the scale itself: the picture is where the hand is, and glides nowhere. */
  protected get pulls(): boolean {
    return this.hold?.what === 'scale' || !!this.hold?.free;
  }
  /** Everything beside the chart is drawn: the names can stand elsewhere, where there is little room at the side. */
  protected names(_c: CanvasRenderingContext2D, _all: readonly Shown[]): void {}
  /** The plate under the price that leads. Says the colour of its letters. */
  protected plate(c: CanvasRenderingContext2D, x: number, y: number, wide: number, tall: number, color: string): string {
    c.roundRect(x, y, wide, tall, corner());
    c.fillStyle = color;
    c.fill();
    return ink.onLast;
  }
  /** How wide a candle is at first. A recorded hour fills the chart, together with the room of the minutes that are hidden. */
  private get firstBar(): number {
    const n = this.feed.list.length;
    return this.ahead && n && this.X > PAD ? Math.max(THIN, Math.min(WIDE, (this.X - PAD) / (n + this.ahead))) : this.pitch;
  }
  private filled = '';
  /** Another width or another step: the recorded hour fills the chart again. Whoever moved it by hand keeps what they look at. */
  private fill(): void {
    if (!this.ahead || !this.follow || !this.feed.list.length) return;
    const key = `${this.X}|${this.feed.list.length}|${this.setup.iv}`;
    if (key === this.filled) return;
    this.filled = key;
    this.bar = this.barTo = this.firstBar;
    this.right = this.homeRight(this.bar);
    this.back = this.live = this.over = true;
  }
  home = (): void => {
    this.follow = true;
    this.manual = null;
    this.throwing = 0;
    this.barTo = this.firstBar;
    this.anchor = null;
    this.redraw();
  };
  zoom = (by: number, x = this.X): void => {
    this.barTo = Math.max(THIN, Math.min(WIDE, this.barTo * by));
    this.anchor = this.follow && x >= this.X - 30 ? null : { x, place: this.placeOfX(x) };
    if (this.anchor) this.follow = false;
    this.throwing = 0;
    this.redraw();
  };
  slide(px: number): void {
    this.right -= px / this.bar;
    this.anchor = null;
    this.follow = false;
    this.bounds();
    this.redraw();
  }
  /** Undefined: it stands as it always opens. Null: it can't be shown again. */
  looks(): Look | null | undefined {
    const n = this.feed.list.length,
      { iv } = this.setup;
    if (this.drag || this.making || this.pencil || this.tool) return null;
    if (this.follow && !this.manual && this.barTo === this.firstBar) return undefined;
    if (!n || (!this.follow && this.right < n - LOADED)) return null;
    return { iv, bar: this.barTo, until: this.follow ? null : timeAt(this.feed.list, this.right, iv), prices: this.manual };
  }
  private lookedAt: Look | null = null;
  /** Shows that again as soon as its candles are here, unless a hand was on it first. */
  looksAgain(at: Look): void {
    if (at.iv === this.setup.iv) this.lookedAt = at;
    this.redraw();
  }
  private takeLook(): void {
    const at = this.lookedAt;
    if (!at || !this.feed.list.length || this.X <= PAD) return;
    this.lookedAt = null;
    if (at.iv !== this.setup.iv || !this.follow || this.manual) return;
    this.bar = this.barTo = Math.max(THIN, Math.min(WIDE, at.bar));
    this.follow = at.until === null;
    this.right = at.until === null ? this.homeRight(this.bar) : placeOf(this.feed.list, at.until, at.iv);
    this.manual = at.prices;
    this.bounds();
    this.back = this.live = this.over = true;
  }
  protected bounds(): void {
    const n = this.feed.list.length,
      most = n - 1 + ((this.X - PAD) * 0.75) / this.bar;
    if (this.right > most) {
      this.right = most;
      this.throwing = 0;
    }
    if (this.right < 4) {
      this.right = 4;
      this.throwing = 0;
    }
  }

  // ---------------------------------------------------------------- a frame

  frame(now: number): boolean {
    const passed = Math.max(1, Math.min(64, now - this.last || 16)); // another window has another clock: time never runs backwards
    this.last = now;
    const dpr = sharpOf(this.host.ownerDocument.defaultView ?? window);
    if (this.needMeasure || dpr !== this.dpr) {
      // Its box stands nowhere yet: a glide ends without a word from the ResizeObserver, so it is measured once now and again when the box stands.
      const glides = !!this.host.closest('.box')?.getAnimations?.().length;
      if (!glides || !this.glides || this.host.clientWidth !== this.w || this.host.clientHeight !== this.h || dpr !== this.dpr)
        this.measure(glides);
      this.needMeasure = this.glides = glides;
    } else {
      this.updateGutter();
    }
    let more = this.needMeasure;
    if (!this.w || !this.h) return more;
    this.fill();
    if (this.lookedAt) this.takeLook();
    if (this.throwing) {
      this.right -= (this.throwing * passed) / this.bar;
      this.throwing *= Math.exp(-passed / 260);
      this.bounds();
      if (Math.abs(this.throwing) < 0.015) this.throwing = 0;
      else more = true;
      this.back = this.live = this.over = true;
    }
    // Before somebody sees the page nothing walks to its place: it stands there. Nor while its box is on the way: one thing moves, and is drawn once.
    // Keep the latest prices visible while typing in Search. Skip the in-between frames on the desk behind it.
    const still = this.ears.still || this.glides || opensAhead() || !!this.host.ownerDocument.activeElement?.closest('dialog.ink[open]');
    const near = (ms: number) => (still ? 1 : 1 - Math.exp(-passed / ms));
    if (this.bar !== this.barTo) {
      const next = this.bar * (this.barTo / this.bar) ** near(45);
      this.bar = Math.abs(next / this.barTo - 1) < 0.0008 ? this.barTo : next;
      if (this.anchor) this.right = this.anchor.place + (this.X - this.anchor.x) / this.bar;
      this.bounds();
      if (this.bar !== this.barTo) more = true;
      this.back = this.live = this.over = true;
    }
    if (this.follow) {
      const to = this.homeRight(this.bar),
        far = to - this.right;
      if (far) {
        const jump = Math.abs(far) > 400 || !this.range;
        this.right = jump || Math.abs(far) * this.bar < 0.3 ? to : this.right + far * near(80);
        if (this.right !== to) more = true;
        this.back = this.live = this.over = true;
      }
    }
    const list = this.feed.list;
    if (this.seen !== this.feed.whole) {
      this.shown = list.length ? (this.setup.style === 'heikin' ? heikin(list) : list) : [];
      this.seen = this.feed.whole;
      this.back = true;
    }
    const n = list.length;
    if (n) {
      this.alive();
      const from = Math.max(0, Math.floor(this.placeOfX(PAD))),
        to = Math.min(n - 1, Math.ceil(this.right));
      // However far it is pulled, sideways or up and down, candles stay in the picture. Whoever moves a mark looks at the price of that.
      if (this.manual && !this.drag && !this.money.unanswered && !this.ghost) {
        const candles = this.candlesFrom(from, to);
        if (candles) this.manual = inSight(this.setup.scale, this.manual, candles);
      }
      const aim = this.drag?.scale?.now ?? this.manual ?? this.fits(from, to);
      if (aim) {
        const r = this.range;
        if (!r) this.range = aim;
        else if (r.lo !== aim.lo || r.hi !== aim.hi) {
          const span = aim.hi - aim.lo,
            close = Math.abs(r.hi - aim.hi) + Math.abs(r.lo - aim.lo) < span * 0.0006;
          this.range = close || this.pulls ? aim : between(this.setup.scale, r, aim, near(this.hold ? 40 : 70));
          if (this.range !== aim) more = true;
          this.back = this.live = this.over = true;
        }
        if (this.range) this.ruler = new Ruler(this.setup.scale, this.range, this.top, this.bottom);
      }
      if ((from < 40 + reachOf(this.setup) || this.anchors?.wants(this.visible, this.here)) && this.state.read().is !== 'loading')
        void this.feed.older();
    }
    // The last candle walks to its new price instead of jumping there.
    const target = this.lastPrice();
    if (target === target && this.price !== target) {
      const by = this.price === this.price && !still ? near(38) : 1;
      this.price += Number.isFinite(this.price) ? (target - this.price) * by : 0;
      if (!Number.isFinite(this.price) || by === 1 || Math.abs(this.yAt(this.price) - this.yAt(target)) < 0.25) this.price = target;
      else more = true;
      this.live = true;
    }
    if (this.landed) {
      if (now - this.landed.at < LANDS) more = this.live = true;
      else {
        this.landed = null;
        this.live = true;
      }
    }
    this.away.set(
      n > 0 &&
        !this.drag &&
        !this.money.unanswered &&
        !this.ghost &&
        (this.manual !== null || this.right < n - 0.9 || this.right > this.homeRight(this.bar) + 8),
    );
    if (this.moved) {
      this.moved = false;
      if (!this.back && this.outgrown()) this.back = true;
    }
    if (this.back) {
      this.back = false;
      this.paintBack();
      this.live = true;
    }
    if (this.live) {
      this.live = false;
      this.paintLive(now);
      // A pointer that rests: what stands beside it and above the chart goes with the price all the same.
      if (this.pointer || this.writes) this.over = true;
      // Nobody points at a chart: the figures above it go with the last price too, not only the candle.
      else if (!this.reading.read().chosen && this.shown.length) this.read(this.told()?.place ?? this.shown.length - 1, false);
    }
    if (this.over) {
      this.over = false;
      this.paintOver();
    }
    return more;
  }
  /** The figures above the chart stand on its uppermost sheet, and not beside it. Then they are written again whenever what they say may have changed. */
  protected get writes(): boolean {
    return false;
  }
  private dx = 0;
  private dy = 0;
  private needMeasure = true;
  /** Its box was on the way at the last picture. */
  private glides = false;
  protected gutterKey = '';
  protected updateGutter(): void {
    const last = this.stands?.at ?? (this.feed.list.length ? this.exact(this.feed.list.at(-1)?.c ?? 1) : '1');
    const step = this.market.priceStep(last);
    const key = `${this.w}|${last.length}|${step}`;
    if (key === this.gutterKey) return;
    this.gutterKey = key;
    const figures = this.width(stepped(last, step), face(590));
    // Beside the chart there is room for the name and the price of everything that stands on it; in a small box for the price alone.
    this.gutter = Math.ceil(
      this.brief
        ? figures + 26
        : this.w >= 560
          ? Math.max(131, Math.min(172, this.w * 0.2), figures + 78)
          : this.w >= 300
            ? figures + 66
            : figures + 26,
    );
  }
  /** `glides`: its box is on the way to its place (`glide`), and the browser shows it moved and stretched. Only its own pixels say its size. */
  protected measure(moves: boolean): void {
    // The same where the whole desk is shown smaller, or grows out of that (`ui/around/grow.ts`). Nobody says when it stands, so the next picture asks again.
    const desk = this.host.closest('.summit'),
      small = !!desk && (desk.classList.contains('in-around') || !!desk.getAnimations?.().length),
      glides = moves || small;
    if (small)
      this.win.requestAnimationFrame(() => {
        if (!this.attached) return;
        this.needMeasure = true;
        wake(this, this.win);
      });
    const w = this.host.clientWidth,
      h = this.host.clientHeight,
      d = sharpOf(this.host.ownerDocument.defaultView ?? window);
    // Every pixel of the sheet is one of the screen: the sheet is a whole number of them and lies on them, whatever size the page has.
    const box = boxOf(this.host),
      wide = Math.round((glides ? w : box.width) * d),
      tall = Math.round((glides ? h : box.height) * d);
    const dx = Math.round(box.left * d) / d - box.left,
      dy = Math.round(box.top * d) / d - box.top;
    if (!glides && (Math.abs(dx - this.dx) > 0.01 || Math.abs(dy - this.dy) > 0.01)) {
      this.dx = dx;
      this.dy = dy;
      for (const s of this.sheets) s.style.translate = `${dx}px ${dy}px`;
    }
    if (w !== this.w || h !== this.h || d !== this.dpr || this.sheets[0]?.width !== wide || this.sheets[0]?.height !== tall) {
      this.w = w;
      this.h = h;
      this.dpr = d;
      this.gutterKey = '';
      for (const s of this.sheets) {
        s.width = wide;
        s.height = tall;
        s.style.width = `${wide / d}px`;
        s.style.height = `${tall / d}px`;
      }
      this.back = this.live = this.over = true;
      if (w < 380) this.barTo = this.bar = Math.min(this.bar, 7);
    }
    this.updateGutter();
  }
  protected width(text: string, type: string): number {
    const key = type + text;
    let v = wordWidth.get(key);
    if (v === undefined) {
      const c = this.ink[0] as CanvasRenderingContext2D;
      c.font = type;
      v = c.measureText(text).width;
      if (wordWidth.size > 4000) wordWidth.clear();
      wordWidth.set(key, v);
    }
    return v;
  }
  /**
   * The price the tag stands at, under its own name: the last trade; when the market doesn't say it, the close of the candle that runs,
   * which is that trade; and otherwise the mark, which is another price and is called so.
   */
  private get stands(): { at: Dec; name: 'Last' | 'Mark' } | null {
    const q = this.quote,
      c = this.feed?.list.at(-1),
      now = Date.now();
    if (q?.last) return { at: q.last, name: 'Last' };
    if (
      q &&
      this.fresh &&
      c &&
      !isHole(c) &&
      this.feed.state === 'known' &&
      !this.feed.waits &&
      now >= c.t &&
      now < closes(c.t, this.setup.iv) + JUST
    )
      return { at: this.exact(c.c), name: 'Last' };
    return q ? { at: q.mark, name: 'Mark' } : null;
  }
  protected lastPrice(): number {
    const at = this.stands?.at,
      c = this.feed.list.at(-1);
    return at ? Number(at) : c ? c.c : Number.NaN;
  }
  /** The last place is only the price: its candles are on their way. */
  get waits(): boolean {
    return this.feed.waits;
  }
  /** Does the last price belong to the last candle? */
  private get current(): boolean {
    const c = this.feed.list.at(-1),
      now = Date.now();
    return !!c && this.fresh && !!this.quote?.last && now >= c.t && now < closes(c.t, this.setup.iv);
  }
  private alive(): void {
    const n = this.feed.list.length;
    if (this.setup.style === 'heikin' && this.shown.length === n)
      (this.shown as Candle[])[n - 1] = heikin(this.feed.list.slice(-60)).at(-1) as Candle;
  }
  private lastCandle(): Candle | null {
    const c = this.shown.at(-1);
    if (!c || isHole(c)) return null;
    if (this.setup.style === 'heikin') return c;
    if (!this.current || this.price !== this.price) return c;
    const p = this.price;
    if (this.feed.waits) return { ...c, o: p, h: p, l: p, c: p };
    return { ...c, c: p, h: Math.max(c.h, p), l: Math.min(c.l, p) };
  }
  private get plain(): boolean {
    return this.setup.style === 'line' || this.setup.style === 'area';
  }
  private hidden(c: Candle): boolean {
    return this.ghost !== null && c.t > this.ghost.until;
  }
  /** From the lowest to the highest of these candles. */
  private candlesFrom(from: number, to: number): Range | null {
    let [lo, hi] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (let i = from; i <= to; i++) {
      const c = this.shown[i];
      if (!c || isHole(c)) continue;
      lo = Math.min(lo, this.plain ? c.c : c.l);
      hi = Math.max(hi, this.plain ? c.c : c.h);
    }
    return hi < lo ? null : { lo, hi };
  }
  private fits(from: number, to: number): Range | null {
    let lo = Number.POSITIVE_INFINITY,
      hi = Number.NEGATIVE_INFINITY,
      v = 0;
    const list = this.shown;
    for (let i = from; i <= to; i++) {
      const c = list[i];
      if (!c || isHole(c)) continue;
      const a = this.plain ? c.c : c.l,
        b = this.plain ? c.c : c.h;
      if (a < lo) lo = a;
      if (b > hi) hi = b;
      if (c.v > v) v = c.v;
    }
    if (hi < lo) return this.range;
    this.vmax = v || 1;
    if (to === list.length - 1) {
      const p = this.lastPrice();
      lo = Math.min(lo, p);
      hi = Math.max(hi, p);
    }
    const base = this.base(from, to);
    if (base)
      for (const [, f] of this.others)
        this.eachOther(f, from, to, base, (_, p) => {
          lo = Math.min(lo, p);
          hi = Math.max(hi, p);
        });
    // My own entry belongs in the picture when it is near.
    const span = hi - lo,
      e = this.setup.mine && this.money.position ? Number(this.money.position.entry) : Number.NaN;
    if (e > lo - 0.42 * span && e < hi + 0.42 * span) {
      lo = Math.min(lo, e - 0.03 * span);
      hi = Math.max(hi, e + 0.03 * span);
    }
    // In a recorded hour the price that ends it all belongs in the picture too, unless it is so far away that the candles would be a flat line.
    const ends = this.ahead && this.setup.mine ? Number(this.money.position?.liquidation ?? Number.NaN) : Number.NaN;
    return aired(this.setup.scale, reaching({ lo, hi }, ends), 0.09);
  }
  /** The first close on the screen: percent is counted from there. */
  private base(from: number, to: number): { t: Time; c: number } | null {
    for (let i = from; i <= to; i++) {
      const c = this.feed.list[i];
      if (c && !isHole(c)) return c;
    }
    return null;
  }
  private eachOther(f: Feed, from: number, to: number, base: { t: Time; c: number }, put: (i: number, p: number) => void): void {
    const list = f.list;
    if (!list.length) return;
    const first = list[Math.max(0, Math.round(placeOf(list, base.t, f.iv)))];
    if (!first || isHole(first) || first.t > base.t + lasts(f.iv) * 60) return;
    let k = Math.max(0, Math.floor(placeOf(list, base.t, f.iv)) - 1);
    for (let i = from; i <= to; i++) {
      const c = this.feed.list[i];
      if (!c) continue;
      while (k < list.length && (list[k] as Candle).t < c.t) k++;
      const o = list[k];
      if (o && o.t === c.t && !isHole(o)) put(i, (base.c * o.c) / first.c);
    }
  }

  // ---------------------------------------------------------------- the back sheet

  protected begin(i: number): CanvasRenderingContext2D {
    if (i === 1) this.strip = null;
    const c = this.ink[i] as CanvasRenderingContext2D;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    c.textBaseline = 'middle';
    c.lineWidth = this.hair;
    c.setLineDash([]);
    return c;
  }
  /** A fine line is a whole number of the screen's own pixels, and lies on them: whatever size the page has, it is never smeared over two. */
  protected get hair(): number {
    return Math.max(1, Math.round(this.dpr)) / this.dpr;
  }
  protected mid(v: number): number {
    const thick = Math.max(1, Math.round(this.dpr));
    return (thick % 2 ? Math.floor(v * this.dpr) + 0.5 : Math.round(v * this.dpr)) / this.dpr;
  }
  private outline(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
    const a = this.mid(x),
      b = this.mid(y);
    c.roundRect(a, b, this.mid(x + w) - a, this.mid(y + h) - b, corner());
  }
  protected crisp(v: number): number {
    return Math.round(v * this.dpr) / this.dpr;
  }
  private clip(c: CanvasRenderingContext2D, top: number, bottom: number, draw: () => void): void {
    c.save();
    c.beginPath();
    c.rect(0, top, this.X, bottom - top);
    c.clip();
    draw();
    c.restore();
  }
  private paintBack(): void {
    const c = this.begin(0),
      list = this.shown,
      n = list.length;
    if (!n || !this.range) return;
    const [from, to] = this.seenPlaces;
    if (this.ahead) this.unseen(c, n);
    for (const layer of this.layers) if (layer.lies === 'below') layer.draw(c, from, to);
    this.clip(c, 0, this.foot, () => {
      this.bodies(c, from, Math.min(to, n - 2));
      if (this.plain) this.path(c, from, Math.min(to, n - 2));
    });
    this.clip(c, 0, this.bottom + 8, () => {
      const base = this.base(from, to);
      if (base) {
        let k = 0;
        for (const [, f] of this.others) {
          const color = [ink.sand, ink.lilac, ink.sea, ink.rose][k++ % 4] as string;
          c.beginPath();
          this.eachOther(f, from, to, base, (i, p) => c.lineTo(this.xOf(i), this.yAt(p)));
          c.strokeStyle = color;
          c.lineWidth = 1.4;
          c.lineJoin = 'round';
          c.stroke();
        }
      }
      this.studies(c, from, to, false);
      for (const layer of this.layers) if (layer.lies === 'above') layer.draw(c, from, to);
      this.mineBefore(c, from);
      this.said = this.layers.flatMap((layer) => [...layer.said(c)]);
      for (const d of this.visible) if (d.id !== this.pencil?.now.id) this.shape(c, d, false, this.said);
      for (const w of this.said) makeRoom(c, w, 0.8);
    });
    this.lanesOn(c, from, to);
    this.times(c, from);
    this.view.set(this.view.read() + 1);
  }
  /** Counts the pictures of the candles: what lies over the time axis moves with them (`xAt`), and nothing in here knows of it. */
  readonly view = new Slot(0);
  /** It says what stands at the moment somebody asks. */
  private grounds(): Ground {
    const its = (): Stage => this;
    return {
      plug: this.plug,
      market: this.market.id,
      get setup() {
        return its().setup;
      },
      get list() {
        return its().feed.list;
      },
      get until() {
        return its().ghost?.until ?? null;
      },
      get visible() {
        return its().visible;
      },
      get bar() {
        return its().bar;
      },
      get left() {
        return Math.max(0, Math.ceil(its().placeOfX(0)));
      },
      get X() {
        return its().X;
      },
      y: this.yAt,
      edge: this.edge,
      words: (v) => this.words(v),
      step: (v) => this.market.priceStep(this.exact(v)),
      counted: () => this.counted(),
      inside: (c, draw) => this.clip(c, 0, this.bottom + 8, draw),
      again: () => this.lay('back'),
    };
  }
  private edge = (t: Time): number => this.xOf(placeOf(this.feed.list, t, this.setup.iv) - 0.5);
  /** The minutes nobody has shown them yet: an empty room behind the last candle, and no hint of what happens in it. */
  private unseen(c: CanvasRenderingContext2D, n: number): void {
    const from = this.crisp(this.xOf(n - 0.5)),
      to = Math.min(this.X, this.crisp(this.xOf(n - 0.5 + this.ahead)));
    if (to <= from) return;
    c.fillStyle = thin(ink.last, 0.035);
    c.fillRect(from, 0, to - from, this.foot);
    c.fillStyle = thin(ink.last, 0.36);
    c.fillRect(from, 0, this.hair, this.foot);
    const words = ['The next ten minutes', 'Next 10 min', 'Hidden'].find((w) => this.width(w, ink.axis) + 16 < to - from);
    if (!words) return;
    c.font = ink.axis;
    c.textAlign = 'center';
    c.fillStyle = ink.dim;
    c.fillText(words, (from + to) / 2, this.top - 2);
    if (words !== 'Hidden') c.fillText('hidden', (from + to) / 2, this.top + 13);
  }
  private barWidth(): number {
    const b = this.bar;
    if (b < 2.4) return Math.max(1 / this.dpr, this.crisp(b * 0.8));
    const w = Math.max(1, this.crisp(b * 0.76)),
      one = 1 / this.dpr;
    // An odd number of pixels, so that the wick stands in the middle.
    return Math.round(w / one) % 2 ? w : w - one;
  }
  private bodies(c: CanvasRenderingContext2D, from: number, to: number): void {
    const list = this.shown,
      w = this.barWidth(),
      foot = this.volBottom,
      volH = this.volH,
      one = 1 / this.dpr;
    const wick = this.dpr > 1 && this.bar > 4 ? this.crisp(1) : one,
      thinly = this.bar < 2.4;
    const paths = [new Path2D(), new Path2D()],
      vols = [new Path2D(), new Path2D()];
    const style = this.setup.style;
    for (let i = from; i <= to; i++) {
      const b = list[i];
      if (!b || isHole(b) || this.hidden(b)) continue;
      const up = b.c >= b.o ? 0 : 1,
        mid = this.crisp(this.xOf(i)),
        left = this.crisp(mid - w / 2);
      if (volH) (vols[up] as Path2D).rect(left, foot, w, -Math.max(one, this.crisp((volH * b.v) / this.vmax)));
      if (!this.plain) this.candle(paths[up] as Path2D, b, mid, left, w, wick, thinly, style === 'hollow' && up === 0, style === 'bars');
    }
    c.fillStyle = `${ink.rise}42`;
    c.fill(vols[0] as Path2D);
    c.fillStyle = `${ink.fall}42`;
    c.fill(vols[1] as Path2D);
    c.fillStyle = ink.rise;
    c.fill(paths[0] as Path2D);
    c.fillStyle = ink.fall;
    c.fill(paths[1] as Path2D);
  }
  private candle(
    path: Path2D,
    b: Candle,
    mid: number,
    left: number,
    w: number,
    wick: number,
    thinly: boolean,
    hollow: boolean,
    bars: boolean,
  ): void {
    const one = 1 / this.dpr;
    const yh = this.crisp(this.yAt(b.h)),
      yl = this.crisp(this.yAt(b.l)),
      yo = this.crisp(this.yAt(b.o)),
      yc = this.crisp(this.yAt(b.c));
    const top = Math.min(yo, yc),
      tall = Math.max(one, Math.abs(yo - yc)),
      x = this.crisp(mid - wick / 2);
    if (thinly) {
      path.rect(left, yh, w, Math.max(one, yl - yh));
      return;
    }
    if (bars) {
      path.rect(x, yh, wick, Math.max(one, yl - yh));
      path.rect(left, yo - wick / 2, mid - left, wick);
      path.rect(mid, yc - wick / 2, w / 2, wick);
      return;
    }
    if (hollow && tall > 2 * wick && w > 3 * wick) {
      path.rect(x, yh, wick, top - yh);
      path.rect(x, top + tall, wick, yl - top - tall);
      path.rect(left, top, w, wick);
      path.rect(left, top + tall - wick, w, wick);
      path.rect(left, top, wick, tall);
      path.rect(left + w - wick, top, wick, tall);
      return;
    }
    // The wick above and below the body and never through it: a path that covers itself would cut a hole.
    if (yh < top) path.rect(x, yh, wick, top - yh);
    if (yl > top + tall) path.rect(x, top + tall, wick, yl - top - tall);
    path.rect(left, top, w, tall);
  }
  private path(c: CanvasRenderingContext2D, from: number, to: number): void {
    const list = this.shown;
    let open = false,
      first = 0,
      x = 0;
    const line = new Path2D();
    for (let i = from; i <= to; i++) {
      const b = i === list.length - 1 ? this.lastCandle() : list[i];
      if (!b || isHole(b) || this.hidden(b)) {
        open = false;
        continue;
      }
      x = this.xOf(i);
      if (open) line.lineTo(x, this.yAt(b.c));
      else {
        line.moveTo(x, this.yAt(b.c));
        if (!first) first = x;
      }
      open = true;
    }
    c.lineJoin = 'round';
    c.lineWidth = 1.6;
    c.strokeStyle = ink.last;
    if (this.setup.style === 'area') {
      const fill = c.createLinearGradient(0, this.top, 0, this.bottom + 8),
        area = new Path2D(line);
      fill.addColorStop(0, thin(ink.last, 0.2));
      fill.addColorStop(1, thin(ink.last, 0));
      area.lineTo(x, this.bottom + 8);
      area.lineTo(first, this.bottom + 8);
      c.fillStyle = fill;
      c.fill(area);
    }
    c.stroke(line);
    c.lineWidth = 1;
  }

  /** A study at every place. A new price costs the newest one alone (`running.ts`). */
  private work(u: Used): Worked | null {
    const s = studyOf(u.id),
      { list } = this.feed;
    this.running ??= runs();
    if (!s || !list.length || !this.running) return null;
    if (this.stale) {
      this.stale = false;
      this.running.take(list);
    }
    return { used: u, lines: this.running.lines(s, u) };
  }
  /** What a study says at a place: for the words in the corner. */
  values(u: Used, place: number): { name: string; ink: string; value: number }[] {
    const s = studyOf(u.id),
      w = this.work(u);
    if (!s || !w) return [];
    return s.traces.map((t, k) => ({
      name: t.name,
      ink: this.traceInk(u, k),
      value: w.lines[k]?.[place - (t.ahead?.(u.p) ?? 0)] ?? Number.NaN,
    }));
  }
  protected traceInk(u: Used, k: number): string {
    const s = studyOf(u.id);
    return ink[k === 0 && u.ink ? u.ink : (s?.traces[k]?.ink ?? 'pale')];
  }
  private studies(c: CanvasRenderingContext2D, from: number, to: number, tip: boolean): void {
    for (const u of this.setup.studies) {
      const s = studyOf(u.id);
      if (u.hidden || s?.on !== 'price') continue;
      const w = this.work(u);
      if (w) drawStudy()?.traces(c, s, w, this.lying(from, to, tip), this.yAt);
    }
  }
  private lying(from: number, to: number, tip: boolean): Lying {
    return {
      from,
      to,
      tip,
      right: this.right,
      list: this.feed.list,
      bar: this.bar,
      wide: this.barWidth(),
      x: (place) => this.xOf(place),
      crisp: (v) => this.crisp(v),
      ink: (u, k) => this.traceInk(u, k),
    };
  }
  private lanesOn(c: CanvasRenderingContext2D, from: number, to: number): void {
    const out: Lane[] = [],
      tall = this.laneH;
    let top = this.volBottom;
    this.spans.clear();
    for (const u of this.setup.studies) {
      const s = studyOf(u.id);
      if (u.hidden || s?.on !== 'lane') continue;
      const lane = { used: u, top, bottom: top + tall };
      out.push(lane);
      top += tall;
      c.fillStyle = ink.hair;
      c.fillRect(PAD, lane.top + 4, this.w - PAD * 2, 1);
      this.spans.set(u.key, this.spanned(u, from, to));
      this.laneOn(c, lane, from, to, false);
    }
    const was = this.lanes.read();
    if (was.length !== out.length || out.some((l, i) => l.top !== was[i]?.top || l.used !== was[i]?.used)) this.lanes.set(out);
  }
  private spanned(u: Used, from: number, to: number): readonly [number, number] | null {
    const s = studyOf(u.id),
      w = s && this.work(u);
    return (w && drawStudy()?.span(s, w, { from, to })) ?? null;
  }
  private laneOn(c: CanvasRenderingContext2D, { used, top, bottom }: Lane, from: number, to: number, tip: boolean): void {
    const s = studyOf(used.id),
      w = s && this.work(used),
      span = this.spans.get(used.key);
    if (!w || !span) return;
    const on = { top, bottom, w: this.w, X: this.X, pad: PAD, hair: this.hair, brief: this.brief, clip: this.clip.bind(this) };
    drawStudy()?.lane(c, s, w, this.lying(from, to, tip), on, span);
  }
  /** The places on the screen, with one more at each side, so that a line runs to the edge. */
  private get seenPlaces(): readonly [number, number] {
    return [Math.max(0, Math.floor(this.placeOfX(PAD)) - 1), Math.min(this.shown.length - 1, Math.ceil(this.right))];
  }
  /** The newest figure of a lane stands above or below what is drawn there: its whole scale is another one. */
  private outgrown(): boolean {
    return this.lanes.read().some(({ used }) => {
      const now = this.spanned(used, ...this.seenPlaces),
        was = this.spans.get(used.key);
      return now?.[0] !== was?.[0] || now?.[1] !== was?.[1];
    });
  }
  /** Three or four figures that count. */
  loose(v: number): string {
    return loosely(v);
  }

  private times(c: CanvasRenderingContext2D, from: number): void {
    const list = this.feed.list,
      iv = this.setup.iv,
      step = lasts(iv),
      byDate = step >= DAY;
    const space = spacing(this.bar / step, this.w > 1400 ? 82 : 76, step),
      key = `${space}|${this.feed.whole}|${iv}`;
    const s = this.stamps;
    if (s.key !== key) this.stamps = { key, list: [], upto: 0, was: null };
    const t = this.stamps,
      need = Math.ceil(this.right) + 2;
    for (; t.upto < need; t.upto++) {
      const m = moment(t.upto < list.length ? (list[t.upto] as Candle).t : timeAt(list, t.upto, iv), byDate);
      if (t.was && piece(m, space) !== piece(t.was, space)) t.list.push({ i: t.upto, text: timeLabel(m, t.was, space) });
      t.was = m;
    }
    c.font = ink.axis;
    c.textAlign = 'center';
    c.fillStyle = ink.dim;
    const y = this.h - 12;
    let end = PAD - 14;
    let lo = 0,
      hi = t.list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((t.list[mid] as { i: number }).i < from) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < t.list.length; k++) {
      const one = t.list[k] as { i: number; text: string },
        x = this.xOf(one.i),
        half = this.width(one.text, ink.axis) / 2;
      if (x + half > this.X + (this.w > 560 ? 0 : 6)) break;
      if (x - half < Math.max(PAD - 4, end + 14)) continue;
      c.fillText(one.text, x, y);
      end = x + half;
    }
  }
  /** Where I bought and sold: a small arrow under or over the candle. */
  private mineBefore(c: CanvasRenderingContext2D, from: number): void {
    const list = this.feed.list,
      all = this.ghost
        ? this.ghost.marks.filter((m) => m.t <= (this.ghost as Ghost).until)
        : this.setup.mine
          ? this.fills.map((f) => ({ t: f.at, p: toPixel(f.price), side: f.side }))
          : [];
    this.arrows = [];
    const first = list[from]?.t ?? 0,
      seen = new Map<string, number>();
    for (const f of all) {
      if (f.t < first) continue;
      const i = Math.floor(placeOf(list, f.t, this.setup.iv) + 1e-6),
        b = this.shown[i];
      const key = `${i}${f.side}`;
      if (!b || isHole(b) || seen.has(key)) continue;
      seen.set(key, 1);
      const x = this.xOf(i),
        buy = f.side === 'buy',
        y = buy ? this.yAt(b.l) + 9 : this.yAt(b.h) - 9,
        k = buy ? 1 : -1;
      c.beginPath();
      c.moveTo(x, y - 4 * k);
      c.lineTo(x + 4.2, y + 3 * k);
      c.lineTo(x - 4.2, y + 3 * k);
      c.closePath();
      c.fillStyle = buy ? ink.up : ink.down;
      c.fill();
      this.arrows.push({ x, y, i, side: f.side });
    }
  }
  private arrows: { x: number; y: number; i: number; side: 'buy' | 'sell' }[] = [];
  /** The words of the drawings: they stand over the lines of the prices, which are on the live sheet. */
  private said: Word[] = [];
  /** Asks for what draws a shape with the first drawing, and again while it doesn't come. Who drew nothing never loads it. */
  private bringsPens(): void {
    this.brings('pens', () => import('./shapes.ts').then((is) => void (pens = is.drawShape)));
  }
  private readonly bringing = new Set<'pens' | 'counts'>();
  private brings(what: 'pens' | 'counts', load: () => Promise<unknown>): void {
    if (this.bringing.has(what)) return;
    this.bringing.add(what);
    const again = (): void => {
      this.lay('back');
      this.lay('over');
    };
    load().then(again, () =>
      setTimeout(() => {
        this.bringing.delete(what);
        again();
      }, PENS_AGAIN_MS),
    );
  }
  /** What works out its profiles, its sessions and its VWAPs. Null: that is still on its way, and the chart is drawn again once it is here. */
  private counted(): Counts | null {
    const can = counts();
    if (!can) {
      this.brings('counts', () => import('./counts.ts'));
      return null;
    }
    const tell = (): void => this.lay('back');
    this.anchors ??= new can.Anchors(this.plug, this.market.id, tell);
    return can;
  }
  private shape(c: CanvasRenderingContext2D, d: Drawing, busy = false, clear?: Word[]): void {
    if (!pens) return this.bringsPens();
    pens(c, d, this.paper(), {
      ...(clear ? { clear } : {}),
      head: this.top - 8,
      words: (p) => this.words(p),
      exact: (p) => this.exact(p),
      iv: this.setup.iv,
      picked: busy || this.picked.read() === d.id,
      knob: this.knob,
      source: this.traded.sourceOf,
      places: (a, b) => Math.round(placeOf(this.feed.list, b, this.setup.iv) - placeOf(this.feed.list, a, this.setup.iv)),
    });
  }
  protected paper() {
    return {
      x: this.xAt,
      y: this.yAt,
      edge: this.edge,
      profile: ({ id, at: [a, b] }: Drawing) => (a && b ? this.traded.of(id, Math.min(a.t, b.t), Math.max(a.t, b.t)) : null),
      vwap: (d: Drawing) => {
        const run = this.vwapOf(d);
        return typeof run === 'string' ? null : run;
      },
      fit: (d: Drawing) => this.fitted(d),
      at: (place: number) => this.xOf(place),
      place: (x: number) => this.placeOfX(x),
      left: 0,
      right: this.X,
      top: 0,
      bottom: this.bottom + 8,
    };
  }

  private get here() {
    return { list: this.feed.list, iv: this.setup.iv, whole: this.feed.whole, until: this.ghost?.until ?? Number.POSITIVE_INFINITY };
  }
  /** The average price since the candle it stands on, as far as candles may be seen. */
  vwapOf(d: Drawing): Ran {
    return this.counted() ? this.anchors!.of(d, this.here) : 'coming';
  }
  private nearest = new Map<string, { key: string; is: Fit | null }>();
  /** The line that lies closest to the closes between two candles. A hand asks for it at every step, so it is kept until something it stands on changes. */
  private fitted(d: Drawing): Fit | null {
    const [from, to] = toolFor(d).counts?.(d.at) ?? [],
      { list, iv, whole, until } = this.here,
      last = list.at(-1),
      can = this.counted();
    if (!can || from === undefined || to === undefined || !last) return null;
    const log = this.setup.scale === 'log',
      key = [from, to, iv, whole, until, log, to >= last.t ? `${last.t} ${last.c}` : ''].join(),
      was = this.nearest.get(d.id);
    if (was?.key === key) return was.is;
    const is = can.fitOf(list, iv, from, to, log, (c) => this.hidden(c));
    if (this.nearest.size > 200) this.nearest.clear();
    this.nearest.set(d.id, { key, is });
    return is;
  }
  /** When a candle began, as the pointer says it. */
  whenOf = (t: Time): string => fullTime(t, lasts(this.setup.iv) >= DAY, this.plug.replayAt ?? Date.now());
  /** The price of a line that is worked out, where somebody points at it. Null: none runs there. */
  lineNear(x: number, y: number, near = 6): Dec | null {
    if (x > this.X || y > this.bottom + 8) return null;
    for (const d of this.visible.toReversed()) {
      const v = isAnchor(d) ? (counts()?.lineAt(d, this.paper(), x, y, near) ?? null) : null;
      if (v !== null) return this.exact(v);
    }
    let [best, far]: [number | null, number] = [null, near];
    for (const { from, to, at } of this.layers.flatMap((layer) => [...layer.points])) {
      const off = Math.abs(this.yAt(at) - y);
      if (x >= from && x <= to && off < far) [best, far] = [at, off];
    }
    return best === null ? null : this.exact(best);
  }

  // ---------------------------------------------------------------- the live sheet

  private tipLeftOf(i: number): number {
    const x = this.xOf(i),
      w = this.barWidth(),
      prev = i > 0 ? this.xOf(i - 1) : x - w;
    return Math.max(0, Math.floor(Math.min(x - w / 2, prev) - 3));
  }
  private drawLastCandle(c: CanvasRenderingContext2D, b: Candle, i: number, x: number): void {
    const y = this.yAt(b.c);
    this.clip(c, 0, this.foot, () => {
      const w = this.barWidth(),
        one = 1 / this.dpr,
        up = b.c >= b.o,
        mid = this.crisp(x),
        left = this.crisp(mid - w / 2);
      if (this.volH) {
        c.fillStyle = `${up ? ink.rise : ink.fall}42`;
        c.fillRect(left, this.volBottom, w, -Math.max(one, this.crisp((this.volH * b.v) / this.vmax)));
      }
      if (this.plain) {
        this.path(c, Math.max(0, i - 1), i);
        c.fillStyle = ink.last;
        c.beginPath();
        c.arc(x, y, 2.6, 0, 7);
        c.fill();
      } else {
        const path = new Path2D();
        this.candle(
          path,
          b,
          mid,
          left,
          w,
          this.dpr > 1 && this.bar > 4 ? this.crisp(1) : one,
          this.bar < 2.4,
          this.setup.style === 'hollow' && up,
          this.setup.style === 'bars',
        );
        c.fillStyle = up ? ink.rise : ink.fall;
        c.fill(path);
      }
    });
  }
  private stripKey(): string | null {
    const n = this.shown.length,
      r = this.range;
    if (
      !n ||
      !r ||
      this.ghost ||
      this.landed ||
      this.drag ||
      this.hover ||
      this.plain ||
      this.money.unanswered ||
      this.band ||
      this.brief ||
      this.said.length > 0 ||
      this.setup.style === 'heikin' ||
      this.roundTicks.length >= 31
    )
      return null;
    for (const u of this.setup.studies) {
      if (u.hidden) continue;
      const s = studyOf(u.id);
      if (s?.traces.some((t) => (t.ahead?.(u.p) ?? 0) !== 0)) return null;
    }
    let staticMarks = '';
    for (const m of this.marks) {
      if (m.kind === 'last') continue;
      staticMarks += `${m.key}:${m.value}:${m.name}:${m.extra ?? ''}:${m.faint ? 1 : 0}:${m.quiet ? 1 : 0};`;
    }
    return `${this.w}|${this.h}|${this.dpr}|${this.gutter}|${this.bar}|${this.right}|${n}|${r.lo}|${r.hi}|${this.fresh ? 1 : 0}|${this.quote?.low24h ?? ''}|${this.quote?.high24h ?? ''}|${this.lanes.read().length}|${this.finer.at}|${staticMarks}`;
  }
  private tickBits(lastY: number, lastIndex: number): number {
    let bits = 0;
    const ticks = this.roundTicks;
    for (let i = 0; i < ticks.length && i < 31; i++) {
      const y = ticks[i]!.y;
      if (y < this.top - 12 || y > this.bottom + 6) continue;
      let blocked = false;
      for (let j = 0; j < this.labels.length; j++) {
        const at = j === lastIndex ? lastY : this.labels[j]!.at;
        if (Math.abs(at - y) < 18) {
          blocked = true;
          break;
        }
      }
      if (!blocked) bits |= 1 << i;
    }
    return bits;
  }
  private updateClock(): void {
    const last = this.feed.list.at(-1);
    const until =
      last && this.fresh && this.w > 300 && !this.ghost && this.plug.replayAt === undefined ? closes(last.t, this.setup.iv) : null;
    this.clock.set(until !== null && until > Date.now() ? until : null);
  }
  private drawDayBracket(c: CanvasRenderingContext2D): void {
    const hi = Number(this.quote?.high24h ?? Number.NaN),
      lo = Number(this.quote?.low24h ?? Number.NaN);
    if (hi > lo && this.w > 380 && !this.ghost) {
      const x = this.crisp(this.X + 4),
        a = Math.max(this.top - 14, this.yAt(hi)),
        b = Math.min(this.bottom + 8, this.yAt(lo));
      if (b > a && !this.labels.some((l) => l.left && l.left < x + 7)) {
        c.fillStyle = thin(ink.last, 0.16);
        const one = this.hair,
          up = this.crisp(a),
          low = this.crisp(b);
        c.fillRect(x, up, one, low - up);
        if (a > this.top - 14) c.fillRect(x - 3, up, 6 + one, one);
        if (b < this.bottom + 8) c.fillRect(x - 3, low, 6 + one, one);
      }
    }
  }
  private drawLastPill(
    c: CanvasRenderingContext2D,
    l: Shown,
    x0: number,
    edge: number,
    wide: number,
    at: number,
    y: number,
    name: string,
    figures: string,
    nameFont: string,
    figureFont: string,
  ): void {
    const color = ink[l.ink];
    c.globalAlpha = l.faint ? 0.42 : 1;
    c.setLineDash([]);
    c.strokeStyle = `${color}70`;
    c.beginPath();
    c.moveTo(this.X, y);
    c.lineTo(Math.min(x0 - 1, this.X + 14), this.mid(at));
    if (x0 - 1 > this.X + 14) c.lineTo(x0 - 1, this.mid(at));
    c.stroke();
    c.beginPath();
    const words = this.plate(c, x0, this.crisp(at - 10), this.crisp(wide), this.crisp(20), this.fresh ? color : ink.dim);
    c.fillStyle = words;
    c.textAlign = 'left';
    if (name) {
      c.font = nameFont;
      c.fillText(name, x0 + 7, at + 0.5);
    }
    c.textAlign = 'right';
    c.font = figureFont;
    c.fillText(figures, edge - 6, at + 0.5);
    c.globalAlpha = 1;
  }
  /** Fast dirty-strip repaint when only the newest candle and last-price line/pill moved. Returns false to fall back to full paintLive. */
  private paintStrip(strip: NonNullable<Stage['strip']>): boolean {
    const lastMark = this.marks.find((m) => m.kind === 'last'),
      lastShown = this.labels[strip.lastIndex];
    if (!lastMark || !lastShown || lastShown.kind !== 'last') return false;
    const n = this.shown.length,
      i = n - 1,
      b = this.lastCandle(),
      x = this.xOf(i),
      here = i <= this.right + 1 && !!b && !this.hidden(b);
    const lastY = this.price === this.price ? this.yAt(this.price) : this.yAt(Number(lastMark.value));
    // Stay away from top/bottom clamping edges and avoid single-frame jumps > 18 px so cleared bands never clip adjacent round ticks.
    if (lastY < this.top - 4 || lastY > this.bottom + 1 || Math.abs(lastY - strip.pillAt) > 18) return false;
    for (let j = 0; j < this.labels.length; j++) {
      if (j === strip.lastIndex) continue;
      const other = this.labels[j]!;
      if (Math.abs(other.at - lastY) < GAP + 2 || Math.abs(other.at - strip.pillAt) < GAP + 2) return false;
      if (!other.quiet && (Math.abs(other.y - lastY) < 4 || Math.abs(other.y - strip.lineY) < 4)) return false;
    }
    const nextBits = this.tickBits(lastY, strip.lastIndex);
    if (nextBits !== strip.tickBits) return false;

    const tiny = this.w < 300,
      edge = this.w - 9,
      nameFont = face(650),
      figureFont = face(590);
    let cached = this.steppedCache.get(lastMark.value);
    if (!cached) {
      const text = stepped(lastMark.value, this.market.priceStep(lastMark.value));
      cached = { text, fw: this.width(text, figureFont) };
      if (this.steppedCache.size >= 256) this.steppedCache.clear();
      this.steppedCache.set(lastMark.value, cached);
    }
    const { text: figures, fw } = cached,
      room = this.gutter + (this.w >= 1000 ? 24 : 0) - 12,
      name = tiny ? '' : tagName(lastMark.name, '', lastMark.extra, (label) => fw + this.width(label, nameFont) + 29 <= room),
      wide = Math.ceil(fw + (name ? this.width(name, nameFont) + 29 : 14)),
      x0 = this.crisp(edge - wide);
    if (x0 < this.X + 1) return false;
    const bracketX = this.crisp(this.X + 4),
      bracketOpen = !this.labels.some((l, j) => {
        const left = j === strip.lastIndex ? x0 : l.left;
        return left > 0 && left < bracketX + 7;
      });
    if (bracketOpen !== strip.bracketOpen) return false;

    const c = this.ink[1] as CanvasRenderingContext2D;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.textBaseline = 'middle';
    c.lineWidth = this.hair;
    c.setLineDash([]);

    const tipLeft = strip.tipLeft,
      oldLineY = this.mid(strip.lineY),
      newLineY = this.mid(lastY),
      clearHalf = Math.max(2, Math.ceil(this.hair) + 1);
    // 1. Erase only the 4 px horizontal band of the old last-price dashed line left of the candle strip.
    if (tipLeft > PAD) c.clearRect(PAD - 1, oldLineY - clearHalf, tipLeft - PAD + 2, clearHalf * 2);

    // 2. Clear and repaint only the narrow vertical strip holding the newest candle, volume bar, and study/lane tips.
    if (this.X > tipLeft) {
      c.clearRect(tipLeft, 0, this.X - tipLeft, this.foot);
      if (here && b) this.drawLastCandle(c, b, i, x);
      const [from, to] = this.seenPlaces;
      c.save();
      c.beginPath();
      c.rect(tipLeft, 0, this.X - tipLeft, this.bottom + 8);
      c.clip();
      this.studies(c, from, to, true);
      // Redraw any non-last horizontal mark lines inside this narrow strip preserving exact dash phase from PAD.
      for (let j = 0; j < this.labels.length; j++) {
        if (j === strip.lastIndex) continue;
        const l = this.labels[j]!;
        if (l.quiet || l.y < this.top - 24 || l.y > this.bottom + 8) continue;
        const ly = this.mid(l.y);
        c.globalAlpha = l.faint ? 0.42 : 1;
        c.setLineDash(l.kind === 'entry' || l.thumb ? [] : l.firm ? [6, 4] : [3, 5]);
        c.strokeStyle = ink[l.ink] + (l.thumb ? 'ff' : l.firm ? '46' : '58');
        c.beginPath();
        c.moveTo(PAD, ly);
        c.lineTo(this.X, ly);
        c.stroke();
      }
      c.setLineDash([]);
      c.globalAlpha = 1;
      c.restore();
      for (const lane of this.lanes.read()) this.laneOn(c, lane, from, to, true);
      this.awaits(c);
    }

    // 3. Draw the new 1 px horizontal dashed last-price line across PAD..X.
    c.globalAlpha = lastShown.faint ? 0.42 : 1;
    c.setLineDash([2, 3]);
    c.strokeStyle = ink[lastShown.ink] + '77';
    c.beginPath();
    c.moveTo(PAD, newLineY);
    c.lineTo(this.X, newLineY);
    c.stroke();
    c.setLineDash([]);
    c.globalAlpha = 1;

    // 4. Clear and repaint only the narrow right-gutter vertical band containing the old & new Last price pill.
    const at = this.crisp(lastY),
      newPillTop = this.crisp(at - 10),
      newPillBot = newPillTop + this.crisp(20),
      bandTop = Math.max(0, Math.floor(Math.min(strip.pillTop, newPillTop)) - 2),
      bandBot = Math.min(this.h, Math.ceil(Math.max(strip.pillBot, newPillBot)) + 2);
    lastShown.value = lastMark.value;
    lastShown.name = lastMark.name;
    lastShown.y = lastY;
    lastShown.at = lastY;
    lastShown.left = x0;
    lastShown.right = edge;

    c.save();
    c.beginPath();
    c.rect(this.X, bandTop, this.w - this.X, bandBot - bandTop);
    c.clip();
    c.clearRect(this.X, bandTop, this.w - this.X, bandBot - bandTop);
    this.book(c, bandTop, bandBot);
    this.drawDayBracket(c);
    this.drawLastPill(c, lastShown, x0, edge, wide, at, newLineY, name, figures, nameFont, figureFont);
    c.restore();

    const win = c.canvas.ownerDocument.defaultView ?? window,
      size = this.dpr / (win.devicePixelRatio || 1);
    (c.canvas as HTMLCanvasElement & { candles?: { last: number; step: number; price: number } }).candles = {
      last: x * size,
      step: this.bar * size,
      price: lastY * size,
    };
    this.updateClock();
    strip.lineY = lastY;
    strip.pillAt = lastY;
    strip.pillTop = newPillTop;
    strip.pillBot = newPillBot;
    return true;
  }

  private paintLive(now: number): void {
    const n = this.shown.length;
    if (!n || !this.range) {
      this.begin(1);
      this.labels = [];
      this.clock.set(null);
      return;
    }
    const key = this.stripKey();
    if (key !== null && this.strip !== null && this.strip.key === key && this.paintStrip(this.strip)) return;

    const c = this.begin(1);
    const b = this.lastCandle(),
      i = n - 1,
      x = this.xOf(i),
      here = i <= this.right + 1 && b && !this.hidden(b);
    if (this.ghost) this.trail(c, this.ghost);
    else if (!this.brief) this.book(c);
    if (here) {
      this.drawLastCandle(c, b, i, x);
      this.normal(c, x);
    }
    const [from, to] = this.seenPlaces;
    this.clip(c, 0, this.bottom + 8, () => this.studies(c, from, to, true));
    for (const lane of this.lanes.read()) this.laneOn(c, lane, from, to, true);
    if (this.landed && !this.ghost) this.lands(c, this.landed, now);
    if (!this.ghost) this.awaits(c);
    if (!this.ghost) this.beside(c);
    this.clip(c, 0, this.bottom + 8, () => {
      for (const w of this.said) {
        makeRoom(c, w, 1);
        drawWord(c, w);
      }
    });
    this.rest(c);
    const nextKey = this.stripKey();
    if (nextKey !== null) {
      const lastIndex = this.labels.findIndex((l) => l.kind === 'last'),
        lastShown = lastIndex >= 0 ? this.labels[lastIndex] : undefined;
      if (lastShown && lastShown.left >= this.X + 1 && Math.abs(lastShown.at - lastShown.y) < 0.5) {
        const at = this.crisp(lastShown.at),
          pillTop = this.crisp(at - 10),
          pillBot = pillTop + this.crisp(20),
          bracketX = this.crisp(this.X + 4);
        this.strip = {
          key: nextKey,
          tipLeft: this.tipLeftOf(i),
          lineY: lastShown.y,
          pillAt: lastShown.at,
          pillTop,
          pillBot,
          tickBits: this.tickBits(lastShown.at, lastIndex),
          bracketOpen: !this.labels.some((l) => l.left > 0 && l.left < bracketX + 7),
          lastIndex,
        };
      }
    }
  }
  /** The candle an order waits for: a thin broken line from where it stands now to the price it would have to close past. */
  private awaits(c: CanvasRenderingContext2D): void {
    const last = this.feed.list.at(-1);
    if (!last || !this.fresh || this.ghost) return;
    const x = this.crisp(this.xOf(this.feed.list.length - 1)),
      from = this.price === this.price ? this.yAt(this.price) : this.yAt(last.c);
    if (x < PAD || x > this.X) return;
    for (const m of this.marks) {
      if (m.closes !== this.setup.iv) continue;
      const y = this.yAt(Number(this.drag?.moved && this.drag.mark.key === m.key ? this.drag.to : m.value)),
        to = Math.max(this.top, Math.min(this.bottom, y));
      c.save();
      c.strokeStyle = thin(ink.warn, 0.55);
      c.lineWidth = 1;
      c.setLineDash([1, 4]);
      c.beginPath();
      c.moveTo(x, from);
      c.lineTo(x, to);
      c.stroke();
      if (to === y) {
        c.setLineDash([]);
        c.fillStyle = thin(ink.warn, 0.9);
        c.beginPath();
        c.arc(x, y, 2.4, 0, 7);
        c.fill();
      }
      c.restore();
    }
  }
  /** Light runs from the price to the left and goes out. Once. */
  private lands(c: CanvasRenderingContext2D, l: { at: number; price: number; up: boolean }, now: number): void {
    const y = this.crisp(this.yAt(l.price)),
      t = Math.max(0, Math.min(1, (now - l.at) / LANDS));
    if (y < this.top || y > this.bottom) return;
    const strong = t < 0.15 ? t / 0.15 : (1 - (t - 0.15) / 0.85) ** 2,
      far = this.X * (1 - 0.85 * (1 - (1 - t) ** 3)),
      color = l.up ? ink.rise : ink.fall;
    const line = c.createLinearGradient(far, 0, this.X, 0);
    line.addColorStop(0, thin(color, 0));
    line.addColorStop(1, thin(color, 0.9 * strong));
    c.fillStyle = line;
    c.fillRect(far, y, this.X - far, this.hair);
  }
  /** How many round prices the scale was last cut into. */
  private finer = { key: '', at: 0 };
  /** Cached formatted price-axis rounds keyed by scale/range/height so easing frames skip BigInt priceStep + rounds() work. */
  private roundsCache = { key: '', byMost: new Map<number, { y: number; text: string }[]>() };
  /** Cached formatted mark labels and measured widths for `beside()`. */
  private steppedCache = new Map<string, { text: string; fw: number }>();
  /** Today's high and low as a fine bracket, the time the candle has left, and the round prices that nothing covers. */
  private rest(c: CanvasRenderingContext2D): void {
    c.font = ink.axis;
    c.textAlign = 'right';
    const most = Math.max(2, Math.floor((this.bottom - this.top) / (this.h > 700 ? 110 : 62)));
    const r = this.range as Range;
    // On a small chart the tags can cover every round price. Then it takes finer ones, and stays with them while they are readable.
    const key = `${this.setup.iv}|${this.setup.scale}|${this.h}`;
    if (this.finer.key !== key) this.finer = { key, at: most };
    const put = (make: (most: number) => { y: number; text: string }[]) => {
      const { list, at } = readable(
        make,
        ({ y }) => y >= this.top - 12 && y <= this.bottom + 6 && !this.labels.some((l) => Math.abs(l.at - y) < 18),
        Math.max(most, this.finer.at),
        Math.floor((this.bottom - this.top) / 20),
      );
      this.finer.at = at;
      this.roundTicks = make(at);
      c.fillStyle = ink.dim;
      for (const { y, text } of list) c.fillText(text, this.w - 15, y + 0.5);
    };
    if (this.setup.scale === 'percent') {
      const n = this.shown.length,
        base = this.base(Math.max(0, Math.floor(this.placeOfX(PAD))), n - 1)?.c ?? 1;
      const cacheKey = `pct|${r.lo}|${r.hi}|${this.top}|${this.bottom}|${base}`;
      if (this.roundsCache.key !== cacheKey) this.roundsCache = { key: cacheKey, byMost: new Map() };
      put((count) => {
        let hit = this.roundsCache.byMost.get(count);
        if (!hit) {
          hit = rounds('linear', { lo: (r.lo / base - 1) * 100, hi: (r.hi / base - 1) * 100 }, count).map((v) => ({
            y: this.yAt(base * (1 + v / 100)),
            text: `${v > 0 ? '+' : ''}${this.loose(v)}%`,
          }));
          this.roundsCache.byMost.set(count, hit);
        }
        return hit;
      });
    } else {
      const cacheKey = `${this.setup.scale}|${r.lo}|${r.hi}|${this.top}|${this.bottom}`;
      if (this.roundsCache.key !== cacheKey) this.roundsCache = { key: cacheKey, byMost: new Map() };
      let finest: number | null = null;
      put((count) => {
        let hit = this.roundsCache.byMost.get(count);
        if (!hit) {
          finest ??= Number(this.market.priceStep(this.exact(r.hi)));
          hit = rounds(this.setup.scale, r, count, finest).map((v) => ({ y: this.yAt(v), text: this.words(v) }));
          this.roundsCache.byMost.set(count, hit);
        }
        return hit;
      });
    }
    this.updateClock();
    this.drawDayBracket(c);
  }
  /** What a hand pulled last, and how far its label stood from its line when it was taken. */
  private putDown: { kind: Mark['kind']; value: Dec; off: number } | null = null;
  /**
   * The label in the hand stays under the hand, and where it was let go it stays too: through the question, after the yes and as long as the price is that one.
   * The others make room. Without this it jumped aside for the label of the old stop, and back after the yes.
   */
  private stays(all: readonly Shown[]): { label: Shown; at: number } | undefined {
    const d = this.drag,
      asked = this.money.unanswered;
    let label: Shown | undefined;
    if (d?.moved) {
      const was = d.mark as Partial<Shown>,
        // One that waited at the edge comes to its line as soon as the scale opens for it.
        off = was.at === undefined || was.y === undefined || was.y < this.top - 24 || was.y > this.bottom + 8 ? 0 : was.at - was.y;
      label = all.find((l) => l.key === (d.mark.kind === 'entry' ? 'new' : d.mark.key));
      this.putDown = label ? { kind: label.kind, value: d.to, off } : null;
    } else if (asked) label = all.find((l) => l.key === 'asked');
    else if (this.putDown) {
      const { kind, value } = this.putDown;
      label = all.find((l) => l.kind === kind && cmp(l.value, value) === 0);
    }
    if (!label || !this.putDown) return undefined;
    return { label, at: label.y + this.putDown.off };
  }
  /** The labels beside the chart: each as near to its price as it can stand, with a fine line to it. */
  private beside(c: CanvasRenderingContext2D): void {
    const tiny = this.w < 300,
      top = this.top - 8,
      bottom = this.bottom + 2,
      quiet: Shown[] = [];
    let all: Shown[] = [];
    const last = Number(this.stands?.at ?? 0);
    for (const m of this.marks) {
      if (tiny && m.kind !== 'last' && m.kind !== 'entry' && m.kind !== 'stop' && m.kind !== 'target') continue;
      const value = this.drag?.moved && this.drag.mark.key === m.key && m.kind !== 'entry' ? this.drag.to : m.value;
      if (m.quiet && !(this.drag?.moved && this.drag.mark.key === m.key)) {
        quiet.push({ ...m, y: this.yAt(Number(value)), at: 0, left: 0, right: 0 });
        continue;
      }
      all.push({
        ...m,
        ...(this.money.unanswered?.mark.key === m.key && m.kind !== 'entry' ? { faint: true, drag: false } : {}),
        value,
        y: m.kind === 'last' && this.price === this.price ? this.yAt(this.price) : this.yAt(Number(value)),
        at: 0,
        left: 0,
        right: 0,
      });
    }
    if (this.drag?.moved && this.drag.mark.kind === 'entry') {
      const as = this.money.becomes(this.drag, this.quote?.mark ?? this.money.position?.mark);
      all.push({
        ...this.drag.mark,
        key: 'new',
        kind: as,
        name: as === 'stop' ? 'New stop' : 'New take profit',
        extra: undefined,
        value: this.drag.to,
        ink: as === 'stop' ? 'warn' : 'up',
        firm: false,
        y: this.yAt(Number(this.drag.to)),
        at: 0,
        left: 0,
        right: 0,
      });
    }
    if (this.money.unanswered) {
      const { mark, to, as } = this.money.unanswered;
      all.push({
        ...mark,
        key: 'asked',
        kind: as,
        name: as === 'stop' ? 'New stop' : as === 'target' ? 'New take profit' : mark.name,
        extra: undefined,
        value: to,
        ink: mark.kind === 'entry' ? (as === 'stop' ? 'warn' : 'up') : mark.ink,
        firm: false,
        drag: false,
        gone: undefined,
        y: this.yAt(Number(to)),
        at: 0,
        left: 0,
        right: 0,
      });
    }
    // More than there is room for: all that waits outside the picture becomes one line that says how many, and in the picture a price only stands
    // at the height of its own line. The price itself, the entry, the first stop and target and whatever is in hand always keep theirs.
    const most = Math.max(4, Math.floor((bottom - top) / 21) + 1),
      far = (l: Shown) => Math.max(this.top - 24 - l.y, l.y - this.bottom - 8, 0),
      crowd: Shown[] = [];
    if (all.length > most) {
      const off = (l: Shown) => Math.abs(Number(l.value) - last),
        first = (kind: Mark['kind']) => all.filter((l) => l.kind === kind).sort((a, b) => off(a) - off(b))[0],
        kept = new Set([first('stop'), first('target')]),
        loose = (l: Shown) =>
          !kept.has(l) &&
          l.key !== 'asked' &&
          l.key !== 'new' &&
          l.key !== 'wait-typed' &&
          l.key !== this.drag?.mark.key &&
          l.key !== this.hover?.key &&
          (['order', 'alert', 'wait', 'stop', 'target'].includes(l.kind) || l.key.startsWith('draft-rung-'));
      for (const side of [1, -1]) {
        const those = all.filter((l) => far(l) > 0 && Math.sign(l.y - this.top) === side && loose(l)).sort((a, b) => far(a) - far(b)),
          near = those[0];
        if (!near || those.length < 2) continue;
        const gone = new Set(those);
        all = all.filter((l) => !gone.has(l));
        all.push({
          key: `more${side}`,
          kind: 'order',
          name: `${those.length} more`,
          value: near.value,
          ink: 'draft',
          firm: true,
          drag: false,
          y: near.y,
          at: 0,
          left: 0,
          right: 0,
        });
      }
      all.sort((a, b) => a.y - b.y);
      const written = pricedOf(
        all.map((l) => ({
          at: Math.min(bottom, Math.max(top, l.y)),
          v: Number(l.value),
          kind: l.kind,
          firm: l.key.startsWith('more') || !loose(l),
        })),
        GAP,
        last,
      );
      const faint = drawnOf(
        all.map((l) => ({ at: l.y })),
        written,
        GAP / 3,
      );
      crowd.push(...all.filter((_, i) => faint.has(i)));
      all = all.filter((_, i) => written.has(i));
    }
    const still = this.stays(all),
      wants = (l: Shown) => (l === still?.label ? still.at : l.y);
    all.sort((a, b) => wants(a) - wants(b) || (a.kind === 'last' ? -1 : b.kind === 'last' ? 1 : 0));
    stack(all, Math.min(GAP, (bottom - top) / Math.max(1, all.length - 1)), top + 4, bottom - 1, still);
    // On the way into the desk the chart loads candle by candle (enter/load.ts), in the dots of the window.
    const win = c.canvas.ownerDocument.defaultView ?? window,
      size = this.dpr / (win.devicePixelRatio || 1);
    const candles = { last: this.xOf(this.shown.length - 1) * size, step: this.bar * size, price: this.yAt(this.price) * size };
    (c.canvas as HTMLCanvasElement & { candles?: typeof candles }).candles = candles;
    const X = this.X,
      edge = this.w - 9;
    for (const l of crowd) {
      const y = this.mid(l.y);
      c.setLineDash(l.firm ? [6, 4] : [3, 5]);
      c.strokeStyle = ink[l.ink] + '24';
      c.beginPath();
      c.moveTo(PAD, y);
      c.lineTo(X, y);
      c.stroke();
    }
    c.setLineDash([]);
    for (const l of all) {
      const color = ink[l.ink],
        lastOne = l.kind === 'last',
        leads = lastOne || !!l.thumb,
        at = this.crisp(l.at),
        y = this.mid(l.y),
        pinned = l.y < this.top - 24 || l.y > this.bottom + 8;
      const hot = this.hover?.key === l.key || this.drag?.mark.key === l.key;
      const nameFont = face(leads ? 650 : 490),
        figureFont = face(590);
      let cached = this.steppedCache.get(l.value);
      if (!cached) {
        const text = stepped(l.value, this.market.priceStep(l.value));
        cached = { text, fw: this.width(text, figureFont) };
        if (this.steppedCache.size >= 256) this.steppedCache.clear();
        this.steppedCache.set(l.value, cached);
      }
      const { text: figures, fw } = cached;
      const away = pinned && last && !lastOne ? `${Math.abs((Number(l.value) / last - 1) * 100).toFixed(1)}%` : '';
      const extra = pinned && l.kind !== 'entry' && !l.key.startsWith('more') ? away : l.extra;
      const arrow = pinned ? (l.y < this.top ? '↑ ' : '↓ ') : '';
      const room = this.gutter + (this.w >= 1000 ? 24 : 0) - 12;
      const name =
        tiny || this.brief ? arrow.trim() : tagName(l.name, arrow, extra, (label) => fw + this.width(label, nameFont) + 29 <= room);
      const close = l.thumb ? 14 : hot && l.gone && !this.drag ? 15 : 0;
      const wide = Math.ceil(fw + (name ? this.width(name, nameFont) + (this.brief ? 18 : 29) : 14)) + close,
        x0 = this.crisp(edge - wide);
      l.left = x0;
      l.right = edge;
      c.globalAlpha = l.faint ? 0.42 : 1;
      if (!pinned) {
        c.setLineDash(l.kind === 'entry' || l.thumb ? [] : lastOne ? [2, 3] : l.firm ? [6, 4] : [3, 5]);
        c.strokeStyle = color + (l.thumb ? 'ff' : hot ? 'cb' : lastOne ? '77' : l.firm ? '46' : '58');
        c.beginPath();
        c.moveTo(PAD, y);
        c.lineTo(X, y);
        c.stroke();
        c.setLineDash([]);
        c.strokeStyle = `${color}${hot ? 'cc' : '70'}`;
        c.beginPath();
        c.moveTo(X, y);
        c.lineTo(Math.min(x0 - 1, X + 14), this.mid(at));
        if (x0 - 1 > X + 14) c.lineTo(x0 - 1, this.mid(at));
        c.stroke();
      }
      c.beginPath();
      let words = color;
      if (leads) words = this.plate(c, x0, this.crisp(at - 10), this.crisp(wide), this.crisp(20), this.fresh || !lastOne ? color : ink.dim);
      else {
        this.outline(c, x0, at - 9.5, wide - this.hair, 19);
        c.fillStyle = ink.lifted;
        if (hot) c.fill();
        else {
          c.fillStyle = `${color}${l.firm ? '10' : '08'}`;
          c.fill();
        }
        c.setLineDash(l.firm ? [] : [3, 2]);
        c.strokeStyle = `${color}${hot ? '99' : l.firm ? '24' : '75'}`;
        c.stroke();
        c.setLineDash([]);
      }
      c.fillStyle = words;
      c.textAlign = 'left';
      if (l.thumb) {
        // What says that it can be pulled stands in the price itself, beside every candle.
        c.strokeStyle = words;
        c.beginPath();
        for (const way of [-1, 1]) {
          c.moveTo(x0 + 7, at + 2.5 * way);
          c.lineTo(x0 + 10, at + 5.5 * way);
          c.lineTo(x0 + 13, at + 2.5 * way);
        }
        c.stroke();
      } else if (close) {
        c.strokeStyle = words;
        c.beginPath();
        c.moveTo(x0 + 7, at - 3);
        c.lineTo(x0 + 13, at + 3);
        c.moveTo(x0 + 13, at - 3);
        c.lineTo(x0 + 7, at + 3);
        c.stroke();
      }
      if (name) {
        c.font = nameFont;
        c.fillText(name, x0 + 7 + close, at + 0.5);
      }
      c.textAlign = 'right';
      c.font = figureFont;
      c.fillText(figures, edge - 6, at + 0.5);
      c.globalAlpha = 1;
    }
    // What is over: a short grey mark on the scale, whole under the pointer.
    for (const l of quiet) {
      if (tiny || l.y < this.top - 10 || l.y > this.bottom + 8) continue;
      const y = this.crisp(l.y),
        hot = this.hover?.key === l.key;
      l.at = l.y;
      l.right = this.w;
      l.left = edge - 5;
      c.fillStyle = thin(ink.dim, hot ? 0.95 : 0.6);
      c.fillRect(edge + 2, y, 6, this.hair);
      if (hot) {
        const text = `${l.name}  ${stepped(l.value, this.market.priceStep(l.value))}`,
          font = face(490),
          wide = Math.ceil(this.width(text, font)) + 14 + 15;
        l.left = edge - wide;
        c.fillStyle = ink.surface;
        c.beginPath();
        c.roundRect(l.left, y - 10, wide, 20, corner());
        c.fill();
        c.strokeStyle = c.fillStyle = ink.fg;
        c.beginPath();
        c.moveTo(l.left + 7, y - 3);
        c.lineTo(l.left + 13, y + 3);
        c.moveTo(l.left + 13, y - 3);
        c.lineTo(l.left + 7, y + 3);
        c.stroke();
        c.font = font;
        c.textAlign = 'left';
        c.fillText(text, l.left + 22, y + 0.5);
      }
      all.push(l);
    }
    this.labels = all;
    this.names(c, all);
  }
  /** What rests in the book, as a very quiet strip along the price scale: the wall my stop sits behind. */
  private book(c: CanvasRenderingContext2D, minY = Number.NEGATIVE_INFINITY, maxY = Number.POSITIVE_INFINITY): void {
    this.listenToBook();
    const w = this.walls,
      r = this.range;
    if (!w || !r || this.w < 560) return;
    const x = this.X + 6,
      room = Math.min(34, this.gutter * 0.24);
    let most = 0,
      count = 0;
    for (const l of w.bids) {
      if (l.price > r.lo && l.price < r.hi) {
        count += 1;
        most = Math.max(most, l.size);
      }
    }
    for (const l of w.asks) {
      if (l.price > r.lo && l.price < r.hi) {
        count += 1;
        most = Math.max(most, l.size);
      }
    }
    if (count < 10 || most <= 0) return; // a handful of levels next to the price is no wall, only noise
    const tall = Math.max(1, Math.min(7, Math.abs(this.yAt(r.lo) - this.yAt(r.lo + Number(this.wallsOf))) - 1));
    const h = Math.max(this.hair, this.crisp(tall));
    for (const [side, color] of [
      [w.bids, ink.rise],
      [w.asks, ink.fall],
    ] as const)
      for (const l of side) {
        if (l.price <= r.lo || l.price >= r.hi) continue;
        const y = this.crisp(this.yAt(l.price) - tall / 2);
        if (y + h < minY || y > maxY) continue;
        const share = l.size / most;
        c.fillStyle = thin(color, 0.05 + 0.13 * share);
        c.fillRect(x, y, Math.max(1, room * share), h);
      }
  }
  /** Asks for the book in steps that fit the height, and asks again only when the range has really changed. */
  private listenToBook(): void {
    const r = this.range;
    if (!r || this.w < 560 || !this.setup.mine) return;
    // The exchange joins its levels only in steps of 1, 10, 100: any other step gives us twenty levels right at the price.
    const tall = r.hi - r.lo,
      finest = Number(this.market.priceStep(this.exact(r.hi)));
    const want = this.group(Math.max(10 ** Math.ceil(Math.log10(tall / 150) - 1e-9), finest));
    const rows = this.wallsOf ? tall / Number(this.wallsOf) : 0;
    if (want === this.wallsOf || (rows > 14 && rows < 200)) return;
    this.wallsOf = want;
    this.wallsEnd?.();
    const book = this.plug.book(this.market.id, want, this.ears.beside?.());
    let late = 0;
    const take = () => {
      const raw = val(book.read());
      this.walls = raw
        ? {
            bids: raw.bids.map((l) => ({ price: toPixel(l.price), size: toPixel(l.size) })),
            asks: raw.asks.map((l) => ({ price: toPixel(l.price), size: toPixel(l.size) })),
          }
        : null;
      late = 0;
      this.strip = null;
      this.lay('live');
    };
    take();
    const end = book.watch(() => {
      if (!late) late = window.setTimeout(take, 200);
    });
    this.wallsEnd = () => {
      window.clearTimeout(late);
      end();
    };
  }
  private group(size: number): Dec {
    return size.toFixed(Math.max(0, Math.min(10, -Math.floor(Math.log10(size) + 1e-9))));
  }
  /** A trade played back: its entry, and between it and the price what was won or lost at each moment. */
  private trail(c: CanvasRenderingContext2D, g: Ghost): void {
    const list = this.feed.list,
      t = g.trade,
      zero = this.yAt(t.entry),
      a = Math.max(0, Math.floor(placeOf(list, t.from, this.setup.iv)));
    if (g.until < t.from) return;
    const end = Math.min(g.until, t.to),
      x0 = this.xOf(a),
      area = new Path2D();
    let x = x0;
    area.moveTo(x0, zero);
    for (let i = a; i < list.length; i++) {
      const b = list[i] as Candle;
      if (b.t > end) break;
      if (isHole(b)) continue;
      x = this.xOf(i);
      area.lineTo(x, this.yAt(b.c));
    }
    area.lineTo(x, zero);
    this.clip(c, 0, this.bottom + 8, () => {
      for (const over of [true, false]) {
        c.save();
        c.beginPath();
        c.rect(x0, over ? 0 : zero, x - x0, over ? zero : this.h);
        c.clip();
        c.fillStyle = thin(over === t.long ? ink.rise : ink.fall, 0.16);
        c.fill(area);
        c.restore();
      }
      c.strokeStyle = thin(ink.last, 0.6);
      c.beginPath();
      c.moveTo(x0, this.mid(zero));
      c.lineTo(x, this.mid(zero));
      c.stroke();
    });
  }
  private normal(c: CanvasRenderingContext2D, x: number): void {
    const b = this.band;
    if (!b) return;
    const a = this.yAt(b.hi),
      z = this.yAt(b.lo),
      from = Math.max(PAD, x - 90);
    const fill = c.createLinearGradient(from, 0, this.X, 0);
    fill.addColorStop(0, thin(ink.last, 0));
    fill.addColorStop(1, thin(ink.last, 0.075));
    c.fillStyle = fill;
    c.fillRect(from, a, this.X - from, z - a);
    c.fillStyle = thin(ink.last, 0.3);
    for (const y of [a, z]) if (y > this.top - 20 && y < this.bottom + 8) c.fillRect(this.X - 26, this.crisp(y), 26, this.hair);
  }

  // ---------------------------------------------------------------- the sheet of the pointer

  protected paintOver(): void {
    const c = this.begin(2);
    if (!this.shown.length || !this.range) return;
    const p = this.pointer;
    this.clip(c, 0, this.bottom + 8, () => {
      if (this.pencil && (!this.pencil.new || this.hold?.moved)) this.shape(c, this.pencil.now, true);
      if (this.making) this.shape(c, this.making, true);
    });
    const others = shared.read();
    if (this.ghost) {
      this.read(Math.max(0, Math.min(this.shown.length - 1, Math.floor(placeOf(this.feed.list, this.ghost.until, this.setup.iv)))), false);
      this.card.set(null);
      return;
    }
    if (!p) {
      const told = this.told();
      if (told && others?.market === this.market.id) this.cross(c, told.x, this.yAt(toPixel(others.price)), null, others.price, false);
      else if (told) this.dash(c, this.crisp(told.x), this.top - 12, this.crisp(told.x), this.foot);
      if (!this.reading.read().chosen) this.read(told?.place ?? this.shown.length - 1, false);
      if (!this.drag) this.card.set(null);
      return;
    }
    const inside = p.x < this.X && p.y < this.foot;
    const place = Math.max(0, Math.min(this.shown.length - 1, Math.round(this.placeOfX(p.x))));
    this.read(inside ? place : this.shown.length - 1, inside);
    if (this.choosing) {
      this.card.set(null);
      if (!inside) return;
      // What comes after it goes dark already, as it will.
      const x = this.crisp(this.xOf(place)),
        end = this.xOf(place) + this.bar / 2;
      c.fillStyle = thin(ink.ground, 0.72);
      c.fillRect(end, 0, Math.max(0, this.X - end), this.foot);
      this.dash(c, x, this.top - 12, x, this.foot);
      this.when(c, x, place);
      return;
    }
    if (this.drag) {
      const m = this.drag.mark;
      if (this.drag.moved) {
        const y = this.yAt(Number(this.drag.to)),
          kind = this.money.becomes(this.drag);
        this.stretch(c, kind, y);
        this.card.set({
          is: 'drag',
          x: this.X,
          y,
          price: this.drag.to,
          mark: m,
          draft: this.money.would(this.drag),
          as: kind === 'stop' || kind === 'draft stop' ? 'stop' : kind === 'target' || kind === 'draft target' ? 'target' : 'price',
          still: false,
        });
      }
      return;
    }
    if (this.hold?.moved && !this.keys) {
      this.card.set(null);
      return;
    }
    const h = this.hover,
      exit =
        h?.firm && (h.kind === 'stop' || h.kind === 'target')
          ? h.kind
          : h?.kind === 'draft stop'
            ? 'stop'
            : h?.kind === 'draft target'
              ? 'target'
              : null;
    if (this.money.unanswered) {
      this.card.set(null); // the review speaks now
      return;
    }
    if (this.ears.picks && !h && !this.hold && !this.tool && p.x >= this.X && p.y < this.bottom + 8) {
      // What a press there does, said at the price it means.
      this.card.set(null);
      const price = this.priceAt(p.y);
      this.cross(c, -1, this.yAt(toPixel(price)), null, price, true, this.ears.picks() ? 'Stop ' : 'Limit ');
      return;
    }
    if (h && exit && p.x > this.X) {
      // To know what a stop costs, and whether it stands in the noise, pointing at it is enough.
      const was = this.card.read();
      if (!(was?.is === 'drag' && was.still && was.price === h.value))
        this.card.set({ is: 'drag', x: h.left - 8, y: h.at, price: h.value, mark: h, draft: null, as: exit, still: true });
      return;
    }
    if (!inside || p.y > this.bottom + 8) {
      this.card.set(null);
      if (inside) {
        const x = this.crisp(this.xOf(place));
        this.dash(c, x, this.top - 12, x, this.foot);
        this.when(c, x, place);
      }
      return;
    }
    const arrow = this.setup.mine && !this.ghost ? this.arrows.find((a) => Math.abs(a.x - p.x) < 7 && Math.abs(a.y - p.y) < 8) : undefined;
    const price = this.priceAt(p.y),
      x = this.xOf(place),
      t = this.feed.list[place]?.t ?? 0;
    this.cross(c, p.x > this.xOf(this.shown.length - 1) + this.bar ? p.x : x, this.yAt(toPixel(price)), place, price);
    shared.set({
      from: this,
      market: this.market.id,
      t: p.x > this.xOf(this.shown.length - 1) + this.bar ? this.timeOf(p.x) : t,
      price,
    });
    if (arrow) {
      const a = this.feed.list[arrow.i]?.t ?? 0,
        end = closes(a, this.setup.iv);
      this.card.set({
        is: 'fill',
        x: arrow.x,
        y: arrow.y,
        fills: this.fills.filter((f) => f.side === arrow.side && f.at >= a && f.at < end),
      });
    } else if (this.tool || this.making || this.pencil || this.ghost || this.onDrawing(p)) this.card.set(null);
    else this.card.set(this.rests(p) ? { is: 'point', x: p.x, y: p.y, price, at: t } : null);
  }
  /** The account answers when the hand rests on a price, and follows small moves. A hand that sweeps over the candles wants to see them. */
  private rests(p: { x: number; y: number }): boolean {
    if (this.keys) return true;
    const a = this.restAt,
      far = a ? Math.hypot(p.x - a.x, p.y - a.y) : 1e4;
    if (this.calm && far < 48) return true;
    if (this.calm || far > 3) {
      this.calm = false;
      this.restAt = { x: p.x, y: p.y };
      window.clearTimeout(this.restLate);
      this.restLate = window.setTimeout(() => {
        this.calm = true;
        this.lay('over');
      }, 240);
    }
    return this.calm;
  }
  private onDrawing(p: { x: number; y: number }): boolean {
    return !this.keys && this.visible.length > 0 && this.drawingAt(p.x, p.y) !== null;
  }
  /**
   * Where the pointer of another chart stands on this one: at the candle that holds its moment, whatever that chart's interval. Ahead of the last candle
   * there is only the time. Off the screen it is nothing: figures without their line would pass for the newest.
   */
  private told(): { x: number; place: number | null } | null {
    const others = shared.read(),
      last = this.shown.length - 1;
    if (!others || others.from === this || last < 0) return null;
    const exact = placeOf(this.feed.list, others.t, this.setup.iv),
      at = exact > last ? exact : Math.floor(exact + 1e-6),
      x = this.xOf(at);
    return x > 0 && x < this.X ? { x, place: at <= last ? at : null } : null;
  }
  protected read(place: number, chosen: boolean): void {
    const was = this.reading.read(),
      last = place === this.shown.length - 1;
    const c = last && this.setup.style !== 'heikin' ? this.lastTrue() : (this.shown[place] ?? null);
    const prev = was.candle;
    if (
      was.place !== place ||
      was.chosen !== chosen ||
      prev?.t !== c?.t ||
      !Object.is(prev?.c, c?.c) ||
      !Object.is(prev?.v, c?.v) ||
      !Object.is(prev?.o, c?.o) ||
      !Object.is(prev?.h, c?.h) ||
      !Object.is(prev?.l, c?.l)
    )
      this.reading.set({ place, candle: c, chosen });
  }
  private lastTrue(): Candle | null {
    const c = this.feed.list.at(-1),
      p = this.lastPrice();
    return c && p === p && this.current && !this.feed.waits ? { ...c, c: p, h: Math.max(c.h, p), l: Math.min(c.l, p) } : (c ?? null);
  }
  /** From the price now to where the mark is pulled: the piece that is won or lost. */
  private stretch(c: CanvasRenderingContext2D, kind: Mark['kind'], y: number): void {
    const color = kind === 'stop' || kind === 'draft stop' ? ink.warn : kind === 'target' || kind === 'draft target' ? ink.up : ink.draft;
    const from = this.yAt(this.price),
      x0 = Math.max(PAD, this.xOf(this.shown.length - 1)),
      fill = c.createLinearGradient(0, from, 0, y);
    fill.addColorStop(0, thin(color, 0.01));
    fill.addColorStop(1, thin(color, 0.13));
    c.fillStyle = fill;
    c.fillRect(x0, Math.min(from, y), this.X - x0, Math.abs(y - from));
    const wide = c.createLinearGradient(PAD, 0, this.X, 0);
    wide.addColorStop(0, thin(color, 0));
    wide.addColorStop(1, thin(color, 0.05));
    c.fillStyle = wide;
    c.fillRect(PAD, Math.min(from, y), this.X - PAD, Math.abs(y - from));
  }
  private dash(c: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
    c.setLineDash([2, 3]);
    c.strokeStyle = ink.cross;
    c.beginPath();
    c.moveTo(this.mid(x1), this.mid(y1));
    c.lineTo(this.mid(x2), this.mid(y2));
    c.stroke();
    c.setLineDash([]);
  }
  private cross(c: CanvasRenderingContext2D, x: number, y: number, place: number | null, price: Dec, mine = true, does = ''): void {
    if (x > 0 && x < this.X) this.dash(c, x, this.top - 12, x, this.foot);
    if (y > this.top - 24 && y < this.bottom + 9) {
      this.dash(c, PAD, y, this.X, y);
      // Another chart's pointer never covers what stands here, and neither does a finger: what it reads stands over the candles.
      if ((!mine || this.brief) && this.labels.some((l) => Math.abs(l.at - y) < 20)) {
        if (place !== null) this.when(c, x, place);
        return;
      }
      const text = does + stepped(price, this.market.priceStep(price)),
        w = this.width(text, face(560)) + 13,
        at = this.crisp(y);
      // A round price that would look out from behind the label stands back while the pointer is there.
      if (!this.labels.some((l) => Math.abs(l.at - y) < 28)) {
        c.fillStyle = ink.ground;
        c.fillRect(this.w - 9 - w - 8, at - 18, w + 17, 36);
      }
      c.fillStyle = ink.surface;
      c.beginPath();
      c.roundRect(this.w - 9 - w, at - 10, w, 20, corner());
      c.fill();
      c.fillStyle = ink.fg;
      c.font = face(560);
      c.textAlign = 'right';
      c.fillText(text, this.w - 15, at + 0.5);
    }
    if (x > 0 && x < this.X && place !== null) this.when(c, x, place);
  }
  private when(c: CanvasRenderingContext2D, x: number, place: number): void {
    const list = this.feed.list,
      past = x > this.xOf(list.length - 1) + this.bar;
    const text = fullTime(past ? this.timeOf(x) : (list[place]?.t ?? 0), lasts(this.setup.iv) >= DAY, this.plug.replayAt ?? Date.now()),
      font = face(500),
      w = this.width(text, font) + 14;
    const at = Math.max(4 + w / 2, Math.min(this.X - w / 2, x));
    c.fillStyle = ink.surface;
    c.beginPath();
    c.roundRect(at - w / 2, this.h - 23, w, 20, corner());
    c.fill();
    c.fillStyle = ink.fg;
    c.font = font;
    c.textAlign = 'center';
    c.fillText(text, at, this.h - 12.5);
  }

  // ---------------------------------------------------------------- hands

  protected listen(): () => void {
    const h = this.host,
      off: (() => void)[] = [];
    const on = <K extends keyof HTMLElementEventMap>(name: K, f: (e: HTMLElementEventMap[K]) => void, how?: AddEventListenerOptions) => {
      h.addEventListener(name, f, how);
      off.push(() => h.removeEventListener(name, f, how));
    };
    on('wheel', (e) => this.wheel(e), { passive: false });
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.up(e));
    on('pointercancel', () => this.cancel());
    on('pointerleave', () => {
      if (this.hold || this.drag) return;
      this.leave();
    });
    on('dblclick', (e) => this.twice(e));
    on('contextmenu', (e) => {
      if (!this.shown.length) return;
      e.preventDefault();
      const p = this.spot(e),
        at = pointOf(e),
        mark = this.markAt(p.x, p.y);
      if (this.choosing) return;
      this.menuAt = p.x < this.X ? this.closedAt(p.x) : null;
      if (p.y < this.bottom + 8)
        this.ears.menu(at.x, at.y, mark?.value ?? this.lineNear(p.x, p.y) ?? this.priceAt(p.y), mark, this.drawingAt(p.x, p.y)?.d ?? null);
    });
    return () => off.forEach((f) => f());
  }
  protected leave(): void {
    this.pointer = null;
    this.hover = null;
    this.keys = this.calm = false;
    this.restAt = null;
    window.clearTimeout(this.restLate);
    this.reading.set({ ...this.reading.read(), chosen: false });
    this.card.set(null);
    if (shared.read()?.from === this) shared.set(null);
    this.lay('over');
    this.lay('live');
  }
  protected spot(e: MouseEvent): { x: number; y: number } {
    const r = boxOf(this.host),
      at = pointOf(e);
    return { x: at.x - r.left, y: at.y - r.top };
  }
  protected markAt(x: number, y: number): Shown | null {
    if (this.ghost) return null;
    let best: Shown | null = null,
      far = 11;
    for (const l of this.labels) {
      const d =
        x >= l.left - 3 && x <= l.right
          ? Math.abs(l.at - y)
          : x < this.X && l.drag && l.y > this.top - 24 && l.y < this.bottom + 8
            ? Math.abs(l.y - y) * 2.6
            : 99;
      if (d < far) {
        far = d;
        best = l;
      }
    }
    return best;
  }
  protected drawingAt(x: number, y: number, near?: number): { d: Drawing; grip: Grip } | null {
    if (x > this.X || y > this.bottom + 8) return null;
    const paper = this.paper();
    for (let i = this.visible.length - 1; i >= 0; i--) {
      const d = this.visible[i] as Drawing,
        grip = grips(d, x, y, paper, near);
      if (grip !== null) return { d, grip };
    }
    return null;
  }
  /** So close to it a drawing's end jumps to a high, low, open or close, and so large are the ends of one that is picked. */
  protected get magnet(): number {
    return 8;
  }
  protected get knob(): number {
    return 4;
  }
  /** The time of the line between two candles that is nearest. */
  private border(x: number): Time {
    const list = this.feed.list,
      i = Math.round(this.placeOfX(x) + 0.5),
      last = list.at(-1);
    return i >= list.length && last ? closes(last.t, this.setup.iv) : (list[i]?.t ?? Math.round(timeAt(list, i, this.setup.iv)));
  }
  /** The candle there, or the nearest where nothing was traded or nothing is shown yet. */
  private candleAt(x: number): Spot {
    const list = this.feed.list,
      at = Math.max(0, Math.min(list.length - 1, Math.round(this.placeOfX(x)))),
      solid = (i: number): boolean => !!list[i] && !isHole(list[i]) && !this.hidden(list[i]);
    let by = 0;
    while (by < list.length && !solid(at - by) && !solid(at + by)) by++;
    const c = list[solid(at - by) ? at - by : at + by] ?? list[at];
    return c && !isHole(c) ? { t: c.t, p: Number(this.exact((c.h + c.l + c.c) / 3)) } : { t: this.timeOf(x), p: Number(this.exact(1)) };
  }
  /** Exactly there, between two candles and between two prices: what a hand draws snaps to nothing. */
  private free(x: number, y: number): Spot {
    const [across, up] = [Math.max(0, Math.min(this.X, x)), Math.max(0, Math.min(this.bottom + 8, y))];
    return { t: this.timeOf(across), p: this.ruler.value(up) };
  }
  private get brushes(): boolean {
    return !!toolOf(this.tool)?.hand;
  }
  /** A drawing's end jumps to the high, low, open or close it is almost on. */
  protected hit(
    x: number,
    y: number,
    magnet = true,
    shape: Shape | undefined = (this.making && kindOf(this.making)) ?? this.tool ?? undefined,
  ): Spot {
    const { hand, on } = toolOf(shape) ?? {};
    if (hand) return this.free(x, y);
    if (on === 'border') return { t: this.border(x), p: Number(this.priceAt(y)) };
    if (on === 'candle') return this.candleAt(x);
    const place = this.placeOfX(x),
      i = Math.round(place),
      b = this.feed.list[i],
      p = Number(this.priceAt(y));
    if (!b || isHole(b)) return { t: this.timeOf(x), p };
    let best = p,
      far = magnet ? this.magnet : 0;
    for (const v of [b.h, b.l, b.o, b.c])
      if (Math.abs(this.yAt(v) - y) < far) {
        far = Math.abs(this.yAt(v) - y);
        best = v;
      }
    return { t: b.t, p: best };
  }
  /** Where a hand puts an end: Ctrl or ⌘ holds the snapping off, and Shift keeps the line from `from` level, upright or halfway between. */
  private aimed(e: MouseEvent, p: { x: number; y: number }, from?: Spot): Spot {
    const snaps = !e.ctrlKey && !e.metaKey;
    if (!e.shiftKey || !from || this.brushes) return this.hit(p.x, p.y, snaps);
    const [x, y] = [this.xAt(from.t), this.yAt(from.p)],
      [dx, dy] = evened(p.x - x, p.y - y),
      at = this.hit(x + dx, y + dy, false);
    return { t: dx ? at.t : from.t, p: dy ? at.p : from.p };
  }
  /** The end before the one that is in the hand. The quick measure is pulled with Shift and goes anywhere. */
  private get before(): Spot | undefined {
    const d = this.making;
    return d && d.id !== 'quick' ? d.at.at(-2) : undefined;
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    if (this.ghost) return;
    const p = this.spot(e),
      roll = rollOf(e),
      lines = e.deltaMode === 1 ? 32 : 1,
      dx = (e.shiftKey && !roll.dx ? roll.dy : roll.dx) * lines,
      dy = e.shiftKey && !roll.dx ? 0 : roll.dy * lines;
    if (p.x > this.X && !e.ctrlKey && dy) {
      const now = this.manual ?? this.range;
      if (now) this.manual = pulled(this.setup.scale, now, Math.exp(Math.max(-120, Math.min(120, dy)) * 0.0022));
      this.redraw();
      return;
    }
    // Two fingers that pinch come as a held Ctrl with many small turns. One notch of a mouse is a hundred at once: with Ctrl held it zooms as without.
    const pinch = e.ctrlKey && Math.abs(dy) < 40;
    if (Math.abs(dx) > Math.abs(dy) && !e.ctrlKey) this.slide(-dx);
    else if (dy) this.zoom(Math.exp(-Math.max(-140, Math.min(140, dy)) * (pinch ? 0.011 : 0.0021)), Math.min(p.x, this.X));
  }

  private down(e: PointerEvent): void {
    if (e.button !== 0 || !this.shown.length || (e.target as Element).tagName !== 'CANVAS') return;
    const p = this.spot(e);
    this.host.setPointerCapture(e.pointerId);
    this.touches.set(e.pointerId, p);
    this.pointer = p;
    this.keys = false;
    this.throwing = 0;
    if (this.touches.size === 2) {
      const [a, b] = [...this.touches.values()] as [{ x: number; y: number }, { x: number; y: number }];
      this.hold = {
        what: 'pinch',
        x: p.x,
        y: p.y,
        moved: true,
        free: false,
        apart: Math.hypot(a.x - b.x, a.y - b.y),
        bar: this.bar,
        place: this.placeOfX((a.x + b.x) / 2),
        speed: 0,
        at: e.timeStamp,
      };
      this.money.letGo();
      return;
    }
    const plain = { x: p.x, y: p.y, moved: false, free: false, apart: 0, bar: this.bar, place: 0, speed: 0, at: e.timeStamp };
    if (this.choosing) {
      this.hold = { ...plain, what: p.x > this.X ? 'scale' : p.y > this.foot ? 'time' : 'pan', ...(this.manual ? { free: true } : {}) };
      return;
    }
    if (this.tool && p.x < this.X && p.y < this.bottom + 8) {
      this.dot(p, this.aimed(e, p, this.before), true);
      this.hold = { ...plain, what: 'draw' };
      return;
    }
    this.making = null;
    if (e.shiftKey && p.x < this.X && p.y < this.bottom + 8) {
      // Shift and pull: how far is it from here to there. It goes away with the next press.
      const at = this.hit(p.x, p.y);
      this.making = { id: 'quick', shape: 'measure', at: [at, at] };
      this.hold = { ...plain, what: 'draw' };
      return;
    }
    const mark = this.markAt(p.x, p.y);
    if (mark) {
      this.money.take(mark, p.y, boxOf(this.host).top);
      this.hold = { ...plain, what: 'mark' };
      this.lay('live');
      return;
    }
    const d = this.drawingAt(p.x, p.y);
    this.picked.set(d?.d.id ?? null);
    this.lay('back');
    // Ctrl and pull, on a Mac Cmd: the line stays and a second one comes along. A VWAP has none, its copy would lie on it.
    if (d && !isAnchor(d.d) && e.pointerType === 'mouse' && (isApple() ? e.metaKey : e.ctrlKey)) {
      const first = { ...d.d, id: newId(), locked: false };
      this.pencil = { grip: 'body', from: this.hit(p.x, p.y, false, kindOf(first)), first, now: first, new: true };
      this.hold = { ...plain, what: 'pencil' };
      return;
    }
    if (d && movesBy(d.d, d.grip)) {
      this.pencil = { grip: d.grip, from: this.hit(p.x, p.y, false, kindOf(d.d)), first: d.d, now: d.d };
      this.hold = { ...plain, what: 'pencil' };
      this.lay('back');
      return;
    }
    this.hold = { ...plain, what: p.x > this.X ? 'scale' : p.y > this.foot ? 'time' : 'pan', ...(this.manual ? { free: true } : {}) };
  }
  private move(e: PointerEvent): void {
    const p = this.spot(e),
      h = this.hold;
    // Stay at the quoted price while crossing the short gap into the card.
    // A vertical move on the canvas still walks prices one tick at a time.
    const at = this.card.read();
    if (!h && at?.is === 'point') {
      const el = this.host.querySelector<HTMLElement>('.atPointer:has(.pointActions)');
      if (el && el.style.visibility !== 'hidden') {
        if (el.contains(e.target as Node)) return;
        const rect = boxOf(el),
          ox = boxOf(this.host).left;
        const dx = (p.x - at.x) * (rect.left - ox > at.x ? 1 : -1);
        if (dx > 0 && dx <= 19 && Math.abs(p.y - at.y) < 2 * dx + 3) return;
      }
    }
    this.pointer = p;
    this.keys = false;
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, p);
    this.lay('over');
    if (!h) {
      const was = this.hover?.key;
      this.hover = this.tool || this.choosing ? null : this.markAt(p.x, p.y);
      if (was !== this.hover?.key) this.lay('live');
      if (this.making && this.tool) this.making = this.grown(this.making, this.aimed(e, p, this.before));
      this.point(p);
      return;
    }
    const dx = p.x - h.x,
      dy = p.y - h.y;
    if (h.what === 'pinch') {
      const [a, b] = [...this.touches.values()];
      if (!a || !b) return;
      this.bar = this.barTo = Math.max(THIN, Math.min(WIDE, (h.bar * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(20, h.apart)));
      this.right = h.place + (this.X - (a.x + b.x) / 2) / this.bar;
      this.follow = false;
      this.bounds();
      this.redraw();
      return;
    }
    if (!h.moved && Math.hypot(dx, dy) < 4) return;
    if (!h.moved) {
      h.moved = true;
      // On the line of a mark, away from its label: up and down moves the mark, sideways moves the chart as everywhere else.
      if (h.what === 'mark' && h.x < this.X && Math.abs(dx) > Math.abs(dy) * 1.2) {
        this.money.letGo();
        h.what = 'pan';
        h.free = this.manual !== null;
      }
      // Pulled up or down, the prices come along; a double click fits them again.
      if (h.what === 'pan' && !h.free && Math.abs(dy) > Math.abs(dx) * 2) h.free = true;
      if (h.what === 'pan') this.host.style.cursor = 'grabbing';
    }
    if (h.what === 'mark' && this.drag) {
      if (this.money.to(p.y, boxOf(this.host).top)) this.redraw();
      return;
    }
    if (h.what === 'pencil' && this.pencil) {
      const { grip, first } = this.pencil,
        at =
          grip === 'body' || toolFor(first).on
            ? this.hit(p.x, p.y, false, kindOf(first))
            : this.aimed(e, p, spotsOf(kindOf(first)) === 2 && first.at.length === 2 ? first.at[grip ? 0 : 1] : undefined);
      this.pencil.now = moved(this.pencil.first, this.pencil.grip, this.pencil.from, at, (v) => Number(this.exact(v)));
      this.lay('back');
      return;
    }
    if (h.what === 'draw') {
      // A quick hand goes far between two frames. The browser knows where it was in between.
      if (this.making && this.brushes)
        for (const one of e.getCoalescedEvents?.() ?? []) this.making = this.grown(this.making, this.aimed(one, this.spot(one)));
      if (this.making) this.making = this.grown(this.making, this.aimed(e, p, this.before));
      return;
    }
    const passed = Math.max(1, e.timeStamp - h.at),
      sx = p.x - h.x,
      sy = p.y - h.y;
    h.at = e.timeStamp;
    h.x = p.x;
    h.y = p.y;
    const now = this.manual ?? this.range;
    if (h.what === 'scale') {
      if (now) this.manual = pulled(this.setup.scale, now, Math.exp(sy * 0.006));
      this.redraw();
    } else if (h.what === 'time') {
      this.barTo = this.bar = Math.max(THIN, Math.min(WIDE, this.bar * Math.exp(sx * 0.005)));
      if (this.follow) this.right = this.homeRight(this.bar);
      this.bounds();
      this.redraw();
    } else {
      h.speed = h.speed * 0.6 + (sx / passed) * 0.4;
      this.slide(sx);
      if (h.free && now) this.manual = pushed(this.setup.scale, now, sy / (this.bottom - this.top));
    }
  }
  private up(e: PointerEvent): void {
    const h = this.hold,
      p = this.spot(e);
    this.touches.delete(e.pointerId);
    if (!h) return;
    if (h.what === 'pinch') {
      if (!this.touches.size) this.hold = null;
      return;
    }
    this.hold = null;
    this.host.style.cursor = '';
    if (h.what === 'mark') this.dropped(p);
    else if (h.what === 'pencil') {
      const k = this.pencil;
      this.pencil = null;
      if (k?.new) {
        if (h.moved) this.keep((all) => [...all, k.now], k.now.id);
      } else if (k && h.moved) this.keep((all) => all.map((d) => (d.id === k.now.id ? { ...d, at: k.now.at } : d)));
      else if (k && toolFor(k.first).asks) this.ears.write(k.first);
    } else if (h.what === 'draw') {
      // Pulled in one go, or set point by point: both work. A line by hand ends where the hand lets go.
      if (this.brushes && !h.moved) this.making = null;
      if (this.wordless) this.ears.write(this.wordless);
      this.wordless = null;
      if (this.tool && h.moved && this.making && this.making.at.length >= 2) this.finish(this.aimed(e, p, this.before));
    } else if (h.what === 'pan') {
      if (h.moved) {
        if (Math.abs(h.speed) > 0.12 && e.timeStamp - h.at < 60 && !this.ears.still) this.throwing = Math.max(-4, Math.min(4, h.speed));
        if (this.right >= this.homeRight(this.bar) - 1.5 && this.right <= this.homeRight(this.bar) + 1.5 && !this.throwing)
          this.follow = true;
      } else if (this.choosing && p.x < this.X) {
        this.choosing(this.closedAt(p.x));
      } else if (!this.ears.picks || this.ears.picks()) this.takes(p.y, this.away.read());
    } else if (h.what === 'scale' && !h.moved && !this.choosing && this.ears.picks) this.takes(p.y, this.manual !== null);
    if (e.pointerType === 'touch') this.leave();
    this.redraw();
  }
  /** A pressed price goes to the ticket. Where a double click brings the view back, wait for it, so that it doesn't also change the ticket. */
  private takes(y: number, waits: boolean): void {
    if (y < this.bottom + 8 && !this.ghost) this.money.pressed(this.priceAt(y), waits);
  }
  private twice(e: MouseEvent): void {
    this.money.forget();
    const p = this.spot(e);
    // The second press ended a drawing: it asks for nothing more.
    if (this.markAt(p.x, p.y) || this.tool || this.choosing || performance.now() - this.drawnAt < 600) return;
    if (p.x > this.X) this.manual = null;
    else if (p.y > this.foot) {
      this.barTo = this.firstBar;
      this.follow = true;
      this.anchor = null;
    } else if (this.away.read()) this.home();
    this.redraw();
  }
  cancel = (): boolean => {
    const busy = !!(this.drag?.moved || this.pencil || this.making || this.tool || this.choosing);
    this.choosing?.(null);
    this.wordless = null;
    this.money.cancel();
    this.pencil = null;
    if (this.making || this.tool) this.ears.tool(null);
    this.making = null;
    this.hold = null;
    this.touches.clear();
    this.card.set(null);
    this.host.style.cursor = '';
    this.redraw();
    return busy;
  };
  protected dropped(p: { x: number; y: number }): void {
    this.card.set(null);
    this.lay('live');
    this.money.drop((m) => {
      const l = this.labels.find((x) => x.key === m.key);
      return !!l && p.x >= l.left && p.x < l.left + 18;
    });
  }
  /** The review stands open. */
  asking(): void {
    this.money.asking();
  }
  /** It was answered, or closed without an answer. */
  answered(yes: boolean): void {
    this.money.answered(yes);
  }
  /** A press on a mark opens what it belongs to. */
  press(m: Mark): void {
    this.money.press(m);
  }
  /** For the keyboard: the marks that can be moved, and moving one by the market's own step. */
  standing(): readonly Mark[] {
    return this.marks;
  }
  nudge(key: string, by: number): void {
    const to = this.money.nudge(
      this.marks.find((x) => x.key === key),
      by,
    );
    if (to === null) return;
    this.pointer ??= { x: this.X - 1, y: this.yAt(Number(to)) };
    this.redraw();
  }
  /** The keyboard stands on this mark. */
  look(key: string | null): void {
    this.hover = this.labels.find((l) => l.key === key) ?? null;
    this.lay('live');
  }
  /** Enter on a mark. */
  enter(mark: Mark): void {
    if (this.money.enter(mark)) this.leave();
  }
  private point(p: { x: number; y: number }): void {
    const d = !this.hover && !this.tool ? this.drawingAt(p.x, p.y) : null;
    this.host.style.cursor = this.tool
      ? 'crosshair'
      : this.hover
        ? this.hover.drag
          ? 'ns-resize'
          : 'pointer'
        : d
          ? d.grip === 'body'
            ? movesBy(d.d, d.grip)
              ? 'move'
              : 'pointer'
            : 'grab'
          : p.x > this.X
            ? 'ns-resize'
            : p.y > this.foot
              ? 'ew-resize'
              : 'crosshair';
  }

  /** Give the keyboard back to this chart when a drawing control goes away. */
  focus(): void {
    this.sheets[2]?.focus({ preventScroll: true });
  }

  /** Walks the candles and the prices by keyboard. True when the key was ours. */
  key(e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): boolean {
    const command = e.metaKey || e.ctrlKey;
    if (command && e.key.toLowerCase() === 'z') {
      this.catchUp();
      const next = stepFrom(this.drawings, e.shiftKey ? 'ahead' : 'back');
      if (next) this.ears.drawn(next);
      return !!next; // nothing drawn: the key belongs to the desk
    }
    if (command && e.key.toLowerCase() === 'c' && this.picked.read()) {
      copied = this.picked.read();
      return true;
    }
    if (command && e.key.toLowerCase() === 'v' && copied) {
      // Only its name is remembered, so another market or another person has nothing to paste.
      const again = this.copy(copied);
      if (again) copied = again;
      return !!again;
    }
    const n = this.shown.length;
    // A chart still without candles is left like any other.
    if (command || (!n && e.key !== 'Escape')) return false;
    const many = e.shiftKey ? 10 : 1,
      now = this.reading.read(),
      at = this.keys || now.chosen ? now.place : n - 1;
    const go = (i: number, y?: number) => {
      const place = Math.max(0, Math.min(n - 1, i)),
        b = this.shown[place];
      if (this.xOf(place) < PAD + this.bar) this.slide(PAD + this.bar * 4 - this.xOf(place));
      if (this.xOf(place) > this.X - this.bar / 2) this.slide(this.X - this.bar * 4 - this.xOf(place));
      this.pointer = { x: this.xOf(place), y: y ?? this.yAt(b && !isHole(b) ? b.c : (this.range?.lo ?? 1)) };
      this.keys = true;
      this.lay('over');
    };
    switch (e.key) {
      case 'ArrowLeft':
        go(this.keys ? at - many : n - 1);
        return true;
      case 'ArrowRight':
        go(at + many);
        return true;
      case 'ArrowUp':
      case 'ArrowDown': {
        const y = this.pointer?.y ?? this.yAt(this.price),
          p = Number(this.priceAt(y)),
          step = Number(this.market.priceStep(this.exact(p)));
        const by = Math.max(step, Number(this.group(this.ruler.value(0) - this.ruler.value(3)))) * many * (e.key === 'ArrowUp' ? 1 : -1);
        go(at, this.yAt(p + by));
        return true;
      }
      case 'Home':
        go(0);
        return true;
      case 'End':
        this.home();
        go(n - 1);
        return true;
      case '+':
      case '=':
        this.zoom(1.25);
        return true;
      case '-':
        this.zoom(0.8);
        return true;
      case 'Enter':
        if (this.endsLine()) return true;
        // The price the arrows went to. Where a resting mouse happens to point is nobody's choice.
        if (this.ears.picks && !this.keys) return false;
        if (this.pointer) this.money.name(this.priceAt(this.pointer.y));
        return !!this.pointer;
      case 'Escape':
        if (this.cancel()) return true;
        if (this.ears.picks && !this.picked.read() && !this.keys) this.sheets[2]?.blur();
        if (this.picked.read()) this.picked.set(null);
        this.leave();
        return true;
      case 'Delete':
      case 'Backspace':
        return this.drop();
      default:
        return false;
    }
  }

  // ---------------------------------------------------------------- drawing

  protected grown(d: Drawing, to: Spot): Drawing {
    return { ...d, at: [...(toolFor(d).hand ? d.at : d.at.slice(0, -1)), to] };
  }
  /** A text that stands and waits for its words: the press that set it takes the keyboard to the chart, so they are asked for when it ends. */
  private wordless: Drawing | null = null;
  protected dot(p: { x: number; y: number }, at = this.hit(p.x, p.y), pressed = false): void {
    const shape = this.tool as Shape;
    if (this.making) {
      if (this.again(at)) this.endsLine();
      else if (this.making.at.length >= spotsOf(shape)) this.finish(at, pressed);
      else this.making = { ...this.grown(this.making, at), at: [...this.grown(this.making, at).at, at] };
      return;
    }
    const id = newId(),
      { plan, spots } = toolOf(shape) as Tool;
    if (plan) {
      const r = this.range as Range;
      this.keep(
        (all) => [
          ...all,
          {
            id,
            shape: shape as First,
            at: planned(plan, at, (r.hi - r.lo) * 0.09, lasts(this.setup.iv) * Math.max(6, 110 / this.bar), (v) => Number(this.exact(v))),
          },
        ],
        id,
      );
      this.drawnOne();
    } else if (spots === 1) {
      const d = begun(id, shape, [at]);
      this.keep((all) => [...all, d], id);
      this.drawnOne();
      this.asked(d, pressed);
    } else this.making = begun(id, shape, [at, at]);
  }
  private asked(d: Drawing, pressed: boolean): void {
    if (!toolFor(d).asks) return;
    if (pressed) this.wordless = d;
    else this.ears.write(d);
  }
  /** One that goes on was pressed where its last point stands. */
  private again(at: Spot): boolean {
    const d = this.making,
      was = d && toolFor(d).more ? d.at.at(-2) : undefined;
    return !!was && Math.hypot(this.xAt(was.t) - this.xAt(at.t), this.yAt(was.p) - this.yAt(at.p)) < this.knob + 4;
  }
  /** One that goes on is done, with the points that were set and not the one in the hand. */
  private endsLine(): boolean {
    const d = this.making;
    if (!d || !toolFor(d).more) return false;
    this.making = null;
    if (d.at.length > 2) this.keep((all) => [...all, { ...d, at: d.at.slice(0, -1) }], d.id);
    this.drawnOne();
    return true;
  }
  protected finish(at: Spot, pressed = false): void {
    const d = this.making && this.grown(this.making, at);
    if (!d) return;
    const { hand, on, more } = toolFor(d);
    // A press that shook isn't a second point.
    if (this.again(at)) return;
    if (more || d.at.length < spotsOf(kindOf(d))) {
      this.making = { ...d, at: [...d.at, at] };
      return;
    }
    this.making = null;
    if (hand) {
      const its = stroked(
        d.at,
        d.at.map(({ t, p }) => [this.xAt(t), this.yAt(p)]),
      );
      // It went nowhere: the brush stays in the hand.
      if (!its) return;
      this.keep((all) => [...all, { ...d, ...its }], d.id);
      return this.drawnOne();
    }
    // Between two candles that are the same nothing was traded.
    if (!on || d.at[0]?.t !== d.at[1]?.t) this.keep((all) => [...all, d], d.id);
    this.drawnOne();
    this.asked(d, pressed);
  }
  /** Every change is made to what stands by now, never to what this page read first: another tab may have drawn since. */
  private catchUp(): void {
    const now = this.ears.latest?.();
    if (now && now !== this.drawings) this.draw(now);
  }
  protected keep(change: (all: Drawings) => Drawings, picked?: string): void {
    this.catchUp();
    const next = change(this.drawings);
    // Nothing changed: no step that Undo would have to go back over.
    if (sameKnown({ is: 'known', value: next, at: 0 }, { is: 'known', value: this.drawings, at: 0 })) return this.draw(this.drawings);
    did(this.drawings, next);
    if (picked) this.picked.set(picked);
    this.draw(next);
    this.ears.drawn(next);
  }
  alter(id: string, what: Partial<Drawing>): void {
    this.keep((all) => all.map((d) => (d.id === id ? { ...d, ...what } : d)));
  }
  drop(id = this.picked.read()): boolean {
    if (!id) return false;
    this.picked.set(null);
    this.keep((all) => all.filter((d) => d.id !== id));
    return true;
  }
  dropAll(): void {
    const seen = new Set(this.drawings.map((d) => d.id));
    if (!seen.size) return;
    this.picked.set(null);
    this.keep((all) => all.filter((d) => !seen.has(d.id)));
  }
  /** Picked from beside the chart, or let go. */
  choose(id: string | null): void {
    this.picked.set(id);
    this.lay('back');
  }
  /** The candle under this place of the window. Nothing where there is none, or where it may not be seen yet. */
  under(x: number): Spot | null {
    const here = x - boxOf(this.host).left,
      at = this.candleAt(here);
    return Math.abs(this.xAt(at.t) - here) <= Math.max(this.bar, 6) ? at : null;
  }
  /** A VWAP from this candle on. */
  since(at: Spot): void {
    const id = newId();
    this.keep((all) => [...all, begun(id, 'vwap', [at])], id);
  }
  /** A level at an exact price. */
  level(price: Dec): void {
    const id = newId();
    this.keep((all) => [...all, { id, shape: 'level', at: [{ t: this.feed.list.at(-1)?.t ?? Date.now(), p: toPixel(price) }] }], id);
  }
  /** The prices on the screen, from the lowest to the highest. */
  shows(): [number, number] {
    return [this.range?.lo ?? 0, this.range?.hi ?? 1];
  }
  /** Its name, or null: it isn’t on this market, or it is a VWAP, whose copy would lie exactly on it. */
  copy(id: string): string | null {
    const d = this.drawings.find((x) => x.id === id),
      r = this.range;
    if (!d || !r || isAnchor(d)) return null;
    const again = {
      ...d,
      hidden: false,
      id: newId(),
      at: moved(d, 'body', { t: 0, p: 0 }, { t: 0, p: (r.hi - r.lo) * 0.05 }, (p) => Number(this.exact(p))).at,
    };
    this.keep((all) => [...all, again], again.id);
    return again.id;
  }
  /** Every one that stands here, in one step that Undo takes back. */
  alterAll(what: 'hidden' | 'locked', is: boolean): void {
    this.keep((all) => all.map((d) => (!!d[what] === is ? d : { ...d, [what]: is })));
  }
  /** Picks one and brings it into the picture. The candles stay as large as they are. */
  find(id: string): void {
    if (this.drawings.find((x) => x.id === id)?.hidden) this.alter(id, { hidden: false });
    const d = this.drawings.find((x) => x.id === id),
      r = this.range;
    if (!d || !r) return;
    this.picked.set(id);
    const kind = kindOf(d),
      xs = onPaper(d, this.paper()).map(([x]) => x),
      ps = d.at.map((a) => a.p),
      [lo, hi] = [Math.min(...ps), Math.max(...ps)];
    if (kind !== 'level' && !xs.some((x) => x > 0 && x < this.X)) this.slide(this.X / 2 - (Math.min(...xs) + Math.max(...xs)) / 2);
    if (kind !== 'vertical' && (hi < r.lo || lo > r.hi))
      this.manual = aired(this.setup.scale, { lo: Math.min(r.lo, lo), hi: Math.max(r.hi, hi) }, 0.05);
    this.redraw();
  }
  /** When the last one was drawn. */
  private drawnAt = Number.NEGATIVE_INFINITY;
  /** A line is drawn. The tool goes, unless somebody wants it for the next one. Words are written first. */
  private drawnOne(): void {
    this.drawnAt = performance.now();
    if (toolOf(this.tool)?.asks || !this.ears.stays?.()) this.ears.tool(null);
  }
  /** The price under the pointer. Null: it stands on no price of this chart. */
  priceUnder(): Dec | null {
    const p = this.pointer;
    return p && p.x < this.X && p.y < this.bottom + 8 ? this.priceAt(p.y) : null;
  }
  /** What is drawn here, as this chart's own steps (`doing.ts`). `said` gives them their words. */
  lines(said: (was: Drawings, is: Drawings, way: Way) => string): Steps {
    return {
      next: (way) => {
        this.catchUp();
        return nextOf(this.drawings, way);
      },
      fresh: () => freshOf(this.drawings),
      go: (way) => {
        const was = this.drawings,
          next = stepFrom(was, way);
        if (next) this.ears.drawn(next);
        return next && next !== was ? said(was, next, way) : null;
      },
    };
  }
  undo = (): void => void this.key({ key: 'z', metaKey: true, ctrlKey: false, shiftKey: false });
  redo = (): void => void this.key({ key: 'z', metaKey: true, ctrlKey: false, shiftKey: true });
  /** The candles that are on the screen now, for a chart that is read and not seen. */
  spoken(): string {
    const { candle: b } = this.reading.read();
    if (!b || isHole(b)) return b ? 'No trades here' : '';
    return `${fullTime(b.t, lasts(this.setup.iv) >= DAY, this.plug.replayAt ?? Date.now())}: open ${this.words(b.o)}, high ${this.words(b.h)}, low ${this.words(b.l)}, close ${this.words(b.c)}`;
  }
  get plotWidth(): number {
    return this.X;
  }
  get wide(): number {
    return this.w;
  }
  /** The last price, as drawn. */
  get now(): number {
    return this.price;
  }
  get candles(): readonly Candle[] {
    return this.feed.list;
  }
  get interval(): Interval {
    return this.setup.iv;
  }
  /** Asks for the page of candles before the oldest one, also when the last answer was none. */
  further(): void {
    void this.feed.older(true);
  }
}
interface Hold {
  what: 'pan' | 'scale' | 'time' | 'mark' | 'pencil' | 'draw' | 'pinch';
  x: number;
  y: number;
  moved: boolean;
  /** The price moves along with the hand. */
  free: boolean;
  apart: number;
  bar: number;
  place: number;
  speed: number;
  at: number;
}

/**
 * The one place that says which candles may be seen while somebody practises on the past.
 *
 * `at` is the moment the desk stands at. Every candle of every market goes through `candles`, and nothing that closed after `at` leaves this file:
 * not as a candle, not in the height of a candle that is still open then. What is read ahead stays in `rows`. So whoever works something out from
 * `plug.candles` (an indicator, a profile, a price from a picked candle) needs to do nothing at all to be right here.
 */
import { add, cmp, toPixel } from '../../../base/dec.ts';
import type { Candle, Dec, Known, Live, MarketId, Step, Time } from '../../../plug.ts';
import type { PastCandle, PastPart } from '../../../plug/past.ts';
import { closes, opens } from '../chart/steps.ts';

/** So many candles ahead of the moment are read before they are needed. */
const AHEAD = 240;
/** What the exchange hands over at once, `live/market.ts#OLDER_PAGE`. */
const PAGE = 720;
/** So many pages are read at most so that a wide candle has its beginning: three days of hours in a week, a day of minutes in a day. */
const PAGES_BACK = 3;
/** So many questions stand before the exchange at once. The chart they pressed waits for nobody, and its other intervals go next. */
const SIDE_BY_SIDE = 2;
/** A page nobody asked for lately takes the exchange a moment. So the first times are soon, then every two and a half seconds. */
const AGAIN_MS = [400, 800, 1_500, 2_500] as const;
const STILL = 'Loading';
const NONE: readonly Candle[] = [];

interface Row extends PastCandle {
  readonly end: Time;
}
class Strip {
  rows: readonly Row[] = [];
  /** Everything that opened before it has been read. */
  until: Time;
  /** Nothing older is there. */
  begins = false;
  /** The newest closed candle has been read: what comes next hasn't happened yet. */
  ended = false;
  why = '';
  /** So often in a row the exchange had no answer. */
  late = 0;
  /** The moment goes on to here as soon as it is read. */
  wanted: Time = 0;
  busy: Promise<void> | null = null;
  constructor(from: Time) {
    this.until = from;
  }
}
const drawn = (c: PastCandle): Candle => ({
  t: c.t,
  o: toPixel(c.o),
  h: toPixel(c.h),
  l: toPixel(c.l),
  c: toPixel(c.c),
  v: toPixel(c.v),
});
/** The first place whose candle closed after a moment. */
function firstAfter(rows: readonly Row[], at: Time): number {
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((rows[mid] as Row).end <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface Seen extends Live<readonly Candle[]> {
  older(): Promise<boolean>;
}

export class Tape {
  private readonly strips = new Map<string, Strip>();
  private readonly lives = new Map<string, Seen>();
  private readonly drawnOnce = new WeakMap<PastCandle, Candle>();
  private readonly ears = new Set<() => void>();
  private readonly source: PastPart;
  private readonly clock: () => Time;
  private readonly lead: MarketId;
  private moment: Time;
  private finest: Step;
  constructor(source: PastPart, lead: MarketId, step: Step, at: Time, clock: () => Time = Date.now) {
    this.lead = lead;
    this.source = source;
    this.finest = step;
    this.moment = at;
    this.clock = clock;
  }
  get at(): Time {
    return this.moment;
  }
  /** Prices move by these candles. Coarser ones grow out of them, and no finer moment is known. */
  get step(): Step {
    return this.finest;
  }
  watch = (hear: () => void): (() => void) => {
    this.ears.add(hear);
    return () => void this.ears.delete(hear);
  };
  private tell(): void {
    for (const hear of [...this.ears]) hear();
  }

  private strip(market: MarketId, step: Step): Strip {
    const key = `${market} ${step}`;
    let one = this.strips.get(key);
    if (!one) {
      one = new Strip(this.moment);
      this.strips.set(key, one);
      void this.fill(market, step, one);
    }
    return one;
  }
  /** Reads back to what a chart shows at first, and ahead of the moment so that playing never waits. */
  private async fill(market: MarketId, step: Step, one: Strip): Promise<void> {
    one.busy ??= this.read(market, step, one).finally(() => (one.busy = null));
    return one.busy;
  }
  private async read(market: MarketId, step: Step, one: Strip): Promise<void> {
    if (!one.rows.length && !one.begins) {
      // One answer holds what came before, and enough of what follows to play on at once.
      const to = Math.min(one.until + AHEAD * closes(0, step), this.end(step));
      if ((await this.take(market, step, one, to, false)) && one.rows.length) this.readTo(step, one, to);
    }
    while (!one.why && !one.ended && this.behind(step, one)) {
      const from = one.until,
        to = Math.min(from + PAGE * closes(0, step), this.end(step));
      if (!(await this.take(market, step, one, to, true))) break;
    }
  }
  /** When the candle that is open now closes. A question up to there is the same for everybody, so the exchange has it at hand. */
  private end(step: Step): Time {
    return closes(opens(this.clock(), step), step);
  }
  /** Up to where the closed candles are here. What runs now is asked for again once it has closed. */
  private readTo(step: Step, one: Strip, to: Time): void {
    const now = opens(this.clock(), step);
    one.ended = to >= now;
    one.until = Math.min(to, now);
  }
  private behind(step: Step, one: Strip): boolean {
    return one.until < Math.max(one.wanted, this.moment + (AHEAD / 2) * closes(0, step));
  }
  private asking = 0;
  private readonly waiting: (() => void)[] = [];
  private async turn<T>(market: MarketId, step: Step, ask: () => Promise<T>): Promise<T> {
    const mine = market === this.lead;
    if (!(mine && step === this.finest) && this.asking >= SIDE_BY_SIDE)
      await new Promise<void>((go) => (mine ? this.waiting.unshift(go) : this.waiting.push(go)));
    this.asking++;
    try {
      return await ask();
    } finally {
      this.asking--;
      if (this.asking < SIDE_BY_SIDE) this.waiting.shift()?.();
    }
  }
  /** One page that ends at `before`. */
  private async take(market: MarketId, step: Step, one: Strip, before: Time, on: boolean): Promise<boolean> {
    const page = await this.turn(market, step, () => this.source.page(market, step, before).catch(() => null));
    if (!page) {
      // Said only once it takes long: until then it is still loading.
      const wait = AGAIN_MS[Math.min(one.late++, AGAIN_MS.length - 1)];
      one.why = one.late > 2 ? 'The candles are late. We keep asking.' : STILL;
      setTimeout(() => {
        one.why = '';
        void this.fill(market, step, one);
      }, wait);
      this.tell();
      return false;
    }
    one.why = '';
    one.late = 0;
    const now = this.clock(),
      all = page.map((c): Row => ({ ...c, end: closes(c.t, step) })).filter((c) => c.end <= now),
      first = one.rows[0]?.t ?? Number.POSITIVE_INFINITY,
      last = one.rows.at(-1)?.t ?? Number.NEGATIVE_INFINITY;
    if (on) {
      one.rows = [...one.rows, ...all.filter((c) => c.t > last)];
      this.readTo(step, one, before);
    } else {
      const older = all.filter((c) => c.t < first);
      if (!older.length) one.begins = true;
      one.rows = [...older, ...one.rows];
    }
    this.tell();
    return true;
  }

  /** The candles of a market as they stood at the moment: every closed one, and the open one as far as it had come. */
  candles(market: MarketId, step: Step): Seen {
    const key = `${market} ${step}`,
      had = this.lives.get(key);
    if (had) return had;
    const one = this.strip(market, step),
      fine = (): Strip | null => (closes(0, step) > closes(0, this.finest) ? this.strip(market, this.finest) : null);
    fine();
    let was: { rows: readonly Row[]; n: number; open: PastCandle | null; why: string; begins: boolean } | null = null,
      said: Known<readonly Candle[]> = { is: 'loading' },
      list: readonly Candle[] = NONE;
    const read = (): Known<readonly Candle[]> => {
      const n = firstAfter(one.rows, this.moment),
        finer = fine(),
        // Alone it would look like a market that began just now.
        open = finer && (one.rows.length || one.begins) ? this.open(step, one, finer) : null;
      if (
        was &&
        was.rows === one.rows &&
        was.n === n &&
        was.open?.t === open?.t &&
        was.open?.v === open?.v &&
        was.open?.c === open?.c &&
        was.why === one.why &&
        was.begins === one.begins
      )
        return said;
      const closed = was?.rows === one.rows && !was.open && n >= was.n ? list : null,
        rows = closed ? [...closed, ...one.rows.slice(was!.n, n).map(this.draw)] : one.rows.slice(0, n).map(this.draw);
      was = { rows: one.rows, n, open, why: one.why, begins: one.begins };
      list = open ? [...rows, drawn(open)] : rows;
      said = list.length
        ? { is: 'known', value: list, at: Date.now() }
        : one.begins
          ? { is: 'unknown', why: 'The exchange keeps no candles this fine that far back.' }
          : one.why && one.why !== STILL
            ? { is: 'unknown', why: one.why }
            : { is: 'loading' };
      return said;
    };
    const live: Seen = {
      read,
      watch: this.watch,
      older: async () => {
        await one.busy;
        const first = one.rows[0];
        if (!first || one.begins) return false;
        const n = one.rows.length;
        await this.take(market, step, one, first.t, false);
        return one.rows.length > n;
      },
    };
    this.lives.set(key, live);
    return live;
  }
  private readonly draw = (c: PastCandle): Candle => {
    let it = this.drawnOnce.get(c);
    if (!it) this.drawnOnce.set(c, (it = drawn(c)));
    return it;
  };
  /** The wide candle that is open at the moment, out of the finer ones that closed in it. Null: none is, or its beginning isn't known. */
  private open(step: Step, one: Strip, finer: Strip): PastCandle | null {
    const t = opens(this.moment, step);
    if (t === this.moment) return null;
    const rows = finer.rows,
      to = firstAfter(rows, this.moment),
      first = rows[0];
    if (!first) return null;
    if (first.t > t && !finer.begins && !finer.busy && (this.moment - t) / closes(0, this.finest) <= PAGE * PAGES_BACK)
      finer.busy = this.back(finer, t).finally(() => (finer.busy = null));
    if (first.t > t) return null;
    let from = to;
    while (from > 0 && (rows[from - 1] as Row).t >= t) from--;
    const begin = rows[from];
    if (from === to || !begin) return null;
    let { h, l, v } = begin;
    for (let i = from + 1; i < to; i++) {
      const c = rows[i] as Row;
      if (cmp(c.h, h) > 0) h = c.h;
      if (cmp(c.l, l) < 0) l = c.l;
      v = add(v, c.v);
    }
    return { t, o: begin.o, h, l, c: (rows[to - 1] as Row).c, v };
  }
  private async back(finer: Strip, t: Time): Promise<void> {
    const market = [...this.strips].find(([, one]) => one === finer)?.[0].split(' ')[0];
    if (!market) return;
    for (let i = 0; i < PAGES_BACK && !finer.begins && !finer.why && (finer.rows[0]?.t ?? 0) > t; i++)
      await this.take(market, this.finest, finer, (finer.rows[0] as Row).t, false);
  }

  /** The last price at the moment. Null: not read yet. */
  price(market: MarketId): Dec | null {
    const { rows, until } = this.strip(market, this.finest);
    // One that isn't read this far would say an old price for the one of this moment.
    if (until < this.moment) return null;
    return rows[firstAfter(rows, this.moment) - 1]?.c ?? null;
  }
  /** What the last day did until the moment, in the market's own prices. A part that isn't read is null. */
  day(market: MarketId): {
    readonly from: Dec | null;
    readonly high: Dec | null;
    readonly low: Dec | null;
    readonly volume: number | null;
  } {
    const rows = this.strip(market, this.finest).rows,
      to = firstAfter(rows, this.moment),
      since = this.moment - 86_400_000;
    let from = to;
    while (from > 0 && (rows[from - 1] as Row).end > since) from--;
    const before = rows[from - 1];
    if (!before || from === to) return { from: null, high: null, low: null, volume: null };
    let high = rows[from] as Row,
      low = high,
      volume = this.draw(high).v * this.draw(high).c;
    for (let i = from + 1; i < to; i++) {
      const c = rows[i] as Row;
      volume += this.draw(c).v * this.draw(c).c;
      if (this.draw(c).h > this.draw(high).h) high = c;
      if (this.draw(c).l < this.draw(low).l) low = c;
    }
    return { from: before.c, high: high.h, low: low.l, volume };
  }
  /** Every price of it is here at the moment. */
  ready(market: MarketId): boolean {
    return this.price(market) !== null;
  }
  /** No candle has closed since: the moment has come up to now. */
  get over(): boolean {
    return closes(this.moment, this.finest) > this.clock();
  }
  /**
   * Goes on to a later moment, candle by candle. Each one is handed to `meets` after it can be seen: that is when a practice order may fill. False: the
   * next one isn't here yet, and nothing moved. `held`: where something is open or waits. They must be read as far, or a stop there would be passed over.
   */
  on(to: Time, meets: (market: MarketId, candle: PastCandle) => void, held: readonly MarketId[] = []): boolean {
    const until = Math.min(to, opens(this.clock(), this.finest));
    if (until <= this.moment) return false;
    let here = true;
    for (const market of new Set([this.lead, ...held])) {
      const one = this.strip(market, this.finest);
      if (one.until >= until) continue;
      here = false;
      one.ended = false;
      one.wanted = until;
      void this.fill(market, this.finest, one);
    }
    if (!here) return false;
    const mine = [...this.strips].filter(([key]) => key.endsWith(' ' + this.finest));
    const from = this.moment;
    this.moment = until;
    // In the order of time over all markets: where one of them is liquidated hangs on what the others were worth just then.
    const met = mine.flatMap(([key, { rows }]) => {
      const market = key.slice(0, key.lastIndexOf(' '));
      return rows.slice(firstAfter(rows, from), firstAfter(rows, until)).map((row) => ({ market, row }));
    });
    for (const { market, row } of met.sort((a, b) => a.row.end - b.row.end)) meets(market, row);
    for (const [key, one] of this.strips) {
      const step = key.slice(key.lastIndexOf(' ') + 1) as Step;
      if (one.ended && closes(one.until, step) <= this.moment) one.ended = false;
      if (!one.ended && this.behind(step, one)) void this.fill(key.slice(0, key.lastIndexOf(' ')), step, one);
    }
    this.tell();
    return true;
  }
  /** Prices may move by finer candles from here on; a coarser wish needs no change. False: the exchange keeps none that fine from that time. */
  async by(step: Step): Promise<boolean> {
    if (closes(0, step) >= closes(0, this.finest)) return true;
    const one = this.strip(this.lead, step);
    await one.busy;
    if (one.rows[firstAfter(one.rows, this.moment) - 1]?.end !== this.moment) return false;
    this.finest = step;
    this.tell();
    return true;
  }
}

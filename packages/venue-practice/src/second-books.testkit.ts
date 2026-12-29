/**
 * A second set of books for one practice account, kept by hand from the orders, the prices and the published rates alone. It says what the
 * exchange has to come to, so it takes nothing from it: no figure, no answer and none of its arithmetic. Everything here is a whole number of
 * millionths (of a dollar, of a price, of a coin), and what an account is worth is counted the plain way: what it began with, less what it
 * bought for, plus what it sold for, less fees, with funding, deposits and withdrawals, and what is still open at the mark price.
 */
export const ONE = 1_000_000n;

export type Side = 'buy' | 'sell';
export interface Step {
  readonly px: bigint;
  readonly size: bigint;
}
export interface Shown {
  readonly bids: readonly Step[];
  readonly asks: readonly Step[];
}

export interface HandOrder {
  readonly key: string;
  readonly symbol: string;
  readonly side: Side;
  readonly px: bigint;
  /** A stop or a target waits for its price. */
  readonly waits: { readonly role: 'stop_loss' | 'take_profit'; at: bigint } | null;
  readonly closesOnly: boolean;
  readonly builder: boolean;
  readonly seq: number;
  left: bigint;
  filled: bigint;
  entry: { readonly key: string; open: boolean } | null;
}
export type Asks = Pick<HandOrder, 'key' | 'symbol' | 'side' | 'px' | 'closesOnly' | 'builder'> & {
  readonly size: bigint;
  readonly how: 'now' | 'rest' | 'rest only';
};

export type Answer = 'done' | 'venue_rejected' | 'order_below_venue_min' | 'insufficient_balance' | 'already_submitted';

export interface HandFill {
  readonly key: string;
  readonly symbol: string;
  readonly side: Side;
  readonly px: bigint;
  readonly size: bigint;
  readonly role: 'maker' | 'taker';
  readonly fee: bigint;
  readonly builderFee: bigint;
  readonly before: bigint;
  /** What the part it closed made at its exact cost, and by the entry price that is shown. Null: it closed nothing. */
  readonly made: bigint | null;
  readonly told: bigint | null;
}
/** What an open position was traded for, and on isolated margin its own money, finer than a millionth because a fee is shared out in it. */
interface Stake {
  cost: bigint;
  margin: bigint;
  /** A part was closed while an hour was owed: what of that hour stays with the rest is worked out in `owed.test.ts` and not here. */
  shared: boolean;
}
interface OwedHour {
  readonly symbol: string;
  readonly hour: number;
  readonly size: bigint;
  /** Null: nobody was there as it struck. Until it is paid the price and the rate of now stand for it. */
  readonly seen: Terms | null;
  readonly stake: Stake | undefined;
}
export interface Terms {
  readonly oracle: bigint;
  readonly expected: bigint;
}
export interface HandHour {
  readonly symbol: string;
  readonly hour: number;
  readonly amount: bigint;
}

/** A rate of an hour or of a fee in ten-billionths, which is as fine as the exchange publishes one. */
export const RATE = 10_000_000_000n;
function there<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`the second books have no ${what}`);
  return value;
}
const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const size = (a: bigint): bigint => (a < 0n ? -a : a);
const upTo = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/** Hyperliquid's fees page, read 22 Dec 2026: dollars traded in 14 days, then what a taker and a maker pay, in hundredths of a basis point. */
const TIERS = [
  [0n, 450n, 150n],
  [5_000_000n, 400n, 120n],
  [25_000_000n, 350n, 80n],
] as const;
/** In the tests' one market of another list: a fifth of the fee, and a tenth of the volume. */
const OTHER_LIST = 'xyz:';
/** What the tests' builder asks: two basis points. */
const BUILDER = 200n;
const SMALLEST = 10n * ONE;
/** So many parts of a millionth a position's own margin is kept in. */
export const FINE = 1_000_000_000_000n;

export class SecondBooks {
  readonly held = new Map<string, bigint>();
  readonly orders = new Map<string, HandOrder>();
  readonly ended = new Map<string, { readonly status: 'filled' | 'canceled' | 'rejected'; readonly filled: bigint }>();
  readonly fills: HandFill[] = [];
  readonly hours: HandHour[] = [];
  readonly stakes = new Map<string, Stake>();
  owed: OwedHour[] = [];
  covered = 0n;
  stopsFired = 0;
  targetsFired = 0;
  private readonly books = new Map<string, { shown: Shown; readonly had: Map<string, bigint> }>();
  private readonly marks = new Map<string, bigint>();
  private readonly live = new Map<string, Terms>();
  private traded = 0n;
  private seq = 0;

  /** Dollars, with every open position still counted at nothing. */
  private dollars: bigint;
  /** By how much its margin is smaller than what it trades. */
  readonly x: bigint;
  /** Its trades share the whole account as their margin. Otherwise each has its own. */
  readonly cross: boolean;
  /** The step of each market's prices. */
  private readonly ticks: ReadonlyMap<string, bigint>;

  constructor(own: { readonly start: bigint; readonly x: bigint; readonly cross: boolean; readonly ticks: ReadonlyMap<string, bigint> }) {
    this.dollars = own.start;
    this.x = own.x;
    this.cross = own.cross;
    this.ticks = own.ticks;
  }

  size(symbol: string): bigint {
    return this.held.get(symbol) ?? 0n;
  }

  get flat(): boolean {
    return this.held.size === 0;
  }

  /** What the account is worth, with every hour it owes counted as the exchange expected it. */
  worth(): bigint {
    return this.bare() + this.owed.reduce((sum, one) => sum + this.expects(one), 0n);
  }

  /** What may be taken out, or null when that rests on a margin these books don't keep: nothing that an owed hour may only bring, and behind open trades their margin or a tenth of them stays. */
  leaves(): bigint | null {
    if (!this.flat && !this.cross) return null;
    const { x } = this;
    const closing = new Map([...this.held].map(([symbol, held]) => [symbol, size(held)]));
    let own = 0n;
    let tenth = 0n;
    for (const [symbol, held] of this.held) {
      const value = size(held) * this.markOf(symbol);
      own += upTo(value * ONE, x);
      tenth += upTo(value * ONE, 10n);
    }
    let kept = own > tenth ? own : tenth;
    for (const o of this.orders.values()) {
      if (o.waits || o.closesOnly) continue;
      const closes = this.closable(o.symbol, o.side) > 0n ? least(closing.get(o.symbol) ?? 0n, o.left) : 0n;
      if (closes > 0n) closing.set(o.symbol, (closing.get(o.symbol) ?? 0n) - closes);
      kept += upTo((o.left - closes) * o.px * ONE, x);
    }
    const costs = this.owed.reduce((sum, one) => sum + least(0n, this.expects(one)), 0n);
    const may = this.bare() + costs - upTo(kept, ONE * ONE);
    return may > 0n ? may : 0n;
  }

  /** What a position shows: its entry cut to the market's price step, its result so far, and its margin in fine parts (null: not kept here). */
  shows(symbol: string, tick: bigint): { readonly entry: bigint; readonly result: bigint; readonly margin: bigint | null } {
    const [held, { cost, margin, shared }] = [this.size(symbol), there(this.stakes.get(symbol), `stake in ${symbol}`)];
    const value = this.value(size(held), this.markOf(symbol));
    const own = this.owed.filter((one) => one.symbol === symbol && one.stake === this.stakes.get(symbol));
    return {
      entry: this.entry(symbol, tick),
      result: held > 0n ? value - cost : cost - value,
      margin: this.cross
        ? upTo(value * FINE, this.x)
        : shared
          ? null
          : margin + own.reduce((sum, one) => sum + this.expects(one), 0n) * FINE,
    };
  }

  /** What may be taken out of a position's own margin: never open profit, and a tenth of its value or what its size asks for stays. */
  removable(symbol: string): bigint | null {
    const stake = this.stakes.get(symbol);
    if (this.cross || !stake || stake.shared || this.owed.some((one) => one.symbol === symbol)) return null;
    const { result } = this.shows(symbol, 1n);
    const value = this.value(size(this.size(symbol)), this.markOf(symbol)) * FINE;
    const [asks, tenth] = [upTo(value, this.x), upTo(value, 10n)];
    const may = least(stake.margin, stake.margin + result * FINE - (asks > tenth ? asks : tenth));
    return may > 0n ? may / FINE : 0n;
  }

  /** Between the account and one position: what it is worth stays the same. */
  give(symbol: string, by: bigint): void {
    there(this.stakes.get(symbol), `stake in ${symbol}`).margin += by * FINE;
  }

  move(by: bigint): void {
    this.dollars += by;
  }

  /** An order that arrives, and what the exchange has to answer. */
  place({ size: asked, how, ...o }: Asks): Answer {
    const most = this.closable(o.symbol, o.side);
    if (o.closesOnly && most === 0n) return 'venue_rejected';
    const want = o.closesOnly ? least(asked, most) : asked;
    if (!(o.closesOnly && asked >= most) && this.small(o, asked)) return 'order_below_venue_min';
    const against = this.against(o.symbol, o.side);
    if (how === 'rest only' && against[0] && this.reaches(o.side, against[0].px, o.px)) return 'venue_rejected';
    const takes = how === 'rest only' ? [] : this.walk(o, want);
    if (how === 'now' && takes.length === 0) return 'venue_rejected';
    this.stepAside(o, want, takes);
    const own = this.keep({ ...o, waits: null, left: want, filled: 0n, entry: null, seq: ++this.seq });
    this.take(own, takes);
    if (how === 'now' && this.orders.has(own.key)) this.end(own, 'canceled');
    this.fit(o.symbol);
    return 'done';
  }

  /** A stop or a target. `entry`: it was signed together with that entry, and waits behind it until the whole entry has filled. */
  protect(o: Pick<HandOrder, 'key' | 'symbol' | 'side' | 'px' | 'builder'> & HandOrder['waits'] & { size: bigint; entry: string | null }) {
    const { role, at, size: left, entry, ...rest } = o;
    const open = entry !== null && this.orders.has(entry);
    this.keep({
      ...rest,
      closesOnly: true,
      waits: { role, at },
      left,
      filled: 0n,
      entry: entry === null ? null : { key: entry, open },
      seq: ++this.seq,
    });
  }

  cancel(key: string): void {
    const o = this.orders.get(key);
    if (o) this.end(o, 'canceled');
  }

  // What the market does

  book(symbol: string, shown: Shown): void {
    this.books.set(symbol, { shown, had: new Map() });
    const met = (o: HandOrder): boolean => {
      const best = this.against(symbol, o.side)[0];
      return best !== undefined && this.reaches(o.side, best.px, o.px);
    };
    for (const o of this.resting(symbol, met)) {
      if (!this.orders.has(o.key)) continue;
      const takes = this.walk(o, this.fillable(o));
      const whole = takes.reduce((sum, t) => sum + t.size, 0n);
      if (whole === 0n) continue;
      this.fill(o, { px: o.px, size: whole }, 'maker');
      for (const t of takes) this.had(symbol, o.side, t);
    }
  }

  /** A real trade beyond an order's own price: that order was before it in the line. */
  trade(symbol: string, { px, size: amount, taker }: Step & { readonly taker: Side }): void {
    let left = amount;
    for (const o of this.resting(symbol, (each) => each.side !== taker && each.px !== px && this.reaches(each.side, px, each.px))) {
      const part = this.orders.has(o.key) ? least(left, this.fillable(o)) : 0n;
      if (part === 0n) continue;
      this.fill(o, { px: o.px, size: part }, 'maker');
      left -= part;
    }
  }

  /** The price of now, before anything is judged by it. */
  sees(symbol: string, px: bigint, live: Terms): void {
    this.marks.set(symbol, px);
    this.live.set(symbol, live);
  }

  mark(symbol: string, px: bigint, live: Terms): void {
    this.sees(symbol, px, live);
    const due = [...this.orders.values()].filter((o) => {
      if (o.symbol !== symbol || !o.waits || o.entry?.open) return false;
      return (o.waits.role === 'take_profit') === (o.side === 'sell') ? px >= o.waits.at : px <= o.waits.at;
    });
    for (const o of due.sort((x, y) => x.seq - y.seq)) {
      if (!this.orders.has(o.key)) continue;
      const most = this.closable(symbol, o.side);
      const part = least(o.left, most);
      if (part === 0n || (part < most && this.small(o, part))) {
        this.end(o, 'rejected');
        continue;
      }
      if (o.waits?.role === 'stop_loss') this.stopsFired += 1;
      else this.targetsFired += 1;
      o.left = part;
      this.take(o, this.walk(o, part));
      if (this.orders.has(o.key)) throw new Error('the tests show a book that no stop can use up');
    }
  }

  /** `seen` null: the exchange was away as this hour struck. */
  strikes(hour: number, seen: ReadonlyMap<string, Terms> | null): void {
    for (const [symbol, held] of this.held)
      this.owed.push({
        symbol,
        hour,
        size: held,
        seen: seen && there(seen.get(symbol), `price of ${symbol}`),
        stake: this.stakes.get(symbol),
      });
  }

  published(symbol: string, hour: number, { rate, open }: { readonly rate: bigint; readonly open: bigint }): void {
    const one = this.owed.find((each) => each.symbol === symbol && each.hour === hour);
    if (!one) return;
    this.owed = this.owed.filter((each) => each !== one);
    const amount = SecondBooks.hourly(one.size, one.seen?.oracle ?? open, rate);
    this.dollars += amount;
    if (!this.cross && one.stake) one.stake.margin += amount * FINE;
    this.hours.push({ symbol, hour, amount });
  }

  /** Nobody owes practice money: what is below zero once every hour is paid and nothing is open is covered. */
  cover(): void {
    if (this.owed.length > 0 || !this.flat || this.dollars >= 0n) return;
    this.covered -= this.dollars;
    this.dollars = 0n;
  }

  // How it is counted

  /** A long pays a rate above zero and a short gets it. Cut to a millionth, toward zero. */
  private static hourly(held: bigint, oracle: bigint, rate: bigint): bigint {
    return (-held * oracle * rate) / (ONE * RATE);
  }

  private expects({ symbol, size: held, seen }: OwedHour): bigint {
    const { oracle, expected } = seen ?? there(this.live.get(symbol), `price of ${symbol}`);
    return SecondBooks.hourly(held, oracle, expected);
  }

  private entry(symbol: string, tick: bigint): bigint {
    return ((there(this.stakes.get(symbol), `stake in ${symbol}`).cost * ONE) / size(this.size(symbol)) / tick) * tick;
  }

  private bare(): bigint {
    let all = this.dollars;
    for (const [symbol, held] of this.held) all += this.value(held, this.markOf(symbol));
    return all;
  }

  private value(held: bigint, px: bigint): bigint {
    if ((held * px) % ONE !== 0n) throw new Error('a size and a price of one market always make whole millionths');
    return (held * px) / ONE;
  }

  private markOf(symbol: string): bigint {
    const px = this.marks.get(symbol);
    if (px === undefined) throw new Error(`no price of ${symbol} yet`);
    return px;
  }

  private closable(symbol: string, side: Side): bigint {
    const held = this.size(symbol);
    return side === 'sell' ? (held > 0n ? held : 0n) : held < 0n ? -held : 0n;
  }

  private fillable(o: HandOrder): bigint {
    return o.closesOnly ? least(o.left, this.closable(o.symbol, o.side)) : o.left;
  }

  /** Counted at the price it would get. */
  private small({ symbol, side, px }: Pick<HandOrder, 'symbol' | 'side' | 'px'>, amount: bigint): boolean {
    const mark = this.markOf(symbol);
    const at = side === 'buy' ? least(px, mark) : px > mark ? px : mark;
    return this.value(amount, at) < SMALLEST;
  }

  private against(symbol: string, side: Side): readonly Step[] {
    const shown = this.books.get(symbol)?.shown;
    return (side === 'buy' ? shown?.asks : shown?.bids) ?? [];
  }

  private reaches(side: Side, there: bigint, limit: bigint): boolean {
    return side === 'buy' ? there <= limit : there >= limit;
  }

  /** What the book still has for this account up to a price. */
  private walk({ symbol, side, px: limit }: Pick<HandOrder, 'symbol' | 'side' | 'px'>, amount: bigint): Step[] {
    const takes: Step[] = [];
    let left = amount;
    for (const { px, size: there } of this.against(symbol, side)) {
      if (left === 0n || !this.reaches(side, px, limit)) break;
      const part = least(left, there - (this.books.get(symbol)?.had.get(`${side} ${px}`) ?? 0n));
      if (part <= 0n) continue;
      takes.push({ px, size: part });
      left -= part;
    }
    return takes;
  }

  private had(symbol: string, side: Side, { px, size: part }: Step): void {
    const { had } = there(this.books.get(symbol), `book of ${symbol}`);
    had.set(`${side} ${px}`, (had.get(`${side} ${px}`) ?? 0n) + part);
  }

  private resting(symbol: string, which: (o: HandOrder) => boolean): HandOrder[] {
    const better = (a: HandOrder, b: HandOrder) => (a.px === b.px ? 0 : (a.side === 'buy' ? a.px > b.px : a.px < b.px) ? -1 : 1);
    return [...this.orders.values()]
      .filter((o) => o.symbol === symbol && !o.waits && which(o))
      .sort((a, b) => better(a, b) || a.seq - b.seq);
  }

  /** Nobody trades with themselves: an own order that this one would meet on its way leaves first. */
  private stepAside({ symbol, side, px }: Pick<HandOrder, 'symbol' | 'side' | 'px'>, want: bigint, takes: readonly Step[]): void {
    const whole = takes.reduce((sum, t) => sum + t.size, 0n) >= want ? takes.at(-1)?.px : undefined;
    for (const own of this.orders.values()) {
      if (own.symbol !== symbol || own.side === side || own.waits || !this.reaches(side, own.px, px)) continue;
      if (whole === undefined || (side === 'buy' ? own.px < whole : own.px > whole)) this.end(own, 'canceled');
    }
  }

  private keep(o: HandOrder): HandOrder {
    if (this.orders.has(o.key) || this.ended.has(o.key)) throw new Error(`${o.key} is there already`);
    this.orders.set(o.key, o);
    return o;
  }

  private take(o: HandOrder, takes: readonly Step[]): void {
    for (const t of takes) {
      if (!this.orders.has(o.key)) return;
      this.fill(o, t, 'taker');
      this.had(o.symbol, o.side, t);
    }
  }

  private fill(o: HandOrder, { px, size: part }: Step, role: 'maker' | 'taker'): void {
    const other = o.symbol.startsWith(OTHER_LIST);
    const notional = this.value(part, px);
    const [, taker, maker] = there(
      TIERS.findLast(([from]) => this.traded >= from * ONE * 10n),
      'fee tier',
    );
    // A hundredth of a basis point is a millionth. The other list takes a fifth, so everything is counted in fifths.
    const fee = (notional * (role === 'taker' ? taker : maker)) / (ONE * (other ? 5n : 1n));
    const builderFee = o.builder ? (notional * BUILDER) / ONE : 0n;
    this.traded += notional * (other ? 1n : 10n);
    const before = this.size(o.symbol);
    const now = o.side === 'buy' ? before + part : before - part;
    this.dollars += (o.side === 'buy' ? -notional : notional) - fee - builderFee;
    const { made, told } = this.stake(o, { px, size: part, fees: fee + builderFee });
    if (now === 0n) this.held.delete(o.symbol);
    else this.held.set(o.symbol, now);
    this.fills.push({ key: o.key, symbol: o.symbol, side: o.side, px, size: part, role, fee, builderFee, before, made, told });
    o.left -= part;
    o.filled += part;
    if (o.left === 0n) {
      this.end(o, 'filled');
      // Of a stop and a target that belong together only one ever fills.
      const { entry } = o;
      if (entry) this.endAll((each) => each.closesOnly && each.entry?.key === entry.key);
    }
    if (before !== 0n && (now === 0n || now > 0n !== before > 0n))
      this.endAll((each) => each.closesOnly && each.symbol === o.symbol && !each.entry?.open);
    this.fit(o.symbol);
  }

  /** The cost and the margin of what stays open, and what the part that closes made. */
  private stake({ symbol, side }: HandOrder, { px, size: part, fees }: Step & { readonly fees: bigint }): Pick<HandFill, 'made' | 'told'> {
    const before = this.size(symbol);
    const [held, long] = [size(before), before > 0n];
    const closes = before !== 0n && long === (side === 'sell') ? least(held, part) : 0n;
    const opens = part - closes;
    const openFee = (fees * FINE * opens) / part;
    let stake = this.stakes.get(symbol);
    let made: bigint | null = null;
    let told: bigint | null = null;
    if (closes > 0n && stake) {
      const value = this.value(closes, px);
      const stays = (stake.cost * (held - closes)) / held;
      const shown = this.value(closes, this.entry(symbol, there(this.ticks.get(symbol), `price step of ${symbol}`)));
      made = long ? value - (stake.cost - stays) : stake.cost - stays - value;
      told = long ? value - shown : shown - value;
      const left = stake.margin - (fees * FINE - openFee);
      stake.cost = stays;
      stake.margin = left > 0n ? ((left * (held - closes)) / held / FINE) * FINE : 0n;
      stake.shared ||= this.owed.some((one) => one.stake === stake);
      if (closes === held) {
        this.stakes.delete(symbol);
        stake = undefined;
      }
    }
    if (opens > 0n) {
      const [value, worth] = [this.value(opens, px), this.value(opens, this.markOf(symbol))];
      stake ??= { cost: 0n, margin: 0n, shared: false };
      this.stakes.set(symbol, stake);
      stake.cost += value;
      // Given what its value at the mark price asks for, less what the fill is ahead of that price. The fee comes out of it.
      const posted = ((worth * FINE) / this.x - (side === 'buy' ? worth - value : value - worth) * FINE) / FINE;
      if (!this.cross) stake.margin += (posted > 0n ? posted * FINE : 0n) - openFee;
    }
    return { made, told };
  }

  /** Resting orders that only close are never more than the position together. The newest keeps its size. */
  private fit(symbol: string): void {
    let left = size(this.size(symbol));
    for (const o of [...this.orders.values()].filter((each) => each.symbol === symbol && each.closesOnly && !each.waits).reverse()) {
      o.left = least(o.left, left);
      left -= o.left;
      if (o.left === 0n) this.end(o, 'canceled');
    }
  }

  private endAll(which: (o: HandOrder) => boolean): void {
    for (const o of this.orders.values()) if (which(o) && this.orders.has(o.key)) this.end(o, 'canceled');
  }

  private end(o: HandOrder, status: 'filled' | 'canceled' | 'rejected'): void {
    this.orders.delete(o.key);
    this.ended.set(o.key, { status, filled: o.filled });
    for (const each of this.orders.values()) {
      if (each.entry?.key !== o.key) continue;
      each.entry.open = false;
      if (status !== 'filled') this.end(each, 'canceled');
    }
  }
}

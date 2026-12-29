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
  /** Null: the exchange itself closes a trade. */
  readonly key: string | null;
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
export type Asks = Pick<HandOrder, 'symbol' | 'side' | 'px' | 'closesOnly' | 'builder'> & {
  readonly key: string;
  readonly size: bigint;
  readonly how: 'now' | 'rest' | 'rest only';
};

export type Answer = 'done' | 'venue_rejected' | 'order_below_venue_min' | 'insufficient_balance' | 'already_submitted';

export interface HandFill {
  readonly key: string | null;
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
/** What happened to an isolated position's own money, oldest first. An hour that is paid late still stands where it struck. */
type Event =
  | { readonly is: 'added'; readonly fine: bigint }
  | { readonly is: 'closed'; readonly held: bigint; readonly closes: bigint; readonly made: bigint; readonly fee: bigint }
  | { readonly is: 'taken over'; readonly made: bigint }
  | { readonly is: 'hour'; readonly hour: OwedHour; readonly cost: bigint; readonly mark: bigint | null };
/** What an open position was traded for, and on isolated margin its own money. */
interface Stake {
  readonly symbol: string;
  cost: bigint;
  events: Event[];
}
interface OwedHour {
  readonly symbol: string;
  readonly hour: number;
  readonly size: bigint;
  /** Null: nobody was there as it struck. Until it is paid the price and the rate of now stand for it. */
  readonly seen: Terms | null;
  paid: { readonly rate: bigint; readonly oracle: bigint } | null;
  /** The exchange took over the whole account since: nothing of this hour reaches it any more. */
  lost: boolean;
}
export interface Terms {
  readonly oracle: bigint;
  readonly expected: bigint;
  readonly mark: bigint;
}
export interface HandHour {
  readonly symbol: string;
  readonly hour: number;
  readonly amount: bigint;
}
/** What one market asks for. `keeps`: the part of a position's value below which it is closed, in ten-thousandths, by what the value is above. */
export interface Rules {
  readonly tick: bigint;
  readonly lot: bigint;
  readonly keeps: readonly { readonly above: bigint; readonly part: bigint }[];
}

/** A rate of an hour or of a fee in ten-billionths, which is as fine as the exchange publishes one. */
export const RATE = 10_000_000_000n;
function there<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`the second books have no ${what}`);
  return value;
}
const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const most = (a: bigint, b: bigint): bigint => (a > b ? a : b);
const size = (a: bigint): bigint => (a < 0n ? -a : a);
const upTo = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/** Hyperliquid's fees page, read 22 Dec 2026: dollars traded in 14 days, then what a taker and a maker pay, in hundredths of a basis point. */
const TIERS = [
  [0n, 450n, 150n],
  [5_000_000n, 400n, 120n],
  [25_000_000n, 350n, 80n],
  [100_000_000n, 300n, 40n],
  [500_000_000n, 280n, 0n],
  [2_000_000_000n, 260n, 0n],
  [7_000_000_000n, 240n, 0n],
] as const;
/** In the tests' one market of another list: a fifth of the fee, and a tenth of the volume. */
const OTHER_LIST = 'xyz:';
/** What the tests' builder asks: two basis points. */
const BUILDER = 200n;
const SMALLEST = 10n * ONE;
/** So many parts of a millionth a position's own margin is kept in. */
export const FINE = 1_000_000_000_000n;
/** Hyperliquid's liquidations page, read 22 Dec 2026: a position above 100,000 dollars is closed by a fifth first, and whole 30 seconds later. */
const LARGE = 100_000n * ONE;
const REST_AFTER_MS = 30_000;

interface Kept {
  /** In fine parts, with every open position still counted at nothing, and without the hours and the cover of isolated positions in `stakes`. */
  dollars: bigint;
  traded: bigint;
  seq: number;
  held: Map<string, bigint>;
  orders: Map<string, HandOrder>;
  ended: Map<string, { readonly status: 'filled' | 'canceled' | 'rejected'; readonly filled: bigint }>;
  open: Map<string, Stake>;
  /** Closed ones an hour is still owed for. */
  closed: Stake[];
  owed: OwedHour[];
  /** Markets in which a part was closed while an hour was owed. */
  closedOwing: Set<string>;
  books: Map<string, { readonly shown: Shown; readonly had: Map<string, bigint> }>;
  /** Until when the rest of a large position that is being closed stands. */
  closing: Map<string, number>;
}
/** `sure`: without anything that an owed hour may still bring. */
type How = 'expected' | 'sure';

export class SecondBooks {
  fills: HandFill[] = [];
  hours: HandHour[] = [];
  readonly seen = { stops: 0, targets: 0, covered: 0, notCarried: 0, liquidated: 0, takenOver: 0 };
  /** By how much its margin is smaller than what it trades. */
  readonly x: bigint;
  /** Its trades share the whole account as their margin. Otherwise each has its own. */
  readonly cross: boolean;
  private readonly rules: ReadonlyMap<string, Rules>;
  private readonly live = new Map<string, Terms>();
  /** Hours that struck while the exchange was away. It counts them as soon as it does anything on this account. */
  private missed: number[] = [];
  private paidNow = false;
  private is: Kept;

  constructor(own: { readonly start: bigint; readonly x: bigint; readonly cross: boolean; readonly rules: ReadonlyMap<string, Rules> }) {
    this.x = own.x;
    this.cross = own.cross;
    this.rules = own.rules;
    this.is = {
      dollars: own.start * FINE,
      traded: 0n,
      seq: 0,
      held: new Map(),
      orders: new Map(),
      ended: new Map(),
      open: new Map(),
      closed: [],
      owed: [],
      closedOwing: new Set(),
      books: new Map(),
      closing: new Map(),
    };
  }

  get held(): ReadonlyMap<string, bigint> {
    return this.is.held;
  }
  get orders(): ReadonlyMap<string, HandOrder> {
    return this.is.orders;
  }
  get ended(): Kept['ended'] {
    return this.is.ended;
  }
  get owed(): readonly OwedHour[] {
    return this.is.owed;
  }
  get flat(): boolean {
    return this.is.held.size === 0;
  }
  size(symbol: string): bigint {
    return this.is.held.get(symbol) ?? 0n;
  }

  // What the account shows

  /** What it is worth, in fine parts, with every hour it owes counted as the exchange expected it. */
  worth(how: How = 'expected'): bigint {
    let all = this.unopened(how);
    for (const [symbol, held] of this.is.held) all += this.value(held, this.markOf(symbol)) * FINE;
    return all;
  }

  /** What a new order may still use. Below zero while what is open needs more than there is. */
  free(): bigint {
    const kept = this.shared('expected') - this.holds().reduce((sum, [, hold]) => sum + hold, 0n);
    return kept - (this.cross ? this.asks(this.x) : 0n);
  }

  /** What may be taken out: nothing that an owed hour may only bring, and behind open trades on the whole account their margin or a tenth stays. */
  leaves(): bigint {
    const kept = this.shared('sure') - this.holds().reduce((sum, [, hold]) => sum + hold, 0n);
    return most(0n, kept - (this.cross ? most(this.asks(this.x), this.asks(10n)) : 0n)) / FINE;
  }

  /** What a position shows: its entry cut to the market's price step, its result so far, and its margin in fine parts. */
  shows(symbol: string): { readonly entry: bigint; readonly result: bigint; readonly margin: bigint } {
    const margin = this.cross ? upTo(this.valueOf(symbol) * FINE, this.x) : this.own(this.stakeIn(symbol), 'expected').margin;
    return { entry: this.entry(symbol), result: this.result(symbol), margin };
  }

  /** What may be taken out of a position's own margin: never open profit, and a tenth of its value or what its size asks for stays. */
  removable(symbol: string): bigint {
    const stays = most(upTo(this.valueOf(symbol) * FINE, this.x), upTo(this.valueOf(symbol) * FINE, 10n));
    const may = (how: How) => {
      const { margin } = this.own(this.stakeIn(symbol), how);
      return most(0n, least(margin, margin + this.result(symbol) * FINE - stays)) / FINE;
    };
    return least(may('expected'), may('sure'));
  }

  // What the person does

  /** Between the account and one position. */
  give(symbol: string, by: bigint): void {
    this.stakeIn(symbol).events.push({ is: 'added', fine: by * FINE });
  }

  move(by: bigint): void {
    this.is.dollars += by * FINE;
  }

  /** All of it, or nothing when it is turned down. */
  whole(work: () => Answer): Answer {
    const before = structuredClone(this.is);
    const told = this.fills.length;
    const answer = work();
    if (answer !== 'done') this.back(before, told);
    return answer;
  }

  /** An order that arrives, and what the exchange has to answer. */
  place(asks: Asks): Answer {
    return this.whole(() => this.arrives(asks));
  }

  private arrives(asks: Asks): Answer {
    const { size: asked, how, ...o } = asks;
    const closable = this.closable(o.symbol, o.side);
    if (o.closesOnly && closable === 0n) return 'venue_rejected';
    const want = o.closesOnly ? least(asked, closable) : asked;
    if (!(o.closesOnly && asked >= closable) && this.small(o, asked)) return 'order_below_venue_min';
    const against = this.against(o.symbol, o.side);
    if (how === 'rest only' && against[0] && this.reaches(o.side, against[0].px, o.px)) return 'venue_rejected';
    const takes = how === 'rest only' ? [] : this.walk(o, want);
    if (how === 'now' && takes.length === 0) return 'venue_rejected';
    const [holds, free] = [new Map(this.holds()), this.free()];
    this.stepAside(o, want, takes);
    const own = this.keep({ ...o, waits: null, left: want, filled: 0n, entry: null, seq: ++this.is.seq });
    this.take(own, takes);
    if (how === 'now' && this.orders.has(asks.key)) this.end(own, 'canceled');
    this.fit(o.symbol);
    // What only makes a position smaller is always taken, as long as nothing else needs more margin for it.
    const smaller = !o.closesOnly && want <= closable;
    if (o.closesOnly || (smaller && this.holds().every(([key, hold]) => hold <= (holds.get(key) ?? 0n)))) return 'done';
    const now = this.free();
    return now >= 0n || (smaller && now > free) ? 'done' : 'insufficient_balance';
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
      seq: ++this.is.seq,
    });
  }

  cancel(key: string): void {
    const o = this.orders.get(key);
    if (o) this.end(o, 'canceled');
  }

  // What the market does

  /** The exchange starts again: no market has a price until it is shown one. */
  restarts(): void {
    this.live.clear();
  }

  book(symbol: string, shown: Shown): void {
    this.is.books.set(symbol, { shown, had: new Map() });
    const met = (o: HandOrder): boolean => {
      const best = this.against(symbol, o.side)[0];
      return best !== undefined && this.reaches(o.side, best.px, o.px);
    };
    for (const key of this.resting(symbol, met)) {
      const o = this.orders.get(key);
      if (!o) continue;
      const takes = this.walk(o, this.fillable(o));
      const all = takes.reduce((sum, t) => sum + t.size, 0n);
      if (all === 0n) continue;
      this.fillsWaiting(o, all);
      for (const t of takes) this.had(o, t);
    }
  }

  /** A real trade beyond an order's own price: that order was before it in the line. */
  trade(symbol: string, { px, size: amount, taker }: Step & { readonly taker: Side }): void {
    let left = amount;
    for (const key of this.resting(symbol, (each) => each.side !== taker && each.px !== px && this.reaches(each.side, px, each.px))) {
      const o = this.orders.get(key);
      const part = o ? least(left, this.fillable(o)) : 0n;
      if (!o || part === 0n) continue;
      this.fillsWaiting(o, part);
      left -= part;
    }
  }

  /** The price of now, before anything is judged by it. */
  sees(symbol: string, live: Terms): void {
    this.live.set(symbol, live);
  }

  mark(symbol: string, live: Terms, nowMs: number): void {
    this.sees(symbol, live);
    const due = [...this.orders.values()].filter((o) => {
      if (o.symbol !== symbol || !o.waits || o.entry?.open) return false;
      return (o.waits.role === 'take_profit') === (o.side === 'sell') ? live.mark >= o.waits.at : live.mark <= o.waits.at;
    });
    if (due.length > 0) this.counts();
    for (const o of due.sort((x, y) => x.seq - y.seq)) {
      if (!this.orders.has(String(o.key))) continue;
      const closable = this.closable(symbol, o.side);
      const part = least(o.left, closable);
      if (part === 0n || (part < closable && this.small(o, part))) {
        this.end(o, 'rejected');
        continue;
      }
      this.seen[o.waits?.role === 'stop_loss' ? 'stops' : 'targets'] += 1;
      o.left = part;
      this.take(o, this.walk(o, part));
      if (this.orders.has(String(o.key))) throw new Error('the tests show a book that no stop can use up');
    }
    if (this.size(symbol) !== 0n || [...this.orders.values()].some((o) => o.symbol === symbol)) this.judge(nowMs);
  }

  /** `seen` null: the exchange was away as this hour struck. */
  strikes(hour: number, seen: ReadonlyMap<string, Terms> | null): void {
    if (seen === null) this.missed.push(hour);
    else this.owes(hour, seen);
  }

  /** The exchange counts the hours it missed. */
  counts(): void {
    for (const hour of this.missed.splice(0)) this.owes(hour, null);
  }

  private owes(hour: number, seen: ReadonlyMap<string, Terms> | null): void {
    for (const [symbol, held] of this.is.held) {
      const terms = seen && there(seen.get(symbol), `price of ${symbol}`);
      const one: OwedHour = { symbol, hour, size: held, seen: terms, paid: null, lost: false };
      const stake = this.stakeIn(symbol);
      this.is.owed.push(one);
      if (!this.cross) stake.events.push({ is: 'hour', hour: one, cost: stake.cost, mark: terms && terms.mark });
    }
  }

  published(symbol: string, hour: number, { rate, open }: { readonly rate: bigint; readonly open: bigint }): void {
    const one = this.is.owed.find((each) => each.symbol === symbol && each.hour === hour);
    if (!one) return;
    this.is.owed = this.is.owed.filter((each) => each !== one);
    one.paid = { rate, oracle: one.seen?.oracle ?? open };
    let amount = this.costs(one, 'expected');
    if (this.cross) this.is.dollars += one.lost ? 0n : amount * FINE;
    for (const stake of [...this.is.open.values(), ...this.is.closed]) amount = this.own(stake, 'expected').hours.get(one) ?? amount;
    this.hours.push({ symbol, hour, amount });
    this.paidNow = true;
  }

  /** Nobody owes practice money: dollars below zero are covered once no hour is owed any more that they have a part in. */
  cover(): void {
    if (!this.paidNow) return;
    this.paidNow = false;
    const waits = this.is.owed.some(({ symbol }) => this.cross || this.is.closedOwing.has(symbol));
    const dollars = this.shared('expected');
    if (!waits && (this.flat || !this.cross) && dollars < 0n) {
      this.is.dollars -= dollars;
      this.seen.covered += 1;
    }
    if (this.is.owed.length === 0) this.is.closedOwing.clear();
    this.is.closed = this.is.closed.filter((stake) => {
      const waiting = stake.events.some((e) => e.is === 'hour' && e.hour.paid === null);
      if (!waiting) this.is.dollars += this.own(stake, 'expected').brought;
      return waiting;
    });
  }

  // Margin, and what happens without it

  /** The trades that can't be carried any more, by the price of now. */
  private judge(nowMs: number): void {
    if (this.flat || [...this.is.held.keys()].some((symbol) => !this.live.has(symbol))) return;
    if (this.cross) {
      if (this.worth() >= this.needs()) return this.is.closing.clear();
      this.counts();
      this.closesAll(nowMs);
      return;
    }
    const due = [...this.is.held.keys()].filter((symbol) => this.ownWorth(symbol) < this.needs(symbol));
    if (due.length === 0) return this.is.closing.clear();
    this.counts();
    for (const symbol of due) this.closesOne(symbol, nowMs);
  }

  private closesAll(nowMs: number): void {
    this.seen.liquidated += 1;
    for (const o of this.orders.values()) this.end(o, 'canceled');
    const largest = [...this.is.held.keys()].sort((a, b) => Number(this.valueOf(b) - this.valueOf(a)));
    // Below two thirds of what they need the exchange takes the trades over at the price of now, with all the money there is.
    if (this.worth() * 3n < this.needs() * 2n) {
      for (const symbol of largest) this.takesOver(symbol);
      return this.empties();
    }
    for (const symbol of largest) {
      if (this.worth() >= this.needs()) break;
      this.closesOut(symbol, nowMs);
    }
    if (this.worth() >= this.needs()) this.is.closing.clear();
    if (this.flat && this.shared('expected') < 0n) this.empties();
  }

  private closesOne(symbol: string, nowMs: number): void {
    this.seen.liquidated += 1;
    this.endAll((o) => o.symbol === symbol);
    if (this.ownWorth(symbol) * 3n < this.needs(symbol) * 2n) this.takesOver(symbol);
    else this.closesOut(symbol, nowMs);
    if (this.size(symbol) === 0n || this.ownWorth(symbol) >= this.needs(symbol)) this.is.closing.delete(symbol);
  }

  private closesOut(symbol: string, nowMs: number): void {
    const held = size(this.size(symbol));
    let part = held;
    if (this.valueOf(symbol) > LARGE) {
      const [{ lot }, rest] = [this.ruleOf(symbol), this.is.closing.get(symbol)];
      if (rest === undefined) {
        part = least(held, upTo(upTo(held, 5n), lot) * lot);
        this.is.closing.set(symbol, nowMs + REST_AFTER_MS);
      } else if (nowMs < rest) return;
    }
    const side = this.size(symbol) > 0n ? 'sell' : 'buy';
    const px = side === 'sell' ? 0n : 1n << 200n;
    this.take(this.forced(symbol, side, part), this.walk({ symbol, side, px }, part));
  }

  private takesOver(symbol: string): void {
    this.seen.takenOver += 1;
    const held = this.size(symbol);
    const o = this.forced(symbol, held > 0n ? 'sell' : 'buy', size(held));
    this.fill(o, { px: this.markOf(symbol), size: size(held) }, 'taken over');
  }

  private forced(symbol: string, side: Side, left: bigint): HandOrder {
    const key = null;
    return { key, symbol, side, px: 0n, waits: null, closesOnly: true, builder: false, seq: 0, left, filled: 0n, entry: null };
  }

  /** The exchange took everything: no hour from before reaches the account any more. */
  private empties(): void {
    this.is.dollars = 0n;
    for (const one of this.is.owed) one.lost = true;
  }

  /** An order that waited fills at its own price, unless the account can't carry what it opens: then it is cancelled. */
  private fillsWaiting({ key, ...o }: HandOrder, part: bigint): void {
    this.counts();
    const now = there(key === null ? undefined : this.orders.get(key), 'order that waits');
    if (part <= this.closable(o.symbol, o.side)) return this.fill(now, { px: o.px, size: part }, 'maker');
    const [before, told] = [structuredClone(this.is), this.fills.length];
    this.fill(now, { px: o.px, size: part }, 'maker');
    if ([...this.is.held.keys()].some((symbol) => !this.live.has(symbol))) return;
    if (this.shared('expected') - (this.cross ? this.asks(this.x) : 0n) >= 0n) return;
    this.back(before, told);
    this.seen.notCarried += 1;
    this.cancel(String(key));
  }

  private back(before: Kept, told: number): void {
    this.is = before;
    this.fills.length = told;
  }

  // How it is counted

  /** A long pays a rate above zero and a short gets it. Cut to a millionth, toward zero. */
  private costs({ symbol, size: held, seen, paid, lost }: OwedHour, how: How): bigint {
    const now = seen ?? this.live.get(symbol);
    const [oracle, rate] = paid ? [paid.oracle, paid.rate] : [now?.oracle ?? 0n, now?.expected ?? 0n];
    const amount = (-held * oracle * rate) / (ONE * RATE);
    return paid ? amount : lost || (how === 'sure' && amount > 0n) ? 0n : amount;
  }

  /**
   * A position's own money, gone through from its first event. `brought` is what the account has beside the plain trades: its hours, and what the
   * exchange covered of a loss beyond that money or kept when it took the position over.
   */
  private own(
    stake: Stake,
    how: How,
  ): { readonly margin: bigint; readonly brought: bigint; readonly hours: ReadonlyMap<OwedHour, bigint> } {
    const hours = new Map<OwedHour, bigint>();
    let [margin, brought] = [0n, 0n];
    for (const e of stake.events) {
      if (e.is === 'added') margin += e.fine;
      else if (e.is === 'taken over') {
        brought -= margin + e.made * FINE;
        margin = 0n;
      } else if (e.is === 'hour') {
        // An hour takes no more than the position had as it struck.
        const { size: held, paid, seen } = e.hour;
        const px = e.mark ?? paid?.oracle ?? seen?.oracle ?? this.live.get(stake.symbol)?.oracle;
        const has = px === undefined ? null : most(0n, margin + (this.value(held, px) - (held > 0n ? e.cost : -e.cost)) * FINE) / FINE;
        const amount = has === null ? 0n : most(this.costs(e.hour, how), -has);
        hours.set(e.hour, amount);
        margin += amount * FINE;
        brought += amount * FINE;
      } else {
        const left = margin < 0n ? margin - e.fee : most(0n, margin - e.fee);
        const stays = ((left * (e.held - e.closes)) / e.held / FINE) * FINE;
        const comes = margin - stays + e.made * FINE - e.fee;
        if (comes < 0n) brought -= comes;
        margin = stays;
      }
    }
    return { margin, brought, hours };
  }

  /** The dollars with every open position counted at nothing, in fine parts. */
  private unopened(how: How): bigint {
    let all = this.is.dollars;
    if (this.cross) return this.is.owed.reduce((sum, one) => sum + this.costs(one, how) * FINE, all);
    for (const stake of [...this.is.open.values(), ...this.is.closed]) all += this.own(stake, how).brought;
    return all;
  }

  /** What stands behind every order and every trade that has no margin of its own. */
  private shared(how: How): bigint {
    if (this.cross) return this.worth(how);
    let all = this.unopened(how);
    for (const [symbol, stake] of this.is.open) {
      all += (this.size(symbol) > 0n ? stake.cost : -stake.cost) * FINE - this.own(stake, how).margin;
    }
    return all;
  }

  private ownWorth(symbol: string): bigint {
    return this.own(this.stakeIn(symbol), 'expected').margin + this.result(symbol) * FINE;
  }

  /** The margin of all that is open. */
  private asks(x: bigint): bigint {
    return [...this.is.held.keys()].reduce((sum, symbol) => sum + upTo(this.valueOf(symbol) * FINE, x), 0n);
  }

  /** What has to be there so that nothing is closed. */
  private needs(only?: string): bigint {
    const all = only === undefined ? [...this.is.held.keys()] : [only];
    // Each step asks more only of what lies above it.
    const steps = (symbol: string): bigint => {
      let [sum, before] = [0n, 0n];
      for (const { above, part } of this.ruleOf(symbol).keeps) {
        const over = most(this.valueOf(symbol) - above * ONE, 0n);
        sum += upTo(over * FINE * (part - before), 10_000n);
        before = part;
      }
      return sum;
    };
    return all.reduce((sum, symbol) => sum + steps(symbol), 0n);
  }

  /** What each waiting order keeps aside: the margin of what it would open, never of what it closes. */
  private holds(): [string, bigint][] {
    const closing = new Map([...this.is.held].map(([symbol, held]) => [symbol, size(held)]));
    return [...this.orders].flatMap(([key, o]): [string, bigint][] => {
      if (o.waits || o.closesOnly) return [];
      const closes = this.closable(o.symbol, o.side) > 0n ? least(closing.get(o.symbol) ?? 0n, o.left) : 0n;
      closing.set(o.symbol, (closing.get(o.symbol) ?? 0n) - closes);
      return [[key, upTo(this.value(o.left - closes, o.px) * FINE, this.x)]];
    });
  }

  private result(symbol: string): bigint {
    const { cost } = this.stakeIn(symbol);
    return this.size(symbol) > 0n ? this.valueOf(symbol) - cost : cost - this.valueOf(symbol);
  }

  private entry(symbol: string): bigint {
    const { tick } = this.ruleOf(symbol);
    return ((this.stakeIn(symbol).cost * ONE) / size(this.size(symbol)) / tick) * tick;
  }

  private value(held: bigint, px: bigint): bigint {
    if ((held * px) % ONE !== 0n) throw new Error('a size and a price of one market always make whole millionths');
    return (held * px) / ONE;
  }

  private valueOf(symbol: string): bigint {
    return this.value(size(this.size(symbol)), this.markOf(symbol));
  }

  private markOf(symbol: string): bigint {
    return there(this.live.get(symbol), `price of ${symbol}`).mark;
  }

  private ruleOf(symbol: string): Rules {
    return there(this.rules.get(symbol), `rules of ${symbol}`);
  }

  private stakeIn(symbol: string): Stake {
    return there(this.is.open.get(symbol), `stake in ${symbol}`);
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
    const shown = this.is.books.get(symbol)?.shown;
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
      const part = least(left, there - (this.is.books.get(symbol)?.had.get(`${side} ${px}`) ?? 0n));
      if (part <= 0n) continue;
      takes.push({ px, size: part });
      left -= part;
    }
    return takes;
  }

  private had({ symbol, side }: Pick<HandOrder, 'symbol' | 'side'>, { px, size: part }: Step): void {
    const { had } = there(this.is.books.get(symbol), `book of ${symbol}`);
    had.set(`${side} ${px}`, (had.get(`${side} ${px}`) ?? 0n) + part);
  }

  private resting(symbol: string, which: (o: HandOrder) => boolean): string[] {
    const better = (a: HandOrder, b: HandOrder) => (a.px === b.px ? 0 : (a.side === 'buy' ? a.px > b.px : a.px < b.px) ? -1 : 1);
    return [...this.orders.values()]
      .filter((o) => o.symbol === symbol && !o.waits && which(o))
      .sort((a, b) => better(a, b) || a.seq - b.seq)
      .map((o) => String(o.key));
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
    const key = String(o.key);
    if (this.is.orders.has(key) || this.is.ended.has(key)) throw new Error(`${key} is there already`);
    this.is.orders.set(key, o);
    return o;
  }

  private take(o: HandOrder, takes: readonly Step[]): void {
    for (const t of takes) {
      if (o.key !== null && !this.orders.has(o.key)) return;
      this.fill(o, t, 'taker');
      this.had(o, t);
    }
  }

  private fill(o: HandOrder, { px, size: part }: Step, as: 'maker' | 'taker' | 'taken over'): void {
    const other = o.symbol.startsWith(OTHER_LIST);
    const notional = this.value(part, px);
    const [, taker, maker] = there(
      TIERS.findLast(([from]) => this.is.traded >= from * ONE * 10n),
      'fee tier',
    );
    // A hundredth of a basis point is a millionth. The other list takes a fifth, so everything is counted in fifths.
    const fee = (notional * (as === 'taker' ? taker : as === 'maker' ? maker : 0n)) / (ONE * (other ? 5n : 1n));
    const builderFee = o.builder ? (notional * BUILDER) / ONE : 0n;
    this.is.traded += notional * (other ? 1n : 10n);
    const before = this.size(o.symbol);
    const now = o.side === 'buy' ? before + part : before - part;
    this.is.dollars += ((o.side === 'buy' ? -notional : notional) - fee - builderFee) * FINE;
    const { made, told } = this.stake(o, { px, size: part, fees: fee + builderFee, taken: as === 'taken over' });
    if (now === 0n) this.is.held.delete(o.symbol);
    else this.is.held.set(o.symbol, now);
    this.fills.push({
      key: o.key,
      symbol: o.symbol,
      side: o.side,
      px,
      size: part,
      role: as === 'maker' ? as : 'taker',
      fee,
      builderFee,
      before,
      made,
      told,
    });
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

  /** The cost and the own money of what stays open, and what the part that closes made. */
  private stake(
    { symbol, side }: HandOrder,
    { px, size: part, fees, taken }: Step & { readonly fees: bigint; readonly taken: boolean },
  ): Pick<HandFill, 'made' | 'told'> {
    const before = this.size(symbol);
    const [held, long] = [size(before), before > 0n];
    const closes = before !== 0n && long === (side === 'sell') ? least(held, part) : 0n;
    const opens = part - closes;
    const openFee = (fees * FINE * opens) / part;
    let stake = this.is.open.get(symbol);
    let made: bigint | null = null;
    let told: bigint | null = null;
    if (closes > 0n && stake) {
      const value = this.value(closes, px);
      const stays = (stake.cost * (held - closes)) / held;
      const shown = this.value(closes, this.entry(symbol));
      made = long ? value - (stake.cost - stays) : stake.cost - stays - value;
      told = long ? value - shown : shown - value;
      stake.cost = stays;
      stake.events.push(taken ? { is: 'taken over', made } : { is: 'closed', held, closes, made, fee: fees * FINE - openFee });
      const owing = this.is.owed.some((one) => one.symbol === symbol);
      if (owing) this.is.closedOwing.add(symbol);
      if (closes === held) {
        this.is.open.delete(symbol);
        if (!this.cross) this.is.closed.push(stake);
        stake = undefined;
      }
    }
    if (opens > 0n) {
      const [value, worth] = [this.value(opens, px), this.value(opens, this.live.get(symbol)?.mark ?? px)];
      stake ??= { symbol, cost: 0n, events: [] };
      this.is.open.set(symbol, stake);
      stake.cost += value;
      // Given what its value at the mark price asks for, less what the fill is ahead of that price. The fee comes out of it.
      const posted = ((worth * FINE) / this.x - (side === 'buy' ? worth - value : value - worth) * FINE) / FINE;
      stake.events.push({ is: 'added', fine: most(0n, posted) * FINE - openFee });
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
    for (const o of this.orders.values()) if (which(o) && o.key !== null && this.orders.has(o.key)) this.end(o, 'canceled');
  }

  private end(o: HandOrder, status: 'filled' | 'canceled' | 'rejected'): void {
    if (o.key === null) return;
    this.is.orders.delete(o.key);
    this.is.ended.set(o.key, { status, filled: o.filled });
    for (const each of this.orders.values()) {
      if (each.entry?.key !== o.key) continue;
      each.entry.open = false;
      if (status !== 'filled') this.end(each, 'canceled');
    }
  }
}

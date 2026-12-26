import { abs, cut, d, div, mul, onStep, sum, text, type D } from './decimal.js';
import { Kept, lastUpTo } from './kept.js';

/** What really is. Every change has a number and a moment, so a server can show the world as it was. Only tests may read it. */

export interface Market {
  readonly name: string;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated?: boolean;
  readonly isDelisted?: boolean;
}
export interface Position {
  readonly size: D;
  readonly entry: D;
  readonly leverage: number;
  /** The money set aside for this position alone. null: it shares the account's (cross). */
  readonly isolated: D | null;
}
export interface Builder {
  readonly address: string;
  /** Tenths of a basis point. */
  readonly fee: number;
  /** Others who get a part of it, in thousandths of a percent. */
  readonly shares: readonly { readonly address: string; readonly share: number }[];
}
export interface Order {
  readonly oid: number;
  readonly cloid: string | null;
  readonly coin: string;
  readonly buy: boolean;
  readonly price: D;
  /** What is left of it. */
  readonly size: D;
  readonly original: D;
  readonly reduceOnly: boolean;
  readonly trigger: D | null;
  readonly tpsl: string | null;
  readonly tif: string | null;
  readonly builder: Builder | null;
  readonly at: number;
  readonly status: string;
  readonly statusAt: number;
}
/** One row of a list the venue gives out. It can show up there later than it happened. */
export interface Row<T = Record<string, unknown>> {
  readonly change: number;
  readonly time: number;
  readonly shownAt: number;
  readonly row: T;
}
export interface Agent {
  readonly name: string;
  readonly address: string;
  readonly until: number;
}
interface KeptOrder {
  /** The change that made it. */
  readonly since: number;
  readonly kept: Kept<Order>;
}
export class Account {
  /** Money in the account without the open positions' gains. What is set aside for isolated positions is part of it. */
  readonly cash = new Kept<D>(0n);
  readonly positions = new Kept<ReadonlyMap<string, Position>>(new Map());
  /** What the owner set for a market, also before there is a position. */
  readonly leverage = new Kept<ReadonlyMap<string, { readonly value: number; readonly isIsolated: boolean }>>(new Map());
  readonly orders = new Map<number, KeptOrder>();
  readonly fills: Row[] = [];
  readonly ledger: Row[] = [];
  readonly funding: Row[] = [];
  readonly agents = new Kept<readonly Agent[]>([]);
  readonly approvals = new Kept<ReadonlyMap<string, number>>(new Map());
  readonly rewards = new Kept<D>(0n);
  readonly mode = new Kept<string>('default');
  /** Money in minus money out, whatever the ledger shows. */
  net: D = 0n;
  constructor(
    readonly address: string,
    /** The change that made it. Before, the venue does not know this address. */
    readonly since: number,
  ) {}
}

/** Something that happened. `position` and `covered` are after it. */
export interface Happening {
  readonly n: number;
  readonly at: number;
  readonly what: string;
  readonly user?: string;
  readonly coin?: string;
  readonly cloid?: string | null;
  readonly size?: string;
  readonly price?: string;
  readonly usdc?: string;
  readonly text?: string;
  readonly position?: string;
  readonly covered?: string;
}

/** Where the real venue's behaviour is not known for sure, a test can have it either way. */
export interface Rules {
  /** Is a second order with a client id already used refused? */
  sameCloid: 'refuse' | 'accept';
  /** A reduce-only stop before there is a position. `drop`: taken, then cancelled a moment later. */
  stopBeforePosition: 'accept' | 'refuse' | 'drop';
  /** What becomes of an attached stop when its entry fills partly. `never`: it is listed nowhere and never placed. */
  partialEntry: 'cancel-stop' | 'stop-full-size' | 'stop-filled-size' | 'never';
  /** Whether everybody who shares a builder fee must already be known to the venue. */
  sharersMustExist: boolean;
  refuseStops: boolean;
  refuseCloses: boolean;
}
export const DEFAULT_RULES: Readonly<Rules> = {
  sameCloid: 'refuse',
  stopBeforePosition: 'accept',
  partialEntry: 'cancel-stop',
  sharersMustExist: true,
  refuseStops: false,
  refuseCloses: false,
};

/** How much later than it happened a row shows up in its list, on every server. */
export interface Late {
  fillsMs: number;
  ledgerMs: number;
  fundingMs: number;
  /** A new order stays unknown to `orderStatus` and `historicalOrders` for so long. */
  ordersMs: number;
}

export const MARKETS: readonly Market[] = [
  { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
  { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
  { name: 'SOL', szDecimals: 2, maxLeverage: 10 },
  { name: 'ISO', szDecimals: 0, maxLeverage: 3, onlyIsolated: true },
  { name: 'OLD', szDecimals: 1, maxLeverage: 3, isDelisted: true },
];
const FIRST_MARKS: Readonly<Record<string, string>> = { BTC: '50000', ETH: '2000', SOL: '100', ISO: '1', OLD: '1' };
/** The usual book: percent away from the mark, and dollars offered there. */
const USUAL_BOOK = [
  ['0.001', 10_000],
  ['0.02', 20_000],
  ['0.05', 50_000],
  ['0.1', 100_000],
  ['0.3', 500_000],
  ['1', 2_000_000],
] as const;

export interface WorldOptions {
  readonly markets?: readonly Market[];
  readonly marks?: Readonly<Record<string, string>>;
  /** A clock that only moves when the test moves it, starting here. Left out: this computer's clock. */
  readonly startAt?: number;
  /** How far the venue's clock is ahead of this computer's. */
  readonly aheadMs?: number;
}
export interface Level {
  readonly price: D;
  readonly size: D;
}
type OwnLevels = readonly (readonly [percent: string, size: string])[];
/** Own levels as [percent away from the mark, size]. A side left out keeps the usual ones, an empty one has nobody on it. */
export interface OwnBook {
  readonly bids?: OwnLevels;
  readonly asks?: OwnLevels;
}

export class World {
  readonly markets: readonly Market[];
  readonly marks = new Map<string, Kept<D>>();
  readonly accounts = new Map<string, Account>();
  readonly books = new Map<string, Kept<OwnBook | null>>();
  readonly fundingRates = new Map<string, Row[]>();
  readonly trades: Row[] = [];
  readonly log: Happening[] = [];
  readonly rules: Rules = { ...DEFAULT_RULES };
  readonly late: Late = { fillsMs: 0, ledgerMs: 0, fundingMs: 0, ordersMs: 0 };
  /** The next entry: how much of it fills at most, in how many pieces at one price, and where the marks jump right before it. */
  next: { fills: D | null; pieces: number; marks: Readonly<Record<string, string>> | null } = { fills: null, pieces: 1, marks: null };
  /** An offer that was taken comes back after so long. 0: at once. */
  refillMs = 1_000;
  aheadMs: number;
  /** Called after every change. */
  readonly onChange: (() => void)[] = [];

  /** The moment of each change, by its number. */
  private readonly times: number[] = [0];
  private isInside = false;
  private clock: number | null;
  private lastTime = 0;
  private readonly taken: { coin: string; price: D; size: D; until: number }[] = [];
  private oids = 1_000;
  private tids = 100_000_000_000;
  private hashes = 0;

  constructor(options: WorldOptions = {}) {
    this.markets = options.markets ?? MARKETS;
    this.clock = options.startAt ?? null;
    this.aheadMs = options.aheadMs ?? 0;
    for (const m of this.markets) {
      this.marks.set(m.name, new Kept(d(options.marks?.[m.name] ?? FIRST_MARKS[m.name] ?? '100')));
      this.books.set(m.name, new Kept<OwnBook | null>(null));
      this.fundingRates.set(m.name, []);
    }
  }

  // ---- time and changes ----

  /** The venue's clock. It never goes back. */
  now(): number {
    this.lastTime = Math.max(this.lastTime, this.clock ?? Date.now() + this.aheadMs);
    return this.lastTime;
  }
  /** Only for a clock the test moves itself. */
  advance(ms: number): void {
    if (this.clock === null) throw new Error('this world runs on the real clock; give it startAt');
    this.clock += ms;
  }
  get isManual(): boolean {
    return this.clock !== null;
  }
  /** The number of the last change. */
  get change(): number {
    return this.times.length - 1;
  }
  /** The last change that had happened at this moment. */
  changeAt(time: number): number {
    return Math.max(
      0,
      lastUpTo(this.times, (t) => t, time),
    );
  }
  /** Whatever is done inside happens at one stroke: nobody ever sees the middle of it. */
  step<T>(work: () => T): T {
    if (this.isInside) return work();
    this.isInside = true;
    this.times.push(this.now());
    try {
      return work();
    } finally {
      this.isInside = false;
      for (const tell of this.onChange) tell();
    }
  }

  // ---- markets ----

  market(coin: string): Market | undefined {
    return this.markets.find((m) => m.name === coin);
  }
  mark(coin: string, change = this.change): D {
    const kept = this.marks.get(coin);
    if (kept === undefined) throw new Error(`the pretend venue has no market ${coin}`);
    return kept.at(change);
  }
  /** One side of the book, best price first, as a taker finds it. What was just taken is not back yet. */
  levels(
    coin: string,
    { ask, change = this.change, time = this.now() }: { ask: boolean; change?: number | undefined; time?: number | undefined },
  ): Level[] {
    const mark = this.mark(coin, change);
    const digits = this.market(coin)?.szDecimals ?? 0;
    const away = (percent: string): D => {
      const by = mul(mark, d(percent) / 100n);
      return onStep(ask ? mark + by : mark - by, digits, ask);
    };
    const own = this.books.get(coin)?.at(change);
    const side = ask ? own?.asks : own?.bids;
    const all = side
      ? side.map(([percent, size]) => ({ price: away(percent), size: d(size) }))
      : USUAL_BOOK.map(([percent, usd]) => ({ price: away(percent), size: cut(div(d(usd), mark), digits, true) }));
    const gone = (price: D): D => sum(this.taken.filter((t) => t.coin === coin && t.price === price && t.until > time).map((t) => t.size));
    return all
      .map((l) => ({ price: l.price, size: l.size - gone(l.price) }))
      .filter((l) => l.size > 0n && l.price > 0n)
      .sort((a, b) => (a.price === b.price ? 0 : a.price < b.price === ask ? -1 : 1));
  }
  take(coin: string, price: D, size: D): void {
    const now = this.now();
    for (let i = this.taken.length - 1; i >= 0; i -= 1) if ((this.taken[i]?.until ?? 0) <= now) this.taken.splice(i, 1);
    if (this.refillMs > 0) this.taken.push({ coin, price, size, until: now + this.refillMs });
  }

  // ---- accounts ----

  /** Made when it is first asked for: by a deposit, or by money from somebody else. */
  account(address: string): Account {
    const key = address.toLowerCase();
    let found = this.accounts.get(key);
    if (!found) this.accounts.set(key, (found = new Account(key, this.change)));
    return found;
  }
  known(address: string, change = this.change): Account | null {
    const found = this.accounts.get(address.toLowerCase());
    return found !== undefined && found.since <= change ? found : null;
  }
  upnl(coin: string, p: Position, change = this.change): D {
    const mark = this.mark(coin, change);
    return mul(p.size > 0n ? mark - p.entry : p.entry - mark, abs(p.size));
  }
  /** All the money the account would have if everything were closed at the marks. */
  value(account: Account, change = this.change): D {
    return account.cash.at(change) + sum([...account.positions.at(change)].map(([coin, p]) => this.upnl(coin, p, change)));
  }
  /** Without isolated positions and what is set aside for them. */
  crossValue(account: Account, change = this.change): D {
    const all = [...account.positions.at(change)];
    const shared = all.filter(([, p]) => p.isolated === null);
    return account.cash.at(change) - sum(all.map(([, p]) => p.isolated ?? 0n)) + sum(shared.map(([coin, p]) => this.upnl(coin, p, change)));
  }
  marginOf(coin: string, { size, leverage, change = this.change }: { size: D; leverage: number; change?: number | undefined }): D {
    return mul(abs(size), this.mark(coin, change)) / BigInt(leverage);
  }
  crossMargin(account: Account, change = this.change): D {
    const shared = [...account.positions.at(change)].filter(([, p]) => p.isolated === null);
    return sum(shared.map(([coin, p]) => this.marginOf(coin, { size: p.size, leverage: p.leverage, change })));
  }
  /** Half the margin at the highest leverage the market allows. */
  maintenance(coin: string, p: Position, change = this.change): D {
    return this.marginOf(coin, { size: p.size, leverage: this.market(coin)?.maxLeverage ?? 1, change }) / 2n;
  }
  setPosition(account: Account, coin: string, position: Position | null): void {
    const all = new Map(account.positions.now);
    if (position === null || position.size === 0n) all.delete(coin);
    else all.set(coin, position);
    account.positions.set(this.change, all);
  }

  /** Every order the venue knows of an account, oldest first. */
  ordersOf(account: Account, change = this.change): Order[] {
    return [...account.orders.values()].filter((o) => o.since <= change).map((o) => o.kept.at(change));
  }
  /** Orders that rest at the venue: limit orders on the book, and stops that wait. */
  resting(account: Account, change = this.change): Order[] {
    return this.ordersOf(account, change).filter((o) => o.status === 'open');
  }
  keepOrder(account: Account, order: Order): Order {
    const known = account.orders.get(order.oid);
    if (known) known.kept.set(this.change, order);
    else account.orders.set(order.oid, { since: this.change, kept: new Kept(order) });
    return order;
  }
  newOid(): number {
    return (this.oids += 1);
  }
  newTid(): number {
    return (this.tids += 1);
  }
  hash(): string {
    return `0x${(this.hashes += 1).toString(16).padStart(64, '0')}`;
  }

  private row<T>(row: T, lateMs: number): Row<T> {
    return { change: this.change, time: this.now(), shownAt: this.now() + lateMs, row };
  }
  addFill(account: Account, row: Record<string, unknown>): void {
    account.fills.push(this.row(row, this.late.fillsMs));
  }
  addLedger(account: Account, delta: Record<string, unknown>, hash = this.hash()): void {
    account.ledger.push(this.row({ time: this.now(), hash, delta }, this.late.ledgerMs));
  }
  addTrade(row: Record<string, unknown>): void {
    this.trades.push(this.row(row, 0));
  }

  // ---- what tests do ----

  /** Money moves without a trade. `delta` is the ledger's row; null: the ledger never shows it. Below zero it goes out. */
  moveMoney(
    address: string,
    {
      usdc,
      delta = { type: 'deposit' },
      hash,
    }: { usdc: string; delta?: Record<string, unknown> | null | undefined; hash?: string | undefined },
  ): void {
    this.step(() => {
      const account = this.account(address);
      const amount = d(usdc);
      account.cash.set(this.change, account.cash.now + amount);
      account.net += amount;
      if (delta) this.addLedger(account, { usdc: text(abs(amount)), ...delta }, hash);
      this.note('money moved', account, { usdc: text(amount), text: delta ? String(delta.type) : 'never listed' });
    });
  }
  deposit(address: string, usdc: string): void {
    this.moveMoney(address, { usdc, delta: { type: 'deposit' } });
  }
  /** The hour's funding for one market: a positive rate is paid by longs to shorts. */
  payFunding(coin: string, rate: string): void {
    this.step(() => {
      const [mark, share] = [this.mark(coin), d(rate)];
      this.fundingRates.get(coin)?.push(this.row({ coin, fundingRate: rate, premium: '0.0', time: this.now() }, 0));
      for (const account of this.accounts.values()) {
        const p = account.positions.now.get(coin);
        if (!p) continue;
        const usdc = -mul(mul(p.size, mark), share);
        account.cash.set(this.change, account.cash.now + usdc);
        if (p.isolated !== null) this.setPosition(account, coin, { ...p, isolated: p.isolated + usdc });
        const delta = { type: 'funding', coin, usdc: text(usdc), szi: text(p.size), fundingRate: rate, nSamples: null };
        account.funding.push(this.row({ time: this.now(), hash: `0x${'0'.repeat(64)}`, delta }, this.late.fundingMs));
        this.note('funding', account, { coin, usdc: text(usdc) });
      }
    });
  }
  setBook(coin: string, book: OwnBook | null): void {
    this.step(() => this.books.get(coin)?.set(this.change, book));
  }
  approveBuilder(address: string, builder: string, fee: number): void {
    this.step(() => {
      const { approvals } = this.account(address);
      approvals.set(this.change, new Map(approvals.now).set(builder.toLowerCase(), fee));
    });
  }
  setMode(address: string, mode: string): void {
    this.step(() => this.account(address).mode.set(this.change, mode));
  }
  addRewards(address: string, usdc: string): void {
    this.step(() => {
      const { rewards } = this.account(address);
      rewards.set(this.change, rewards.now + d(usdc));
    });
  }

  // ---- what tests ask ----

  note(what: string, account: Account | null, more: Partial<Happening> = {}): void {
    const after =
      account && more.coin !== undefined
        ? { position: text(account.positions.now.get(more.coin)?.size ?? 0n), covered: text(this.covered(account, more.coin)) }
        : {};
    this.log.push({ n: this.log.length + 1, at: this.now(), what, ...(account ? { user: account.address } : {}), ...more, ...after });
  }
  /** The size of the stops that would close a position. */
  covered(account: Account, coin: string): D {
    const size = account.positions.now.get(coin)?.size ?? 0n;
    return sum(
      this.resting(account)
        .filter((o) => o.coin === coin && o.reduceOnly && o.trigger !== null && o.buy === size < 0n)
        .map((o) => o.size),
    );
  }
  /** What an account really holds, whatever any server shows. */
  truth(address: string) {
    const account = this.account(address);
    const positions = [...account.positions.now].map(([coin, p]) => ({
      [coin]: {
        size: text(p.size),
        entry: text(p.entry),
        mark: text(this.mark(coin)),
        covered: text(this.covered(account, coin)),
        isIsolated: p.isolated !== null,
      },
    }));
    const none: Record<string, { size: string; entry: string; mark: string; covered: string; isIsolated: boolean }> = {};
    return {
      value: text(this.value(account)),
      cash: text(account.cash.now),
      net: text(account.net),
      rewards: text(account.rewards.now),
      positions: Object.assign(none, ...positions),
      resting: this.resting(account).map((o) => ({
        oid: o.oid,
        cloid: o.cloid,
        coin: o.coin,
        buy: o.buy,
        size: text(o.size),
        price: text(o.trigger ?? o.price),
        reduceOnly: o.reduceOnly,
        isStop: o.trigger !== null,
      })),
    };
  }
}

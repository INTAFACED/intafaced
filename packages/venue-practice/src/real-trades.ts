import { AddressReader, AddressReaderError, type RealCoins, type RealFill, type RealFunding } from '@intafaced/address-reader';
import { sum, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  fundingMatchesTrade,
  fundingUnclear,
  type AccountTrades,
  type AccountTradesAsk,
  type AccountTradesFailure,
  type AccountWholeTrade,
} from '@intafaced/venue-contracts';
import { fundingWindow, heldFrom, tripsOf, type WholeTrade } from './before.js';
import { ASSET } from './engine.js';
import { symbolOf } from './market.js';
import { isCoin } from './past.js';

/**
 * Every finished trade in futures of a public address, for whoever only looks: what made that account money and what lost it. The newest come after one
 * question, then the older ones, then what holding them cost. Nothing here can become an account of anybody, and nothing can be sent from it.
 *
 * Whose address somebody pasted is their private matter: it stands in this memory for a quarter of an hour, in no file, no log line and no error.
 */
export type TradeReads = Pick<AddressReader, 'coins' | 'fills' | 'fillsByTime' | 'funding' | 'role' | 'others'>;

interface Deps {
  readonly now: () => number;
  readonly warn: (message: string) => void;
}

/** External: the exchange tells 2,000 fills at once, and of a busy account no more than the newest ones. */
const PAGES = 10;
const KEPT_MS = 15 * 60_000;
const KEPT_MOST = 300;
/** Whoever opens the same address on a second screen in this time gets the same reading. A busy account takes a minute of what the exchange allows. */
const SHARED_MS = 5 * 60_000;
const LINE_MOST = 40;
/** The first answer costs a fifth of what such readings may ask in a minute, and all of a busy account as much as two minutes hold. */
const [FIRST_AT_ONCE, REST_AT_ONCE] = [3, 1];

type Told = Omit<AccountTrades, 'trades'> & { readonly trades: readonly AccountWholeTrade[] };
/** One reading of one address. What stands in it is public, so everybody who asks for this address is told the same. */
interface Job {
  readonly startedAt: number;
  told: Told;
}
interface Asked {
  readonly at: number;
  readonly typed: string;
  readonly job: Job;
}
interface Fills {
  readonly lines: readonly RealFill[];
  readonly coins: RealCoins;
}
const NOTHING: Told = {
  address: '',
  byKey: false,
  others: [],
  state: 'reading',
  failure: null,
  version: 0,
  coming: null,
  tradesFrom: null,
  trades: [],
  cut: 0,
  open: 0,
  apartResult: ZERO,
  fundingApart: null,
  coinFills: 0,
  olderUnread: false,
};

/** What these fills come to, with nothing left out unsaid: all trades and `apartResult` together are every fill after its dollar fee. */
export function tradesOf(
  fills: readonly RealFill[],
  coins: RealCoins,
): Pick<Told, 'trades' | 'cut' | 'open' | 'apartResult' | 'coinFills' | 'tradesFrom'> & { readonly whole: readonly WholeTrade[] } {
  const futures = fills.filter((one) => !isCoin(one, coins));
  const { closed, cut, open } = tripsOf(futures);
  const forced = new Set(futures.flatMap(({ liquidates, coin, atMs }) => (liquidates ? [`${symbolOf(coin)}:${atMs}`] : [])));
  const all = sum(futures.map(({ made, fee, feeCoin }) => (made ?? ZERO) - (feeCoin === ASSET ? fee : ZERO)));
  return {
    whole: closed,
    trades: closed.map((one) => ({ ...one, liquidated: forced.has(`${one.symbol}:${one.filledAt.getTime()}`) })).reverse(),
    cut,
    open,
    apartResult: all - sum(closed.map(({ result }) => result)),
    coinFills: fills.length - futures.length,
    tradesFrom: fills[0] ? new Date(fills[0].atMs) : null,
  };
}

const HOUR_MS = 3_600_000;
/** Holding is paid for on the hour, and written down some milliseconds behind it. In that moment nobody can say which came first. */
const ON_THE_HOUR_MS = 10_000;

export interface Held {
  readonly heldPaid: Amount;
  /** False: on some of its days another trade stood in the same market, or an hour isn't told. What isn't surely its own is in none. */
  readonly whole: boolean;
}
/**
 * What holding each of these trades cost, and what is in none of them. The exchange sums older hours up to a day, so a day on which two trades stood in
 * one market is one figure for both: it is given to neither and stands in `apart`. Trades and `apart` together are every row. `closed`: the oldest end first.
 */
export function fundingFor(
  closed: readonly WholeTrade[],
  rows: readonly RealFunding[],
): { readonly of: ReadonlyMap<WholeTrade, Held>; readonly apart: Amount } {
  const of = new Map<WholeTrade, Held>();
  const [lines, trades] = [new Map<string, RealFunding[]>(), new Map<string, WholeTrade[]>()];
  const put = <T>(all: Map<string, T[]>, symbol: string, one: T): void => {
    const known = all.get(symbol);
    if (known) known.push(one);
    else all.set(symbol, [one]);
  };
  for (const row of [...rows].sort((a, b) => a.atMs - b.atMs)) put(lines, symbolOf(row.coin), row);
  for (const one of closed) put(trades, one.symbol, one);
  const span = ({ side, filledAt, trade }: WholeTrade) => ({ side, openedAt: trade.openAt.getTime(), closedAt: filledAt.getTime() });
  const hours = (a: number, b: number): number => Math.max(0, Math.floor(b / HOUR_MS) - Math.floor(a / HOUR_MS));
  for (const [symbol, all] of trades) {
    const paid = lines.get(symbol) ?? [];
    const spans = all.map((one) => ({ ...span(one), from: heldFrom(one) }));
    let begins = 0;
    all.forEach((one, i) => {
      // An account holds one position in a market, so its trades there follow each other. Only those that share a day with this one can share a row.
      const [from, own] = [heldFrom(one), span(one)];
      while ((paid[begins]?.atMs ?? from) < from) begins += 1;
      const beside: ReturnType<typeof span>[] = [];
      for (let k = i - 1, near = spans[k]; near && near.closedAt >= from; near = spans[--k]) beside.push(near);
      for (let k = i + 1, near = spans[k]; near && near.from <= own.closedAt; near = spans[++k]) beside.push(near);
      let [amount, known, shared] = [ZERO, 0, false];
      for (let n = begins, row = paid[n]; row && row.atMs <= own.closedAt; row = paid[++n]) {
        const window = fundingWindow(row);
        shared ||= row.amount !== ZERO && fundingUnclear(window, own, beside);
        if (!fundingMatchesTrade(window, own, beside)) continue;
        amount += row.amount;
        known += row.samples ?? 1;
      }
      const [least, most] = [hours(own.openedAt, own.closedAt - ON_THE_HOUR_MS), hours(own.openedAt - ON_THE_HOUR_MS, own.closedAt)];
      of.set(one, { heldPaid: amount, whole: !shared && known >= least && known <= most });
    });
  }
  return { of, apart: sum(rows.map(({ amount }) => amount)) - sum([...of.values()].map(({ heldPaid }) => heldPaid)) };
}

/** So many at once, and the others in the order in which they came. */
class Gate {
  private free: number;
  private readonly line: (() => void)[] = [];
  constructor(most: number) {
    this.free = most;
  }
  get waiting(): number {
    return this.line.length;
  }
  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.free > 0) this.free -= 1;
    else await new Promise<void>((go) => this.line.push(go));
    try {
      return await work();
    } finally {
      const next = this.line.shift();
      if (next) next();
      else this.free += 1;
    }
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class RealTrades {
  private readonly asked = new Map<string, Asked>();
  private readonly first = new Gate(FIRST_AT_ONCE);
  private readonly rest = new Gate(REST_AT_ONCE);

  constructor(
    private readonly reads: TradeReads,
    private readonly deps: Deps,
  ) {}

  /** The same address again within its quarter of an hour is the same wish, unless it failed. Null: nothing was asked for, or it is forgotten. */
  tell(visitor: string, { address: typed, seen }: AccountTradesAsk): AccountTrades | null {
    const address = typed === null ? null : (AddressReader.address(typed) ?? typed);
    const now = this.deps.now();
    for (const [name, { at }] of this.asked) if (now - at > KEPT_MS) this.asked.delete(name);
    let asked = this.asked.get(visitor) ?? null;
    if (address !== null && (asked?.typed !== address || asked.job.told.state === 'failed')) asked = this.begin(visitor, address);
    if (!asked) return null;
    const { job } = asked;
    return job.told.version === seen ? { ...job.told, trades: null } : job.told;
  }

  private begin(visitor: string, typed: string): Asked {
    const address = AddressReader.address(typed);
    const now = this.deps.now();
    const known = address === null ? undefined : this.shared(address, now);
    const job: Job = known ?? { startedAt: now, told: { ...NOTHING, address: address ?? '' } };
    const asked: Asked = { at: now, typed: address ?? typed, job };
    this.asked.delete(visitor);
    this.asked.set(visitor, asked);
    for (const oldest of this.asked.keys()) {
      if (this.asked.size <= KEPT_MOST) break;
      this.asked.delete(oldest);
    }
    if (known) return asked;
    if (address === null) this.fail(job, 'not_an_address');
    else if (this.first.waiting >= LINE_MOST) this.fail(job, 'too_many_waiting');
    else void this.read(job, address, () => [...this.asked.values()].some((one) => one.job === job));
    return asked;
  }
  /** The reading of this address that somebody still has, unless it is old or a part of it is missing. */
  private shared(address: string, now: number): Job | undefined {
    return [...this.asked.values()].find(
      ({ typed, job }) => typed === address && now - job.startedAt < SHARED_MS && job.told.state !== 'failed' && !job.told.olderUnread,
    )?.job;
  }

  private change(job: Job, more: Partial<Told>): void {
    job.told = { ...job.told, ...more, version: job.told.version + 1 };
  }
  private fail(job: Job, failure: AccountTradesFailure): void {
    this.change(job, { state: 'failed', failure });
  }

  /** `wanted`: they asked for no other address since. What nobody waits for any more isn't asked for. */
  private async read(job: Job, typed: string, wanted: () => boolean): Promise<void> {
    try {
      const found = await this.first.run(async () => (wanted() ? this.newest(job, typed) : null));
      if (!found) return;
      const { address, coins, lines, fromMs } = found;
      this.show(job, found, fromMs === null ? 'funding' : 'older');
      await this.rest.run(async () => {
        if (!wanted()) return;
        let all = lines;
        if (fromMs !== null) {
          // What the first answer told is right without them. So when they don't come, it says from which day on it is whole.
          const older = await this.older(address, fromMs).catch((error: unknown) => this.missed('older trades', error));
          if (older) all = [...older, ...lines];
          else job.told = { ...job.told, olderUnread: true };
          if (!wanted()) return;
        }
        const closed = this.show(job, { lines: all, coins }, 'funding');
        await this.withFunding(job, address, closed);
      });
    } catch (error) {
      this.missed('trades', error);
      this.fail(job, error instanceof AddressReaderError && error.code !== 'unreadable' ? 'no_answer' : 'unreadable');
    }
  }

  private missed(what: string, error: unknown): null {
    this.deps.warn(`${what} of a public address were not read: ${messageOf(error)}`);
    return null;
  }

  private show(job: Job, { lines, coins }: Fills, coming: AccountTrades['coming']): readonly WholeTrade[] {
    const { whole, ...told } = tradesOf(lines, coins);
    this.change(job, { ...told, state: 'here', coming });
    return whole;
  }

  /** The newest fills. Null: there are none, and why is said. An address that only trades for somebody has none of its own, so theirs are read. */
  private async newest(job: Job, typed: string) {
    const read = async (address: string) => {
      const [{ lines, fromMs }, coins] = await Promise.all([this.reads.fills(address, 'person'), this.reads.coins()]);
      return { address, lines, fromMs, coins };
    };
    const found = await read(typed);
    if (found.lines.length > 0) return found;
    const role = await this.reads.role(typed);
    const address = role.is === 'trading key' ? role.of : typed;
    if (address !== typed) {
      this.change(job, { address, byKey: true });
      const theirs = await read(address);
      if (theirs.lines.length > 0) return theirs;
    }
    this.change(job, { others: await this.reads.others(address) });
    this.fail(job, 'no_trades');
    return null;
  }

  /** Everything the exchange still tells from before the newest answer, the oldest first. Null: a part of it is out of reach. */
  private async older(address: string, knownMs: number): Promise<readonly RealFill[] | null> {
    const found: RealFill[] = [];
    let from = 0;
    for (let page = 0; page < PAGES; page += 1) {
      const {
        lines,
        truncated,
        wholeBeforeMs = from,
      } = await this.reads.fillsByTime(address, { fromMs: from, untilMs: knownMs - 1 }, { turn: 'person' });
      if (!truncated) return [...found, ...lines];
      // A single moment with more fills than one answer holds: nothing here gets past it.
      if (wholeBeforeMs <= from) return null;
      found.push(...lines.filter(({ atMs }) => atMs < wholeBeforeMs));
      from = wholeBeforeMs;
    }
    return null;
  }

  private async withFunding(job: Job, address: string, closed: readonly WholeTrade[]): Promise<void> {
    const fromMs = closed.reduce((first, one) => Math.min(first, heldFrom(one)), Number.POSITIVE_INFINITY);
    const rows = Number.isFinite(fromMs)
      ? await this.reads
          .funding(address, { fromMs, untilMs: this.deps.now() }, 'person')
          .catch((error: unknown) => this.missed('funding payments', error))
      : [];
    if (!rows) return this.change(job, { coming: null });
    const { of, apart } = fundingFor(closed, rows);
    // The same trades, told the newest first.
    const trades = job.told.trades.map((one, i) => {
      const whole = closed.at(-1 - i);
      const held = whole && of.get(whole);
      return held ? { ...one, held } : one;
    });
    this.change(job, { trades, coming: null, fundingApart: apart });
  }
}

/**
 * The desk of a past moment. Everything a box can ask for answers as of that moment: prices out of the `Tape`, money out of a practice account in this
 * page. Nothing in here can reach an account, and what the past doesn't tell (the book, the trades, funding) is absent or says so.
 */
import { cmp, div, isZero, mul, round, sub, toStep } from '../../../base/dec.ts';
import type {
  Account,
  Dec,
  Draft,
  Known,
  Live,
  Market,
  MarketId,
  Plug,
  Preview,
  Quote,
  Reviewed,
  Step,
  Time,
  WhatIf,
} from '../../../plug.ts';
import type { PastPart } from '../../../plug/past.ts';
import type { ReplayMarketInfo, ReplayScenarioPublic } from '../../../plug/replay.ts';
import { createReplayPlug } from '../../replay/replay-plug.ts';
import { closes, opens } from '../chart/steps.ts';
import { PastAccount, type Terms } from './account.ts';
import { openKept, type Kept } from '../chart/drawings.ts';
import { Tape } from './tape.ts';

/** A desk counts a price as of now for so long. The moment stands still while somebody thinks, and its prices are right all that time. */
const FRESH_MS = 5_000;

/** What of their own desk comes along. They change a copy: what they arrange or draw in a replay goes with it. */
const THEIRS = /^(?:desk:(?:boxes|desk|chart|drawings|keys|order-|my-layouts|links)|height-|.*:order-unit$)/;
/** Their drawings, without those that stand on a later candle: a line between next week's highs would tell them where those are. */
export const drawnUntil = (kept: readonly Kept[], at: Time): readonly Kept[] =>
  openKept(kept).list.filter((one) => one.at.every((spot) => spot.t < at));

/** So many markets have their prices from the start: the lists and the small charts of a desk show that many. */
const AT_HAND = 10;
/** What an order costs them, as the ticket of now says it: a taker at the market, a maker far from it. Null: it can't be said. */
function costsOf(real: Plug, market: MarketId): Terms['costs'] | null {
  const now = real.quote(market).read();
  const list = real.markets.read(),
    steps = 'value' in list ? list.value.find((m) => m.id === market) : undefined;
  if (!('value' in now) || !steps) return null;
  // Far below the market and on a step of it: the ticket says no fee for a price that nobody could order at.
  const low = mul(now.value.mark, '0.9', 'floor'),
    far = toStep(low, steps.priceStep(low), 'floor');
  const rate = (kind: 'market' | 'limit'): Dec | null => {
    const draft: Draft = { do: 'open', market, side: 'long', kind, size: { in: 'quote', amount: '10000' }, stop: 'none', target: 'none' },
      { fee, size, price, worst } = real.preview(kind === 'limit' ? { ...draft, price: far } : draft);
    // The ticket counts the fee at the worst price that the order may get.
    const at = worst ?? price;
    return fee && size && at && !isZero(size) && !isZero(at)
      ? round(div(mul(fee, '10000', 'half-up'), mul(size, at, 'half-up'), 'half-up'), 2, 'half-up')
      : null;
  };
  const [taker, maker] = [rate('market'), rate('limit')];
  return taker && maker ? { taker, maker } : null;
}
/** A value of the moment: worked out again when something moved, and never older than the desk allows. */
class Now<T> implements Live<T> {
  private said: Known<T> | null = null;
  private readonly ears = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly work: () => T | null;
  private readonly why: string;
  constructor(work: () => T | null, why = '') {
    this.work = work;
    this.why = why;
  }
  read = (): Known<T> => {
    if (!this.said) {
      const value = this.work();
      this.said =
        value === null ? (this.why ? { is: 'unknown', why: this.why } : { is: 'loading' }) : { is: 'known', value, at: Date.now() };
    }
    return this.said;
  };
  watch = (hear: () => void): (() => void) => {
    this.ears.add(hear);
    this.timer ??= setInterval(() => this.again(), FRESH_MS);
    return () => {
      this.ears.delete(hear);
      if (this.ears.size) return;
      clearInterval(this.timer);
      this.timer = undefined;
    };
  };
  again(): void {
    this.said = null;
    for (const hear of [...this.ears]) hear();
  }
}
/** Whose prices a desk shows before anybody picks a market: what they watch and what is traded most. */
function atHand(real: Plug): readonly MarketId[] {
  const quotes = real.quotes.read(),
    list = real.watchlist.read(),
    traded =
      'value' in quotes
        ? Object.entries(quotes.value)
            .filter(([id, one]) => id.endsWith('-PERP') && !id.includes(':') && one.volume24h)
            .sort(([, a], [, b]) => Number(b.volume24h) - Number(a.volume24h))
            .map(([id]) => id)
        : [];
  return [...new Set([...traded.slice(0, 4), ...('value' in list ? list.value : [])])];
}
const fixed = <T>(value: T): Live<T> => {
  const said: Known<T> = { is: 'known', value, at: Date.now() };
  return { read: () => said, watch: () => () => {} };
};

export interface PastDesk {
  readonly plug: Plug;
  readonly market: MarketId;
  readonly tape: Tape;
  readonly account: PastAccount;
  /** One step of this length, or as much of it as is here. False: the next candle is still on its way, or there is none. */
  on(step: Step): boolean;
  /** Something changed: the moment, the candles or the practice account. */
  watch(hear: () => void): () => void;
  /** Counts those changes. */
  readonly turn: () => number;
  /** While somebody reads a review the moment stands still. */
  hold: (() => void) | null;
  /** Nobody could say what an order costs, so no fee is counted. */
  readonly free: boolean;
}

export function createPastDesk(
  real: Plug,
  source: PastPart,
  market: MarketId,
  step: Step,
  at: Time,
  clock: () => Time = Date.now,
): PastDesk {
  const theirs = ((): readonly Market[] => {
      const list = real.markets.read();
      return 'value' in list ? list.value : [];
    })(),
    // Nobody can say which of them were closed then. Here they all take a practice order.
    markets = theirs.map((m): Market => ({ ...m, open: true, closed: null })),
    byId = new Map(markets.map((m) => [m.id, m])),
    tape = new Tape(source, market, step, at, clock),
    costs = new Map<MarketId, Terms['costs']>(),
    costOf = (id: MarketId) => {
      const had = costs.get(id);
      if (had) return had;
      const now = costsOf(real, id);
      if (now) costs.set(id, now);
      return now;
    },
    account = new PastAccount((id) => ({
      maxLeverage: byId.get(id)?.maxLeverage ?? 1,
      lot: byId.get(id)?.sizeStep ?? '0.0001',
      costs: costOf(id) ?? { maker: '0', taker: '0' },
    })),
    seen = new Set<MarketId>([market, ...atHand(real)].slice(0, AT_HAND).filter((id) => byId.has(id))),
    ears = new Set<() => void>();
  let turn = 0,
    // Only these undo a review: another moment, or something that the account did. More candles of before don't.
    changed = 0,
    stood = at;
  const info = (id: MarketId): ReplayMarketInfo | null => {
    const m = byId.get(id),
      price = tape.price(id),
      cost = costOf(id);
    return m && price
      ? {
          symbol: id,
          coin: m.base,
          szDecimals: 0,
          maxLeverage: m.maxLeverage ?? 1,
          onlyIsolated: false,
          // The step of a price grows with the price. Of almost nothing it is the smallest one.
          tickSize: m.priceStep('0.000000000001'),
          lotSize: m.sizeStep,
          markPrice: price,
          // How far bid and ask stood apart isn't kept, so everything fills at the candle's own price.
          bid: price,
          ask: price,
          makerFeeBps: cost?.maker ?? '0',
          takerFeeBps: cost?.taker ?? '0',
          platformFeeBps: '0',
        }
      : null;
  };
  const scenario = (): ReplayScenarioPublic => ({
    id: 'past',
    title: '',
    subtitle: '',
    source: 'practice',
    address: null,
    startMs: tape.at,
    endMs: tape.at,
    primaryMarket: market,
    markets: [...seen].flatMap((id) => info(id) ?? []),
    leadCandles: [],
    startEquity: account.equity,
    startCash: account.cash,
    free: account.free,
    marginUsed: account.used,
    openProfit: account.profit,
    makerFeeBps: '0',
    takerFeeBps: '0',
    positions: account.positions,
    orders: account.orders,
    ordersWhole: true,
    gaps: [],
  });
  // The ticket, the exits and the review ask the same stand-in that the recorded trades use. It knows one moment, so each moment has its own.
  let stands: { readonly turn: number; readonly plug: Plug } | null = null;
  const inner = (): Plug => {
    if (stands?.turn !== turn) {
      stands = {
        turn,
        plug: createReplayPlug({
          scenario: scenario(),
          says: () => 'Practice in a replay. It fills at the price of the candle; what the book held then isn’t known.',
          onDecision: async (decision) => {
            const words = decision && account.decide(decision, tape.at);
            if (words) return { ok: false, words };
            changed++;
            moved();
            return { ok: true };
          },
        }),
      };
    }
    return stands.plug;
  };
  const valueOf = <T>(live: Live<T>): T | null => {
      const now = live.read();
      return 'value' in now ? now.value : null;
    },
    nows: Now<unknown>[] = [],
    now = <T>(work: () => T | null, why?: string): Now<T> => {
      const one = new Now(work, why);
      nows.push(one as Now<unknown>);
      return one;
    };
  const quoteOf = (id: MarketId): Quote | null => {
    const mark = tape.price(id);
    if (!mark) return null;
    const { from, high, low, volume } = tape.day(id);
    return {
      mark,
      last: mark,
      index: null,
      bid: null,
      ask: null,
      change24h: from && !isZero(from) ? div(sub(mark, from), from, 'half-up') : null,
      high24h: high,
      low24h: low,
      volume24h: volume === null ? null : volume.toFixed(0),
      openInterest: null,
      funding: null,
    };
  };
  const quotes = new Map<MarketId, Live<Quote>>(),
    shelves = new Map<string, Live<unknown> & { set(next: unknown): void }>();

  function prices(): void {
    for (const id of seen) {
      const price = tape.price(id);
      if (price) account.sees(id, price);
    }
  }
  function moved(): void {
    turn++;
    for (const one of nows) one.again();
    for (const hear of [...ears]) hear();
  }
  tape.watch(() => {
    if (tape.at !== stood) changed++;
    stood = tape.at;
    prices();
    moved();
  });
  prices();

  const sealed = new WeakMap<Reviewed, { readonly by: Plug; readonly from: number }>();
  const begun = [...seen];
  let whole = false;
  const plug: Plug = {
    mode: 'practice',
    get replayAt() {
      return tape.at;
    },
    who: fixed({ as: 'person', name: null, blocked: null }),
    markets: now(() => markets),
    // The desk gives its small charts the most traded markets as soon as there are prices. With only the first one here, each showed that one.
    quotes: now(() => {
      whole ||= begun.every((id) => tape.settled(id));
      return whole ? Object.fromEntries([...seen].flatMap((id) => (quoteOf(id) ? [[id, quoteOf(id)!] as const] : []))) : null;
    }),
    quote(id) {
      let one = quotes.get(id);
      if (!one) quotes.set(id, (one = now(() => quoteOf(id))));
      return one;
    },
    book: () => inner().book(market),
    prints: () => inner().prints(market),
    candles(id, size) {
      // A market that somebody looks at here has prices from then on, also in the lists and for an order.
      seen.add(id);
      tape.price(id);
      return tape.candles(id, size);
    },
    account: now((): Account => ({
      equity: account.equity,
      free: account.free,
      withdrawable: '0',
      unread: ['withdrawable'],
      marginUsed: account.used,
      openProfit: account.profit,
      inTrading: account.equity,
    })),
    worth: () => fixed([]),
    change: (range, of) => inner().change(range, of),
    holdings: now(() => valueOf(inner().holdings)),
    positions: now(() => valueOf(inner().positions)?.map((one) => ({ ...one, openedAt: account.openedAt(one.market) })) ?? null),
    orders: now(
      () => valueOf(inner().orders)?.map((one) => ({ ...one, at: account.orders.find((x) => x.id === one.id)?.at ?? one.at })) ?? null,
    ),
    fills: now(() => account.fills),
    trades: now(() => account.trades),
    events: fixed([]),
    dangers: fixed([]),
    holds: fixed([]),
    watchlist: ((): Plug['watchlist'] => {
      const was = real.watchlist.read(),
        mine = shelf<readonly MarketId[]>('watchlist', 'value' in was ? was.value : [market]);
      return mine;
    })(),
    kept<T>(name: string, first: T) {
      const had = shelves.get(name);
      if (had) return had as Live<T> & { set(next: T): void };
      let value = first;
      if (THEIRS.test(name)) {
        const was = real.kept?.(name, first).read();
        if (was && 'value' in was) value = was.value;
        if (name.startsWith('desk:drawings:')) value = drawnUntil(value as readonly Kept[], at) as T;
      }
      return shelf(name, value);
    },
    preview: (draft) => withEnd(draft, inner().preview(draft)),
    whatIf: (prices) => withStops(prices),
    say: (...a) => inner().say(...a),
    async review(draft) {
      desk.hold?.();
      const by = inner(),
        from = changed,
        said = await by.review(draft);
      if (!('refused' in said)) sealed.set(said, { by, from });
      return said;
    },
    async send(reviewed, underway) {
      const its = sealed.get(reviewed);
      if (its?.from !== changed) return { result: 'refused', code: 'replay.moved', words: 'The replay has moved on. Review it again.' };
      return its.by.send(reviewed, underway);
    },
  };
  function shelf<T>(name: string, first: T): Live<T> & { set(next: T): void } {
    let said: Known<T> = { is: 'known', value: first, at: Date.now() };
    const hears = new Set<() => void>(),
      one = {
        read: () => said,
        watch(hear: () => void) {
          hears.add(hear);
          return () => void hears.delete(hear);
        },
        set(next: T) {
          said = { is: 'known', value: next, at: Date.now() };
          for (const hear of [...hears]) hear();
        },
      };
    shelves.set(name, one as Live<unknown> & { set(next: unknown): void });
    return one;
  }
  /** Where the exchange would end it with this order in it: the order is tried on a copy of the practice account. */
  function withEnd(draft: Draft, was: Preview): Preview {
    if (draft.do !== 'open' || !was.size || was.problems.some((one) => one.weight === 'stops')) return was;
    const then = account.copy(),
      end = (of: PastAccount) => of.positions.find((one) => one.symbol === draft.market),
      before = end(account);
    then.decide(
      {
        kind: 'open',
        symbol: draft.market,
        side: draft.side,
        size: was.size,
        orderType: 'market',
        price: null,
        leverage: draft.leverage ? Math.round(Number(draft.leverage)) : null,
        stopPrice: null,
        targetPrice: null,
        reduceOnly: !!draft.closesOnly,
      },
      tape.at,
    );
    const after = end(then);
    return {
      ...was,
      liquidation: { before: before?.liquidationPrice ?? null, after: after?.liquidationPrice ?? null },
      ...(after?.noLiquidation ? { noLiquidationAfter: true } : {}),
    };
  }
  /** At another price a trade has ended at the stop that stands before it. */
  function withStops(prices: Readonly<Record<MarketId, Dec>>): WhatIf {
    const ended = new Map<MarketId, Dec>();
    for (const one of valueOf(inner().positions) ?? []) {
      const to = prices[one.market],
        stop = one.stop?.trigger,
        past = (end: Dec | null): boolean => !!to && !!end && (one.side === 'long' ? cmp(to, end) <= 0 : cmp(to, end) >= 0),
        first = !one.liquidation || !stop || (one.side === 'long' ? cmp(stop, one.liquidation) > 0 : cmp(stop, one.liquidation) < 0);
      if (stop && !one.stop?.bare && past(stop) && first) ended.set(one.market, stop);
    }
    const is = inner().whatIf({ ...prices, ...Object.fromEntries(ended) });
    return ended.size
      ? {
          ...is,
          positions: is.positions.map((one) =>
            ended.has(one.market) ? { ...one, ends: 'stop' as const, price: ended.get(one.market)! } : one,
          ),
        }
      : is;
  }
  const desk: PastDesk = {
    plug,
    market,
    tape,
    account,
    hold: null,
    on: (size) => tape.on(closes(opens(tape.at, size), size), (id, candle) => account.meets(id, candle, candle.t)),
    watch(hear) {
      ears.add(hear);
      return () => void ears.delete(hear);
    },
    turn: () => turn,
    get free() {
      return costOf(market) === null;
    },
  };
  return desk;
}

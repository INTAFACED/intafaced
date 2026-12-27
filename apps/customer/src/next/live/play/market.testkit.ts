/** A pretend real market for the account in the browser: the test says what the price is, and the page hears it as from the live lines. */
import type { VenueMarketState } from '@intafaced/contracts/trade-venue-door';
import type { RealMarket } from './exchange';

const state = (symbol: string, over: Partial<VenueMarketState> = {}): VenueMarketState => ({
  symbol,
  kind: 'perpetual',
  baseAsset: symbol.slice(0, -5),
  quoteAsset: 'USDC',
  tickSize: '0.1',
  priceSignificantFigures: 5,
  lotSize: '0.00001',
  status: 'trading',
  session: { known: false },
  listing: { opensAt: '2026-01-01T00:00:00.000Z', delistsAt: null, routing: 'show', open: true, delisted: false },
  maxLeverage: '40',
  marginModes: ['cross', 'isolated'],
  funding: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: '2026-12-27T04:00:00.000Z' },
  ...over,
});

export function pretendMarket() {
  const markets = [state('BTC-PERP'), state('ETH-PERP', { tickSize: '0.01', lotSize: '0.0001', maxLeverage: '25' })];
  const prices = new Map<string, { bid: string; ask: string; mark: string }>();
  const hears = new Set<() => void>();
  const books = new Map<string, Set<() => void>>();
  const bookOf = (symbol: string) => {
    const now = prices.get(symbol);
    return now ? { symbol, at: Date.now(), bids: [{ price: now.bid, amount: '1000' }], asks: [{ price: now.ask, amount: '1000' }] } : null;
  };
  const real: RealMarket = {
    markets: () => markets,
    limits: () => ({ marketSlippageBps: 50, closeSlippageBps: 1000 }),
    price: (symbol) => {
      const now = prices.get(symbol);
      return now ? { mark: now.mark, index: now.mark, live: true } : null;
    },
    watchBook(symbol, tell) {
      const go = () => tell(bookOf(symbol));
      const all = books.get(symbol) ?? new Set();
      books.set(symbol, all.add(go));
      if (prices.has(symbol)) go();
      return () => void all.delete(go);
    },
    watch(onChange) {
      hears.add(onChange);
      return () => void hears.delete(onChange);
    },
    history: {
      wideBook: () => Promise.reject(new Error('not here')),
      candles: () => Promise.resolve([]),
      candlesSoFar: () => Promise.resolve({ rows: [], wholeToMs: 0 }),
      fundingHistory: () => Promise.resolve([]),
    },
  };
  return {
    real,
    /** The market goes there: its book first, then its mark price. */
    to(symbol: string, bid: string, ask: string, mark = bid) {
      prices.set(symbol, { bid, ask, mark });
      for (const go of books.get(symbol) ?? []) go();
      for (const go of hears) go();
    },
    away(symbol: string) {
      prices.delete(symbol);
      for (const go of books.get(symbol) ?? []) go();
    },
  };
}

type Turn = (lock: unknown) => unknown;
interface Waits {
  readonly run: Turn;
  readonly done: (value: unknown) => void;
  readonly fail: (error: unknown) => void;
  readonly signal: AbortSignal | undefined;
}
/** The locks that all tabs of one browser share, as the browser hands them out: one at a time, in turn, and taken away by whoever steals one. */
export function browserLocks() {
  const names = new Map<string, { held: Waits | null; queue: Waits[] }>();
  const of = (name: string) => names.get(name) ?? names.set(name, { held: null, queue: [] }).get(name)!;
  const next = (name: string) => {
    const at = of(name);
    if (at.held) return;
    const one = at.queue.shift();
    if (!one) return;
    if (one.signal?.aborted) return next(name);
    at.held = one;
    const over = () => {
      if (at.held !== one) return;
      at.held = null;
      next(name);
    };
    void Promise.resolve()
      .then(() => one.run({ name }))
      .then(one.done, one.fail)
      .finally(over);
  };
  return {
    request(name: string, options: Turn | { steal?: boolean; signal?: AbortSignal; ifAvailable?: boolean }, then?: Turn): Promise<unknown> {
      const run = then ?? (options as Turn);
      const { steal, signal, ifAvailable } = typeof options === 'function' ? {} : options;
      const at = of(name);
      if (ifAvailable && (at.held || at.queue.length > 0)) return Promise.resolve(run(null));
      return new Promise((done, fail) => {
        const one = { run, done, fail, signal };
        signal?.addEventListener('abort', () => {
          if (at.held === one) return;
          at.queue = at.queue.filter((other) => other !== one);
          fail(signal.reason);
        });
        if (steal) {
          at.held?.fail(new DOMException('taken by another tab', 'AbortError'));
          at.held = null;
          at.queue.unshift(one);
        } else at.queue.push(one);
        next(name);
      });
    },
  };
}

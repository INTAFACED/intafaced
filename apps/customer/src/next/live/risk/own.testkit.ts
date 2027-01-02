/** A made-up account of the night, as our own services would show it. For every test that compares a reading from outside with the app's own. */
import { str } from '../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { RUN_BY_OTHERS, factsOf } from '../../night/facts';
import { judge } from '../../night/judge';
import { Exchange, NOW } from '../../night/storm.testkit';
import { HOUR } from '../../night/sums';
import type { MarketRules, Own } from './walk';

export const symbolOf = (coin: string) => (/^[@#]|\//.test(coin) ? coin : `${coin}-PERP`);
/** What was worked out for a thing once, kept for as long as the thing itself is there. */
function once<K extends object, V>(work: (of: K) => V): (of: K) => V {
  const known = new WeakMap<K, V>();
  return (of) => {
    if (!known.has(of)) known.set(of, work(of));
    return known.get(of)!;
  };
}

/**
 * An account is judged again and again while only its money changes, and its copies share their books. So each book is made exact once, and each
 * price once for every look.
 */
const books = new WeakMap<object, NonNullable<ReturnType<ReturnType<Exchange['reading']>['book']>>>();
const readingOf = Exchange.prototype.reading;
Exchange.prototype.reading = function reading(this: Exchange, now = NOW) {
  const all = readingOf.call(this, now);
  const prices = new Map<string, ReturnType<typeof all.look.live>>();
  const live = (id: string) => {
    if (!prices.has(id)) prices.set(id, all.look.live(id));
    return prices.get(id)!;
  };
  return {
    ...all,
    look: { ...all.look, live, mark: (id) => live(id)?.mark ?? null },
    book: (id) => {
      const lines = this.held.find((one) => one.id === id)!.book;
      const known = books.get(lines);
      if (known?.coin === id && known.atMs === now) return known;
      const made = all.book(id)!;
      books.set(lines, made);
      return made;
    },
  };
};
/** `x.ask()` says yes. Without the books first: what is missing without them is missing with them (`goes` in `walk.test.ts`). */
export function asksYes(x: Exchange): boolean {
  const sight = { ...x.reading(), until: NOW + x.hours * HOUR, known: new Set([RUN_BY_OTHERS]) };
  return judge(factsOf({ ...sight, book: () => null })).answer.is !== 'not yet' && judge(factsOf(sight)).answer.is === 'go';
}
type Lines = NonNullable<ReturnType<ReturnType<Exchange['reading']>['book']>>['bids'];
const plain = once((rows: Lines) => rows.map(({ price, size }) => ({ price: str(price), size: str(size) })));

export function ownOf(x: Exchange, more: Partial<Own> = {}): Own {
  const { account, look, book } = x.reading();
  const { terms } = account;
  const all = account.places.flatMap(({ positions }) => positions);
  const profit = all.reduce((sum, one) => sum + one.profit, 0n);
  return {
    now: NOW,
    at: account.atMs,
    pricedAt: NOW,
    covers: new Map(),
    positions: all.map((one) => ({
      symbol: symbolOf(one.coin),
      side: one.side,
      size: str(one.size),
      entryPrice: '1',
      markPrice: str(look.mark(one.coin)!),
      unrealisedPnl: str(one.profit),
      marginMode: one.marginOwn ? 'isolated' : 'cross',
      margin: str(one.marginOwn ? one.margin - one.profit : one.margin),
      leverageBps: one.leverage * 10_000,
      liquidationPrice: one.forcedClose === null ? { known: false, none: true } : { known: true, value: str(one.forcedClose) },
    })) satisfies VenuePosition[],
    orders: account.orders.map((one) => ({
      venueOrderId: one.id,
      venueClientOrderId: one.id,
      symbol: symbolOf(one.coin),
      side: one.side,
      type: one.triggersLimit || one.trigger === null ? 'limit' : 'market',
      timeInForce: 'GTC',
      price: str(one.price),
      amount: str(one.size),
      filled: '0',
      remaining: str(one.size),
      averagePrice: null,
      status: 'open',
      locked: '0',
      lockedAsset: 'USDC',
      reduceOnly: one.closesOnly,
      ...(one.trigger === null
        ? {}
        : {
            trigger: {
              price: str(one.trigger),
              source: 'mark',
              role: one.kind === 'stop' ? 'stop_loss' : one.kind === 'target' ? 'take_profit' : 'trailing',
              state: 'waiting',
              triggeredAt: null,
              failure: null,
            },
          }),
    })) satisfies VenueOrder[],
    placedAt: new Map(account.orders.map((one) => [one.id, one.placedAtMs])),
    markets: all.map(({ coin }) => {
      const rules = look.market(coin)!;
      return {
        symbol: symbolOf(coin),
        kind: 'perpetual',
        baseAsset: coin,
        quoteAsset: 'USD',
        lotSize: '1',
        marginModes: ['cross', 'isolated'],
        marginTiers: {
          known: true,
          value: rules.steps.map((one) => ({
            fromNotional: str(one.from),
            maxLeverageBps: one.maxLeverage * 10_000,
            maintenanceRate: '0',
          })),
        },
        marginAccount: coin.includes(':')
          ? { known: true, value: { name: 'TEST', collateralAsset: rules.money, marginMode: 'cross' } }
          : { known: false },
        takerFeeBps: { known: true, value: '4.5' },
        mark: { known: true, value: str(look.mark(coin)!) },
        funding: {
          known: true,
          value: { rate: str(look.live(coin)!.funding), intervalSeconds: 3_600, nextFundingAt: new Date(NOW).toISOString() },
        },
      } satisfies MarketRules;
    }),
    index: (market) => {
      const at = look.live(market.replace(/-PERP$/, ''))?.index;
      return at === undefined ? null : str(at);
    },
    book: (market) => {
      const { bids, asks, atMs } = book(market.replace(/-PERP$/, ''))!;
      return { bids: plain(bids), asks: plain(asks), at: atMs };
    },
    how: { mode: x.shares ? 'unified' : 'standard' },
    crossEquity: x.shares ? null : str(account.places.find(({ list }) => list === '')!.equity),
    dollars: terms.dollars === null ? null : { total: str(terms.dollars + profit), at: account.dollarsAtMs! },
    programs: [],
    ours: new Set(),
    subAccountsInUse: 0,
    loans: '0',
    onePot: false,
    partTargets: false,
    full: x.full.map(symbolOf),
    sliced: [],
    silent: () => false,
    closed: () => null,
    ...more,
  };
}

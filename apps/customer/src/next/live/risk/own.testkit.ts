/** A made-up account of the night, as our own services would show it. For every test that compares a reading from outside with the app's own. */
import { str } from '../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { NOW, type Exchange } from '../../night/storm.testkit';
import type { MarketRules, Own } from './walk';

export const symbolOf = (coin: string) => (/^[@#]|\//.test(coin) ? coin : `${coin}-PERP`);
export function ownOf(x: Exchange, more: Partial<Own> = {}): Own {
  const { account, look, book } = x.reading();
  const { terms } = account;
  const all = account.places.flatMap(({ positions }) => positions);
  const profit = all.reduce((sum, one) => sum + one.profit, 0n);
  /** The check asks for the same book each time it tries a repair. */
  const books = new Map<string, ReturnType<Own['book']>>();
  return {
    now: NOW,
    at: account.atMs,
    pricedAt: NOW,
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
      const was = books.get(market);
      if (was !== undefined) return was;
      const { bids, asks, atMs } = book(market.replace(/-PERP$/, ''))!;
      const plain = (rows: typeof bids) => rows.map(({ price, size }) => ({ price: str(price), size: str(size) }));
      // Both sides of a made-up book are the same lines.
      const lines = plain(bids);
      const one = { bids: lines, asks: asks === bids ? lines : plain(asks), at: atMs };
      books.set(market, one);
      return one;
    },
    how: { mode: x.shares ? 'unified' : 'standard' },
    crossEquity: x.shares ? null : str(account.places.find(({ list }) => list === '')!.equity),
    dollars: terms.dollars === null ? null : { total: str(terms.dollars + profit), at: account.dollarsAtMs! },
    programs: [],
    ours: new Set(),
    subAccountsInUse: 0,
    loans: '0',
    onePot: false,
    full: x.full.map(symbolOf),
    sliced: [],
    silent: () => false,
    closed: () => null,
    ...more,
  };
}

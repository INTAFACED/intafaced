/** The read arrives before the practice exchange has put the copy in place. Feed that one moment to the ordinary scenario reader.
 * It cannot send orders, change the active account, or substitute anything from the trader's previous book. */
import { abs, add, cmp, div, max, sub } from '../../base/dec.ts';
import { whatIf, type After } from '../act.ts';
import { worthOf } from './line.ts';
import { exitTold } from '../figures.ts';
import { coinOf } from '../orders/words.ts';
import { lazyLive } from '../store.ts';
import type { Account, Holding, Known, Live, Order, Plug, Position, Quote } from '../../plug.ts';
import type { Found } from '../../plug/copy.ts';

function still<T>(value: T, at: number): Live<T> {
  const k: Known<T> = { is: 'known', value, at };
  return { read: () => k, watch: () => () => {} };
}

export function readBook(plug: Plug, found: Found): Plug {
  const { at, trades, coins, dollars } = found;
  const marginUsed = add(...trades.map((p) => p.margin));
  const openProfit = add(...trades.map((p) => p.result));
  const equity = add(dollars, openProfit);
  const account: Account = {
    equity,
    openProfit,
    marginUsed,
    free: max('0', sub(equity, marginUsed)),
    withdrawable: '0',
    unread: ['withdrawable'],
    everything: found.here,
  };
  const positions: After['account']['positions'] = trades.map((t) => ({
    symbol: t.market,
    size: t.size,
    entryPrice: t.entry,
    side: t.side,
    markPrice: div(t.value, t.size, 'half-up'),
    leverageBps: parseInt(t.leverage, 10) * 10000,
    marginMode: t.isolated ? 'isolated' : 'cross',
    margin: t.margin,
    unrealisedPnl: t.result,
    liquidationPrice: t.liquidation === null ? { known: false, none: true } : { known: true, value: t.liquidation },
  }));
  const orders: NonNullable<After['account']['orders']> = found.orders
    .filter((o) => !o.behind && (o.price !== null || o.trigger !== null))
    .map((o) => ({
      venueOrderId: o.id,
      venueClientOrderId: null,
      symbol: o.market,
      side: o.side,
      type: o.price ? 'limit' : 'market',
      timeInForce: 'GTC',
      price: o.price ?? o.trigger!,
      amount: o.size,
      filled: '0',
      remaining: o.size,
      averagePrice: null,
      status: 'open',
      locked: '0',
      lockedAsset: 'USDC',
      reduceOnly: o.closesOnly,
      ...(o.trigger
        ? {
            trigger: {
              price: o.trigger,
              role: o.kind === 'stop' ? ('stop_loss' as const) : ('take_profit' as const),
              state: 'waiting' as const,
              source: 'mark' as const,
              triggeredAt: null,
              failure: null,
            },
          }
        : {}),
    }));
  const after: After = {
    sums: { equity, marginUsed, free: null },
    account: { positions, orders, protections: null, markets: null, mode: null, crossAvailable: null },
  };
  const ordersUnknown = found.orders.some((o) => !o.trigger && !o.price) || !!found.restless || found.leftInAll > found.left.length;
  // An order that didn't come along could be the stop of a trade on its own coin, and of no other. The copy knows it as well.
  const guardsUnknown = (market: string) => ordersUnknown || found.left.some((o) => o.what === 'order' && o.name === coinOf(market));
  const rows: Position[] = positions.map((p, i) => {
    const trade = trades[i]!,
      mark = p.markPrice,
      end = trade.liquidation;
    const fees = { sum: null, bps: null };
    return {
      market: trade.market,
      side: trade.side,
      size: trade.size,
      entry: trade.entry,
      mark,
      value: trade.value,
      profit: trade.result,
      margin: trade.margin,
      leverage: trade.leverage,
      marginMode: trade.isolated ? 'isolated' : 'cross',
      liquidation: end,
      share: null,
      room: end !== null && cmp(mark, '0') > 0 ? div(abs(sub(mark, end)), mark, 'half-up') : null,
      stop: exitTold(p, orders, 'stop_loss', fees),
      target: exitTold(p, orders, 'take_profit', fees),
      guardsRead: guardsUnknown(trade.market) ? 'unknown' : 'known',
      paid: null,
      openedAt: null,
    };
  });
  const holdings: Holding[] = coins.map((h) => ({
    asset: h.coin,
    amount: h.size,
    price: cmp(h.size, '0') > 0 ? div(h.worth, h.size, 'half-up') : null,
    value: h.worth,
    name: h.coin,
    where: 'trading',
    change24h: null,
  }));
  holdings.push({ asset: 'USDC', amount: equity, price: '1', value: equity, name: 'Dollars', where: 'trading', change24h: null });
  const quotes: Record<string, Quote> = {};
  for (const p of rows)
    quotes[p.market] = {
      mark: p.mark,
      last: null,
      index: null,
      bid: null,
      ask: null,
      change24h: null,
      high24h: null,
      low24h: null,
      volume24h: null,
      openInterest: null,
      funding: null,
    };
  const prices = new Map(Object.entries(quotes).map(([id, q]) => [id, still(q, at)]));
  const reader: Plug = Object.create(null);
  Object.assign(reader, {
    mode: 'watching',
    markets: plug.markets,
    worth: worthOf(found),
    who: plug.who,
    candles: plug.candles,
    watchlist: still([], at),
    holds: still([], at),
    events: still([], at),
    dangers: still([], at),
    fills: still([], at),
    daily: plug.daily,
    // Market tiles stay live. The read and its scenario keep the marks of that instant.
    quotes: plug.quotes,
    quote: (id: string) => prices.get(id) ?? plug.quote(id),
    positions: still(rows, at),
    holdings: still(holdings, at),
    account: still(account, at),
    orders: still<readonly Order[]>(
      found.orders.map(({ placed, behind, ...one }) => ({
        ...one,
        at: placed,
        filled: '0',
        ...(behind ? { waitsFor: behind } : {}),
      })),
      at,
    ),
    whatIf: (prices: Record<string, string>) => whatIf(prices, after),
    reading: lazyLive(() =>
      import('../reading/index.ts').then(({ readingOf }) =>
        readingOf({
          at,
          borrowed: !found.address,
          trades: rows,
          coins: holdings,
          account: after.account,
          whatIf: (prices) => whatIf(prices, after),
        }),
      ),
    ),
  });
  return reader;
}

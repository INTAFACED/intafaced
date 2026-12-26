/**
 * One public account, live, for every room that shows it: Home and the desk read this same object, so no figure differs between them.
 *
 * What was read once stays as it was read: which trades there are, their size and entry, their stops, orders and coins, the margin of an isolated
 * trade and the price of a liquidation. What follows the price is worked out anew at every price, in the way our service does it
 * (`packages/venue-practice/src/account.ts`): what a trade is worth, its result, the margin of a cross trade and what the account comes to.
 * What a trade cost is its value less its result at the reading, so nothing drifts, however long somebody looks.
 *
 * It cannot send orders, change the active account, or substitute anything from the trader's previous book.
 */
import { abs, add, cmp, div, isZero, max, mul, sub } from '../../base/dec.ts';
import { readingOf } from '../../base/borrowed.ts';
import type { Account, Dec, Holding, Known, Live, MarketId, Order, Plug, Position, Quote } from '../../plug.ts';
import type { Asked, Borrowed, Found, FoundTrade } from '../../plug/copy.ts';
import { whatIf, type After } from '../act.ts';
import { cell } from '../cell.ts';
import { exitTold } from '../figures.ts';
import { coinOf } from '../orders/words.ts';
import { derive, perObject } from '../store.ts';

type Theirs = After['account'];
type Trade = Theirs['positions'][number];

/** The account at one moment. */
interface Moment {
  readonly rows: readonly Position[];
  readonly trades: readonly Trade[];
  readonly account: Account;
  readonly holdings: readonly Holding[];
}
export interface SharedAccount {
  readonly key: string;
  readonly positions: Live<readonly Position[]>;
  readonly account: Live<Account>;
  readonly holdings: Live<readonly Holding[]>;
  readonly orders: Live<readonly Order[]>;
  readonly whatIf: Plug['whatIf'];
  readonly borrowed: Borrowed;
  /** As it was read, at the prices of that moment. */
  readonly read: Moment & { readonly theirs: Theirs };
  /** Made once for the desk, and kept, so that the desk doesn't begin anew when the account's past comes in. */
  desk: Plug | null;
}

const still = <T>(value: T, at: number): Live<T> => {
  const known: Known<T> = { is: 'known', value, at };
  return { read: () => known, watch: () => () => {} };
};
const sumOf = (all: readonly Dec[]): Dec => add('0', ...all);

function ordersOf(found: Found): NonNullable<Theirs['orders']> {
  return found.orders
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
}

function make(plug: Plug, found: Found, key: string): SharedAccount {
  const { at } = found;
  const orders = ordersOf(found);
  const ordersUnknown = found.orders.some((o) => !o.trigger && !o.price) || !!found.restless || found.leftInAll > found.left.length;
  // An order that didn't come along could be the stop of a trade on its own coin, and of no other. The copy knows it as well.
  const guardsUnknown = (market: string) => ordersUnknown || found.left.some((o) => o.what === 'order' && o.name === coinOf(market));
  const fees = { sum: null, bps: null };

  /** `mark` null: at the price of the reading, with the figures that were read. */
  function tradeAt(trade: FoundTrade, mark: Dec | null): { row: Position; trade: Trade } {
    const value = mark === null ? trade.value : mul(trade.size, mark, 'half-up'),
      moved = sub(value, trade.value),
      profit = trade.side === 'long' ? add(trade.result, moved) : sub(trade.result, moved),
      end = trade.liquidation;
    const now: Trade = {
      symbol: trade.market,
      size: trade.size,
      entryPrice: trade.entry,
      side: trade.side,
      markPrice: mark ?? div(trade.value, trade.size, 'half-up'),
      leverageBps: parseInt(trade.leverage, 10) * 10_000,
      marginMode: trade.isolated ? 'isolated' : 'cross',
      margin: mark === null || trade.isolated ? trade.margin : div(value, trade.leverage, 'ceil'),
      unrealisedPnl: profit,
      liquidationPrice: end === null ? { known: false, none: true } : { known: true, value: end },
    };
    // What it was opened for, from the figures that were read: an entry price is rounded there.
    const opened = trade.side === 'long' ? sub(trade.value, trade.result) : add(trade.value, trade.result);
    return {
      trade: now,
      row: {
        market: trade.market,
        side: trade.side,
        size: trade.size,
        entry: trade.entry,
        mark: now.markPrice,
        value,
        profit,
        margin: now.margin,
        leverage: trade.leverage,
        marginMode: now.marginMode,
        liquidation: end,
        // the reading says it of every trade: null there is "at no price", never "not known"
        ...(end === null ? { noLiquidation: true } : {}),
        share: cmp(opened, '0') > 0 ? div(mul(profit, trade.leverage, 'half-up'), opened, 'half-up') : null,
        room: end !== null && cmp(now.markPrice, '0') > 0 ? div(abs(sub(now.markPrice, end)), now.markPrice, 'half-up') : null,
        stop: exitTold(now, orders, 'stop_loss', fees),
        target: exitTold(now, orders, 'take_profit', fees),
        guardsRead: guardsUnknown(trade.market) ? 'unknown' : 'known',
        paid: null,
        openedAt: null,
      },
    };
  }
  const last = new Map<MarketId, ReturnType<typeof tradeAt> & { readonly mark: Dec | null }>();
  function kept(trade: FoundTrade, mark: Dec | null) {
    const was = last.get(trade.market);
    if (was && was.mark === mark) return was;
    const now = { ...tradeAt(trade, mark), mark };
    last.set(trade.market, now);
    return now;
  }
  const openThen = sumOf(found.trades.map((t) => t.result));

  function momentAt(markOf: (market: MarketId) => Dec | null): Moment {
    const all = found.trades.map((trade) => kept(trade, markOf(trade.market)));
    const [rows, trades] = [all.map((one) => one.row), all.map((one) => one.trade)];
    const marginUsed = sumOf(rows.map((p) => p.margin)),
      openProfit = sumOf(rows.map((p) => p.profit)),
      equity = add(found.dollars, openProfit);
    let coinsMoved: Dec = '0';
    const holdings: Holding[] = found.coins.map((h) => {
      const price = markOf(`${h.coin}-USDC`),
        value = price === null ? h.worth : mul(h.size, price, 'half-up');
      coinsMoved = add(coinsMoved, sub(value, h.worth));
      return {
        asset: h.coin,
        amount: h.size,
        price: price ?? (isZero(h.size) ? null : div(h.worth, h.size, 'half-up')),
        value,
        name: h.coin,
        where: 'trading',
        change24h: null,
      };
    });
    holdings.push({ asset: 'USDC', amount: equity, price: '1', value: equity, name: 'Dollars', where: 'trading', change24h: null });
    return {
      rows,
      trades,
      holdings,
      account: {
        equity,
        openProfit,
        marginUsed,
        free: max('0', sub(equity, marginUsed)),
        withdrawable: '0',
        unread: ['withdrawable'],
        everything: add(found.here, sub(openProfit, openThen), coinsMoved),
      },
    };
  }

  const read = momentAt(() => null);
  const now = derive((get): Known<Moment> => {
    // A stand-in without prices, as in a test of the reading alone.
    const from: Known<Readonly<Record<MarketId, Quote>>> = plug.quotes ? get(plug.quotes) : { is: 'loading' };
    if (!('value' in from)) return { is: from.is === 'unknown' ? 'old' : 'known', value: read, at };
    // Prices of before the reading say nothing that the reading doesn't know better.
    if (from.at <= at) return { is: from.is, value: read, at };
    const value = momentAt((market) => from.value[market]?.mark ?? null);
    const lacks = found.trades.some((t) => !from.value[t.market]?.mark);
    return lacks ? { is: 'old', value, at } : { is: from.is, value, at: from.at };
  });
  const part = <T>(of: (moment: Moment) => T): Live<T> =>
    derive((get): Known<T> => {
      const one = get(now);
      return 'value' in one ? { ...one, value: of(one.value) } : one;
    });

  const theirsAt = perObject<Moment, After>(({ trades, account }) => ({
    sums: { equity: account.equity, marginUsed: account.marginUsed, free: null },
    account: { positions: trades, orders, protections: null, markets: null, mode: null, crossAvailable: null },
  }));
  const asked = cell<Asked>({ is: 'known', value: { market: null, move: null, all: false }, at });
  return {
    key,
    positions: part((one) => one.rows),
    account: part((one) => one.account),
    holdings: part((one) => one.holdings),
    orders: still<readonly Order[]>(
      found.orders.map(({ placed, behind, ...one }) => ({
        ...one,
        // The second an order was placed at finds it in the exchange's public record, and whose it is. Of the account we lend nobody is told that.
        ...(found.address ? { at: placed } : { at, undated: true as const }),
        filled: '0',
        ...(behind ? { waitsFor: behind } : {}),
      })),
      at,
    ),
    whatIf(prices) {
      const one = now.read();
      return whatIf(prices, theirsAt('value' in one ? one.value : read));
    },
    borrowed: {
      address: found.address,
      at,
      asked: { read: asked.read, watch: asked.watch, set: (value) => asked.set({ is: 'known', value, at: Date.now() }) },
    },
    read: { ...read, theirs: theirsAt(read).account },
    desk: null,
  };
}

const standing = new WeakMap<Plug, SharedAccount>();
/** The same one for the same reading, also once its past has come in. Another reading takes its place, with nothing of the last one left. */
export function sharedAccount(plug: Plug, found: Found): SharedAccount {
  const key = readingOf(found),
    was = standing.get(plug);
  if (was?.key === key) return was;
  const one = make(plug, found, key);
  standing.set(plug, one);
  return one;
}

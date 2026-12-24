/** Only for the isolated branch preview. The result is held inside the comparison pane. It never replaces the session's Plug. */
import { add, cmp, div, mul, sub, toStep } from '../base/dec.ts';
import { whatIf, type After } from '../live/act.ts';
import type { Account, Holding, Known, Live, Plug, Position } from '../plug.ts';
import type { Look } from '../ui/first/entry.ts';

function still<T>(value: T, at: number): Live<T> {
  const k: Known<T> = { is: 'known', value, at };
  return { read: () => k, watch: () => () => {} };
}
export function snapshot(plug: Plug): Look | null {
  if (!document.getElementById('beta-try') || plug.mode !== 'practice') return null;
  const quotes = plug.quotes.read(),
    markets = plug.markets.read();
  if (quotes.is !== 'known' || markets.is !== 'known') return null;
  const time = quotes.at;
  const rows: Position[] = [];
  const holdings: Holding[] = [];
  const orders: NonNullable<After['account']['orders']>[number][] = [];
  const addTrade = (
    market: string,
    side: 'long' | 'short',
    size: string,
    leverage: string,
    entryAt: string,
    stopAt?: string,
    targetAt?: string,
  ) => {
    const m = markets.value.find((x) => x.id === market),
      mark = quotes.value[market]?.mark;
    if (!mark || !m || cmp(mark, '0') <= 0) return false;
    const level = (by: string) => toStep(mul(mark, by, 'half-up'), m.priceStep(mark), 'half-up');
    const entry = level(entryAt);
    const coin = toStep(size, m.sizeStep, 'floor');
    if (cmp(coin, '0') <= 0) return false;
    const value = mul(coin, mark, 'half-up'),
      profit = mul(coin, side === 'long' ? sub(mark, entry) : sub(entry, mark), 'half-up');
    const exit = (kind: 'stop' | 'target', by?: string) => {
      if (!by) return null;
      const trigger = level(by),
        orderId = market + kind;
      orders.push({
        venueOrderId: orderId,
        venueClientOrderId: null,
        symbol: market,
        side: side === 'long' ? 'sell' : 'buy',
        type: 'market',
        timeInForce: 'GTC',
        price: trigger,
        amount: coin,
        filled: '0',
        remaining: coin,
        averagePrice: null,
        status: 'open',
        locked: '0',
        lockedAsset: 'USDC',
        reduceOnly: true,
        trigger: {
          price: trigger,
          role: kind === 'stop' ? 'stop_loss' : 'take_profit',
          state: 'waiting',
          source: 'mark',
          triggeredAt: null,
          failure: null,
        },
      });
      return { orderId, trigger, result: null, open: null };
    };
    rows.push({
      market,
      side,
      size: coin,
      entry,
      mark,
      value,
      profit,
      margin: div(value, leverage, 'half-up'),
      leverage,
      marginMode: 'cross',
      liquidation: null,
      share: null,
      room: null,
      stop: exit('stop', stopAt),
      target: exit('target', targetAt),
      paid: null,
      openedAt: null,
    });
    return true;
  };
  if (
    !addTrade('BTC-PERP', 'short', '0.49', '8', '1.014', '1.05', '0.94') ||
    !addTrade('ETH-PERP', 'long', '6.3', '3', '0.972', '0.96', '1.09') ||
    !addTrade('SOL-PERP', 'long', '51', '2', '1.005')
  )
    return null;
  for (const [asset, amount] of [
    ['BTC', '1.25'],
    ['ETH', '3.82'],
  ] as const) {
    const price = quotes.value[asset + '-PERP']!.mark;
    holdings.push({ asset, amount, price, value: mul(price, amount, 'half-up'), name: asset, where: 'trading', change24h: null });
  }
  const openProfit = add(...rows.map((p) => p.profit)),
    marginUsed = add(...rows.map((p) => p.margin));
  const equity = add('10000', openProfit);
  holdings.push({ asset: 'USDC', amount: equity, value: equity, name: 'Dollars', price: '1', where: 'trading', change24h: null });
  const account: Account = {
    equity,
    marginUsed,
    openProfit,
    free: sub(equity, marginUsed),
    withdrawable: '0',
    today: null,
    everything: add(...holdings.map((h) => h.value!)),
  };
  const after: After = {
    sums: account,
    account: {
      positions: rows.map((p) => ({
        symbol: p.market,
        side: p.side,
        size: p.size,
        entryPrice: p.entry,
        markPrice: p.mark,
        unrealisedPnl: p.profit,
        marginMode: 'cross',
        margin: p.margin,
        leverageBps: parseInt(p.leverage, 10) * 10000,
        liquidationPrice: { known: false },
      })),
      orders,
      protections: null,
      markets: null,
      mode: null,
      crossAvailable: null,
    },
  };
  const positions = still(rows, time),
    held = still(holdings, time),
    balance = still(account, time);
  // Only the scenario reader sees this snapshot. It gets no order actions or access to private account details.
  const readOnly: Plug = Object.create(null);
  Object.assign(readOnly, {
    mode: 'watching',
    markets: plug.markets,
    quotes: still(quotes.value, time),
    quote: (id: string) => (quotes.value[id] ? still(quotes.value[id], time) : plug.quote(id)),
    daily: plug.daily,
    positions,
    holdings: held,
    account: balance,
    orders: still([], time),
    whatIf: (prices: Record<string, string>) => whatIf(prices, after),
  });
  return { origin: 'sample', plug: readOnly, time };
}

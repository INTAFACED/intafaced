/** Only for the isolated branch preview. The result is held inside the comparison pane. It never replaces the session's Plug. */
import { add, cmp, div, mul, sub, toStep } from '../base/dec.ts';
import type { Plug } from '../plug.ts';
import type { Look } from '../ui/first/entry.ts';
import type { FoundTrade, FoundOrder, FoundCoin } from '../plug/copy.ts';
import { readBook } from '../live/copy/read-book.ts';
export function snapshot(plug: Plug): Look | null {
  if (!document.getElementById('beta-try') || plug.mode !== 'practice') return null;
  const quotes = plug.quotes.read(),
    markets = plug.markets.read();
  if (quotes.is !== 'known' || markets.is !== 'known') return null;
  const time = quotes.at;
  const rows: FoundTrade[] = [];
  const holdings: FoundCoin[] = [];
  const orders: FoundOrder[] = [];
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
        id: orderId,
        market,
        side: side === 'long' ? 'sell' : 'buy',
        kind,
        trigger,
        price: null,
        size: coin,
        closesOnly: true,
        placed: time,
        behind: null,
      });
    };
    exit('stop', stopAt);
    exit('target', targetAt);
    rows.push({
      market,
      side,
      size: coin,
      entry,
      value,
      result: profit,
      margin: div(value, leverage, 'half-up'),
      leverage,
      isolated: false,
      liquidation: null,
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
    holdings.push({ coin: asset, size: amount, worth: mul(price, amount, 'half-up') });
  }
  const dollars = '10000';
  const total = add(dollars, ...rows.map((p) => p.result), ...holdings.map((h) => h.worth));
  const reader = readBook(plug, {
    address: null,
    at: time,
    there: total,
    here: total,
    elsewhere: null,
    byKey: null,
    others: [],
    restless: null,
    dollars,
    trades: rows,
    orders,
    coins: holdings,
    left: [],
    turned: [],
    leftInAll: 0,
    line: null,
  });
  return { origin: 'sample', plug: reader, time };
}

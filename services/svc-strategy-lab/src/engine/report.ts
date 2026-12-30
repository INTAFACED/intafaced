import { div, formatAmount, max, mul, sum, type Amount } from '@intafaced/money-math';
import type { MoneyReport, Trade } from '@intafaced/strategy-lab-contract';
import { HUNDRED, iso, type Candle } from '../fx.js';
import type { Period } from './chance.js';
import { feeOf, type EngineResult, type EngineTrade, type Fill } from './run.js';

const percentOf = (part: Amount, all: Amount): Amount => (all === 0n ? 0n : div(mul(part, HUNDRED), all));
const fillsOf = (trades: readonly EngineTrade[]): Fill[] => trades.flatMap((t) => (t.exit === null ? [t.entry] : [t.entry, t.exit]));

export function deepestFall(start: Amount, curve: readonly Amount[]): Amount {
  let top = start;
  let deepest = 0n;
  for (const money of curve) {
    top = max(top, money);
    deepest = max(deepest, percentOf(top - money, top));
  }
  return deepest;
}

export function moneyReport(result: EngineResult, start: Amount, { bars, tradeFrom }: Period): MoneyReport {
  const fills = fillsOf(result.trades);
  const all = (pick: (f: Fill) => Amount): Amount => sum(fills.map(pick));
  const [venueFees, appFees, spread, slippage, delay] = [
    all((f) => f.venueFee),
    all((f) => f.appFee),
    all((f) => f.spread),
    all((f) => f.slippage),
    all((f) => f.delay),
  ] as const;
  const funding = sum(result.trades.map((t) => t.funding));
  const net = result.end - start;
  const [first, last] = [bars[tradeFrom], bars[bars.length - 1]];
  return {
    start: formatAmount(start),
    end: formatAmount(result.end),
    gross: formatAmount(net + venueFees + appFees + spread + slippage + delay + funding),
    venueFees: formatAmount(venueFees),
    appFees: formatAmount(appFees),
    spread: formatAmount(spread),
    slippage: formatAmount(slippage),
    delay: formatAmount(delay),
    funding: formatAmount(funding),
    net: formatAmount(net),
    netPercent: formatAmount(percentOf(net, start)),
    deepestFallPercent: formatAmount(
      deepestFall(
        start,
        result.equity.map((e) => e.money),
      ),
    ),
    trades: result.trades.length,
    won: result.trades.filter((t) => t.net > 0n).length,
    coinPercent: formatAmount(first && last ? percentOf(last.c - first.o, first.o) : 0n),
  };
}

export function tradeRows(result: EngineResult, spanMs: number): Trade[] {
  return result.trades.flatMap((t, i): Trade[] => {
    if (t.exit === null || t.exitKind === null) return [];
    return [
      {
        n: i + 1,
        side: t.long ? 'long' : 'short',
        size: formatAmount(t.entry.size),
        decidedAt: iso(t.decidedAt + spanMs),
        openedAt: iso(t.entry.at),
        openPrice: formatAmount(t.entry.price),
        // A stop is only known to have been hit inside its candle, so it is given that candle's open time.
        closedAt: iso(t.exitKind === 'end' ? t.exit.at + spanMs : t.exit.at),
        closePrice: formatAmount(t.exit.price),
        exit: t.exitKind,
        fees: formatAmount(feeOf(t.entry) + feeOf(t.exit)),
        funding: formatAmount(t.funding),
        net: formatAmount(t.net),
      },
    ];
  });
}

/** For the picture only: at most `most` points. Of each stretch the lowest and the highest are kept, so no fall disappears from it. */
export function curveOf(
  { equity }: Pick<EngineResult, 'equity'>,
  spanMs: number,
  coin: { readonly start: Amount; readonly open: Amount; readonly bars: readonly Candle[]; readonly most?: number },
): { at: string; money: string; held: string }[] {
  const { most = 500 } = coin;
  const closes = new Map(coin.bars.map((b) => [b.t, b.c]));
  const end = equity.length;
  const stretch = end <= most ? 1 : Math.ceil(end / (most / 2 - 1));
  const kept = new Set(end === 0 ? [] : [0, end - 1]);
  for (let from = 0; from < end; from += stretch) {
    const until = Math.min(from + stretch, end);
    let [low, high] = [from, until - 1];
    const at = (i: number): Amount => equity[i]?.money ?? 0n;
    for (let i = from; i < until; i += 1) {
      if (at(i) < at(low)) low = i;
      if (at(i) > at(high)) high = i;
    }
    kept.add(low).add(high);
  }
  return equity
    .filter((_, i) => kept.has(i))
    .map((e) => ({
      at: iso(e.t + spanMs),
      money: formatAmount(e.money),
      held: formatAmount((coin.start * (closes.get(e.t) ?? 0n)) / coin.open),
    }));
}

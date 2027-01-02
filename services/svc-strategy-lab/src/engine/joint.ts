import { parseAmount, sum, type Amount } from '@intafaced/money-math';
import { approx, need } from '../fx.js';
import { likeSeparate, shapeOf } from './luck.js';
import { deepestFall } from './report.js';
import { ENOUGH_TRADES, returnsOf, sureOf, type Facts, type Tried } from './trust.js';

export interface OneMarket {
  readonly facts: Pick<Facts, 'shape' | 'days' | 'trades'>;
  /** The money at every candle's close. null: it was not kept. */
  readonly equity: readonly string[] | null;
  readonly tried: Pick<Tried, 'tries' | 'sharpes'>;
}

/** null everywhere: not known, or too little to tell. */
export interface Joint {
  readonly deepestFallPercent: Amount | null;
  readonly likeSeparate: number | null;
  /** `alone`: together it looks better than on any single market, and then the best single one is what counts. */
  readonly luck: { readonly sure: number; readonly tries: number; readonly alone: boolean } | null;
}

/**
 * One strategy on several markets at once, with `start` on each, over the same candles. It is judged by the tries on every market it
 * covers, the strictest of them, and never says more than the best single market does: identical markets say what one of them says.
 */
export function jointOf(start: Amount, markets: readonly OneMarket[], candles: number): Joint {
  const curves = markets
    .map((m) => m.equity ?? [])
    .filter((e) => e.length === candles)
    .map((e) => e.map(parseAmount));
  if (curves.length < markets.length) return { deepestFallPercent: null, likeSeparate: null, luck: null };
  const all = start * BigInt(markets.length);
  const money = Array.from({ length: candles }, (_, i) => sum(curves.map((c) => need(c[i]))));
  const separate = likeSeparate(curves.map((c) => c.map((x, i) => approx(x - (c[i - 1] ?? start)))));

  // Trades made on markets that move together are partly the same trade again.
  const traded = markets.filter((m) => m.facts.trades > 0).length;
  const trades = markets.reduce((n, m) => n + m.facts.trades, 0) * (separate === null ? 1 : separate / traded);
  const judged = (f: OneMarket['facts'], { tried: { tries, sharpes } }: OneMarket, alone: boolean) => {
    const sure = sureOf(f, tries, sharpes);
    return sure === null ? [] : [{ sure, tries, alone }];
  };
  const together = { shape: shapeOf(returnsOf(all, money)), days: markets[0]?.facts.days ?? 0, trades };
  const strictest = markets.flatMap((m) => judged(together, m, false)).sort((a, b) => a.sure - b.sure)[0];
  const best = markets.flatMap((m) => judged(m.facts, m, true)).sort((a, b) => b.sure - a.sure)[0];
  const luck =
    strictest === undefined || best === undefined || Math.round(trades) < ENOUGH_TRADES
      ? null
      : best.sure < strictest.sure - 1e-9
        ? best
        : strictest;
  return { deepestFallPercent: deepestFall(all, money), likeSeparate: separate, luck };
}

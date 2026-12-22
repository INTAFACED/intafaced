import { add, compare, formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { RealCandle, RealTrade } from './types.js';

export interface BarsRead {
  readonly barMs: number;
  readonly askedMs: number;
  readonly answeredMs: number;
}

/**
 * Brings a chart's newest bars, last read from the exchange, up to date with the trades made since. A trade made while the
 * read was on its way may already be in its volume, so it moves the price only; the next read puts that right.
 */
export function growBars(rows: RealCandle[], trades: readonly RealTrade[], { barMs, askedMs, answeredMs }: BarsRead): void {
  for (const { timeMs, px, sz } of trades) {
    const last = rows.at(-1);
    if (last === undefined || timeMs < askedMs || timeMs < last.openMs) continue;
    if (timeMs >= last.openMs + barMs) {
      rows.push({ openMs: Math.floor(timeMs / barMs) * barMs, open: px, high: px, low: px, close: px, volume: sz });
      continue;
    }
    const price = parseAmount(px);
    rows[rows.length - 1] = {
      ...last,
      high: compare(price, parseAmount(last.high)) > 0 ? px : last.high,
      low: compare(price, parseAmount(last.low)) < 0 ? px : last.low,
      close: px,
      volume: timeMs > answeredMs ? formatAmount(add(parseAmount(last.volume), parseAmount(sz))) : last.volume,
    };
  }
}

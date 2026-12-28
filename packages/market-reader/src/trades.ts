import { ZERO } from '@intafaced/ledger-client/money';
import { amt, int, obj, str, type Json } from '@intafaced/venue-hyperliquid/public-wire';
import type { RealTrade } from './types.js';

/** Of one market. */
export const KEPT_TRADES = 500;

export const byTime = (a: RealTrade, b: RealTrade): number => a.timeMs - b.timeMs;

export function tradeOf(raw: Json): RealTrade {
  const row = obj(raw, 'trade');
  // External: the taker's side, `B` for a buy and `A` for a sell.
  if (row.side !== 'B' && row.side !== 'A') throw new Error('a trade has no side');
  if (amt(row.px, 'trade price') <= ZERO || amt(row.sz, 'trade size') <= ZERO) throw new Error('a trade has no price or size');
  return {
    id: String(int(row.tid, 'trade id')),
    px: str(row.px, 'trade price'),
    sz: str(row.sz, 'trade size'),
    takerSide: row.side === 'B' ? 'buy' : 'sell',
    timeMs: int(row.time, 'trade time'),
  };
}

/** The exchange starts each subscription with trades from before it. This tells the new ones from those that were missed since the last subscription. */
export class NewTrades {
  private ids = new Set<string>();
  private sinceMs = Number.POSITIVE_INFINITY;
  /** Up to here everything was heard: the start of the first subscription, or the newest trade after that. */
  private heardToMs = Number.POSITIVE_INFINITY;
  private first = true;

  startsAt(ms: number): void {
    this.sinceMs = ms;
    this.first = true;
    this.heardToMs = Math.min(this.heardToMs, ms);
  }

  /** `first`: they are what a subscription begins with. Whatever their time, they may be from before the price was back. */
  of(trades: readonly RealTrade[]): { readonly first: boolean; readonly missed: RealTrade[]; readonly fresh: RealTrade[] } {
    const { first } = this;
    this.first = false;
    const [missed, fresh]: [RealTrade[], RealTrade[]] = [[], []];
    for (const trade of trades) {
      if (this.ids.has(trade.id)) continue;
      this.ids.add(trade.id);
      if (trade.timeMs >= this.sinceMs) fresh.push(trade);
      else if (trade.timeMs >= this.heardToMs) missed.push(trade);
    }
    if (this.ids.size > 2 * KEPT_TRADES) this.ids = new Set([...this.ids].slice(-KEPT_TRADES));
    for (const { timeMs } of [...missed, ...fresh]) this.heardToMs = Math.max(this.heardToMs, timeMs);
    return { first, missed: missed.sort(byTime), fresh: fresh.sort(byTime) };
  }
}

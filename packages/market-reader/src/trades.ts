import { ZERO, type Amount } from '@intafaced/ledger-client/money';
import { amt, int, obj, str, type Json } from '@intafaced/venue-hyperliquid/public-wire';
import type { RealTrade } from './types.js';

const KEPT_IDS = 500;

export const parsedTradeAmounts = new WeakMap<RealTrade, { readonly price: Amount; readonly size: Amount }>();

export function tradeOf(raw: Json): RealTrade {
  const row = obj(raw, 'trade');
  // External: the taker's side, `B` for a buy and `A` for a sell.
  if (row.side !== 'B' && row.side !== 'A') throw new Error('a trade has no side');
  const price = amt(row.px, 'trade price');
  const size = amt(row.sz, 'trade size');
  if (price <= ZERO || size <= ZERO) throw new Error('a trade has no price or size');
  const trade: RealTrade = {
    id: String(int(row.tid, 'trade id')),
    px: str(row.px, 'trade price'),
    sz: str(row.sz, 'trade size'),
    takerSide: row.side === 'B' ? 'buy' : 'sell',
    timeMs: int(row.time, 'trade time'),
  };
  parsedTradeAmounts.set(trade, { price, size });
  return trade;
}

/** The exchange starts each subscription with trades from before it. This lets through only trades that are new. */
export class NewTrades {
  private ids = new Set<string>();
  private sinceMs = Number.POSITIVE_INFINITY;

  startsAt(ms: number): void {
    this.sinceMs = ms;
  }

  of(trades: readonly RealTrade[]): RealTrade[] {
    const fresh: RealTrade[] = [];
    let prevTime = Number.NEGATIVE_INFINITY;
    let inOrder = true;
    for (const trade of trades) {
      if (this.ids.has(trade.id)) continue;
      this.ids.add(trade.id);
      if (trade.timeMs >= this.sinceMs) {
        if (trade.timeMs < prevTime) inOrder = false;
        prevTime = trade.timeMs;
        fresh.push(trade);
      }
    }
    if (this.ids.size > 2 * KEPT_IDS) this.ids = new Set([...this.ids].slice(-KEPT_IDS));
    return inOrder || fresh.length <= 1 ? fresh : fresh.sort((a, b) => a.timeMs - b.timeMs);
  }
}

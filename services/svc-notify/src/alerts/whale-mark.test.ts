/**
 * Unit card — whale flow mark (allow-list + sourced volume, never invent)
 * 1. Promise: v22.alerts whale kind — refuse `alerts.whale_mark_dark` without
 *    a sourced flow; fire only when env allow-list + ticker volume exist
 * 2. Break: reuse price mid/last as volume; empty allow-list quotes ok; missing
 *    volume becomes `'0'`
 * 3. Done bar: dark source; allow-list miss → unavailable; quoteVolume else
 *    baseVolume; empty/zero volume refuses
 * 4. Class N
 * 5. Paths: services/svc-notify/src/alerts/whale-mark.ts
 * 6. RED: this suite
 * 7. Collision: none
 */

import { describe, expect, it, vi } from 'vitest';
import { createTradeHttpWhaleMarkSource } from './whale-mark.js';

const MARKET_ID = '11111111-1111-1111-1111-111111111111';
const SYMBOL = 'BTC/USDT';
/** Owner-explicit page size — never a silent 50. */
const MARKETS_LIMIT = 100;

function isMarketsList(url: string): boolean {
  return url.includes('/api/v1/markets?limit=');
}

describe('createTradeHttpWhaleMarkSource', () => {
  it('a 200 JSON null whale ticker returns the unavailable refusal and does not throw', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      const u = String(url);
      if (isMarketsList(u)) {
        return new Response(JSON.stringify([{ id: MARKET_ID, symbol: SYMBOL }]), { status: 200 });
      }
      return new Response(JSON.stringify(null), { status: 200 });
    }) as typeof fetch;

    const marks = createTradeHttpWhaleMarkSource({
      baseUrl: 'http://trade.test',
      allowlist: [MARKET_ID],
      fetchImpl,
      marketsLimit: MARKETS_LIMIT,
    });
    const q = await marks.quote(MARKET_ID);
    expect(q).toEqual({
      kind: 'unavailable',
      reason: 'stale',
      detail: 'trade ticker has no usable quoteVolume/baseVolume',
    });
  });
});

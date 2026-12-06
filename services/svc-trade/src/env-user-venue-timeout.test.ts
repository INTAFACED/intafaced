/**
 * #13780: svc-trade gave up on every venue call at 5 s while the Hyperliquid venue server holds a person's read up to
 * 8 s for the box's weight room, so on the live test network an exit order's open-orders read and the session line's
 * read were cut off as "no answer within the timeout" just before the venue would have answered.
 */
import { loadEnv } from '@intafaced/config';
import { BOX_WEIGHT_BUDGET } from '@intafaced/venue-hyperliquid';
import { describe, expect, it } from 'vitest';
import { tradeEnvSchema } from './env.js';

describe('the venue call timeout outlasts the venue server weight wait', () => {
  it('unset, svc-trade waits for the longest weight wait and then for the read', () => {
    const source: Record<string, unknown> = { ...process.env };
    delete source.TRADE_USER_VENUE_TIMEOUT_MS;
    const { TRADE_USER_VENUE_TIMEOUT_MS } = loadEnv(tradeEnvSchema, source);
    expect(TRADE_USER_VENUE_TIMEOUT_MS).toBeGreaterThanOrEqual(BOX_WEIGHT_BUDGET.waitMs + 5_000);
  });

  it('an owner value still wins', () => {
    const source: Record<string, unknown> = { ...process.env, TRADE_USER_VENUE_TIMEOUT_MS: '2500' };
    expect(loadEnv(tradeEnvSchema, source).TRADE_USER_VENUE_TIMEOUT_MS).toBe(2_500);
  });
});

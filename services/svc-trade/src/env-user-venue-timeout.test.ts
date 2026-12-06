/**
 * svc-trade's call to a venue server must outlast the Hyperliquid venue server's hold on a person's read for the box's
 * weight room: shorter, an exit order's open-orders read or the session line's read is cut off as "no answer within the
 * timeout" just before the venue would have answered.
 */
import { loadEnv } from '@intafaced/config';
import { BOX_WEIGHT_BUDGET } from '@intafaced/venue-hyperliquid';
import { describe, expect, it } from 'vitest';
import { tradeEnvSchema } from './env.js';

/** The longest a Hyperliquid read itself is given once the budget lets it through. */
const READ_MS = 5_000;

describe('the venue call timeout outlasts the venue server weight wait', () => {
  it('unset, svc-trade waits for the longest weight wait and then for the read', () => {
    const source: Record<string, unknown> = { ...process.env };
    delete source.TRADE_USER_VENUE_TIMEOUT_MS;
    const { TRADE_USER_VENUE_TIMEOUT_MS } = loadEnv(tradeEnvSchema, source);
    expect(TRADE_USER_VENUE_TIMEOUT_MS).toBeGreaterThanOrEqual(BOX_WEIGHT_BUDGET.waitMs + READ_MS);
  });

  it('an owner value still wins', () => {
    const source: Record<string, unknown> = { ...process.env, TRADE_USER_VENUE_TIMEOUT_MS: '2500' };
    expect(loadEnv(tradeEnvSchema, source).TRADE_USER_VENUE_TIMEOUT_MS).toBe(2_500);
  });
});

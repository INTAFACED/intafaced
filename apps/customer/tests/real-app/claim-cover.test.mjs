import { describe, expect, it } from 'vitest';
import { claimCoverUnits } from './claim-cover.mjs';

// The fixed 10 TEST USD reward-funds.mjs used to send before each claim.
const OLD_FIXED_COVER = 10_000_000n;
// The TEST venue's float svc-trade's sweep leaves behind (tooling/profiles/test-owner-values/trade.json TRADE_OWN_FUNDS_FLOAT).
const FLOAT = 2_000_000n;

describe('claimCoverUnits', () => {
  it('covers one attempt of J-campaigns-18: 8.9985 TEST USDC unclaimed', () => {
    expect(claimCoverUnits('8.9985')).toBe(8_998_500n);
  });

  it('covers a retry that claims the failed attempt too, which the fixed 10 could not pay (run 47576460859)', () => {
    const unclaimed = '17.997';
    const sweep = claimCoverUnits(unclaimed) - FLOAT;
    expect(sweep).toBeGreaterThan(OLD_FIXED_COVER);
    expect(claimCoverUnits(unclaimed)).toBeGreaterThanOrEqual(sweep);
  });

  it('rounds a fee finer than the token up, never down', () => {
    expect(claimCoverUnits('1.0000001')).toBe(1_000_001n);
    expect(claimCoverUnits('1.0000000')).toBe(1_000_000n);
    expect(claimCoverUnits('3')).toBe(3_000_000n);
  });

  it('covers what our builder account already holds free too: the float, or anything an earlier sweep left', () => {
    expect(claimCoverUnits('8.9985', '2')).toBe(10_998_500n);
    expect(claimCoverUnits('8.9985', '0.0000001')).toBe(8_998_501n);
  });

  it('is zero when nothing is unclaimed', () => {
    expect(claimCoverUnits('0')).toBe(0n);
  });

  it('refuses a negative or malformed amount', () => {
    for (const bad of ['-1', '', '1e3', 'abc', null, undefined]) expect(() => claimCoverUnits(bad)).toThrow();
    expect(() => claimCoverUnits('1', '-2')).toThrow();
  });
});

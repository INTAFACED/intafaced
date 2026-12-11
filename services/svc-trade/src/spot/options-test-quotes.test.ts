import { describe, expect, it } from 'vitest';
import { parseOptionTestQuotes } from './options-test-quotes.js';

const quote = {
  bid: '1830',
  ask: '1890',
  iv: '0.54',
  openInterest: '845',
  volume: '312',
  chanceOfProfit: { buy: '0.2178', sell: '0.7805' },
};
const raw = JSON.stringify({ 'TESTBTC65000C/USDC': quote });

describe('TRADE_OPTIONS_TEST_QUOTES', () => {
  it('reads the figures by contract, and none when blank', () => {
    expect(parseOptionTestQuotes('', 'production').size).toBe(0);
    expect(parseOptionTestQuotes(raw, 'test').get('TESTBTC65000C/USDC')).toEqual(quote);
  });

  it("carries each contract's signed delta, and refuses one outside -1 to 1", () => {
    // The test stack's BTC 65,000 pair, both worked out from the underlying at 60,000, 54% volatility and 30 days: a call's
    // delta less the put's on the same strike and expiry is 1 with no interest rate (put-call parity).
    const pair = parseOptionTestQuotes(
      JSON.stringify({ 'TESTBTC65000C/USDC': { ...quote, delta: '0.3301' }, 'TESTBTC65000P/USDC': { ...quote, delta: '-0.6699' } }),
      'test',
    );
    expect(pair.get('TESTBTC65000C/USDC')?.delta).toBe('0.3301');
    expect(pair.get('TESTBTC65000P/USDC')?.delta).toBe('-0.6699');
    expect(parseOptionTestQuotes(raw, 'test').get('TESTBTC65000C/USDC')?.delta).toBeUndefined();
    for (const delta of ['1.2', '-2', '0.5e1', ''])
      expect(() => parseOptionTestQuotes(JSON.stringify({ X: { ...quote, delta } }), 'test')).toThrow(/delta is a signed decimal/);
  });

  it('refuses to boot with figures outside a test stack', () => {
    for (const appEnv of ['production', 'staging', undefined])
      expect(() => parseOptionTestQuotes(raw, appEnv)).toThrow(/refused outside APP_ENV dev or test/);
  });
});

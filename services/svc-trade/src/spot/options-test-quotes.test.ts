import { describe, expect, it } from 'vitest';
// @ts-expect-error the stack's seed is plain JavaScript
import { testOptionQuotes } from '../../../../tooling/scripts/seed-options-test-listing.mjs';
import { parseOptionTestQuotes } from './options-test-quotes.js';

describe('TRADE_OPTIONS_TEST_QUOTES', () => {
  it("reads the test stacks' own figures, and none when blank", () => {
    expect(parseOptionTestQuotes('', 'production').size).toBe(0);
    const quotes = parseOptionTestQuotes(testOptionQuotes(), 'test');
    expect(quotes.get('TESTBTC65000C/USDC')).toMatchObject({ bid: '1830', ask: '1890', chanceOfProfit: { buy: '0.2178' } });
  });

  it('refuses to boot with figures outside a test stack', () => {
    for (const appEnv of ['production', 'staging', undefined])
      expect(() => parseOptionTestQuotes(testOptionQuotes(), appEnv)).toThrow(/refused outside APP_ENV dev or test/);
  });
});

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

  it('refuses to boot with figures outside a test stack', () => {
    for (const appEnv of ['production', 'staging', undefined])
      expect(() => parseOptionTestQuotes(raw, appEnv)).toThrow(/refused outside APP_ENV dev or test/);
  });
});

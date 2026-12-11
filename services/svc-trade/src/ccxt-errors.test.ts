import { describe, expect, it } from 'vitest';
import { CCXT_ERROR_MAPPING } from './ccxt-errors.js';
import { type TradeErrorCode } from './spot/types.js';

const ALL_TRADE_CODES = Object.keys(CCXT_ERROR_MAPPING) as TradeErrorCode[];

const RETRYABLE = new Set(['ExchangeNotAvailable', 'OnMaintenance', 'RateLimitExceeded']);

describe('CCXT error taxonomy', () => {
  it('keeps the CCXT class and the HTTP status agreeing about retry', () => {
    for (const code of ALL_TRADE_CODES) {
      const { ccxt, status } = CCXT_ERROR_MAPPING[code];
      if (RETRYABLE.has(ccxt)) {
        expect(status, `${code} is retryable and must not be a permanent 4xx`).toBeGreaterThanOrEqual(429);
      } else if (status >= 500 && status !== 501) {
        expect(ccxt, `${code} answers ${status} so it must read as a venue fault`).toBe('ExchangeError');
      }
    }
  });
});

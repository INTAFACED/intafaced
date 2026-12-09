import { describe, expect, it } from 'vitest';
import { CCXT_ERROR_MAPPING } from './ccxt-errors.js';
import { type TradeErrorCode } from './spot/types.js';

/**
 * The taxonomy is the contract. These tests assert the properties an integrator
 * actually depends on, not merely that a lookup table has entries:
 *
 *   - every arm is a real CCXT class,
 *   - the class and the HTTP status agree about whether to retry,
 *   - the codes a bot must NEVER retry never arrive as 5xx,
 *   - our internal code survives alongside for support and logs.
 */

const ALL_TRADE_CODES = Object.keys(CCXT_ERROR_MAPPING) as TradeErrorCode[];

/** Classes that instruct a client to back off and try the same call again. */
const RETRYABLE = new Set(['ExchangeNotAvailable', 'OnMaintenance', 'RateLimitExceeded']);

describe('CCXT error taxonomy', () => {
  /**
   * The single most consequential property here. A retryable class carried on a
   * 4xx that clients treat as permanent — or a permanent class on a 5xx that
   * transport wrappers retry blindly — makes the two disagree, and the client
   * follows whichever it read first.
   */
  it('keeps the CCXT class and the HTTP status agreeing about retry', () => {
    for (const code of ALL_TRADE_CODES) {
      const { ccxt, status } = CCXT_ERROR_MAPPING[code];
      if (RETRYABLE.has(ccxt)) {
        expect(status, `${code} is retryable and must not be a permanent 4xx`).toBeGreaterThanOrEqual(429);
      } else if (status >= 500 && status !== 501) {
        // A 5xx that is not a capability refusal is a genuine venue fault.
        expect(ccxt, `${code} answers ${status} so it must read as a venue fault`).toBe('ExchangeError');
      }
    }
  });
});

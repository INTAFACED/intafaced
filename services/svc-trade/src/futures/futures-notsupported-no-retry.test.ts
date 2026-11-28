/**
 * Unit card — NotSupported is 501 without retryAfter (live re-leverage / grace)
 * 1. Promise: notSupported is 501 NotSupported and does not carry retryAfter
 * 2. Break: add retryAfter so bots treat 501 as a throttle and hammer leverage
 * 3. Done bar: notSupported factory has status 501 and no retryAfter field
 * 4. Class N
 * 5. Paths: svc-trade/src/ccxt-errors.ts
 * 6. RED: retryAfter: inside notSupported
 * 7. Collision: none — ccxt-errors.test.ts asserts runtime; this pins the factory
 */

import { describe, expect, it } from 'vitest';
import { notSupported } from '../ccxt-errors.js';

describe('notSupported does not look like a retryable throttle', () => {
  it('is 501 and has no retryAfter in the factory', () => {
    const wire = notSupported('setMarginMode is not available', 'trade.margin_mode_unsupported');
    expect(wire).toEqual({
      status: 501,
      body: { code: 'NotSupported', message: 'setMarginMode is not available', intafacedCode: 'trade.margin_mode_unsupported' },
    });
    expect(wire.body).not.toHaveProperty('retryAfter');
    expect(wire).not.toHaveProperty('retryAfter');
    // Whatever it is asked to refuse, the factory answers the same shape: 501 NotSupported, the caller's words, and
    // nothing a client could read as a throttle.
    for (const [message, code] of [
      ['live re-leverage is not available', 'trade.leverage_unsupported'],
      ['', ''],
    ] as const) {
      expect(notSupported(message, code)).toEqual({ status: 501, body: { code: 'NotSupported', message, intafacedCode: code } });
    }
  });
});

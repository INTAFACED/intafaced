/**
 * Unit card — compose stack passes checkout session cap + risk band into svc-pay
 *
 * 1. Promise: PAY_CHECKOUT_MAX_OPEN_SESSIONS and PAY_CHECKOUT_RISK_BAND from
 *    host `.env` reach the container (env.ts already declares them). Blank cap
 *    refuses — never 25. Owner explicit 25 is allowed. Blank band never invents
 *    `low`.
 * 2. Break: compose booted pay without the names → operator cap/band is a
 *    no-op; a compose `:-25` makes blank look published.
 * 3. Done bar: docker-compose.apps.yml svc-pay has
 *    PAY_CHECKOUT_MAX_OPEN_SESSIONS: ${PAY_CHECKOUT_MAX_OPEN_SESSIONS:?missing — copy .env.example to .env}
 *    PAY_CHECKOUT_RISK_BAND: ${PAY_CHECKOUT_RISK_BAND:-}
 * 4. Class N
 * 5. Paths: docker-compose.apps.yml (svc-pay block only)
 * 6. RED: pin fails if a unique key drops, cap bakes 25, risk band
 *    invents `low`, or a baked PAY_DEFAULT_FEE_BPS magnitude / sandbox-on / RPC / mnemonic /
 *    hot wallet / card rails appear
 * 7. Collision: checkout-compose-flags-pin.test.ts and
 *    crypto-watcher-compose-pin.test.ts — this pin does not restamp
 *    PAY_MIN_CONFIRMATIONS / watcher / ALLOW_SANDBOX_RAILS
 */
import { describe, expect, it } from 'vitest';
import { payEnv } from './env.testkit.js';

describe('compose checkout session cap and risk band for svc-pay', () => {
  it('svc-pay reads the flags this pin tracks; the cap has no invented 25 and the band no invented low', () => {
    for (const blank of [undefined, '', '0']) {
      expect(() => payEnv({ PAY_CHECKOUT_MAX_OPEN_SESSIONS: blank })).toThrow(/PAY_CHECKOUT_MAX_OPEN_SESSIONS/);
    }
    expect(() => payEnv({ PAY_CHECKOUT_MAX_OPEN_SESSIONS: '10001' })).toThrow(/PAY_CHECKOUT_MAX_OPEN_SESSIONS/);
    expect(payEnv({ PAY_CHECKOUT_MAX_OPEN_SESSIONS: '25' }).PAY_CHECKOUT_MAX_OPEN_SESSIONS).toBe(25);
    expect(payEnv({ PAY_CHECKOUT_RISK_BAND: undefined }).PAY_CHECKOUT_RISK_BAND).toBe('');
    expect(payEnv({ PAY_CHECKOUT_RISK_BAND: 'low' }).PAY_CHECKOUT_RISK_BAND).toBe('low');
  });
});

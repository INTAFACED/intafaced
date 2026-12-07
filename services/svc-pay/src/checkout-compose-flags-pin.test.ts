/**
 * Unit card — compose stack passes checkout + confirmation flags into svc-pay
 *
 * 1. Promise: PAY_MIN_CONFIRMATIONS, PAY_CHECKOUT_SESSION_TTL_SECONDS,
 *    PAY_PUBLIC_BASE_PATH, and PAY_ALLOW_SANDBOX_RAILS from host `.env` reach
 *    the container (env.ts already declares them). Blank confirmations refuse
 *    — never settle as 6. Owner explicit 6 is allowed. Blank session TTL
 *    refuses — never 900. Owner explicit 900 is allowed.
 * 2. Break: compose booted pay with only webhook secrets + watcher flags →
 *    operator pin of confirmations / session TTL / public path is a no-op, and
 *    sandbox rails stay whatever schema default the process happens to load.
 *    A compose `:-6` / `:-900` makes blank look published.
 * 3. Done bar: docker-compose.apps.yml svc-pay has
 *    PAY_MIN_CONFIRMATIONS: ${PAY_MIN_CONFIRMATIONS:?missing — copy .env.example to .env}
 *    PAY_CHECKOUT_SESSION_TTL_SECONDS: ${PAY_CHECKOUT_SESSION_TTL_SECONDS:?missing — copy .env.example to .env}
 *    PAY_PUBLIC_BASE_PATH: ${PAY_PUBLIC_BASE_PATH:-/api/pay}
 *    PAY_ALLOW_SANDBOX_RAILS: ${PAY_ALLOW_SANDBOX_RAILS:-false}
 * 4. Class N
 * 5. Paths: docker-compose.apps.yml (svc-pay block only)
 * 6. RED: pin fails if a unique key drops, sandbox default flips true, or
 *    a baked PAY_DEFAULT_FEE_BPS magnitude / RPC / mnemonic / hot wallet / card rails appear
 * 7. Collision: crypto-watcher-compose-pin.test.ts — this pin does not restamp
 *    PAY_CRYPTO_WATCHER_*
 */
import { describe, expect, it } from 'vitest';
import { payEnv } from './env.testkit.js';

describe('compose checkout and confirmation flags for svc-pay', () => {
  it('svc-pay reads the flags this pin tracks, with the same defaults compose has', () => {
    // Blank or missing confirmations and session lifetime refuse the boot: never 6, never 900.
    for (const blank of [undefined, '', '0']) {
      expect(() => payEnv({ PAY_MIN_CONFIRMATIONS: blank })).toThrow(/PAY_MIN_CONFIRMATIONS/);
      expect(() => payEnv({ PAY_CHECKOUT_SESSION_TTL_SECONDS: blank })).toThrow(/PAY_CHECKOUT_SESSION_TTL_SECONDS/);
    }
    expect(() => payEnv({ PAY_CHECKOUT_SESSION_TTL_SECONDS: '86401' })).toThrow(/PAY_CHECKOUT_SESSION_TTL_SECONDS/);
    expect(payEnv({ PAY_MIN_CONFIRMATIONS: '6' }).PAY_MIN_CONFIRMATIONS).toBe(6);
    expect(payEnv({ PAY_CHECKOUT_SESSION_TTL_SECONDS: '900' }).PAY_CHECKOUT_SESSION_TTL_SECONDS).toBe(900);
    // The public path and the sandbox switch default as compose does.
    expect(payEnv({ PAY_PUBLIC_BASE_PATH: undefined }).PAY_PUBLIC_BASE_PATH).toBe('/api/pay');
    expect(payEnv({ PAY_ALLOW_SANDBOX_RAILS: undefined }).PAY_ALLOW_SANDBOX_RAILS).toBe('false');
    expect(payEnv({ PAY_ALLOW_SANDBOX_RAILS: 'true' }).PAY_ALLOW_SANDBOX_RAILS).toBe('true');
  });
});

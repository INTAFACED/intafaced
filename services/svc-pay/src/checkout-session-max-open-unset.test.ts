import { describe, expect, it } from 'vitest';
import { payEnv } from './env.testkit.js';
import { scriptedCheckout, wrotePayment, wroteSession } from './checkout-open.testkit.js';


describe('PAY_CHECKOUT_MAX_OPEN_SESSIONS unset refuse', () => {
  it('the boot settings refuse a blank cap rather than defaulting it to 25', () => {
    for (const blank of [undefined, '', ' ', '0']) {
      expect(() => payEnv({ PAY_CHECKOUT_MAX_OPEN_SESSIONS: blank })).toThrow(/PAY_CHECKOUT_MAX_OPEN_SESSIONS/);
    }
    expect(payEnv({ PAY_CHECKOUT_MAX_OPEN_SESSIONS: '25' }).PAY_CHECKOUT_MAX_OPEN_SESSIONS).toBe(25);
    expect(payEnv({ PAY_CHECKOUT_MAX_OPEN_SESSIONS: '1' }).PAY_CHECKOUT_MAX_OPEN_SESSIONS).toBe(1);
  });


  it('a service built without the cap refuses to open a checkout before any payment or session — never 25', async () => {
    const { pay, calls } = scriptedCheckout({ checkoutSessionTtlSeconds: 900 });
    await expect(pay.openCheckoutSession({ linkToken: 'pl_test_token', geoCountry: 'DE' })).rejects.toMatchObject({
      code: 'pay.checkout_max_open_sessions_unset',
    });
    expect(wrotePayment(calls)).toBe(false);
    expect(wroteSession(calls)).toBe(false);
  });

  it('a service built with the owner cap refuses the link once that many sessions are open, and not before', async () => {
    const full = scriptedCheckout({ checkoutSessionTtlSeconds: 900, maxOpenSessionsPerLink: 3 }, { openSessions: 3 });
    await expect(full.pay.openCheckoutSession({ linkToken: 'pl_test_token', geoCountry: 'DE' })).rejects.toMatchObject({
      code: 'pay.checkout_busy',
      detail: { limit: 3 },
    });
    expect(wrotePayment(full.calls)).toBe(false);
    const room = scriptedCheckout({ checkoutSessionTtlSeconds: 900, maxOpenSessionsPerLink: 3 }, { openSessions: 2 });
    await room.pay.openCheckoutSession({ linkToken: 'pl_test_token', geoCountry: 'DE' }).catch(() => undefined);
    expect(wrotePayment(room.calls)).toBe(true);
  });

});

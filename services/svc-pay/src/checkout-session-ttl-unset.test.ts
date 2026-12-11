import { describe, expect, it } from 'vitest';
import { payEnv } from './env.testkit.js';
import { scriptedCheckout, wroteSession } from './checkout-open.testkit.js';


describe('PAY_CHECKOUT_SESSION_TTL_SECONDS unset refuse', () => {
  it('the boot settings refuse a blank lifetime rather than defaulting it to 900', () => {
    for (const blank of [undefined, '', ' ', '0', '59']) {
      expect(() => payEnv({ PAY_CHECKOUT_SESSION_TTL_SECONDS: blank })).toThrow(/PAY_CHECKOUT_SESSION_TTL_SECONDS/);
    }
    expect(payEnv({ PAY_CHECKOUT_SESSION_TTL_SECONDS: '900' }).PAY_CHECKOUT_SESSION_TTL_SECONDS).toBe(900);
    expect(payEnv({ PAY_CHECKOUT_SESSION_TTL_SECONDS: '60' }).PAY_CHECKOUT_SESSION_TTL_SECONDS).toBe(60);
  });


  it('a service built without the lifetime refuses to open a checkout and writes no session — never 900', async () => {
    const { pay, calls } = scriptedCheckout({ maxOpenSessionsPerLink: 25 });
    await expect(pay.openCheckoutSession({ linkToken: 'pl_test_token', geoCountry: 'DE' })).rejects.toMatchObject({
      code: 'pay.checkout_session_ttl_unset',
    });
    expect(wroteSession(calls)).toBe(false);
  });

  it('a service built with the owner lifetime gives the session exactly that long', async () => {
    const now = new Date();
    const { pay, calls } = scriptedCheckout({ maxOpenSessionsPerLink: 25, checkoutSessionTtlSeconds: 120, now: () => now });
    await pay.openCheckoutSession({ linkToken: 'pl_test_token', geoCountry: 'DE' }).catch(() => undefined);
    const insert = calls.find((c) => c.text.includes('INSERT INTO pay.checkout_sessions'));
    expect(insert, 'a session row was written').toBeDefined();
    expect(insert!.values).toContainEqual(new Date(now.getTime() + 120_000));
  });

});

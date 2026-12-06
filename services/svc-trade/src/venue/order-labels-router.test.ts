import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { venueOrderLabelsRouter } from './order-labels-router.js';

/**
 * The browser asks for the person's order labels before every read of their own open orders, so a
 * person cleared by the trading checks alone (`trd`) whose labels were refused `denied.kyc_required` could not read their
 * orders back, and a flatten never reached "all clear". The labels open to the trading clear, as the venue door's own
 * reads of the same account do; a person with neither the clear nor a verified level is still refused.
 */
const SECRET = 'an-order-labels-router-test-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const OWNER = '0x1111111111111111111111111111111111111111';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });

async function callerAs(claims: Partial<Principal>) {
  const principal = {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...claims,
  } as Principal;
  const raw = encodePrincipal(principal);
  const ctx = await edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'signed',
  });
  const door = {
    orderLabelsOf: async (_p: Principal, owner: string) => {
      expect(owner).toBe(OWNER);
      return { labels: [{ venueClientOrderId: '0xabc', label: 'hedge' }] };
    },
  };
  return venueOrderLabelsRouter(door as never).createCaller(ctx);
}

describe('trade.venueOrderLabels.list and the trading clear (#12586)', () => {
  it("lists a person's labels when the trading checks alone cleared them", async () => {
    const caller = await callerAs({ tier: 'none', trd: true });
    const read = await caller.list({ owner: OWNER }).then(
      (value) => ({ refused: null, value }),
      (err: { message?: string }) => ({ refused: err.message ?? 'refused', value: null }),
    );
    expect(read).toEqual({ refused: null, value: { labels: [{ venueClientOrderId: '0xabc', label: 'hedge' }] } });
  });

  it('still refuses a person with neither the trading clear nor a verified level', async () => {
    const caller = await callerAs({ tier: 'none' });
    await expect(caller.list({ owner: OWNER })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

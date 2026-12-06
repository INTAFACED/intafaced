/**
 * A person the trading checks alone cleared (`trd`, no approved level) reads their own order labels, as they read
 * every other figure of their own venue account. The browser reads its open orders and order history from the venue and
 * adds these labels first, so a refusal here hid an order the person had just placed ("Verify your identity to use this").
 * Custody keeps the approved level: a person with neither stays refused.
 */
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { venueOrderLabelsRouter } from './order-labels-router.js';

const SECRET = 'a-trade-order-labels-test-edge-secret';
const USER = '11111111-1111-4111-8111-111111111111';
const OWNER = '0x1111111111111111111111111111111111111111';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });

function signed(who: Partial<Principal>) {
  const p = {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...who,
  } as Principal;
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'SG'),
      'x-intafaced-region': 'SG',
    },
    id: 'req-order-labels',
  });
}

const door = {
  orderLabelsOf: async () => ({ labels: [{ venueClientOrderId: '0xabc', label: 'TEST label' }], types: [] }),
};

describe('trade.venueOrderLabels.list: the trading clearance reads its own labels', () => {
  it('a person cleared for trading alone reads their labels', async () => {
    const caller = venueOrderLabelsRouter(door).createCaller(signed({ trd: true }));
    // A refusal is kept as its message, so the expect below names what the person was told instead of their labels.
    const read = await caller.list({ owner: OWNER }).catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
    expect(read).toEqual({ labels: [{ venueClientOrderId: '0xabc', label: 'TEST label' }], types: [] });
  });

  it('a person with neither the trading clearance nor a level is still refused', async () => {
    const caller = venueOrderLabelsRouter(door).createCaller(signed({}));
    await expect(caller.list({ owner: OWNER })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { bootTrade, type BootedTrade } from './__tests__/entry.js';

const EDGE_SECRET = 'test-only-edge-principal-secret-0123456789';
const ID = '33333333-3333-4333-8333-3333333333d3';
const person = {
  sub: '11111111-1111-4111-8111-1111111111d1',
  userId: '11111111-1111-4111-8111-1111111111d1',
  sid: '44444444-4444-4444-8444-4444444444d4',
  scopes: ['trade:read', 'trade:write'],
  tier: 'full',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const key = { ...person, kid: '22222222-2222-4222-8222-2222222222d2' } as Principal;

/**
 * Everything that a program's key may do through the plain web doors. It asks for orders that a wallet still has to sign, ends what trades by itself, or
 * makes a limit stricter. A new call that changes something isn't in here, and then a key can't make it.
 */
const A_KEY_MAY = [
  'DELETE /api/v1/algo/orders/:id',
  'DELETE /api/v1/orders/:id',
  'DELETE /api/v1/orders/by-client-id/:clientOrderId',
  'DELETE /api/v1/orders/by-client/:clientOrderId',
  'PATCH /api/v1/recurring/:id',
  'POST /api/v1/algo/:id/cancel',
  'POST /api/v1/orders',
  'POST /api/v1/quant/live-deploy',
  'POST /api/v1/quant/live-runs/:id/liquidate',
  'POST /api/v1/quant/live-runs/:id/stop',
  'POST /api/v1/quant/live-runs/:id/submit',
  'POST /api/v1/recurring/:id/stop',
  'POST /api/v1/venue/agent/orders',
  'POST /api/v1/venue/convert/accept',
  'POST /api/v1/venue/convert/limit',
  'POST /api/v1/venue/convert/quote',
  'POST /api/v1/venue/convert/submit',
  'POST /api/v1/venue/prepare',
  'POST /api/v1/venue/preview',
  'POST /api/v1/venue/protections',
  'POST /api/v1/venue/protections/breakeven',
  'POST /api/v1/venue/protections/move',
  'POST /api/v1/venue/spot-orders',
  'POST /api/v1/venue/spot-orders/review',
  'POST /api/v1/venue/submit',
];

let trade: BootedTrade;
beforeAll(async () => {
  trade = await bootTrade({ APP_ENV: 'test', LOG_LEVEL: 'fatal' });
}, 120_000);
afterAll(() => trade?.close());

async function isTurnedAway(who: Principal, { method, path }: { method: string; path: string }): Promise<boolean> {
  const raw = encodePrincipal(who);
  const answer = await trade.request(path.replace(/:\w+/g, ID), {
    method,
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
      'x-intafaced-region': 'DE',
      'content-type': 'application/json',
    },
    body: '{}',
  });
  const { intafacedCode } = (await answer.json().catch(() => ({}))) as { intafacedCode?: string };
  return answer.status === 403 && intafacedCode === 'scope.interactive_only';
}

// Catches: a web door beside the one that is guarded, through which a program's key loosens what the person decided.
it("a program's key makes no change but these, through any door of the service, and the person makes them all", async () => {
  const { routes } = (await (await trade.request('/api/v1/routes')).json()) as {
    routes: { method: string; path: string; access: string }[];
  };
  const changes = routes.filter(({ method, access }) => method !== 'GET' && access === 'private');
  expect(changes.length).toBeGreaterThan(A_KEY_MAY.length);
  const open: string[] = [];
  for (const route of changes) {
    const name = `${route.method} ${route.path}`;
    if (!(await isTurnedAway(key, route))) open.push(name);
    expect(await isTurnedAway(person, route), name).toBe(false);
  }
  expect(open.sort()).toEqual(A_KEY_MAY);
}, 120_000);

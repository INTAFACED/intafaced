import { describe, expect, it } from 'vitest';
import { serviceAuthHeaders, serviceAuthHeadersForBody } from '@intafaced/contracts';
import { NAVIGATOR_SESSION_PUBLISH_PATH, NAVIGATOR_SESSION_REFRESH_PATH } from './agents/navigator-session-routes.js';
import { BOOT_TIMEOUT_MS, BOOT_INTERNAL_SECRET, bootIdentity, type IdentityBoot } from './boot.testkit.js';

const ID = '11111111-1111-4111-8111-111111111111';

const v1 = () => serviceAuthHeaders('svc-trade', BOOT_INTERNAL_SECRET);
const bound = (body: string, service = 'svc-trade') => serviceAuthHeadersForBody(service, BOOT_INTERNAL_SECRET, body);

const bootUnder = (mode: 'accept-both' | 'require') => bootIdentity({ INTERNAL_SERVICE_BODY_BIND: mode });

const AWARD = JSON.stringify({
  userId: ID,
  sourceModule: 'svc-p2p',
  action: 'trade.completed.seller',
  xpDelta: 5,
  idempotencyKey: 'idem-award-hmac-pin',
});

async function award(boot: IdentityBoot, headers: Record<string, string>) {
  return boot.app.inject({
    method: 'POST',
    url: '/trpc/rank.awardXp',
    headers: { 'content-type': 'application/json', ...headers },
    payload: AWARD,
  });
}

describe('the deployed svc-identity mutate mounts require body-bound HMAC', () => {
  it(
    'the booted navigator mutate POSTs refuse unbound v1 HMAC under accept-both',
    async () => {
      const boot = await bootUnder('accept-both');
      const publishBody = JSON.stringify({ sessionId: 'sess-1', userId: ID, status: 'open' });
      const publish = await boot.app.inject({
        method: 'POST',
        url: NAVIGATOR_SESSION_PUBLISH_PATH,
        headers: { 'content-type': 'application/json', ...v1() },
        payload: publishBody,
      });
      expect(publish.statusCode).toBe(401);
      const refresh = await boot.app.inject({ method: 'POST', url: NAVIGATOR_SESSION_REFRESH_PATH, headers: v1() });
      expect(refresh.statusCode).toBe(401);

      const signed = await boot.app.inject({
        method: 'POST',
        url: NAVIGATOR_SESSION_PUBLISH_PATH,
        headers: { 'content-type': 'application/json', ...bound(publishBody, 'svc-agents') },
        payload: publishBody,
      });
      expect(signed.statusCode).not.toBe(401);
    },
    BOOT_TIMEOUT_MS,
  );

  it(
    'the booted tRPC service door requires a body-bound caller under accept-both',
    async () => {
      const boot = await bootUnder('accept-both');
      const unbound = await award(boot, v1());
      expect(unbound.statusCode).toBe(401);
      expect(boot.queries.some((q) => /rank_state|xp_events/i.test(q.text) && q.values.includes(ID))).toBe(false);
    },
    BOOT_TIMEOUT_MS,
  );
});

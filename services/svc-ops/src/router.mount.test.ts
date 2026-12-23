import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createOpsRouter } from './router.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-ops-mount-test-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-ops' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:read', 'admin:write'],
    tier: 'none',
    mfa: true,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

async function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  const ctx = await edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
  return { ...ctx, operatorAuthority: async () => 'operator' as const };
}

describe('svc-ops health — liveness is not a custodial stamp', () => {
  it('answers ok + service and does not stamp custodial:false', async () => {
    const api = createOpsRouter().createCaller(await edgeContext({ headers: {}, id: 'anon' }));
    const health = await api.health();
    expect(health).toEqual({ ok: true, service: 'svc-ops' });
    expect(health).not.toHaveProperty('custodial');
  });
});

describe('svc-ops mount — strict screening', () => {
  it('refuses a signed write with unconfigured screening before it reaches the store', async () => {
    const consoleMode = { get: vi.fn(), change: vi.fn() };
    const api = createOpsRouter(undefined, { consoleMode }).createCaller(await signed());
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', undefined);
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', undefined);
    vi.stubEnv('INTAFACED_UNSIGNED_SANCTIONS_ROWS', 'off');
    try {
      await expect(
        api.consoleMode.set({
          action: 'ops.console_mode.on',
          reason: 'planned work',
          approvalId: 'approval-1',
          operationId: 'operation-1',
        }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { decision: { code: 'denied.screening_unconfigured' } },
      });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(consoleMode.change).not.toHaveBeenCalled();
  });
});

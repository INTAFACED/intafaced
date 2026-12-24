import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { createNotifyRouter } from './router.js';
import { type NotifyService } from './notify-service.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

afterEach(() => vi.unstubAllEnvs());

const SECRET = 'a-notify-mount-test-edge-secret-long';
const USER = '11111111-1111-4111-8111-111111111111';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-notify' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['notify:read', 'notify:write'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

function stubNotify(overrides: Partial<NotifyService> = {}): NotifyService {
  return {
    fanoutEnabled: true,
    create: vi.fn(),
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    unreadCount: vi.fn(async () => 0),
    markRead: vi.fn(async () => 0),
    markAllRead: vi.fn(async () => 0),
    ...overrides,
  } as NotifyService;
}

describe('svc-notify mount — authorisation', () => {
  it('strict screening refuses a signed inbox read and target mutation before service effects', async () => {
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'true');
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', 'true');
    vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', '');
    vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', '');
    const notify = stubNotify({ registerTarget: vi.fn() });
    const caller = createNotifyRouter(notify).createCaller(signed());
    const refusal = {
      code: 'FORBIDDEN',
      cause: {
        code: 'denied.screening_unconfigured',
        decision: { screening: { listConfigured: false, moneyGrade: 'unconfigured', readsAsScreenedClean: false } },
      },
    };
    await expect(caller.notify.list({ limit: 10 })).rejects.toMatchObject(refusal);
    await expect(caller.notify.registerTarget({ channel: 'email', address: 'a@b.c' })).rejects.toMatchObject(refusal);
    expect(notify.list).not.toHaveBeenCalled();
    expect(notify.registerTarget).not.toHaveBeenCalled();
  });
});

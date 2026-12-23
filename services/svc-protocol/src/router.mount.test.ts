import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createProtocolRouter } from './router.js';
import type { ProtocolRouterDeps } from './router.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-protocol-mount-test-edge-secret-length';
const USER = '11111111-1111-4111-8111-111111111111';
const CHAIN_ID = 31337;

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-protocol' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['protocol:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

const anonymous = () => edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });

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

function forged(p: Principal = principal()) {
  return edgeContext({
    headers: { 'x-intafaced-principal': encodePrincipal(p), 'x-intafaced-region': 'DE' },
    id: 'req-forged',
  });
}

const ZERO = '0x0000000000000000000000000000000000000000';

function stubDeps(overrides: Partial<Record<string, unknown>> = {}): ProtocolRouterDeps {
  return {
    chain: {
      config: { chainId: CHAIN_ID, factory: ZERO, implementation: ZERO },
      isDeployed: async () => false,
      genesisHash: async () => `0x${'e'.repeat(64)}` as const,
    },
    relay: {},
    relayEnabled: () => true,
    ammFactoryAddress: () => ZERO as `0x${string}`,
    ...overrides,
  } as unknown as ProtocolRouterDeps;
}

function walletDeps(onRead: (userId: string) => void) {
  return stubDeps({
    embeddedWallet: {
      store: {
        find: async (userId: string) => (onRead(userId), null),
        insert: async () => {
          throw new Error('unreachable');
        },
      },
      setting: () => ({ kind: 'unset' }),
    },
  });
}

describe('svc-protocol mount — authorisation', () => {
  it('refuses an anonymous caller on a scoped procedure, and reads nothing', async () => {
    let read = false;
    const deps = walletDeps(() => (read = true));

    await expect(createProtocolRouter(deps).createCaller(anonymous()).embeddedWallet.status()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(read).toBe(false);
  });

  it('refuses a self-asserted principal, however privileged it claims to be', async () => {
    const ctx = forged(principal({ scopes: ['protocol:read', 'admin:treasury'], tier: 'full', mfa: true }));
    expect(ctx.principal).toBeNull();

    await expect(
      createProtocolRouter(walletDeps(() => undefined))
        .createCaller(ctx)
        .embeddedWallet.status(),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });
});

describe('svc-protocol mount — strict screening', () => {
  it('refuses a signed request with unconfigured screening before reading anything', async () => {
    let read = false;
    const deps = walletDeps(() => (read = true));
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', undefined);
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', undefined);
    vi.stubEnv('INTAFACED_UNSIGNED_SANCTIONS_ROWS', 'off');
    try {
      await expect(createProtocolRouter(deps).createCaller(signed()).embeddedWallet.status()).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { decision: { code: 'denied.screening_unconfigured' } },
      });
      expect(read).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

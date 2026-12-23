import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { ChainUnavailableError } from './chain/availability.js';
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
const OWNER = '0x1111111111111111111111111111111111111111';
const FACTORY = '0x2222222222222222222222222222222222222222';
const IMPLEMENTATION = '0x3333333333333333333333333333333333333333';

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

  it('accepts a principal the edge signed, and reads that principal own row', async () => {
    let readFor: string | null = null;
    const deps = walletDeps((userId) => (readFor = userId));

    await expect(createProtocolRouter(deps).createCaller(signed()).embeddedWallet.status()).resolves.toMatchObject({ wallet: null });
    expect(readFor).toBe(USER);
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

describe('svc-protocol mount — the public surface', () => {
  it('serves health to an anonymous caller without a custodial stamp', async () => {
    const health = await createProtocolRouter(stubDeps()).createCaller(anonymous()).health();
    expect(health).toEqual({
      ok: true,
      service: 'svc-protocol',
      relayEnabled: true,
      factoryConfigured: false,
      chain: { status: 'unprobed', code: 'protocol.chain_unprobed', observedChainId: null },
    });
    expect(health).not.toHaveProperty('custodial');
  });

  it('refuses predictAddress when factory is zero', async () => {
    await expect(createProtocolRouter(stubDeps()).createCaller(anonymous()).predictAddress({ owner: OWNER })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
  });
});

const RPC = 'http://localhost:8545';

function unreachable(what: string): ChainUnavailableError {
  return new ChainUnavailableError(
    'protocol.chain_unreachable',
    'The chain connection is not available right now.',
    undefined,
    `${what}: no answer from the EVM RPC at http://127.0.0.1`,
  );
}

function deadChain(overrides: Record<string, unknown> = {}) {
  return {
    config: { chainId: CHAIN_ID, factory: FACTORY, implementation: IMPLEMENTATION, rpcUrl: RPC },
    isDeployed: async () => {
      throw unreachable('isDeployed');
    },
    status: async () => ({
      reachable: false,
      configuredChainId: CHAIN_ID,
      observedChainId: null,
      blockNumber: null,
      suiteConfigured: true,
      suiteDeployed: false,
      tokenFactoryConfigured: false,
      tokenFactoryDeployed: false,
      refusalCode: 'protocol.chain_unreachable',
      reason: 'The chain connection is not available right now.',
      expectedChainId: null,
      actualChainId: null,
    }),
    ...overrides,
  };
}

describe('no chain — every dependent path refuses with a typed reason', () => {
  const caller = () => createProtocolRouter(stubDeps({ chain: deadChain() })).createCaller(anonymous());

  it('refuses predictAddress rather than returning an address it could not confirm', async () => {
    await expect(caller().predictAddress({ owner: OWNER })).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      message: expect.stringContaining('protocol.chain_unreachable'),
    });
  });

  // Catches: the list of pools answering nothing, or a broken answer, when the network is away.
  it('refuses the list of pools by the same name', async () => {
    const amm = createProtocolRouter(
      stubDeps({
        ammFactoryAddress: () => FACTORY,
        chain: deadChain({
          headBlock: async () => {
            throw unreachable('headBlock');
          },
        }),
      }),
    ).createCaller(anonymous()).amm;
    await expect(amm.pairs()).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      message: expect.stringContaining('protocol.chain_unreachable'),
    });
  });

  it('reports the outage as data on chainStatus, so a surface can render it', async () => {
    await expect(caller().chainStatus()).resolves.toMatchObject({
      reachable: false,
      observedChainId: null,
      blockNumber: null,
      refusalCode: 'protocol.chain_unreachable',
      usable: false,
    });
  });

  it('reports usable:false when the suite is configured but the chain is unreachable', async () => {
    await expect(caller().chainStatus()).resolves.toMatchObject({
      suiteConfigured: true,
      suiteDeployed: false,
      usable: false,
    });
  });

  it('still serves health as ok, because liveness is not chain reachability', async () => {
    await expect(caller().health()).resolves.toMatchObject({ ok: true, factoryConfigured: true });
  });
});

// Catches: a refusal to give an agent a session that reads as an outage or as our own fault, and an unexpected fault that shows its inner text.
describe('a session grant says why it was refused', () => {
  const grant = (deps: Partial<Record<string, unknown>> = {}) =>
    createProtocolRouter(stubDeps(deps))
      .createCaller(anonymous())
      .buildSessionGrant({
        account: OWNER,
        spec: { key: FACTORY, validUntil: 0, spendLimitWei: '1', targets: [IMPLEMENTATION], selectors: ['0xa9059cbb'] },
      });

  it('names the rule the session breaks', async () => {
    await expect(grant()).rejects.toMatchObject({ code: 'BAD_REQUEST', message: expect.stringContaining('A session key must expire') });
  });

  it('keeps the text of an unexpected fault inside', async () => {
    const now = () => {
      throw new Error('inner detail');
    };
    await expect(grant({ now })).rejects.toMatchObject({ code: 'INTERNAL_SERVER_ERROR', message: 'Protocol request failed' });
  });
});

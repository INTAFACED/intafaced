import { describe, expect, it, vi } from 'vitest';
import { decodeFunctionData } from 'viem';
import type { Address, Hex } from 'viem';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { ChainUnavailableError } from './chain/availability.js';
import { poolAbi } from './amm/abi.js';
import { getAmountOut } from './amm/math.js';
import { createProtocolRouter } from './router.js';
import type { ProtocolRouterDeps } from './router.js';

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
    expiresAt: new Date(Date.now() + 60_000),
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
    swapSlippageBps: () => null,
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
    poolReserves: async () => {
      throw unreachable('poolReserves');
    },
    poolToken0: async () => {
      throw unreachable('poolToken0');
    },
    poolToken1: async () => {
      throw unreachable('poolToken1');
    },
    poolFeeBps: async () => {
      throw unreachable('poolFeeBps');
    },
    status: async () => ({
      reachable: false,
      configuredChainId: CHAIN_ID,
      observedChainId: null,
      blockNumber: null,
      suiteConfigured: true,
      suiteDeployed: false,
      // The launch factory is unconfigured in this stub — the zero default.
      // Kept apart from `suiteConfigured` on purpose: two unrelated features
      // must not share one boolean, or the more important one goes dark for the
      // wrong reason.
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

const POOL = '0x5555555555555555555555555555555555555555';
const TOKEN_A = '0x6666666666666666666666666666666666666666';
const TOKEN_B = '0x7777777777777777777777777777777777777777';


describe('the AMM will not quote a side the pool does not trade', () => {


  it('marks a chain-sourced quote as such', async () => {
    const chain = deadChain({
      poolReserves: async () => ({ reserve0: 1_000_000n, reserve1: 2_000_000n, blockTimestampLast: 7 }),
      poolToken0: async () => TOKEN_A,
      poolToken1: async () => TOKEN_B,
      poolFeeBps: async () => 30,
    });
    const router = createProtocolRouter(stubDeps({ chain })).createCaller(anonymous());

    await expect(router.amm.quoteFromPool({ pool: POOL, tokenIn: TOKEN_A, amountIn: '10000' })).resolves.toMatchObject({
      reservesFromChain: true,
    });
  });
});

describe('swap builder refuses an unbounded minAmountOut before it builds calldata', () => {
  const RESERVE_IN = 1_000_000n;
  const RESERVE_OUT = 2_000_000n;
  const FEE_BPS = 30;
  const AMOUNT_IN = 10_000n;
  const SLIPPAGE_BPS = 100;
  const quote = getAmountOut(AMOUNT_IN, RESERVE_IN, RESERVE_OUT, FEE_BPS);
  const floor = (quote * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n;

  function chain(reads: { n: number }) {
    return deadChain({
      poolReserves: async (pool: Address) => {
        if (pool !== POOL) throw new Error(`quoted ${pool}, not the pool`);
        reads.n += 1;
        return { reserve0: RESERVE_IN, reserve1: RESERVE_OUT, blockTimestampLast: 1 };
      },
      poolToken0: async (pool: Address) => {
        if (pool !== POOL) throw new Error(`quoted ${pool}, not the pool`);
        return TOKEN_A;
      },
      poolToken1: async (pool: Address) => {
        if (pool !== POOL) throw new Error(`quoted ${pool}, not the pool`);
        return TOKEN_B;
      },
      poolFeeBps: async (pool: Address) => {
        if (pool !== POOL) throw new Error(`quoted ${pool}, not the pool`);
        return FEE_BPS;
      },
    });
  }

  function caller(slippageBps: number | null, reads: { n: number } = { n: 0 }, blocked: readonly string[] = []) {
    const trustDesk = { blockedAmong: async (_chainId: number, tokens: readonly string[]) => tokens.filter((t) => blocked.includes(t)) };
    return {
      reads,
      api: createProtocolRouter(
        stubDeps({ chain: chain(reads), swapSlippageBps: () => slippageBps, compliance: { store: {}, trustDesk } }),
      ).createCaller(anonymous()),
    };
  }



  const swap = (minAmountOut: bigint) => ({
    pool: POOL,
    tokenIn: TOKEN_A,
    amountIn: AMOUNT_IN.toString(),
    minAmountOut: minAmountOut.toString(),
    to: OWNER,
  });

  it('blank slippage config refuses and does not read the pool', async () => {
    const { api, reads } = caller(null);
    await expect(api.amm.buildSwapExactIn(swap(floor))).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: expect.stringContaining('protocol.swap_slippage_unset'),
    });
    expect(reads.n).toBe(0);
  });

  it('a tolerance above the max is the same refusal, not a default', async () => {
    const { api, reads } = caller(5_001);
    await expect(api.amm.buildSwapExactIn(swap(floor))).rejects.toMatchObject({
      message: expect.stringContaining('protocol.swap_slippage_unset'),
    });
    expect(reads.n).toBe(0);
  });

  it('refuses minAmountOut below the fresh-quote floor, including 0', async () => {
    expect(floor).toBeGreaterThan(1n);
    const below = caller(SLIPPAGE_BPS);
    await expect(below.api.amm.buildSwapExactIn(swap(floor - 1n))).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringContaining('protocol.swap_min_out_below_bound'),
    });
    const zero = caller(SLIPPAGE_BPS);
    await expect(zero.api.amm.buildSwapExactIn(swap(0n))).rejects.toMatchObject({
      message: expect.stringContaining('protocol.swap_min_out_below_bound'),
    });
  });

  it('accepts minAmountOut exactly at the floor and encodes that value', async () => {
    const { api } = caller(SLIPPAGE_BPS);
    const built = await api.amm.buildSwapExactIn(swap(floor));
    const decoded = decodeFunctionData({ abi: poolAbi, data: built.data as Hex });
    expect(decoded.functionName).toBe('swapExactIn');
    expect(decoded.args[2]).toBe(floor);
    expect(built.to).toBe(POOL);
  });
});

describe('amm v2 calls naming a blocked token refuse protocol.token_blocked', () => {
  const BLOCKED = '0x7777777777777777777777777777777777777777';
  const OTHER = '0x6666666666666666666666666666666666666666';
  const api = createProtocolRouter(
    stubDeps({
      chain: { config: { chainId: CHAIN_ID, rpcUrl: 'http://localhost:8545', factory: ZERO, implementation: ZERO }, client: {} },
      swapSlippageBps: () => 100,
      swapV2: () => ({
        router: '0x2222222222222222222222222222222222222222',
        sovereignPermit: '0x3333333333333333333333333333333333333333',
        wrappedNative: '0x4444444444444444444444444444444444444444',
      }),
      compliance: {
        store: {},
        trustDesk: { blockedAmong: async (_chainId: number, tokens: readonly string[]) => tokens.filter((t) => t === BLOCKED) },
      },
    }),
  ).createCaller(anonymous());

  const refusal = (call: Promise<unknown>) =>
    call.then(
      () => null,
      (err: unknown) => err,
    );

  it('amm.paths refuses FORBIDDEN / protocol.token_blocked', async () => {
    expect(
      await refusal(api.amm.paths({ tokenIn: OTHER, tokenOut: BLOCKED, kind: 'exact_in', amount: '1000', hops: 1, maxHops: null })),
    ).toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining(`protocol.token_blocked: ${BLOCKED}`) });
  });

  it('amm.buildSwapV2 refuses FORBIDDEN / protocol.token_blocked', async () => {
    expect(
      await refusal(
        api.amm.buildSwapV2({
          owner: OWNER,
          kind: 'exact_in',
          path: [OTHER, BLOCKED],
          pools: ['0x5555555555555555555555555555555555555555'],
          amount: '1000',
          slippageBps: 50,
          deadline: '1900000000',
          pull: 'allowance',
        }),
      ),
    ).toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining(`protocol.token_blocked: ${BLOCKED}`) });
  });
});

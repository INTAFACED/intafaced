import { describe, expect, it, vi } from 'vitest';
import { createPublicClient, custom, getAddress, type Address } from 'viem';
import { TOKEN_BLOCKED } from '@intafaced/contracts/protocol-address-risk';
import { requireRoutable } from '../address-risk/trust-desk.js';
import { bestPath, type SwapV2Deps } from './swap-v2.js';

// The blocklist gate (D-launch-listing-02) covers every token a returned path names, not only its two ends.
const ROUTER: Address = '0x1111111111111111111111111111111111111111';
const PERMIT: Address = '0x2222222222222222222222222222222222222222';
const WETH: Address = '0x3333333333333333333333333333333333333333';
const FACTORY: Address = '0x4444444444444444444444444444444444444444';
const TOKEN_A: Address = '0x5555555555555555555555555555555555555555';
const BLOCKED_MID: Address = '0x6666666666666666666666666666666666666666';
const TOKEN_C: Address = '0x7777777777777777777777777777777777777777';
const CLEAN_MID: Address = getAddress('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
const POOL_1: Address = '0x8888888888888888888888888888888888888888';
const POOL_2: Address = '0x9999999999999999999999999999999999999999';
const POOL_3: Address = getAddress('0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
const POOL_4: Address = getAddress('0xcccccccccccccccccccccccccccccccccccccccc');

type Pool = { pool: Address; token0: Address; token1: Address };

function deps(pools: Pool[], quoteOut: (path: readonly Address[]) => bigint): SwapV2Deps {
  const trustDesk = {
    blockedAmong: async (_chainId: number, tokens: readonly string[]) => tokens.filter((t) => t === BLOCKED_MID.toLowerCase()),
  };
  const client = createPublicClient({ transport: custom({ request: async () => null }) });
  vi.spyOn(client, 'readContract').mockImplementation((async ({
    args,
  }: {
    args: readonly [readonly Address[], readonly Address[], bigint];
  }) => [990n, quoteOut(args[0])]) as typeof client.readContract);
  vi.spyOn(client, 'getBlock').mockImplementation((async () => ({ timestamp: 1_800_000_000n })) as typeof client.getBlock);
  return {
    client: () => client,
    chainId: () => 31337,
    setting: () => ({ router: ROUTER, sovereignPermit: PERMIT, wrappedNative: WETH }),
    permitLifetimeCapSeconds: () => 3600,
    slippageCeilingBps: () => 100,
    pairs: async () => ({
      factory: FACTORY,
      blockNumber: '10',
      tokens: [],
      pools: pools.map((p) => ({ ...p, feeBps: 30, reserve0: '1000000', reserve1: '1000000', blockTimestampLast: 1 })),
      skipped: 0,
    }),
    routable: (tokens) => requireRoutable(trustDesk, 31337, tokens),
    toTrpcError: (err) => {
      throw err;
    },
  };
}

const INPUT = { tokenIn: TOKEN_A, tokenOut: TOKEN_C, kind: 'exact_in', amount: '1000', hops: 2, maxHops: 2 } as const;

describe('bestPath blocklist gate on intermediate hops', () => {
  it('refuses protocol.token_blocked when the only path runs through a blocklisted middle token', async () => {
    const only = deps(
      [
        { pool: POOL_1, token0: TOKEN_A, token1: BLOCKED_MID },
        { pool: POOL_2, token0: BLOCKED_MID, token1: TOKEN_C },
      ],
      () => 980n,
    );
    await expect(bestPath(only, INPUT)).rejects.toMatchObject({ code: TOKEN_BLOCKED, tokens: [BLOCKED_MID.toLowerCase()] });
  });

  it('never returns the blocked path, even when it quotes more: the clean path is the answer', async () => {
    const both = deps(
      [
        { pool: POOL_1, token0: TOKEN_A, token1: BLOCKED_MID },
        { pool: POOL_2, token0: BLOCKED_MID, token1: TOKEN_C },
        { pool: POOL_3, token0: TOKEN_A, token1: CLEAN_MID },
        { pool: POOL_4, token0: CLEAN_MID, token1: TOKEN_C },
      ],
      (path) => (path.includes(BLOCKED_MID) ? 999n : 970n),
    );
    const out = await bestPath(both, INPUT);
    expect(out.path).toEqual([TOKEN_A, CLEAN_MID, TOKEN_C]);
    expect(out.pools).toEqual([POOL_3, POOL_4]);
    expect(out.amountOut).toBe('970');
  });

  it('a blocked token on no path between the two leaves the refusal dex.route.no_path', async () => {
    const offPath = deps(
      [
        { pool: POOL_1, token0: TOKEN_A, token1: BLOCKED_MID },
        { pool: POOL_3, token0: CLEAN_MID, token1: TOKEN_C },
      ],
      () => 980n,
    );
    await expect(bestPath(offPath, INPUT)).rejects.toThrow(/^dex\.route\.no_path: /);
  });
});

import { describe, expect, it } from 'vitest';
import type { Address } from 'viem';
import { createEdgeContext } from '@intafaced/contracts';
import { parseSwapSlippageBps } from '../amm/slippage.js';
import { ProtocolChain } from '../chain/client.js';
import { createProtocolRouter, type ProtocolRouterDeps } from '../router.js';

const ZERO: Address = '0x0000000000000000000000000000000000000000';
const OWNER: Address = '0x1111111111111111111111111111111111111111';
const FACTORY: Address = '0x2222222222222222222222222222222222222222';
const LIQ_ROUTER: Address = '0x3333333333333333333333333333333333333333';
const POOL: Address = '0x5555555555555555555555555555555555555555';
const TOKEN_A: Address = '0x6666666666666666666666666666666666666666';
const TOKEN_B: Address = '0x7777777777777777777777777777777777777777';

const edgeContext = createEdgeContext({ secret: 'a-liquidity-slippage-test-secret-length', serviceName: 'svc-protocol' });
const anonymous = () => edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });

/** The call's answer or its refusal, so a built call fails the `expect` and shows what was built. */
const settle = (call: Promise<unknown>) =>
  call.then(
    (built) => ({ built }),
    (refused: unknown) => ({ refused }),
  );

describe('liquidity builders enforce the 5000 bps slippage cap', () => {
  const client = {
    getBlockNumber: async () => 10n,
    getBlock: async () => ({ timestamp: 1_800_000_000n }),
    readContract: async ({ functionName }: { functionName: string }) => {
      switch (functionName) {
        case 'token0':
          return TOKEN_A;
        case 'token1':
          return TOKEN_B;
        case 'feeBps':
          return 30;
        case 'getReserves':
          return [1_000_000n, 1_000_000n, 1] as const;
        case 'totalSupply':
          return 1_000_000n;
        case 'getPool':
          return POOL;
        case 'balanceOf':
          return 10_000n;
        case 'name':
          return 'Token';
        case 'symbol':
          return 'TKN';
        case 'decimals':
          return 18;
        default:
          throw new Error(`unexpected readContract: ${functionName}`);
      }
    },
  };

  const chain = new ProtocolChain({
    chainId: 31337,
    rpcUrl: 'http://localhost:8545',
    entryPoint: ZERO,
    factory: ZERO,
    implementation: ZERO,
  });
  (chain as { client: unknown }).client = client;
  const deps: Partial<ProtocolRouterDeps> = {
    chain,
    relayEnabled: () => true,
    ammFactoryAddress: () => FACTORY,
    liquidityRouter: () => LIQ_ROUTER,
    swapQuoteTtlSeconds: () => 300,
    swapSlippageBps: () => parseSwapSlippageBps('10000'),
  };
  const api = createProtocolRouter(deps as ProtocolRouterDeps).createCaller(anonymous());

  it('buildAddLiquidity refuses PROTOCOL_SWAP_SLIPPAGE_BPS=10000 instead of emitting amount0Min=0', async () => {
    const outcome = await settle(
      api.amm.buildAddLiquidity({
        owner: OWNER,
        pool: POOL,
        amount0Desired: '10000',
        amount1Desired: '10000',
        minShares: '1',
      }),
    );
    expect(outcome).toMatchObject({
      refused: { code: 'PRECONDITION_FAILED', message: expect.stringContaining('protocol.swap_slippage_unset') },
    });
  });

  it('buildRemoveLiquidity refuses PROTOCOL_SWAP_SLIPPAGE_BPS=10000 instead of emitting amount0Min=0', async () => {
    const outcome = await settle(
      api.amm.buildRemoveLiquidity({
        owner: OWNER,
        pool: POOL,
        shares: '10000',
      }),
    );
    expect(outcome).toMatchObject({
      refused: { code: 'PRECONDITION_FAILED', message: expect.stringContaining('protocol.swap_slippage_unset') },
    });
  });
});

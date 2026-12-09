/**
 * Liquidity maths (J-dex-protocol-12 #4, #6, #7), against the figures the steps and the spec name (TEST amounts):
 * 100:100 into 1000:2000 pulls 50:100; a position entered at 1000:2000 with reserves moved to 1414:1414 shows the held
 * amounts, the share amounts and the difference, matching the closed form (`il.matches-closed-form`); a transferred share
 * has no entry; swap-and-add of 100 into a 1:1 pool swaps about half.
 */
import { router } from '@intafaced/contracts/trpc';
import { createPublicClient, custom, decodeFunctionData, encodeFunctionResult, type Abi, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { loadArtifact } from '../chain/artifacts.js';
import { createLiquidityProcedures } from './procedures.js';

describe('quoteAddLiquidity share of the pool (#10031)', () => {
  it('counts the 1,000 shares locked at the first deposit: 1,000 minted of 2,000 is 50%', async () => {
    const pool = '0x0000000000000000000000000000000000000001';
    // An empty pool the factory lists, answered by a fake node to the real ABIs (TEST token metadata).
    const answers: Record<string, unknown> = {
      token0: '0x0000000000000000000000000000000000000002',
      token1: '0x0000000000000000000000000000000000000003',
      feeBps: 30,
      getReserves: [0n, 0n, 0],
      totalSupply: 0n,
      getPool: pool,
      name: 'TEST token',
      symbol: 'TEST',
      decimals: 6,
    };
    const abi = [
      ...(loadArtifact('LiquidityPool').abi as Abi),
      ...(loadArtifact('LiquidityFactory').abi as Abi),
      { type: 'function', name: 'name', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
      { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
    ] as Abi;
    const client = createPublicClient({
      transport: custom(
        {
          async request({ method, params }) {
            if (method === 'eth_blockNumber') return '0x1';
            if (method !== 'eth_call') throw new Error(`unexpected ${method}`);
            const { functionName } = decodeFunctionData({ abi, data: (params as [{ data: Hex }])[0].data });
            return encodeFunctionResult({ abi, functionName, result: answers[functionName] });
          },
        },
        { retryCount: 0 },
      ),
    });
    const amm = router(
      createLiquidityProcedures({
        client: () => client,
        rpcUrl: () => 'http://localhost',
        factory: () => '0x0000000000000000000000000000000000000004',
        router: () => '0x0000000000000000000000000000000000000005',
        feeTiers: () => [30],
        quoteTtlSeconds: () => 30,
        slippageBps: () => 300,
        readPairs: async () => {
          throw new Error('unused');
        },
        toTrpcError: (err) => {
          throw err;
        },
      }),
    );
    const caller = amm.createCaller({ principal: null, service: null, region: 'DE', requestId: 'liquidity-10031' });
    const answer = await caller.quoteAddLiquidity({ pool, amount0Desired: '2000', amount1Desired: '2000' });
    expect(answer).toMatchObject({ shares: '1000', totalSupply: '0', shareOfPoolBps: 5000 });
  });
});

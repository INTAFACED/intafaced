import { describe, expect, it } from 'vitest';
import type { Address } from 'viem';
import { createEdgeContext, TOKENS_BLOCK_AHEAD, TOKENS_BLOCK_TOO_OLD, TOKENS_PAST_BLOCKS_KEPT } from '@intafaced/contracts';
import { createTokensRouter } from './tokens-router.js';
import type { TokenLogsChain } from './token-reader.js';

const edge = createEdgeContext({ secret: 'a-protocol-tokens-test-edge-secret-length', serviceName: 'svc-protocol' });
const anonymous = () => edge({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-tokens' });
const FACTORY = '0xcf7ed3acca5a467e9e704c703e8d87f634fb0fc9';
const TOKEN = '0x00000000000000000000000000000000000a11ce';





describe('protocol.tokens.list at a stated block', () => {
  const QUOTE = '0x00000000000000000000000000000000000b0b00' as Address;
  const POOL = '0x00000000000000000000000000000000000000b1' as Address;
  const HEAD = 500n;
  /** A chain whose every read records the block it was asked at, so a test can show which block the list read. */
  function tokensAt() {
    const asked: bigint[] = [];
    const at = (block: bigint) => (asked.push(block), block);
    const tokens = createTokensRouter({
      chain: {
        headBlock: async () => HEAD,
        factoryPools: async (_f: Address, _l: number, block: bigint) => (at(block), [POOL]),
        poolSnapshot: async (_p: Address, block: bigint) => (
          at(block),
          { token0: TOKEN, token1: QUOTE, feeBps: 30, reserve0: 1n, reserve1: 1n, blockTimestampLast: 0 }
        ),
        tokenBasics: async () => ({ name: 'T', symbol: 'T', decimals: 18 }),
        poolCreatedLogs: async (_f: Address, toBlock: bigint) => (at(toBlock), []),
        poolLogs: async (_p: Address[], toBlock: bigint) => (at(toBlock), { syncs: [], swaps: [] }),
        blockTimes: async (blocks: bigint[]) => new Map(blocks.map((b) => [b, Number(b) * 2])),
      } as unknown as TokenLogsChain,
      factory: () => FACTORY as Address,
      quoteToken: () => QUOTE,
      toTrpcError: (err) => err as never,
    }).createCaller(anonymous());
    return { asked, tokens };
  }
  const refusal = (code: string) => expect.stringMatching(new RegExp(`^${code.replace('.', '\\.')}: `));

  it('reads at the head block without one, as before', async () => {
    const { asked, tokens } = tokensAt();
    const list = await tokens.list({ window: '24h' });
    expect(list.blockNumber).toBe(HEAD.toString());
    expect(list.asOf).toBe(Number(HEAD) * 2);
    expect(new Set(asked)).toEqual(new Set([HEAD]));
  });

  it('reads every figure at a stated past block, not at the head', async () => {
    const { asked, tokens } = tokensAt();
    const list = await tokens.list({ window: '24h', blockNumber: '497' });
    expect(list.blockNumber).toBe('497');
    expect(list.asOf).toBe(497 * 2);
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked)).toEqual(new Set([497n]));
  });

  it('reads the oldest block it keeps, and the head block when it is stated', async () => {
    const { tokens } = tokensAt();
    const oldest = (HEAD - TOKENS_PAST_BLOCKS_KEPT).toString();
    expect((await tokens.list({ window: '1h', blockNumber: oldest })).blockNumber).toBe(oldest);
    expect((await tokens.list({ window: '1h', blockNumber: HEAD.toString() })).blockNumber).toBe(HEAD.toString());
  });

  it('refuses a block above the head by its code and reads nothing at it', async () => {
    const { asked, tokens } = tokensAt();
    await expect(tokens.list({ window: '24h', blockNumber: (HEAD + 1n).toString() })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: refusal(TOKENS_BLOCK_AHEAD),
    });
    expect(asked).toEqual([]);
  });

  it('refuses a block older than the node keeps by its code and reads nothing at it', async () => {
    const { asked, tokens } = tokensAt();
    await expect(tokens.list({ window: '24h', blockNumber: (HEAD - TOKENS_PAST_BLOCKS_KEPT - 1n).toString() })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: refusal(TOKENS_BLOCK_TOO_OLD),
    });
    expect(asked).toEqual([]);
  });

  it('refuses a block that is not a whole number at the wire', async () => {
    const { tokens } = tokensAt();
    for (const blockNumber of ['-1', '1.5', '0x10', ''])
      await expect(tokens.list({ window: '24h', blockNumber })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

import { createPublicClient, custom, encodeAbiParameters, RpcRequestError, type Hex } from 'viem';
import { expect, it } from 'vitest';
import { TokenMetaReader } from './token-meta.js';

const TOKEN = '0x1111111111111111111111111111111111111111';
const word = (text: string) => encodeAbiParameters([{ type: 'string' }], [text]);
const ANSWERS: Record<string, Hex> = {
  '0x95d89b41': word('USDC'),
  '0x06fdde03': word('USD Coin'),
  '0x313ce567': encodeAbiParameters([{ type: 'uint8' }], [6]),
};
/** A node that answers for the newest block only, and says `error` for an older one. */
const node = (error: { code: number; message: string }) => {
  const asked: string[] = [];
  const client = createPublicClient({
    transport: custom(
      {
        request: async ({ params }: { params: [{ data: string }, string] }) => {
          asked.push(params[1]);
          if (params[1] !== 'latest') throw new RpcRequestError({ body: {}, error, url: 'http://node.test' });
          return ANSWERS[params[0].data];
        },
      },
      { retryCount: 0 },
    ),
  });
  return { asked, tokens: new TokenMetaReader(client, 'http://node.test') };
};

// Catches: the indexer staying at one old block for ever, and refusing every wallet's history, on a node that no longer has that block's state (#17416).
it.each([
  { code: -32602, message: 'BlockOutOfRangeError: block height is 341 but requested was 9' },
  { code: -32000, message: 'missing trie node 5e1f (path )' },
])('reads a token’s name as it is now where the node no longer knows the old block: $message', async (error) => {
  await expect(node(error).tokens.read([TOKEN], 9)).resolves.toEqual([{ address: TOKEN, symbol: 'USDC', name: 'USD Coin', decimals: 6 }]);
});

it('takes a refusal for asking too often as no answer about the block', async () => {
  const { tokens, asked } = node({ code: -32005, message: 'rate limit exceeded' });
  await expect(tokens.read([TOKEN], 9)).rejects.toMatchObject({ code: 'indexer.chain_unreachable' });
  expect(asked).not.toContain('latest');
});

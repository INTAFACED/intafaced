import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodeAbiParameters, toHex, type Hex } from 'viem';
import { Chain, gapIn } from './chain.js';
import { TOKENS } from './network.js';

/** What we make of a feed that answers in ways the local one cannot. */
describe('a Chainlink price', () => {
  let server: Server;
  let chain: Chain;
  let round: { answer: bigint; at: bigint };
  let decimals: number;
  beforeAll(async () => {
    server = createServer((req, res) => {
      void (async () => {
        let text = '';
        for await (const chunk of req) text += String(chunk);
        const { id, params } = JSON.parse(text) as { id: number; params: [{ data: Hex }] };
        const five = [1n, round.answer, round.at, round.at, 1n] as const;
        const types = [{ type: 'uint80' }, { type: 'int256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint80' }] as const;
        // 0x313ce567 is decimals().
        const result = params[0].data === '0x313ce567' ? toHex(decimals, { size: 32 }) : encodeAbiParameters(types, five);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    chain = new Chain(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`, 100);
  });
  afterAll(() => server.close());

  const NOW = 1_800_000_000n;
  const [token] = TOKENS;
  it.each<[string, bigint, bigint, number, bigint | null]>([
    ['is taken when it is fresh', 100n, NOW - 10n, 8, 100n],
    ['of that very second is taken', 100n, NOW, 8, 100n],
    ['from the next second is none, as for the contract', 100n, NOW + 1n, 8, null],
    ['as large as the contract takes', 2n ** 64n - 1n, NOW - 10n, 8, 2n ** 64n - 1n],
    ['larger than that is none', 2n ** 64n, NOW - 10n, 8, null],
    ['as old as it may be is taken', 100n, NOW - BigInt(token!.maxPriceAge), 8, 100n],
    ['from the end of time is none', 100n, 2n ** 256n - 1n, 8, null],
    ['of a feed that counts in other units by now is none', 100n, NOW - 10n, 18, null],
    ['of zero is none', 0n, NOW - 10n, 8, null],
    ['that is too old is none', 100n, NOW - BigInt(token!.maxPriceAge) - 1n, 8, null],
  ])('%s', async (_what, answer, at, units, expected) => {
    round = { answer, at };
    decimals = units;
    expect(await chain.price(token!, NOW)).toBe(expected);
  });
});

describe('a gap between the prices of a feed', () => {
  it.each<[string, bigint[], { from: bigint; to: bigint } | null]>([
    ['is from the end of the one to the next', [99_000n, 98_000n, 90_000n, 89_000n], { from: 97_200n, to: 98_000n }],
    ['is none when each came in time', [99_000n, 98_000n, 91_000n], null],
    ['is the last one of several', [99_000n, 90_000n, 80_000n], { from: 97_200n, to: 99_000n }],
    ['is found behind prices that came in time', [100_000n, 95_000n, 90_000n, 60_000n], { from: 67_200n, to: 90_000n }],
    ['isn’t looked for beyond a round that nobody knows', [99_000n, 98_000n, 0n, 1_000n], null],
    ['isn’t looked for beyond the first', [99_000n], null],
  ])('%s', (_what, times, is) => {
    expect(gapIn(times, 7_200n, 100_000n)).toEqual(is);
  });
  it('is said for a day', () => {
    expect(gapIn([90_000n, 80_000n], 7_200n, 176_400n)).not.toBeNull();
    expect(gapIn([90_000n, 80_000n], 7_200n, 176_401n)).toBeNull();
  });
});

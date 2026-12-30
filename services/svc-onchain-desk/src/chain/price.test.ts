import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodeAbiParameters, toHex, type Hex } from 'viem';
import { Chain, gapsIn, type Price } from './chain.js';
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

const DAY = 86_400n;
/** Rounds at these times, the newest first. One with a zero behind it says no price. */
const rounds = (...times: readonly (bigint | readonly [bigint, 0n])[]): Price[] =>
  times.map((t) => (typeof t === 'bigint' ? { answer: 100n, at: t } : { answer: t[1], at: t[0] }));
describe('the gaps between the prices of a feed', () => {
  // Catches: a stop that sold nothing for hours, and a page that names only the last of those times, or none because the feed said a price that nobody can use.
  it.each<[string, Price[], [bigint, bigint][]]>([
    ['are from the end of the one to the next', rounds(99_000n, 98_000n, 90_000n, 89_000n), [[97_200n, 98_000n]]],
    ['are none when each came in time', rounds(99_000n, 98_000n, 91_000n), []],
    ['are none when one came in the last second', rounds(99_000n, 91_800n), []],
    [
      'are all of them, the oldest first',
      rounds(99_000n, 90_000n, 80_000n),
      [
        [87_200n, 90_000n],
        [97_200n, 99_000n],
      ],
    ],
    ['begin at once with a price that nobody can use', rounds(99_000n, [97_000n, 0n], 96_000n), [[97_000n, 99_000n]]],
    ['go on through several of those', rounds(99_000n, [98_500n, 0n], [97_000n, 0n], 96_000n), [[97_000n, 99_000n]]],
    ['are one when the price was too old before it was none', rounds(99_000n, [98_000n, 0n], 90_000n), [[97_200n, 99_000n]]],
    ['aren’t looked for beyond the first', rounds(99_000n), []],
  ])('%s', (_what, of, are) => {
    expect(gapsIn(of, 7_200n, 100_000n)).toEqual(are.map(([from, to]) => ({ from, to })));
  });
  it('are said for a day', () => {
    expect(gapsIn(rounds(90_000n, 80_000n), 7_200n, 176_400n)).toHaveLength(1);
    expect(gapsIn(rounds(90_000n, 80_000n), 7_200n, 176_401n)).toEqual([]);
  });

  const NOW = 1_800_000_000n;
  const PHASE = 1n << 64n;
  const OLDER = `0x${'0d'.repeat(20)}` as const;
  const five = [{ type: 'uint80' }, { type: 'int256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint80' }] as const;
  const token = TOKENS.find((t) => t.maxPriceAge === 7_200);
  /** Asks a feed with these rounds, by their numbers. `asked`: how many of them it was asked for. */
  async function asked(of: ReadonlyMap<bigint, bigint>, before: bigint | null, times = 1) {
    let count = 0;
    const answer = (to: string, data: Hex): Hex | null => {
      const round = (id: bigint) => {
        const at = of.get(id);
        return at === undefined ? null : encodeAbiParameters(five, [id, 100n, at, at, id]);
      };
      // latestRoundData(), getRoundData(uint80), phaseAggregators(uint16), latestRound()
      if (data === '0xfeaf968c') return round([...of.keys()].reduce((a, b) => (a > b ? a : b)));
      if (data.startsWith('0x9a6fc8f5')) return ((count += 1), round(BigInt(`0x${data.slice(10)}`)));
      if (data.startsWith('0xc1597304') && before !== null) return encodeAbiParameters([{ type: 'address' }], [OLDER]);
      if (data === '0x668a0f02' && to === OLDER && before !== null) return toHex(before, { size: 32 });
      return null;
    };
    const server = createServer((req, res) => {
      void (async () => {
        let text = '';
        for await (const chunk of req) text += String(chunk);
        type Asks = { id: number; params: [{ to: string; data: Hex }] };
        const body = JSON.parse(text) as Asks | Asks[];
        const said = [body].flat().map(({ id, params: [{ to, data }] }) => {
          const result = answer(to.toLowerCase(), data);
          return { jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: 3, message: 'execution reverted' } }) };
        });
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(Array.isArray(body) ? said : said[0]));
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const chain = new Chain(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`, 100);
    let gaps;
    for (let n = 0; n < times; n += 1) gaps = await chain.gaps(token!, NOW);
    server.close();
    return { gaps, count };
  }
  /** Every ten minutes one, with two hours and more missing after `hole` of them. */
  const every = (many: number, hole: number, phase = 1n) =>
    new Map(
      Array.from({ length: many }, (_, i) => [phase * PHASE + BigInt(many - i), NOW - BigInt(i) * 600n - (i >= hole ? 10_000n : 0n)]),
    );

  // Catches: two hours without a price that a page no longer names after the market has moved for a few hours.
  it('are found behind a day of prices, and what can’t change any more is asked for once', async () => {
    const all = every(200, 100);
    const { gaps, count } = await asked(all, null);
    expect(gaps).toEqual([{ from: NOW - 100n * 600n - 10_000n + 7_200n, to: NOW - 99n * 600n }]);
    // It stops once it has seen a day, and doesn't read the rest of the feed.
    expect(count).toBeLessThan(150);
    expect((await asked(all, null, 2)).count).toBeLessThan(count + 30);
  });
  // Catches: hours without a price that nobody is told of, because the feed asks another contract since, and that one began its numbers anew.
  it('are found where the feed changed its contract in between', async () => {
    const older = every(30, 0);
    const both = new Map([...older, [2n * PHASE + 1n, NOW - 600n] as const, [2n * PHASE + 2n, NOW] as const]);
    // The one before went on by itself: its last ones are newer than the first of the new one, and the feed never said them.
    const { gaps } = await asked(both, 30n);
    expect(gaps).toEqual([{ from: NOW - 10_000n + 7_200n, to: NOW - 600n }]);
    const past = new Map([...both, [PHASE + 31n, NOW - 300n] as const]);
    expect((await asked(past, 31n)).gaps).toEqual(gaps);
    // Where nobody can name the one before, nothing is claimed.
    expect((await asked(both, null)).gaps).toEqual([]);
    expect(NOW - (both.get(PHASE + 1n) ?? 0n)).toBeLessThan(DAY);
  });
});

/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { describe, expect, it } from 'vitest';
import { marketsReader } from '../../src/app.js';
import { VenueError } from '../../src/errors.js';
import type { Reader } from '../../src/venue/client.js';
import { answer, PLAIN } from '../support/answers.js';

/** The list of markets decides what every trade was. A server in a bad moment gives an empty one, one that is behind an old one. */
const whole = (type: string): any => structuredClone(answer({ type }, undefined, PLAIN, []));
/** A venue whose first answers are bad, one for each of these. */
function venue(...bad: { type: string; spoil: (list: any) => any }[]): Reader & { asked: number } {
  const left = [...bad];
  const reader = {
    asked: 0,
    info: async ({ type }: { type: string }) => {
      reader.asked++;
      const at = left.findIndex((b) => b.type === type);
      return at < 0 ? whole(type) : left.splice(at, 1)[0]!.spoil(whole(type));
    },
    explorer: async () => null,
  };
  return reader;
}

describe('a list of markets that is not whole is never kept', () => {
  it.each<[string, string, (list: any) => any]>([
    ['no perp venues', 'perpDexs', () => []],
    ['one perp venue too few', 'perpDexs', (list) => list.slice(0, -1)],
    ['no markets', 'allPerpMetas', () => []],
    ['the markets of one perp venue too few', 'allPerpMetas', (list) => list.slice(0, -1)],
    ["the venue's own perps are empty", 'allPerpMetas', ([first, ...rest]) => [{ ...first, universe: [] }, ...rest]],
    ['no pairs of coins', 'spotMeta', (list) => ({ ...list, universe: [] })],
    ['another perp venue has no markets', 'allPerpMetas', ([first, , ...rest]) => [first, { universe: [], collateralToken: 0 }, ...rest]],
    ['no coins', 'spotMeta', (list) => ({ ...list, tokens: [] })],
    ['a coin of a pair is missing', 'spotMeta', (list) => ({ ...list, tokens: list.tokens.filter((t: any) => t.name !== 'HYPE') })],
    ['the coin a perp venue is paid in is missing', 'spotMeta', (l) => ({ ...l, tokens: l.tokens.filter((t: any) => t.index !== 999) })],
  ])('%s', async (_, type, spoil) => {
    const markets = marketsReader();
    const reader = venue({ type, spoil });
    await expect(markets(reader)).rejects.toThrow(VenueError);
    // The next one who asks does not get what is left of it.
    const list = await markets(reader);
    expect([list.has('BTC'), list.has('@107'), list.has('unp:GOLD'), list.dexs]).toEqual([true, true, true, ['xyz', 'unp']]);
    // And a whole one is kept.
    const { asked } = reader;
    expect(await markets(reader)).toBe(list);
    expect(reader.asked).toBe(asked);
  });

  it('a list that lacks a market somebody has traded is read again, once for all who ask', async () => {
    const markets = marketsReader();
    const older = (list: any): any => [{ ...list[0], universe: list[0].universe.slice(0, 1) }, ...list.slice(1)];
    const reader = venue({ type: 'allPerpMetas', spoil: older });
    const old = await markets(reader);
    expect([old.has('BTC'), old.has('ETH')]).toEqual([true, false]);
    const [one, two] = await Promise.all([markets(reader, old), markets(reader, old)]);
    expect(one.has('ETH')).toBe(true);
    expect(two).toBe(one);
    expect(reader.asked).toBe(6);
    // Who has the new one already and still misses something gets another.
    expect(await markets(reader, one)).not.toBe(one);
  });

  it('a shorter list from a server that is behind never takes the place of the longer one', async () => {
    const markets = marketsReader();
    const reader = venue();
    const long = await markets(reader);
    const older = (list: any): any => [{ ...list[0], universe: list[0].universe.slice(0, 1) }, ...list.slice(1)];
    expect(await markets(venue({ type: 'allPerpMetas', spoil: older }), long)).toBe(long);
    expect((await markets(reader)).has('ETH')).toBe(true);
  });
});

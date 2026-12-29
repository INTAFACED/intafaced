import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { way, ways } from './cover-telegram';
import { prepare, small } from './patterns';
import { say } from './reader';

// Catches: a sentence that is read otherwise because the quick look in small letters missed it.
it('the quick look in small letters misses nothing', () => {
  const one = [way('^(?<x>\\p{L}+)\\s\\S+ [A-Z]{3}$', (g) => g['x']!)];
  expect(small(one[0]![0])?.source).toBe('^(?<x>\\p{L}+)\\s\\S+ [a-z]{3}$');
  expect(ways(one, 'Kauf Ähm XYZ')).toBe('Kauf');
  expect(ways(one, 'Kauf Ähm 1')).toBe('Kauf Ähm 1');
  while (!prepare(50));
  expect(ways(one, 'Kauf Ähm XYZ')).toBe('Kauf');
});

// Catches: the page that stood still for minutes under a stammer, or under ten orders said in one breath.
it('a stammer or a long list doesn’t hold the page', () => {
  const nobody = {
      pos: [],
      coins: [],
      orders: [],
      watch: [],
      setting: () => null,
      lastRisk: null,
      money: null,
      trades: [],
      now: 0,
      dayOffsetMin: 0,
    },
    read = (text: string): number => {
      const since = performance.now();
      say(nobody as never, { market: () => null, mark: () => null, best: () => null } as never, [], text, null, { talk: true, owns: true });
      return performance.now() - since;
    };
  read('buy bitcoin for 100');
  const short = Math.max(50, read(`${'buy bitcoin for 100 and '.repeat(3)}buy bi`));
  expect(read(`${'buy bitcoin for 100 and '.repeat(12)}buy bi`)).toBeLessThan(short * 40);
  expect(read('the '.repeat(60))).toBeLessThan(short * 40);
});

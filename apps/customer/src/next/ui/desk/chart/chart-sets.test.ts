import { expect, it } from 'vitest';
import { alike, called, onto, saved, setsOf, without, words } from './chart-sets';
import type { Used } from './studies';

const rsi: Used = { key: 'a', id: 'rsi', p: [21], ink: 'sky' },
  ema: Used = { key: 'b', id: 'ema', p: [50], hidden: true };

// Catches: a set that comes back without the numbers somebody chose, or two charts that change each other because they share one indicator.
it('puts the same indicators on another chart, each one its own there', () => {
  const kept = JSON.parse(JSON.stringify(saved([], ' Break  out ', [rsi, ema]))) as unknown,
    [set] = setsOf(kept);
  expect(set).toMatchObject({ name: 'Break out', studies: [rsi, ema] });
  expect(words(set!)).toBe('RSI 21 · EMA 50');
  const [one, two] = [onto(set!), onto(set!)];
  expect(alike(one, [rsi, ema])).toBe(true);
  expect(new Set([...one, ...two].map((study) => study.key)).size).toBe(4);
  expect(alike([{ ...rsi, p: [14] }, ema], one)).toBe(false);
});

// Catches: a save or a removal that throws away a set which only a newer version can read, or shows it with an indicator missing.
it('changes only the set it is asked for', () => {
  const newer = { id: 'newer', name: 'Newer', studies: [rsi, { key: 'c', id: 'not here yet', p: [1] }] };
  let raw: readonly unknown[] = saved([newer], 'breakout', [rsi]);
  expect(setsOf(raw).map((one) => one.name)).toEqual(['breakout']);
  const { id } = called(setsOf(raw), 'BREAKOUT')!;
  raw = saved(raw, 'Breakout', [rsi, ema]);
  expect(setsOf(raw)).toMatchObject([{ id, name: 'Breakout', studies: [rsi, ema] }]);
  expect(without(raw, id)).toEqual([newer]);
  expect(setsOf('broken')).toEqual([]);
});

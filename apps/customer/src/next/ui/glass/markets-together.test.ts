import { expect, it } from 'vitest';
import type { PathPoint } from '../../plug/markets.ts';
import { layBeside } from './markets-beside.tsx';
import { follows, type Together } from './markets-together.ts';

const at = (some: Partial<Together>): Together => ({
  due: false,
  free: true,
  on: 'BTC',
  was: 'BTC',
  inside: false,
  first: 'SILVER',
  ...some,
});

// Catches: Metals chosen, Bitcoin still at the right, and Long there opened an order for Bitcoin (seen on the beta).
it('opens the first market of a group that was chosen', () => {
  expect(follows(at({ due: true }))).toEqual({ open: 'SILVER' });
  expect(follows(at({ due: true, on: 'GOLD', inside: true }))).toBeNull();
  expect(follows(at({ due: true, first: null }))).toBeNull();
});
it('leaves an order that is being filled in until they leave it', () => {
  expect(follows(at({ due: true, free: false }))).toBe('wait');
  expect(follows(at({ due: true, free: true }))).toEqual({ open: 'SILVER' });
});
it('shows all of them again once something outside the group is opened', () => {
  expect(follows(at({ on: 'BTC', was: 'SILVER' }))).toBe('all');
  // also when the group still waits for an order to be left: what they opened last leads
  expect(follows(at({ due: true, on: 'ETH', was: 'BTC' }))).toBe('all');
  // its star was taken off while "Yours" is shown: nothing jumps
  expect(follows(at({ on: 'SILVER', was: 'SILVER' }))).toBeNull();
});

const path = (...v: number[]): PathPoint[] => v.map((x, i) => ({ t: i / (v.length - 1), v: x }));
it('gives every line its name, the highest first and none on top of another', () => {
  const laid = layBeside(
    [
      { id: 'GOLD', path: path(0, 0.004, 0.0006) },
      { id: 'SILVER', path: path(0, 0.012, 0.0009) },
      { id: 'PLATINUM', path: path(0, -0.002, 0.0149) },
    ],
    600,
    240,
    0,
  );
  expect(laid.lines.map((l) => l.id)).toEqual(['PLATINUM', 'SILVER', 'GOLD']);
  for (let i = 1; i < laid.lines.length; i++) expect(laid.lines[i]!.say - laid.lines[i - 1]!.say).toBeGreaterThanOrEqual(16);
  expect(laid.lines.at(-1)!.say).toBeLessThanOrEqual(laid.base);
  // the way nobody knows is drawn apart from the rest
  const gap = layBeside(
    [
      {
        id: 'GOLD',
        path: [
          { t: 0, v: 0 },
          { t: 0.5, v: 0.01, gap: true },
          { t: 1, v: 0.02 },
        ],
      },
    ],
    600,
    240,
    0,
  ).lines[0]!;
  expect([gap.d.match(/M/g)?.length, gap.gap.match(/M/g)?.length]).toEqual([2, 1]);
});

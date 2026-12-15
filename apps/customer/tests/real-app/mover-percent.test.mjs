import { describe, expect, it } from 'vitest';
import { besideArrow, num } from '../../src/data/figures';
import { moverPercent } from './mover-percent.mjs';

const decimal = (units) => `${units < 0n ? '-' : ''}0.${(units < 0n ? -units : units).toString().padStart(18, '0')}`;

describe('moverPercent', () => {
  // Catches: J-portfolio-01 expecting 0.00% where the page says <0.01%; it only shows on a day a coin barely moves, and both are strings, so types pass it.
  it('writes a move as the page does, on both sides of every rounding edge', () => {
    const edge = 5n * 10n ** 13n; // 0.005%: the smallest move that rounds up to 0.01%
    const moves = [0n, 1n, edge - 1n, edge, 3n * edge - 1n, 3n * edge, 39_500_000_000_000_000n].flatMap((m) => [m, -m]);
    expect(moves.map(moverPercent)).toEqual(moves.map((m) => besideArrow(num.percent(decimal(m)))));
    expect([0n, 1n, 1n - edge, edge].map(moverPercent)).toEqual(['0.00%', '<0.01%', '<0.01%', '0.01%']);
  });
});

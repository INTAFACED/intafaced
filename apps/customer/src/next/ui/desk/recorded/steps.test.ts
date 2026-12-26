import { expect, test } from 'vitest';
import type { Position } from '../../../plug.ts';
import { firstStop, roundUp, rungs } from './steps.ts';

/** The recorded position itself: 24 December 2026, 18:15 UTC. */
const LONG = { market: 'BTC-PERP', side: 'long', size: '2.5', mark: '49199', liquidation: '48810.2', profit: '-452.5' } as Position;
const SHORT = { market: 'ETH-PERP', side: 'short', size: '25', mark: '1555.4', liquidation: '1742.96', profit: '-10' } as Position;

// Catches: the first stop at 50000 for a long at 49199. A step rounder than the whole room jumped over the price of now (the beta, 26 Dec 2026).
test('the first stop is a round price between now and the end of the position', () => {
  expect(firstStop(LONG, '1')).toBe('49000');
  const stop = Number(firstStop(SHORT, '0.1'));
  expect(stop).toBeGreaterThan(1555.4);
  expect(stop).toBeLessThan(1742.96);
});

// Catches: a sum beside a price that isn't what the position is worth there, or a price behind the one that ends it.
test('each price says what the open position is worth there, to the cent, and nothing stands behind its end', () => {
  const { above, below, step } = rungs(LONG, 24, '1');
  for (const x of [...above, ...below]) if (!x.ends) expect(Number(x.price) % Number(step)).toBe(0);
  const at = (price: string) => [...above, ...below].find((x) => x.price === price)?.profit;
  // 2.5 × (49000 − 49380), and 2.5 × (49400 − 49380)
  expect(Number(at('49000'))).toBe(-950);
  expect(Number(at('49400'))).toBe(50);
  expect(below.at(-1)).toMatchObject({ price: '48810.2', ends: true });
  expect(Number(below.at(-1)!.profit)).toBe(-1424.5);
  expect(above.some((x) => x.ends)).toBe(false);
});

test('a step is round and never finer than the market’s own', () => {
  expect(roundUp('38.9', '1')).toBe('50');
  expect(Number(roundUp('0.3', '1'))).toBe(1);
});

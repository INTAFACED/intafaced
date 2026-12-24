import { expect, it } from 'vitest';
import { stopOf } from '../../base/exits';
import type { Draft } from '../../plug';
import { exchange } from './exchange.testkit';

const long = (stop: string, over: Partial<Extract<Draft, { do: 'open' }>> = {}): Draft => ({
  do: 'open',
  market: 'BTC-PERP',
  side: 'long',
  size: { in: 'risk', amount: '50' },
  kind: 'market',
  stop,
  target: 'none',
  ...over,
});

// Catches: "risk 50" told as a loss of 50 at a price where it is far less, because the size is counted with the worst price the order may fill at.
it('says what the stop loses at most, and what it loses at the price that is shown', async () => {
  const tab = exchange().tab();
  const made = await tab.review(long('49500'));
  if ('refused' in made) throw new Error(made.words);
  const { size, price, worst, ifStop, filled } = made.preview;
  // Both of its fees are 5.5 in 10,000: 4.5 for the exchange and 1 for us.
  const loses = (at: number) => (at - 49_500) * Number(size) + (at + 49_500) * Number(size) * 0.00055;
  expect(Number(worst)).toBeGreaterThan(Number(price));
  expect(-Number(ifStop)).toBeCloseTo(loses(Number(worst)), 4);
  expect(-Number(filled?.ifStop)).toBeCloseTo(loses(Number(price)), 4);
  expect(-Number(ifStop)).toBeLessThanOrEqual(50);
  expect(-Number(filled?.ifStop)).toBeLessThan(38);
  expect(stopOf(made.preview)).toEqual({ at: '49500', most: ifStop, near: filled?.ifStop, whole: null });
  expect(made.words).toMatch(/you lose at most about 49\.\d\d USDC, fees included, and about 3\d\.\d\d USDC if it fills at 50,001\./);
  // A limit fills at its own price or better: there is only one figure.
  const waits = await tab.review(long('49500', { kind: 'limit', price: '49900' }));
  if ('refused' in waits) throw new Error(waits.words);
  expect(stopOf(waits.preview).near).toBeNull();
  expect(waits.words).not.toContain('at most');
});

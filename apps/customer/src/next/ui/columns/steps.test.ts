import { expect, it } from 'vitest';
import { steps } from './chart.tsx';

it('names the round prices between two others', () => {
  expect(steps(0, 100, 5)).toEqual([0, 20, 40, 60, 80, 100]);
  expect(steps(59_812, 60_341, 6)).toEqual([59_900, 60_000, 60_100, 60_200, 60_300]);
  expect(steps(0.0123, 0.0129, 4).map((v) => v.toFixed(4))).toEqual(['0.0124', '0.0126', '0.0128']);
});

// Catches: a coin whose price stopped moving froze the whole page. The chart's scale closes in on one price, and the step got so small that adding it
// changed nothing: the list grew for seconds until it was too long, and began again at the next picture.
it('ends at once where the price stands still', () => {
  expect(steps(59_998, 59_998, 8)).toEqual([]);
  for (const price of [59_998, 1.1, 0.00001234, 4_123_456.78])
    for (let apart = price * 1e-3; price + apart > price; apart /= 3) expect(steps(price, price + apart, 8).length).toBeLessThanOrEqual(9);
});

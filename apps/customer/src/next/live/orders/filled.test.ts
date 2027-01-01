import { expect, it } from 'vitest';
import { lossAtStop, marketReview, reviewLine, reviewStop, stopOf, targetOf } from '../../base/exits';
import type { Draft, Preview } from '../../plug';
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
it('says about what the stop loses, what it loses at the price that is shown, and what where the price leaps past it', async () => {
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
  // The exchange takes a stop from us up to 10% past its price. That isn't the end either, so nothing here is called the most.
  const reach = { price: '44550', makes: made.preview.stopReach!.makes };
  expect(-Number(reach.makes)).toBeCloseTo((Number(worst) - 44_550) * Number(size) + (Number(worst) + 44_550) * Number(size) * 0.00055, 4);
  expect(stopOf(made.preview)).toEqual({ at: '49500', makes: ifStop, near: filled?.ifStop, reach, whole: null });
  expect(made.words).toMatch(
    /you lose about 49\.\d\d USDC, fees included, or about 3\d\.\d\d USDC if the order gets in at 50,001\. If the price leaps past it, it may fill down to 44,550, for a loss of about \d+\.\d\d USDC\./,
  );
  expect(made.words).not.toMatch(/at most|maximum/);
  const market = marketReview(made);
  expect(market?.title).toBe(`Buy ${size} BTC · Market`);
  expect(market?.leverage).toMatch(/× (Cross|Isolated)/);
  expect(marketReview({ ...made, words: `${made.words} Warning.` })).toBeNull();
  const rows = reviewStop(made.draft, made.preview, !!market);
  expect(rows.makes).toBe(filled?.ifStop);
  expect(rows.other).toMatchObject({ price: worst, makes: ifStop });
  expect(rows.other?.label('50,251')).toBe('Loss at worst entry 50,251');
  // Keep both loss scenarios when the opening order forms part of a reversal.
  const reverse = { words: `Close first. Then: ${made.words}`, preview: { ...made.preview, effect: 'turns' as const } };
  expect(marketReview(reverse)).toBeNull();
  expect(reviewLine(reverse)).toBe(reverse.words);
  expect(reviewLine(reverse)).toContain('44,550');
  const compact = reviewLine(made);
  expect(compact).toContain('Estimates include fees. A stop loss can fill at a worse price or fail to fill.');
  expect(compact).not.toContain('you lose about');
  expect(reviewLine({ ...made, words: `${made.words} Extra warning.` })).toBe(`${compact} Extra warning.`);
  expect(reviewLine({ ...made, words: 'Changed terms' })).toBe('Changed terms');
  // A limit fills at its own price or better: there is only one figure.
  const waits = await tab.review(long('49500', { kind: 'limit', price: '49900' }));
  if ('refused' in waits) throw new Error(waits.words);
  expect(stopOf(waits.preview).near).toBeNull();
  expect(stopOf(waits.preview).reach?.price).toBe('44550');
  // A short leaves the other way.
  const short = await tab.review(long('50500', { side: 'short' }));
  if ('refused' in short) throw new Error(short.words);
  expect(short.preview.stopReach?.price).toBe('55550');
  expect(short.words).toContain('it may fill up to 55,550');
});

// Catches: a target above the price that is told as a loss only, because it was counted from the worst price the order may fill at (#19062).
it('says of a near target what it makes at the price that is shown, and names the worst price beside the other figure', async () => {
  const tab = exchange().tab();
  const made = await tab.review(long('49500', { target: '50150' }));
  if ('refused' in made) throw new Error(made.words);
  const { size, price, worst, ifTarget } = made.preview;
  const makes = (at: number) => (50_150 - at) * Number(size) - (at + 50_150) * Number(size) * 0.00055;
  const target = targetOf(made.preview);
  expect(target).toMatchObject({ at: '50150', limit: { price: worst, makes: ifTarget } });
  expect(Number(target.makes)).toBeCloseTo(makes(Number(price)), 4);
  expect(Number(target.limit!.makes)).toBeCloseTo(makes(Number(worst)), 4);
  expect([Number(target.makes) > 0, Number(target.limit!.makes) > 0]).toEqual([true, false]);
  // A limit fills at its own price or better: there is only one figure.
  const waits = await tab.review(long('49500', { kind: 'limit', price: '49900', target: '50150' }));
  if ('refused' in waits) throw new Error(waits.words);
  expect(targetOf(waits.preview).limit).toBeNull();
});

// Catches: one stop with three losses. The review of an order typed by its size led with the worst entry, its levels and the position afterwards with the real one.
it('leads with the loss at the price that is shown, and says what the other one counts', async () => {
  const x = exchange();
  x.alone('BTC-PERP', '10000');
  const tab = x.tab();
  const made = await tab.review(long('49500', { size: { in: 'base', amount: '0.05' } }));
  if ('refused' in made) throw new Error(made.words);
  const { filled, ifStop, worst } = made.preview;
  for (const summarized of [true, false]) {
    const rows = reviewStop(made.draft, made.preview, summarized);
    expect(rows.makes).toBe(filled?.ifStop);
    expect(rows.other).toMatchObject({ price: worst, makes: ifStop });
  }
  const [, first, then] = /you lose about ([\d.]+) USDC, fees included, or about ([\d.]+) USDC if the order gets in at/.exec(made.words)!;
  // The sentence rounds a loss up to the cent.
  expect(Number(first)).toBeCloseTo(-Number(filled?.ifStop), 1);
  expect(Number(then)).toBeCloseTo(-Number(ifStop), 1);
  expect(Number(first)).toBeLessThan(Number(then));
});

// Catches: the loss of an added part shown as the loss of the whole trade, in a list that has room for one figure.
it('a list counts the whole trade where an order adds to one, and says nothing while that is unread', () => {
  const v = (over: Partial<Preview>) => {
    const some: Partial<Preview> = { effect: 'opens', ifStop: '-12', filled: { ifStop: '-10', ifTarget: null }, ...over };
    return some as Preview;
  };
  expect(lossAtStop(v({}))).toBe('-10');
  expect(lossAtStop(v({ effect: 'adds', ifStop: '-293' }))).toBe('-293');
  expect(lossAtStop(v({ ifStop: null }))).toBeNull();
});

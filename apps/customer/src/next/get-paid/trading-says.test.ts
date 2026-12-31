import { expect, test } from 'vitest';
import { tradingSays } from './trading-says.ts';

const is = {
  address: '0x9f3e61c7a25d4b08e1f7430ab8d6c92e57a4d07a',
  from: '2026-08-08T09:14:00.000Z',
  to: '2026-12-26T00:00:00.000Z',
  whole: true,
  made: '-1204.11',
  record: 'one',
  madeUp: false,
};
test('a loss is called a loss, and nobody reads that it was all they ever traded', () => {
  expect(tradingSays(is).head).toBe('Lost $1,204.11 trading, after every fee');
  expect(tradingSays({ ...is, made: '828.90' }).head).toBe('Made $828.90 trading, after every fee');
  expect(tradingSays({ ...is, made: '0.00' }).head).toBe('Made nothing and lost nothing trading, after every fee');
  expect(tradingSays(is).more).toContain('from the first deposit on. Perps with the wallet 0x9f3e…d07a. They may trade with others too.');
  expect(tradingSays({ ...is, whole: false }).more).toContain('Before that nothing can be checked');
  expect(tradingSays({ ...is, madeUp: true }).more).toContain('Made up');
});

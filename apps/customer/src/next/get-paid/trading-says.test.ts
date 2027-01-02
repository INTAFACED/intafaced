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
  expect(tradingSays(is).head).toBe('Lost $1,204.11 trading, after all fees');
  expect(tradingSays({ ...is, made: '828.9' }).head).toBe('Made $828.90 trading, after all fees');
  expect(tradingSays({ ...is, made: '0' }).head).toBe('No profit or loss from trading, after all fees');
  expect(tradingSays(is).more).toContain(
    'since the first deposit. Perps on wallet 0x9f3e…d07a only. They may trade with other wallets too.',
  );
  expect(tradingSays({ ...is, whole: false }).more).toContain('Earlier trades can’t be verified');
  expect(tradingSays({ ...is, madeUp: true }).more).toContain('Made up');
});

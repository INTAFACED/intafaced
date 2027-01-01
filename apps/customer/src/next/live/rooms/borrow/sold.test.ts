import { expect, it } from 'vitest';
import { soldSays } from '../../../ui/rooms/borrow/words.ts';
import { lastSold } from './sold.ts';

const NOW = Date.UTC(2027, 0, 2, 3);
type One = Parameters<typeof lastSold>[0][number];
const sale = (asset: string, amount: string, debt: string, ago = 60_000, over: Partial<One> = {}): One => ({
  moveId: `own-move:loan-sale:${ago}:${asset}`,
  with: 'loan',
  direction: 'out',
  asset,
  amount,
  place: 'loan',
  debt,
  movedAt: new Date(NOW - ago).toISOString(),
  ...over,
});

// Catches: money somebody paid back themselves told as a sale, an older sale for the newest, and a part of one sale told as all of it.
it('tells the newest sale of a week whole, as Activity has it, and nothing else', () => {
  const paidBack = sale('USDC', '100', '-100', 1_000),
    lent = sale('BTC', '0.05', '596.58', 2_000, { direction: 'in' }),
    older = sale('BTC', '0.00898701', '-119.316', 3_600_000),
    both = [sale('BTC', '0.04', '-400'), sale('HYPE', '2', '-77.264')];
  expect(lastSold([paidBack, lent], NOW)).toBeNull();
  expect(lastSold([paidBack, lent, older], NOW)).toEqual({
    at: NOW - 3_600_000,
    coins: [{ coin: 'BTC', amount: '0.00898701' }],
    offLoan: '119.316',
  });
  const all = lastSold([older, ...both, paidBack], NOW);
  expect(all).toMatchObject({ at: NOW - 60_000, offLoan: '477.264' });
  expect(soldSays(all!, 'today, 02:55')).toBe('Liquidated today, 02:55: 0.04 BTC and 2 HYPE sold, $477.26 off your loan.');
  expect(lastSold([older], NOW + 7 * 86_400_000)).toBeNull();
  expect(lastSold([sale('BTC', 'x', '-1')], NOW)).toBeNull();
});

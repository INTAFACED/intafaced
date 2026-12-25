/** What a notice says of a close, beside what its receipt and Activity say of the same one. TEST figures. */
import { expect, it } from 'vitest';
import type { OrderRecord, Position } from '../../plug.ts';
import type { Message } from '../../plug/markets.ts';
import { noticeWords } from './made.ts';

const AT = 1_800_000_000_000;
const notice = {
  market: 'SOL-PERP',
  at: AT,
  words: 'as it came',
  closes: { side: 'sell', size: '1.64', net: '0.09', open: '0', said: 'Your order filled at 60.1.' },
} as Message;
const order = (more: Partial<OrderRecord> = {}): OrderRecord =>
  ({
    id: 'a',
    market: 'SOL-PERP',
    side: 'sell',
    did: 'closed',
    size: '1.64',
    price: '60.1',
    at: AT - 4000,
    brings: '0.09',
    whole: '0.02',
    ...more,
  }) as OrderRecord;

// Catches: the same sale that made +$0.11 in the notices and +$0.02 in Activity.
it('says what the whole trade made as soon as its order is read, and until then that it is this order alone', () => {
  const alone = 'Your order filled at 60.1. This alone made +$0.09 after its fees. That closed the trade.';
  expect(noticeWords(notice, [order()])).toBe(
    'Your order filled at 60.1. The whole trade made +$0.02 after fees and funding, this close alone +$0.09. That closed the trade.',
  );
  expect(noticeWords({ ...notice, closes: { ...notice.closes!, open: '2' } }, [order({ did: 'made smaller', whole: null })])).toBe(
    'Your order filled at 60.1. This part made +$0.09 after its fee. After it, 2 SOL was still open.',
  );
  // Not read yet, another order, one of long before, or two that look the same: nobody guesses which.
  for (const records of [
    null,
    [order({ whole: undefined })],
    [order({ size: '1' })],
    [order({ side: 'buy' })],
    [order({ at: AT - 3_600_000 })],
    [order(), order({ id: 'b', whole: '7' })],
  ])
    expect(noticeWords(notice, records)).toBe(alone);
  expect(noticeWords({ ...notice, closes: undefined }, [order()])).toBe('as it came');
});

// Catches: "2.65458 is still open" forty minutes after the trade was gone, and a trade of now with another size or on the other side taken for it.
it('says what is open now only of the trade that stands there with exactly that left', () => {
  const left = { ...notice, closes: { ...notice.closes!, open: '2' } },
    stands = (more: Partial<Position> = {}) => ({ market: 'SOL-PERP', side: 'long', size: '2', ...more }) as Position;
  expect(noticeWords(left, null, stands())).toContain('2 SOL is open now.');
  for (const other of [null, undefined, stands({ size: '3' }), stands({ side: 'short' }), stands({ market: 'BTC-PERP' })])
    expect(noticeWords(left, null, other)).toContain('After it, 2 SOL was still open.');
});
// Catches: two closes of the same size within a quarter of an hour, where one is told with the result of the other.
it('knows its order by the fills it names', () => {
  const named = { ...notice, fills: [{ id: 'f1', at: AT, size: '1.64', price: '60.1', left: '0' }] },
    two = [order({ fills: ['f0'], whole: '7' }), order({ id: 'b', fills: ['f1'] })];
  expect(noticeWords(notice, two)).toContain('This alone made');
  expect(noticeWords(named, two)).toContain('The whole trade made +$0.02');
});

/** What a notice says of a close, beside what its receipt and Activity say of the same one. TEST figures. */
import { expect, it } from 'vitest';
import type { OrderRecord } from '../../plug.ts';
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
it('says what the whole trade made as soon as its order is read, and until then that it is one fill', () => {
  const alone = 'Your order filled at 60.1. This fill alone made +$0.09 after its fee. The trade is closed.';
  expect(noticeWords(notice, [order()])).toBe(
    'Your order filled at 60.1. The whole trade made +$0.02 after fees and funding, this close alone +$0.09. The trade is closed.',
  );
  expect(noticeWords({ ...notice, closes: { ...notice.closes!, open: '2' } }, [order({ did: 'made smaller', whole: null })])).toBe(
    'Your order filled at 60.1. This part made +$0.09 after its fee. 2 is still open.',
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

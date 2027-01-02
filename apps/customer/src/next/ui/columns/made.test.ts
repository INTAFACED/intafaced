/** What a notice says of a close, beside what its receipt and Activity say of the same one. TEST figures. */
import { expect, it } from 'vitest';
import type { OrderRecord, Position, Trade } from '../../plug.ts';
import type { Message } from '../../plug/markets.ts';
import { endedBy, noticeWords, whyOf } from './made.ts';

const AT = 1_800_000_000_000;
const notice = {
  market: 'SOL-PERP',
  at: AT,
  words: 'as it came',
  closes: { side: 'sell', size: '1.64', net: '0.09', open: '0', said: 'Filled at 60.1.' },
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
  const alone = 'Filled at 60.1. Realized PnL +$0.09 after closing fees. Position closed.';
  expect(noticeWords(notice, [order()])).toBe(
    'Filled at 60.1. Net PnL +$0.02 after fees and funding. Final close +$0.09 after closing fees. Position closed.',
  );
  expect(noticeWords({ ...notice, closes: { ...notice.closes!, open: '2' } }, [order({ did: 'made smaller', whole: null })])).toBe(
    'Filled at 60.1. Realized PnL +$0.09 after closing fees. Open after fill: 2 SOL.',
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
    expect(noticeWords(left, null, other)).toContain('Open after fill: 2 SOL.');
});
// Catches: two closes of the same size within a quarter of an hour, where one is told with the result of the other.
it('knows its order by the fills it names', () => {
  const named = { ...notice, fills: [{ id: 'f1', at: AT, size: '1.64', price: '60.1', left: '0' }] },
    two = [order({ fills: ['f0'], whole: '7' }), order({ id: 'b', fills: ['f1'] })];
  expect(noticeWords(notice, two)).toContain('Realized PnL');
  expect(noticeWords(named, two)).toContain('Net PnL +$0.02');
});

// Catches: a first trade that stood in green "before fees" and closed at −$0.05 with no word of why (two new people, 2 January 2027).
it('says what the price brought and what it cost, and the parts come to the result as written', () => {
  const trade = (result: string, fees: string, funding = '0', more: Partial<Trade> = {}): Trade =>
    ({ market: 'SOL-PERP', closingFillId: 'x', result, costs: { fees, funding }, ...more }) as Trade;
  const says = (one: Trade | undefined) => whyOf(one).map((x) => `${x.name} ${x.says}`);
  expect(says(trade('-0.0529', '-0.1393'))).toEqual(['Price move +$0.09', 'Fees −$0.14']);
  // +0.02 and −0.14 would come to −0.12 beside a result of −0.11.
  expect(says(trade('-0.114459', '-0.138839'))).toEqual(['Price move +$0.03', 'Fees −$0.14']);
  // A part that is there is never written as nothing.
  expect(says(trade('-0.1368', '-0.14'))).toEqual(['Price move +$0.0032', 'Fees −$0.14']);
  expect(says(trade('0.996', '-0.004'))).toEqual(['Price move +$1.00', 'Fees −$0.004']);
  expect(says(trade('-8.61', '-6.48'))).toEqual(['Price move −$2.13', 'Fees −$6.48']);
  expect(says(trade('11.5', '-1', '0.5'))).toEqual(['Price move +$12.00', 'Fees −$1.00', 'Funding +$0.50']);
  // Costs that nobody told are never said to be none.
  const { costs: _, ...untold } = trade('1', '0');
  expect(says(untold as Trade)).toEqual([]);
  // Another trade in the same market, or one whose closing fill isn't known, explains nothing here.
  const closing = order({ fills: ['x'] });
  expect(endedBy(closing, 'SOL-PERP', [trade('1', '-1', '0', { closingFillId: 'y' }), trade('2', '-1')])?.result).toBe('2');
  expect(
    endedBy(closing, 'SOL-PERP', [
      trade('1', '-1', '0', { market: 'BTC-PERP' }),
      trade('1', '-1', '0', { closingFillId: undefined } as never),
    ]),
  ).toBe(undefined);
  expect(endedBy(order({ did: 'made smaller', fills: ['x'] }), 'SOL-PERP', [trade('2', '-1')])).toBe(undefined);
});

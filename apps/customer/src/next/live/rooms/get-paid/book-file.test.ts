import type { Book, BookLine } from '@intafaced/get-paid-contract';
import { expect, it } from 'vitest';
import { bookFile } from './book-file';

const line = (more: Partial<BookLine>): BookLine => ({
  id: 'a',
  did: 'sale',
  at: '2027-01-31T17:30:00.000Z',
  for: 'Order 1042',
  shop: 'Café',
  invoice: null,
  who: 'Guest',
  how: 'wallet',
  amount: '19.99',
  of: null,
  final: true,
  transaction: '0xabc',
  ...more,
});
const book: Book = {
  from: '2027-01-01T00:00:00.000Z',
  to: '2027-02-01T00:00:00.000Z',
  lines: [line({}), line({ id: 'b', for: '=HYPERLINK("x")', amount: '0.01' }), line({ id: 'c', did: 'refund', amount: '20.5', of: 'a' })],
  got: '20',
  back: '20.5',
  net: '-0.5',
};

// Catches: a file whose lines don't come to its sum, a day in the wrong month, a name that a spreadsheet would run.
it('each line once, on the day of whoever saves it, and the last one is the sum', () => {
  const rows = bookFile(book, false, 'Asia/Makassar').split('\r\n');
  expect(rows[0]?.startsWith('\uFEFFDate,Time (Asia/Makassar)')).toBe(true);
  expect(rows.slice(1, 5)).toEqual([
    '2027-02-01,01:30:00,Sale,Order 1042,Café,,Guest,Wallet,19.99,0.00,19.99,Confirmed,a,,0xabc',
    `2027-02-01,01:30:00,Sale,"'=HYPERLINK(""x"")",Café,,Guest,Wallet,0.01,0.00,20.00,Confirmed,b,,0xabc`,
    '2027-02-01,01:30:00,Refund,Order 1042,Café,,Guest,Wallet,0.00,20.50,-0.50,Confirmed,c,a,0xabc',
    ',,Total,,,,,,20.00,20.50,-0.50,,,,',
  ]);
  expect(() => bookFile({ ...book, net: '0' }, false)).toThrow();
});

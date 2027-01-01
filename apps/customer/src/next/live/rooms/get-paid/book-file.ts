/** The book of whoever sells, for a spreadsheet: one line for each payment and one for each refund. */
import type { Book, BookLine } from '@intafaced/get-paid-contract';
import { deviceTimeZone, wallClock } from '../../../../shared/time.ts';
import { add, sub, plain } from '../../../base/dec.ts';
import { sheet } from '../../money/files.ts';

const two = (n: number): string => String(n).padStart(2, '0');
const DID: Record<BookLine['did'], string> = { sale: 'Sale', refund: 'Refund', other: 'Sent without a purchase' };

/** With its cents, as every line of a book has them. A finer amount keeps each digit. */
const cents = (sum: string): string => {
  const [whole = '0', part = ''] = plain(sum).split('.');
  return `${whole}.${part.padEnd(2, '0')}`;
};

/** `notReal`: the money of this account came from us, and whoever gets the file sees only the file. */
export function bookFile({ lines, got, back, net }: Book, notReal: boolean, zone = deviceTimeZone()): string {
  let soFar = '0';
  const rows = lines.map((one) => {
    const on = wallClock(Date.parse(one.at), zone),
      came = one.did === 'refund' ? '0' : one.amount,
      went = one.did === 'refund' ? one.amount : '0';
    soFar = sub(add(soFar, came), went);
    return [
      `${on.year}-${two(on.month)}-${two(on.day)}`,
      `${two(on.hour)}:${two(on.minute)}:${two(on.second)}`,
      DID[one.did],
      one.for,
      one.shop,
      one.invoice,
      one.who,
      one.how === 'card' ? 'Card' : 'Wallet',
      cents(came),
      cents(went),
      cents(soFar),
      one.final ? 'Confirmed' : 'Confirming',
      one.id,
      one.of,
      one.transaction,
    ];
  });
  // Every line is in the sums of the service, or this file would say something that isn't so.
  if (soFar !== net) throw new Error('the lines of the book don’t add up to its sum');
  const table = sheet([
    [
      'Date',
      `Time (${zone})`,
      'What',
      'For',
      'Shop',
      'Invoice',
      'Customer',
      'Paid by',
      'Received, USD',
      'Refunded, USD',
      'Net so far, USD',
      'State',
      'Payment ID',
      'Refund of',
      'Transaction',
    ],
    ...rows,
    ['', '', 'Total', '', '', '', '', '', cents(got), cents(back), cents(net), '', '', '', ''],
    ...(notReal ? [[], ['The money here came from us to try things out. It isn’t real money.']] : []),
  ]);
  // Without it a spreadsheet reads "Café" as something else.
  return `\uFEFF${table}`;
}

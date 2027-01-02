/** The shop's book for a spreadsheet: its own money and nothing else. */
import { deviceTimeZone, wallClock } from '../../../../shared/time.ts';
import { add, sub } from '../../../base/dec';
import { fromMinor } from '../../../base/bank-amount.ts';
import { sheet } from '../../money/files';

export interface BookLine {
  back: boolean;
  guest?: boolean | null | undefined;
  /** The partner took a sale back, `of`. Nobody at the shop gave it. */
  reversed?: boolean | null | undefined;
  cash?: boolean | null | undefined;
  /** No sale: what a count found more or less than the book said. */
  off?: boolean | null | undefined;
  madeMs: string;
  bankMs: string;
  receipt: string;
  of: string | null;
  minor: string;
  fee: string;
  what: string;
  /** Who sold it, counted it or gave it back. Null: the owner. */
  by: string | null;
  asked?: string | null | undefined;
  day: string | null;
}
const two = (n: number): string => String(n).padStart(2, '0');
function at(ms: string, zone: string): [string, string] {
  const on = wallClock(Number(ms), zone);
  return [`${on.year}-${two(on.month)}-${two(on.day)}`, `${two(on.hour)}:${two(on.minute)}:${two(on.second)}`];
}
/** From the first moment of the month they are in now, or of the one before it, to the end of it. */
export function monthOf(which: 'this' | 'last', now = new Date()): { from: number; to: number; name: string } {
  const month = now.getMonth() - (which === 'last' ? 1 : 0),
    from = new Date(now.getFullYear(), month, 1),
    to = new Date(now.getFullYear(), month + 1, 1);
  return { from: from.getTime(), to: to.getTime(), name: `${from.getFullYear()}-${two(from.getMonth() + 1)}` };
}
export const named = (shop: string, part: string): string =>
  `${
    shop
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'shop'
  }-${part}.csv`;
/** What the columns are called, in the language of the shop. */
type Words = (english: string) => string;
function kindOf({ back, guest, reversed, cash, off }: BookLine): string {
  if (reversed) return 'Reversed sale';
  if (off) return back ? 'Cash missing' : 'Cash too much';
  if (guest) return 'New guest';
  return (cash ? 'Cash ' : '') + (back ? (cash ? 'given back' : 'Given back') : cash ? 'sale' : 'Sale');
}
export function bookFile(lines: readonly BookLine[], zone = deviceTimeZone(), till?: 'usd', say: Words = (english) => english): string {
  const of = till ? 'USD' : 'Rp',
    // Cents stand as dollars, with both decimals.
    as = (minor: string): string => (!till ? minor : minor.startsWith('-') ? '-' + fromMinor(minor.slice(1)) : fromMinor(minor));
  const rows = lines.map((one) => {
    // Cash never came from the partner, so it has a column of its own and is in no other.
    const gross = one.back || one.cash ? '0' : one.minor,
      back = one.back && !one.guest && !one.reversed && !one.cash ? one.minor : '0',
      guest = one.guest ? one.minor : '0',
      reversed = one.reversed ? one.minor : '0',
      net = sub(gross, add(one.fee, back, guest, reversed)),
      cash = !one.cash ? '0' : one.back ? sub('0', one.minor) : one.minor;
    return { one, gross, back, guest, reversed, net, cash };
  });
  const sum = (each: (row: (typeof rows)[number]) => string): string => as(add('0', ...rows.map(each)));
  return sheet([
    [
      'Date',
      `Time (${zone})`,
      'Number',
      'What',
      'Note',
      'Cashier',
      `Gross, ${of}`,
      `Fee, ${of}`,
      `Given back, ${of}`,
      `New guests, ${of}`,
      // Dollars that arrived are the shop's own, and nobody can take them back.
      ...(till ? [] : [`Reversed, ${of}`]),
      `Net, ${of}`,
      `Cash in the drawer, ${of}`,
      till ? 'In the wallet on' : 'At the partner on',
      till ? 'In the wallet at' : 'At the partner at',
      'Given back from',
      'Closed day',
      'Refund asked by',
    ].map(say),
    ...rows.map(({ one, gross, back, guest, reversed, net, cash }) => [
      ...at(one.madeMs, zone),
      one.receipt,
      say(kindOf(one)),
      one.what,
      one.guest || one.reversed ? '' : (one.by ?? say('Owner')),
      as(gross),
      as(one.fee),
      as(back),
      as(guest),
      ...(till ? [] : [as(reversed)]),
      as(net),
      as(cash),
      ...(one.cash ? ['', ''] : at(one.bankMs, zone)),
      one.of,
      one.day ?? say('still open'),
      one.asked ?? '',
    ]),
    [
      '',
      '',
      '',
      say('Total'),
      '',
      '',
      sum((r) => r.gross),
      sum((r) => r.one.fee),
      sum((r) => r.back),
      sum((r) => r.guest),
      ...(till ? [] : [sum((r) => r.reversed)]),
      sum((r) => r.net),
      sum((r) => r.cash),
      '',
      '',
      '',
      '',
      '',
    ],
    // Whoever sold by link or code before has money in the same wallet that they would look for here.
    ...(till ? [[say('Only what this shop’s till sold since the shop was opened. Links and earlier sales are not in this file.')]] : []),
    [say('Simulated money. Not a real payment.')],
  ]);
}

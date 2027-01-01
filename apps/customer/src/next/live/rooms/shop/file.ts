/** The shop's book for a spreadsheet: rupiah and nothing else. */
import { deviceTimeZone, wallClock } from '../../../../shared/time.ts';
import { add, sub } from '../../../base/dec';
import { sheet } from '../../money/files';

export interface BookLine {
  back: boolean;
  guest?: boolean | null | undefined;
  madeMs: string;
  bankMs: string;
  receipt: string;
  of: string | null;
  minor: string;
  fee: string;
  what: string;
  by: string | null;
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
export function bookFile(lines: readonly BookLine[], zone = deviceTimeZone()): string {
  const rows = lines.map((one) => {
    const gross = one.back ? '0' : one.minor,
      back = one.back && !one.guest ? one.minor : '0',
      guest = one.guest ? one.minor : '0',
      net = sub(gross, add(one.fee, back, guest));
    return { one, gross, back, guest, net };
  });
  const sum = (of: (row: (typeof rows)[number]) => string): string => add('0', ...rows.map(of));
  return sheet([
    [
      'Date',
      `Time (${zone})`,
      'Number',
      'What',
      'Note',
      'Cashier',
      'Gross, Rp',
      'Fee, Rp',
      'Given back, Rp',
      'New guests, Rp',
      'Net, Rp',
      'At the partner on',
      'At the partner at',
      'Given back from',
      'Closed day',
    ],
    ...rows.map(({ one, gross, back, guest, net }) => [
      ...at(one.madeMs, zone),
      one.receipt,
      one.guest ? 'New guest' : one.back ? 'Given back' : 'Sale',
      one.what,
      one.back ? '' : (one.by ?? 'Owner'),
      gross,
      one.fee,
      back,
      guest,
      net,
      ...at(one.bankMs, zone),
      one.of,
      one.day ?? 'still open',
    ]),
    [
      '',
      '',
      '',
      'Total',
      '',
      '',
      sum((r) => r.gross),
      sum((r) => r.one.fee),
      sum((r) => r.back),
      sum((r) => r.guest),
      sum((r) => r.net),
      '',
      '',
      '',
      '',
    ],
    ['Simulated money. Not a real payment.'],
  ]);
}

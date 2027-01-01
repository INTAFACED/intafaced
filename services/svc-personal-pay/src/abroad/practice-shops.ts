import { randomInt } from 'node:crypto';
import { checksum, readCode, type Abroad } from '@intafaced/rail-kit';
import type { Sample } from './partner.js';

/**
 * Made-up shops in five countries and the codes at their tills. None of their accounts can exist, and only a shop of this list can be paid: a real
 * shop's code is read, isn't found here, and is refused before anybody is asked for money.
 */
export interface PracticeShop {
  readonly currency: Abroad;
  readonly name: string;
  readonly city: string;
  readonly country: string;
  readonly about: string;
  /** In their own money. None: it is a sticker, and whoever pays types the amount. */
  readonly bill?: string;
  /** Its payment is made, and the first answer gets lost on the way. */
  readonly silent?: true;
  /** It takes the code and then no payment, so the money comes back. */
  readonly fails?: true;
  /** The code of a bill with this number, or the sticker. */
  write(number: string | null): string;
}
const field = (tag: string, text: string): string => tag + String(text.length).padStart(2, '0') + text;
/** What a code calls its shop, so that no cashier and no other app takes it for a real one. */
const inCode = (name: string): string => `Simulated ${name}`.slice(0, 25);
interface Till {
  readonly tag: string;
  readonly account: readonly (readonly [string, string])[];
  readonly iso: string;
  readonly land: string;
  readonly adds?: string;
}
const sticker =
  ({ tag, account, iso, land, adds = '' }: Till, { name, city, bill }: Pick<PracticeShop, 'name' | 'city' | 'bill'>) =>
  (number: string | null): string => {
    const text =
      field('00', land === 'MY' ? '02' : '01') +
      field('01', number ? '12' : '11') +
      field(tag, account.map(([id, value]) => field(id, value)).join('')) +
      field('52', '5814') +
      field('53', iso) +
      (bill ? field('54', bill) : '') +
      adds +
      field('58', land) +
      field('59', inCode(name)) +
      field('60', city.slice(0, 15)) +
      (number ? field('62', field(land === 'BR' ? '05' : '01', number)) : '') +
      '6304';
    return text + checksum(text);
  };
const upi =
  (id: string, { name, bill }: Pick<PracticeShop, 'name' | 'bill'>) =>
  (number: string | null): string =>
    `upi://pay?pa=${id}@simulated&pn=${encodeURIComponent(inCode(name))}&cu=INR` +
    (bill ? `&am=${bill}` : '') +
    (number ? `&tr=${number}` : '');

type Facts = Omit<PracticeShop, 'write' | 'currency' | 'country'>;
const singapore = (uen: string, facts: Facts): PracticeShop => ({
  ...{ ...facts, currency: 'SGD', country: 'Singapore' },
  write: sticker(
    {
      tag: '26',
      iso: '702',
      land: 'SG',
      account: [
        ['00', 'SG.PAYNOW'],
        ['01', '2'],
        ['02', uen],
        ['03', facts.bill ? '0' : '1'],
      ],
    },
    facts,
  ),
});
const thailand = (biller: string, facts: Facts, adds = ''): PracticeShop => ({
  ...{ ...facts, currency: 'THB', country: 'Thailand' },
  write: sticker(
    {
      tag: '30',
      iso: '764',
      land: 'TH',
      account: [
        ['00', 'A000000677010112'],
        ['01', biller],
        ['02', 'SIMULATED'],
      ],
      adds,
    },
    facts,
  ),
});
const malaysia = (id: string, facts: Facts, adds = ''): PracticeShop => ({
  ...{ ...facts, currency: 'MYR', country: 'Malaysia' },
  write: sticker(
    {
      tag: '26',
      iso: '458',
      land: 'MY',
      account: [
        ['00', 'A0000006150001'],
        ['01', '000000'],
        ['02', id],
      ],
      adds,
    },
    facts,
  ),
});
const brazil = (key: string, facts: Facts): PracticeShop => ({
  ...{ ...facts, currency: 'BRL', country: 'Brazil' },
  write: sticker(
    {
      tag: '26',
      iso: '986',
      land: 'BR',
      account: [
        ['00', 'br.gov.bcb.pix'],
        ['01', `${key}@simulated.example`],
      ],
    },
    facts,
  ),
});
const india = (id: string, facts: Facts): PracticeShop => ({ ...facts, currency: 'INR', country: 'India', write: upi(id, facts) });

export const SHOPS: readonly PracticeShop[] = [
  singapore('00000001S', { name: 'Kopitiam One', city: 'Singapore', about: 'A breakfast bill. It can be paid once.', bill: '6.40' }),
  singapore('00000002S', { name: 'Hawker Two', city: 'Singapore', about: 'A sticker. You type the amount.' }),
  singapore('00000003S', {
    ...{ name: 'Stall Three', city: 'Singapore', bill: '12.00', fails: true },
    about: 'This shop can’t be paid. Your dollars come back.',
  }),
  thailand(
    '000000000000001',
    { name: 'Krua Nueng', city: 'Bangkok', about: 'The shop adds 10% for service.', bill: '420.00' },
    field('55', '03') + field('57', '10'),
  ),
  thailand('000000000000002', {
    ...{ name: 'Ran Song', city: 'Chiang Mai', bill: '150.00', silent: true },
    about: 'The first answer gets lost on the way.',
  }),
  malaysia('SIMULATED0001', { name: 'Kedai Satu', city: 'Kuala Lumpur', about: 'You can add a tip.', bill: '24.90' }, field('55', '01')),
  malaysia('SIMULATED0002', { name: 'Warung Dua', city: 'George Town', about: 'A sticker. You type the amount.' }),
  brazil('padaria', { name: 'Padaria Um', city: 'Sao Paulo', about: 'A bakery bill. It can be paid once.', bill: '32.50' }),
  brazil('cafe', { name: 'Cafe Dois', city: 'Rio de Janeiro', about: 'A sticker. You type the amount.' }),
  india('dosa', { name: 'Dosa Ek', city: 'Bengaluru', about: 'A lunch bill. It can be paid once.', bill: '450.00' }),
  india('chai', { name: 'Chai Do', city: 'Mumbai', about: 'A sticker. You type the amount.' }),
];
/** Every bill has a new number, so each of them can be paid. */
export const samples = (): Sample[] =>
  SHOPS.map(({ write, name, country, about, currency, bill }) => ({
    ...{ name, country, about, currency, amount: bill ?? null },
    code: write(bill ? 'T' + String(randomInt(1e9)).padStart(9, '0') : null),
  }));

/** Whose code this is. It is written anew and compared, so a code in which anything was changed is nobody's. */
export function shopOf(code: string, now: number): { readonly shop: PracticeShop; readonly once: boolean } | null {
  const read = readCode(code, now);
  if (!read.ok) return null;
  const { bill } = read.shop;
  if (bill !== null && !/^T\d{9}$/.test(bill)) return null;
  const shop = SHOPS.find((one) => one.currency === read.shop.currency && !!one.bill === (bill !== null) && one.write(bill) === code);
  return shop ? { shop, once: bill !== null } : null;
}

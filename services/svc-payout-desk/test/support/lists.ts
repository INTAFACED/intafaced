import { formatAmount, parseAmount } from '@intafaced/money-math';
import { getAddress, type Address } from 'viem';

/**
 * Lists as people and spreadsheets write them, everywhere and with everything. Every part is drawn alone, so also in ways that no single
 * program would write. Every second one is of the dangerous kind: joined with commas and without quotes. Most have one person, so that nothing
 * else in the list gives a mistake away.
 *
 * Left out, because a person would read the wrong thing there too: a name or a reference with a comma and then a number in it, without quotes
 * around it. "Team 2, Berlin" is in, "Berlin, 2" is not.
 */

/** Small and good enough: mulberry32. `dice(seed, d.thrown())` goes on exactly where `d` stands. */
export function dice(seed: number, thrown = 0) {
  let a = (seed + Math.imul(thrown, 0x6d2b79f5)) >>> 0;
  const next = () => {
    thrown++;
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const below = (n: number) => Math.floor(next() * n);
  return {
    thrown: () => thrown,
    below,
    chance: (p: number) => next() < p,
    pick: <T>(of: readonly T[]): T => of[below(of.length)]!,
    digits: (n: number) => {
      let all = '';
      for (let i = 0; i < n; i++) all += DIGITS[0]![below(10)]!;
      return all;
    },
    shuffled: <T>(of: readonly T[]): T[] => {
      const all = [...of];
      for (let i = all.length - 1; i > 0; i--) {
        const j = below(i + 1);
        [all[i], all[j]] = [all[j]!, all[i]!];
      }
      return all;
    },
  };
}
export type Dice = ReturnType<typeof dice>;

const thousands = (digits: string, by: string) => digits.replace(/\B(?=(\d{3})+$)/g, by);
const lakhs = (digits: string, by: string) =>
  digits.length <= 3 ? digits : `${digits.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, by)}${by}${digits.slice(-3)}`;
/** Thousands sign, decimal sign, and how the digits are grouped. */
const COUNTRIES = {
  plain: ['', '.', thousands],
  'plain with a comma': ['', ',', thousands],
  English: [',', '.', thousands],
  Indian: [',', '.', lakhs],
  German: ['.', ',', thousands],
  French: [' ', ',', thousands],
  'French, older': [' ', ',', thousands],
  Swedish: [' ', ',', thousands],
  'by the book': [' ', '.', thousands],
  Swiss: ['’', '.', thousands],
  'Swiss, typed': ["'", '.', thousands],
  'Swiss with a comma': ["'", ',', thousands],
  Arabic: ['٬', '٫', thousands],
} as const;
const COUNTRY_NAMES = Object.keys(COUNTRIES) as (keyof typeof COUNTRIES)[];
const SPACES = ['', '', '', ' ', ' ', ' ', ' ', '　', '​', '  '];
const CURRENCIES = [
  '$',
  '€',
  '£',
  '₹',
  'US$',
  'USDC',
  'USD',
  'usdc',
  'EUR',
  'CHF',
  'GBP',
  'INR',
  'Rs',
  'Rs.',
  'Fr.',
  'kr',
  'zł',
  'USD-C',
  '(USDC)',
  '.-',
  '-',
  'k',
];
const DIGITS = ['0123456789', '٠١٢٣٤٥٦٧٨٩', '０１２３４５６７８９', '०१२३४५६७८९'];
const BYTES = Array.from({ length: 256 }, (_, n) => n.toString(16).padStart(2, '0'));
const NAMES = [
  '',
  '',
  'Ada',
  'Ben',
  'Müller, Jo',
  'Smith; Ann',
  '李雷',
  '250',
  '007',
  '3rd Team',
  'Zoë "Ace" O’Brien',
  "O'Brien",
  '"Ace"',
  'Ada 5" tall',
  'Team 2, Berlin',
  'Ada\nLovelace',
  '1.5',
  '=1+1',
  '-',
  'USDC',
  'Łukasz',
  '🎉',
];
const REFERENCES = [
  '',
  '',
  'dec-1',
  '1001',
  '250',
  '25',
  '5025',
  '3333333',
  '20261225',
  '2026-12',
  '12.5',
  '000',
  'r250',
  'A1',
  '50 USDC',
  '#12',
  'é',
];
const HEADINGS = {
  address: ['address', 'Wallet', 'Wallet address', 'TO', 'recipient'],
  amount: ['amount', 'USDC', 'Amount (USDC)', 'payout', 'Sum'],
  name: ['name', 'Person', 'trader'],
  reference: ['reference', 'ref', 'ID', 'number'],
} as const;
type Field = keyof typeof HEADINGS;

export interface Written {
  csv: string;
  should: string[];
  /** Nobody could misread it, and none of the strict rules is in its way: it has to be taken. */
  ordinary: boolean;
  headed: boolean;
}
/** `checksum` moves no dice. Who only wants to know where the next list starts leaves it out: it takes longer than
 * all the rest. */
export function write(d: Dice, checksum: (address: Address) => Address = getAddress): Written {
  const careless = d.chance(0.5);
  const separator = careless ? ',' : d.pick([',', ',', ';', '\t']);
  const country = d.chance(0.35) ? 'plain' : d.pick(COUNTRY_NAMES);
  const [group, point, groups] = COUNTRIES[country];
  const grouped = group !== '' && d.chance(0.7);
  const [before, behind] = [d.chance(0.12) ? d.pick(CURRENCIES) : '', d.chance(0.15) ? d.pick(CURRENCIES) : ''];
  const [gap, around] = [d.pick(SPACES), d.chance(0.15) ? d.pick(SPACES) : ''];
  const digits = d.chance(0.97) ? DIGITS[0]! : d.pick(DIGITS);
  const quotes = careless
    ? 'never'
    : d.pick(['as needed', 'as needed', 'never', 'always', 'only text', 'here and there', 'only the amount']);
  const ends = d.pick(['empty', 'missing', 'too many']);
  const columns = d.shuffled(['address', 'amount', ...(d.chance(0.8) ? ['name'] : []), ...(d.chance(0.8) ? ['reference'] : [])] as Field[]);
  const headed = d.chance(0.95);
  let ordinary = headed && country === 'plain' && before + behind + around === '' && digits === DIGITS[0] && ends !== 'too many';

  const cell = (value: string, field?: Field) => {
    const needed = value.includes(separator) || /["\r\n]/.test(value);
    const quoted =
      quotes === 'always' ||
      (quotes === 'as needed' && needed) ||
      (quotes === 'only text' && field !== 'amount') ||
      (quotes === 'only the amount' && field === 'amount') ||
      (quotes === 'here and there' && d.chance(0.5));
    if (needed && !quoted) ordinary = false;
    return { text: quoted ? `"${value.replace(/"/g, '""')}"` : value, quoted, value };
  };
  const should: string[] = [];
  const rows = Array.from({ length: d.pick([1, 1, 1, 2, 4]) }, () => {
    let address: Address = '0x';
    for (let i = 0; i < 20; i++) address += BYTES[d.below(16) * 16 + d.below(16)]!;
    const whole = d.chance(0.1) ? '0' : `${1 + d.below(9)}${d.digits(d.pick([0, 0, 1, 1, 2, 2, 3, 3, 3, 4, 5, 6, 7]))}`;
    let part = d.digits(d.pick([0, 0, 0, 1, 2, 2, 2, 3, 4, 5, 6, 7, 8]));
    if (whole === '0' && !/[1-9]/.test(part)) part = '5';
    should.push(`${address} ${formatAmount(parseAmount(part === '' ? whole : `${whole}.${part}`))}`);
    if (part.length > 6 || (part.length === 3 && whole.length < 4 && whole !== '0')) ordinary = false;
    const latin = `${grouped ? groups(whole, group) : whole}${part === '' ? '' : point + part}`;
    const number = digits === DIGITS[0] ? latin : latin.replace(/\d/g, (n) => digits[Number(n)]!);
    const values: Record<Field, string> = {
      // The checksum takes long to work out, so only where it is wanted.
      address: around + (d.below(2) === 0 ? address : checksum(address)) + around,
      amount: `${around}${before}${before && gap}${number}${behind && gap}${behind}${around}`,
      name: d.chance(0.4) ? '' : d.pick(NAMES),
      reference: d.chance(0.4) ? '' : d.pick(REFERENCES),
    };
    const row = columns.map((f) => cell(values[f], f));
    const at = columns.indexOf('amount');
    const next = row[at + 1];
    // The second rule, written once more: this is what an honest list can run into.
    if (separator === ',' && part === '' && !row[at]!.quoted && next && !next.quoted && !/^(\p{L}|$)/u.test(next.value)) ordinary = false;
    const texts = row.map((c) => c.text);
    while (ends === 'missing' && texts.at(-1) === '') texts.pop();
    if (ends === 'too many') texts.push(...Array<string>(1 + d.below(3)).fill(''));
    return texts.join(separator);
  });
  const heading = columns.map((f) => cell(d.pick(HEADINGS[f])).text).join(separator);
  const lines = headed ? [heading, ...rows] : rows;
  if (d.chance(0.1)) lines.splice(d.below(lines.length + 1), 0, d.pick(['', separator, ' ']));
  const csv = (d.chance(0.2) ? '﻿' : '') + lines.join(d.pick(['\n', '\r\n', '\r'])) + d.pick(['', '\n', '\r\n\r\n']);
  return { csv, should, ordinary, headed };
}

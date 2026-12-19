import { z } from 'zod';
import { positiveDecimal } from '../instruments.js';

export const amountSchema = z.object({ value: positiveDecimal, unit: z.enum(['quote', 'base']) }).strict();
export type Amount = z.infer<typeof amountSchema>;

export type AmountRead =
  | { readonly read: 'one-way'; readonly amount: Amount }
  | { readonly read: 'two-ways'; readonly readings: readonly [Amount, Amount] }
  | { readonly read: 'not-an-amount' };

const DECIMALS = 18;

function plain(body: string): string | null {
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/u.test(body)) return body.replaceAll('.', '').replace(',', '.');
  if (!body.includes(',')) return body;
  const [whole = '', fraction, ...more] = body.split('.');
  if (more.length > 0) return null;
  const [head = '', ...groups] = whole.split(',');
  const thousands = /^\d{1,3}$/u.test(head) && !/^0+$/u.test(head) && groups.every((g) => /^\d{3}$/u.test(g));
  if (thousands) return `${head}${groups.join('')}${fraction === undefined ? '' : `.${fraction}`}`;
  if (fraction === undefined && groups.length === 1 && /^\d*$/u.test(head) && /^\d+$/u.test(groups[0] ?? '')) return `${head}.${groups[0]}`;
  return null;
}

function decimalText(body: string, thousandfold: boolean): string | null {
  const parts = /^(\d*)(?:\.(\d*))?$/u.exec(plain(body) ?? 'none');
  if (!parts || (!parts[1] && !parts[2])) return null;
  const [, typedWhole = '', typedFraction = ''] = parts;
  const whole = thousandfold ? `${typedWhole}${`${typedFraction}000`.slice(0, 3)}` : typedWhole;
  const fraction = (thousandfold ? typedFraction.slice(3) : typedFraction).replace(/0+$/u, '');
  if (fraction.length > DECIMALS) return null;
  return `${whole.replace(/^0+/u, '') || '0'}${fraction === '' ? '' : `.${fraction}`}`;
}

export function readNumber(typed: string): string | null {
  const body = typed.trim().replace(/^\$/u, '');
  return /k$/iu.test(body) ? decimalText(body.slice(0, -1), true) : decimalText(body, false);
}

export function readAmount(typed: string, market: { readonly base: string; readonly quote: string }): AmountRead {
  const parts = /^(\$?)([\d.,]+)\s*(\S*)$/u.exec(typed.trim());
  if (!parts) return { read: 'not-an-amount' };
  const [, dollar, digits = '', word = ''] = parts;
  const base = market.base.toLowerCase();
  const quote = market.quote.toLowerCase();
  const names = new Set(['', base, quote, ...(quote.startsWith('usd') ? ['usd', 'dollar', 'dollars'] : [])]);
  const typedName = word.toLowerCase();
  const thousandfold = !names.has(typedName) && typedName.startsWith('k');
  const name = thousandfold ? typedName.slice(1) : typedName;
  const value = names.has(name) ? decimalText(digits, thousandfold) : null;
  if (value === null || value === '0') return { read: 'not-an-amount' };
  const inQuote: Amount = { value, unit: 'quote' };
  if (dollar || name !== base) return { read: 'one-way', amount: inQuote };
  return { read: 'two-ways', readings: [inQuote, { value, unit: 'base' }] };
}

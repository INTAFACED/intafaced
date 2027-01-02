import type { Dec } from '../plug.ts';
import { money } from './format.ts';
import { rupiah } from './rupiah.ts';

/** Cents as the services send them: "1980" is 19.80. */
export const fromMinor = (minor: string): Dec => {
  const all = BigInt(minor).toString().padStart(3, '0');
  return `${all.slice(0, -2)}.${all.slice(-2)}`;
};

const SIGNS: Readonly<Record<string, string>> = { GBP: '£', EUR: '€', USD: '$', AUD: 'A$' };
/** A bank order quotes rupiah in whole units and other currencies in hundredths. One without a sign here says its code, and never a dollar. */
export const bankAmount = (currency: string, minor: string): string =>
  currency === 'IDR' ? rupiah(minor) : `${SIGNS[currency] ?? `${currency} `}${money(fromMinor(minor))}`;

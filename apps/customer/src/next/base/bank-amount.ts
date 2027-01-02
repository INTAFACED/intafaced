import type { Dec } from '../plug.ts';
import { rupiah } from './rupiah.ts';

/** Cents as the services send them: "1980" is 19.80. */
export const fromMinor = (minor: string): Dec => {
  const all = BigInt(minor).toString().padStart(3, '0');
  return `${all.slice(0, -2)}.${all.slice(-2)}`;
};

/** A bank order quotes rupiah in whole units and other currencies in hundredths. */
export const bankAmount = (currency: string, minor: string) =>
  currency === 'IDR' ? rupiah(minor) : (currency === 'GBP' ? '£' : currency === 'EUR' ? '€' : '$') + fromMinor(minor);

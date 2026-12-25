import { DECIMALS, parseAmount, type Amount } from '@intafaced/ledger-client/money';

/** Reads the venue's JSON answers. It loads nothing that can sign, so the reader of public prices may use it. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const WIRE_AMOUNT = /^(-?\d+)(?:\.(\d+))?$/;

export function str(value: Json | undefined, what: string): string {
  if (typeof value !== 'string') throw new Error(`venue answer: ${what} is not a string`);
  return value;
}

/**
 * External: the exchange writes some figures with more decimals than our amounts hold.
 * Cut toward zero at 18 decimal places (never rounded away from zero); reject anything not a signed decimal string.
 */
export function amt(value: Json | undefined, what: string): Amount {
  const raw = str(value, what);
  const match = WIRE_AMOUNT.exec(raw);
  if (match === null) throw new Error(`venue answer: ${what} is not an amount`);
  const frac = match[2];
  return parseAmount(frac !== undefined && frac.length > DECIMALS ? `${match[1]}.${frac.slice(0, DECIMALS)}` : raw);
}

export function int(value: Json | undefined, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error(`venue answer: ${what} is not a whole number`);
  return value;
}

export function obj(value: Json | undefined, what: string): { [key: string]: Json } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`venue answer: ${what} is not an object`);
  return value;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function arr(value: Json | undefined, what: string): Json[] {
  if (!Array.isArray(value)) throw new Error(`venue answer: ${what} is not a list`);
  return value;
}

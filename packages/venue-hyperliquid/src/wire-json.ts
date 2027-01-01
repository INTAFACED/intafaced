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

/**
 * External: whether a list of waiting orders this long can lack some. The exchange doesn't say when it ends one early. The query
 * `frontendOpenOrders` and the stream `openOrders` name exactly 100 orders of a vault, and not the newest. The stream names at most 2,000 of anybody.
 * Every other list was whole: eighteen people and sub-accounts with 121 to 2,126 orders, one of them on the test network, 1 January 2027. The plain
 * query `openOrders` names all of them, and not which are stops.
 */
export const ordersMayLack = (entries: number): boolean => entries === 100 || entries >= 2_000;

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function arr(value: Json | undefined, what: string): Json[] {
  if (!Array.isArray(value)) throw new Error(`venue answer: ${what} is not a list`);
  return value;
}

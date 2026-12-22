import { parseAmount, type Amount } from '@intafaced/ledger-client/money';

/** Reads the venue's JSON answers. It loads nothing that can sign, so the reader of public prices may use it. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function str(value: Json | undefined, what: string): string {
  if (typeof value !== 'string') throw new Error(`venue answer: ${what} is not a string`);
  return value;
}

export function amt(value: Json | undefined, what: string): Amount {
  return parseAmount(str(value, what));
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

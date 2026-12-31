import { createHash, randomBytes } from 'node:crypto';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
/** An id that follows from another one, so making the same thing twice makes it once. */
export function idFrom(id: string, part: string | number): string {
  const hex = sha256(`get-paid:${id}:${part}`);
  return [hex.slice(0, 8), hex.slice(8, 12), `8${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-');
}
/** The same id of two people is two different ones, so nobody learns from an answer whether an id is in use. */
export const ownId = (whose: string, given: string): string => idFrom(given.toLowerCase(), `by:${whose}`);
/** The number the token takes once. It follows from the payment, so whoever signs again signs the same one. */
export const nonceOf = (paymentId: string): `0x${string}` => `0x${sha256(`get-paid:number:${paymentId}`)}`;
/** What a call asked for. The same id with something else in it is refused. */
export const hashOf = (what: unknown): string => sha256(JSON.stringify(what));
export const keyHash = (key: string): string => `key:${browserOf(key)}`;
/** How a browser is named where a wallet signs for it. The page says the same (`browserOf` in apps/customer/src/next/pay-page/calls.ts). */
export const browserOf = (key: string): string => sha256(`get-paid:buyer:${key}`);
export const newCode = (): string => randomBytes(12).toString('base64url');

import { createHash, randomBytes } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
/** What a call asked for. The same id with something else in it is refused. */
export const hashOf = (what: unknown): string => sha256(JSON.stringify(what));
/** An id that follows from another one, so making the same thing twice makes it once. */
export function idFrom(id: string, part: string | number): string {
  const hex = sha256(`personal-pay:${id}:${part}`);
  return [hex.slice(0, 8), hex.slice(8, 12), `8${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-');
}
/**
 * The id a person chose is theirs: under it they find what they made, and the same one of somebody else's is another one, so that nobody can learn from
 * our answer whether it is in use. Everybody else knows it by the id it has here.
 */
export const ownId = (person: string, given: string): string => idFrom(given.toLowerCase(), `by:${person}`);
/** The number the token takes once. It follows from the payment, so asking again never gives a second one. */
export const nonceOf = (paymentId: string): `0x${string}` => hexOf(`0x${sha256(`personal-pay:number:${paymentId}`)}`);
export const newCode = (): string => randomBytes(18).toString('base64url');

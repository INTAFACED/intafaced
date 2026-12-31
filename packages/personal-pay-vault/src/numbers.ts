import { sha256 as hash, toHex, type Hex } from 'viem';

const sha256 = (text: string): string => hash(toHex(text)).slice(2);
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
/**
 * The number the token takes once. It follows from the payment, so asking again never gives a second one, and whoever signs to have one stopped can work
 * out for themselves that it is that one.
 */
export const nonceOf = (paymentId: string): Hex => `0x${sha256(`personal-pay:number:${paymentId}`)}`;

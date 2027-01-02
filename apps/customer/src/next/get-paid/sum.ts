/** What a price or a payment says. Home needs only this of the words of what is sold by a link (`words.ts`). */

/** "$50", "$1,250.50". Never rounded: what stands below a cent is written out. */
export function sum(amount: string): string {
  const [whole = '0', rest = ''] = amount.split('.');
  const cents = rest.replace(/0+$/, '');
  return `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${cents === '' ? '' : `.${cents.padEnd(2, '0')}`}`;
}
/** The same with its cents always written, as a till does: "$50.00". */
export const sumInCents = (amount: string): string => (sum(amount).includes('.') ? sum(amount) : `${sum(amount)}.00`);

/** Text that begins with 0x, for what takes nothing else. Anything else has been refused before it comes here. */
export function hexOf(text: string): `0x${string}` {
  if (!text.startsWith('0x')) throw new Error('hexOf: this does not begin with 0x');
  return `0x${text.slice(2)}`;
}

/** The same in small letters. Addresses are compared and stored like this. */
export const lowerHex = (text: string): `0x${string}` => hexOf(text.toLowerCase());

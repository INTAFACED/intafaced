import { isHex, type Hex } from 'viem';

/** What came from elsewhere as text. It throws at anything that isn't hex. */
export function hexOf(text: string): Hex {
  if (isHex(text)) return text;
  throw new Error('not hex');
}
export const lowerHex = (text: string): Hex => hexOf(text.toLowerCase());

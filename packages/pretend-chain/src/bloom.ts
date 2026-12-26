import { keccak256, type Address, type Hex } from 'viem';
import { lowerHex, sure } from '@intafaced/feature-kit';

/**
 * The filter in a block's header: 2048 bits, three for each address and each topic of its logs (Ethereum's yellow paper, 4.3.1). It never
 * says "no" to something that is in the block.
 */
export const NO_BLOOM: Hex = `0x${'00'.repeat(256)}`;
const bits = new Map<string, readonly number[]>();
function bitsOf(value: Hex): readonly number[] {
  const known = bits.get(value);
  if (known) return known;
  const hash = keccak256(value);
  const found = [2, 6, 10].map((i) => Number.parseInt(hash.slice(i, i + 4), 16) & 2047);
  if (bits.size > 100_000) bits.clear();
  bits.set(value, found);
  return found;
}
export function bloomOf(logs: readonly { readonly address: Address; readonly topics: readonly Hex[] }[]): Hex {
  if (logs.length === 0) return NO_BLOOM;
  const bytes = new Uint8Array(256);
  for (const log of logs)
    for (const value of [log.address, ...log.topics])
      for (const bit of bitsOf(value)) {
        const at = 255 - (bit >> 3);
        bytes[at] = sure(bytes[at]) | (1 << (bit & 7));
      }
  return `0x${Buffer.from(bytes).toString('hex')}`;
}
/** Whether a filter says "maybe". */
export function maybeIn(bloom: Hex, value: Hex): boolean {
  return bitsOf(lowerHex(value)).every((bit) => {
    const at = 2 + (255 - (bit >> 3)) * 2;
    return ((Number.parseInt(bloom.slice(at, at + 2), 16) >> (bit & 7)) & 1) === 1;
  });
}

import { concatHex, keccak256, hexToBytes, toHex, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { bloomOf as summaryOf, maybeIn } from './chain.js';

/** As a network fills it in (Ethereum's yellow paper, 4.3.1): three bits for each value. */
function bloomOf(values: readonly Hex[]): Hex {
  const bits = new Uint8Array(256);
  for (const value of values) {
    const hash = hexToBytes(keccak256(value));
    for (const i of [0, 2, 4]) {
      const bit = (hash[i]! * 256 + hash[i + 1]!) % 2048;
      bits[255 - Math.floor(bit / 8)]! |= 1 << (bit % 8);
    }
  }
  return toHex(bits);
}
const value = (n: number): Hex => keccak256(toHex(n));

describe("a block's own summary of what happened in it", () => {
  it('never says no to something that is in it', () => {
    for (let round = 0; round < 50; round++) {
      const inside = Array.from({ length: 150 }, (_, i) => value(round * 1_000 + i));
      const bloom = bloomOf(inside);
      for (const v of inside) expect(maybeIn(bloom, v)).toBe(true);
    }
  });
  it('mostly says no to what is not', () => {
    const bloom = bloomOf(Array.from({ length: 50 }, (_, i) => value(i)));
    const wrong = Array.from({ length: 2_000 }, (_, i) => value(10_000 + i)).filter((v) => maybeIn(bloom, v));
    expect(wrong.length).toBeLessThan(40);
    expect(maybeIn(concatHex([toHex(0, { size: 256 })]), value(1))).toBe(false);
  });
});

// Catches: a block called complete although a report in it was left out, or an honest one never called complete.
it('adds up to the summary of a block only when nothing is left out', () => {
  const logs = Array.from({ length: 120 }, (_, i) => ({ address: value(i % 30), topics: [value(1_000 + i), value(2_000 + (i % 7))] }));
  const whole = bloomOf(logs.flatMap(({ address, topics }) => [address, ...topics]));
  expect(summaryOf(logs)).toBe(whole);
  for (const left of [0, 60, 119]) expect(summaryOf(logs.filter((_, i) => i !== left))).not.toBe(whole);
  expect(summaryOf([])).toBe(toHex(0, { size: 256 }));
});

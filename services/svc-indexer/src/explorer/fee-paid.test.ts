import { expect, it } from 'vitest';
import { feePaid } from './fee-paid.js';

const gas = { type: '0x2', gasUsed: '0xca78', effectiveGasPrice: '0x3b9aca00' };
// Catches: a payment that cost $0.08 told as one that cost less, or nothing, because a part of its fee stands in another field.
it.each([
  ['gas alone, as the node says it', gas, 51_832_000_000_000n],
  ['the same, read by viem', { type: 'eip1559', gasUsed: 51_832n, effectiveGasPrice: 1_000_000_000n }, 51_832_000_000_000n],
  ['with the part for the main chain, as on Base', { ...gas, l1Fee: '0x64', operatorFeeScalar: '0x0' }, 51_832_000_000_100n],
  ['with an operator’s fee that the receipt doesn’t sum up', { ...gas, l1Fee: '0x64', operatorFeeConstant: '0x1' }, null],
  ['with blobs', { ...gas, type: '0x3' }, null],
  ['no price in it', { type: '0x2', gasUsed: '0xca78' }, null],
])('says what a transaction cost its sender: %s', (_what, receipt, wei) => {
  expect(feePaid(receipt)).toBe(wei);
});

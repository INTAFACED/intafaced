import { describe, expect, it } from 'vitest';
import { formatUnits, getAddress, isAddress as viemIsAddress, keccak256, stringToHex } from 'viem';
import { moveIdOf } from '../../../next/live/moves/sending/person';
import { checksumAddress, isAddress, keccak256Text } from './address';
import { exactUnits } from './transfer';

const EIP55_VALID = [
  '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
  '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
  '0x0000000000000000000000000000000000000000',
  '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
];

const EIP55_INVALID = [
  '0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAEd',
  '0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED',
  '0X5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
  '5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0x1234',
  '',
  '0xGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG',
];

describe('lightweight address, keccak256, and exactUnits parity with viem', () => {
  // Catches: weakening EIP-55 checksum validation (e.g. accepting all-uppercase or a flipped letter) when validating send destinations without bundling viem in start; types and lint cannot verify EIP-55 nibbles
  it('matches viem isAddress and getAddress across EIP-55 valid, flipped, all-lower, all-upper, and malformed inputs', () => {
    for (const addr of [...EIP55_VALID, ...EIP55_INVALID]) {
      expect(isAddress(addr), addr).toBe(viemIsAddress(addr));
    }
    for (const addr of EIP55_VALID) {
      expect(checksumAddress(addr.toLowerCase()), addr).toBe(getAddress(addr));
    }
  });

  // Catches: changing deterministic Spending payout idempotency keys (moveIdOf), which could cause duplicate payouts across builds; types cannot check Keccak-256 byte equality
  it('matches viem keccak256(stringToHex(...)) byte-for-byte including UTF-8 and preserves moveIdOf', () => {
    for (const input of ['', 'spending-out:0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed:move-1', 'café 🚀']) {
      expect(keccak256Text(input), input).toBe(keccak256(stringToHex(input)).slice(2));
    }
    const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    const id = 'review-42';
    const viemHex = keccak256(stringToHex(`spending-out:${owner.toLowerCase()}:${id}`)).slice(2);
    const expected = [
      viemHex.slice(0, 8),
      viemHex.slice(8, 12),
      `4${viemHex.slice(13, 16)}`,
      `8${viemHex.slice(17, 20)}`,
      viemHex.slice(20, 32),
    ].join('-');
    expect(moveIdOf(owner, id)).toBe(expected);
  });

  // Catches: precision loss, negative-zero, decimals=0, or trailing-zero regressions when formatting raw token units without viem formatUnits; types do not check decimal string formatting
  it('matches viem formatUnits (trimmed) across zero, negative, huge bigint, and decimals=0/6/18/30', () => {
    const cases: Array<[string, number]> = [
      ['0', 0],
      ['0', 6],
      ['-0', 6],
      ['1', 18],
      ['-1', 18],
      ['1000000', 6],
      ['-1000000', 6],
      ['1234500', 6],
      ['-1234500', 6],
      ['00012300', 4],
      ['12345', 0],
      ['999999999999999999999999999999999999999', 18],
      ['-999999999999999999999999999999999999999', 30],
    ];
    for (const [amount, decimals] of cases) {
      const want = formatUnits(BigInt(amount), decimals)
        .replace(/(\.\d*?)0+$/, '$1')
        .replace(/\.$/, '');
      expect(exactUnits(BigInt(amount), decimals), `${amount} (${decimals})`).toBe(want);
    }
  });
});

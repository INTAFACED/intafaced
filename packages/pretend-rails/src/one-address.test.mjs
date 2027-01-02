import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashTypedData } from 'viem';
import { addressWords } from './one-address.mjs';

test('the partner signs the same words that we check (`packages/personal-pay-vault/src/straight.test.ts`)', () => {
  const at = (byte) => `0x${byte.repeat(20)}`;
  const one = { chainId: 84532, token: at('d1'), payment: 'a-1', from: at('a1'), to: at('b2'), units: 5_270_325n, until: 1_800_000_000 };
  assert.equal(hashTypedData(addressWords(one)), '0xd258ad6b279a93b334eaecd602113e8c42b924e3599f7176e0eea050c7db4161');
});

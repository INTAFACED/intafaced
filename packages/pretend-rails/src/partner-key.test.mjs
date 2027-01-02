import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyTypedData } from 'viem';
import { partnerKey } from './partner-key.mjs';

const secret = new Uint8Array(32).fill(7);
const paid = {
  domain: { name: 'Pay once', version: '1', chainId: 84532, verifyingContract: '0x1111111111111111111111111111111111111111' },
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    Paid: [{ name: 'payment', type: 'bytes32' }],
  },
  primaryType: 'Paid',
  message: { payment: `0x${'22'.repeat(32)}` },
};
test('each pretend partner has its own address, always the same, and signs for nobody else', async () => {
  const [one, two] = [partnerKey(secret, 'abroad'), partnerKey(secret, 'rupiah')];
  assert.equal(one.address(), partnerKey(secret, 'abroad').address());
  assert.notEqual(one.address(), two.address());
  const signature = await one.sign(paid);
  assert.equal(await verifyTypedData({ ...paid, address: one.address(), signature }), true);
  assert.equal(await verifyTypedData({ ...paid, address: two.address(), signature }), false);
  const other = { ...paid, message: { payment: `0x${'23'.repeat(32)}` } };
  assert.equal(await verifyTypedData({ ...other, address: one.address(), signature }), false);
});
test('without the signing file there is no partner', () => {
  assert.throws(() => partnerKey(new Uint8Array(0), 'abroad'));
  assert.throws(() => partnerKey(secret, ''));
});

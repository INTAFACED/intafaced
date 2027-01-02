/** An address that a pretend partner gives for one payment, and its signature under it: whose payment, from which wallet, how much and until when. We check
 * the same words in `packages/personal-pay-vault/src/straight.ts`. The partner writes them itself here, as a real one would, and a test on both sides
 * holds the two together. */
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/** Anybody can work out this key from the line below. It is known only on practice networks, so it can say nothing about real dollars. */
export const practicePartner = () => privateKeyToAccount(keccak256(toHex('intafaced/pretend-partner/gives-addresses')));

/** `units`: the exact amount in the token's smallest unit. `until`: in unix seconds. */
export const addressWords = ({ chainId, token, payment, from, to, units, until }) => ({
  domain: { name: 'Address for one payment', version: '1', chainId, verifyingContract: token },
  types: {
    Address: [
      { name: 'payment', type: 'string' },
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
      { name: 'until', type: 'uint256' },
    ],
  },
  primaryType: 'Address',
  message: { payment, from, to, amount: BigInt(units), until: BigInt(until) },
});

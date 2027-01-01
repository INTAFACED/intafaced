/** Whose word a pretend partner's is: a wallet of its own on the practice network, made from the pretend bank's signing file and the partner's name. So every
 * partner has another address, always the same one, and no key is written down anywhere. Nothing here can reach a network with real money: it only signs. */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';

/** `secret`: the bytes of the signing file, as `bank.mjs` reads them. */
export function partnerKey(secret, name) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) throw new Error('Test bank signing file missing');
  if (!/^[a-z0-9-]{1,40}$/.test(name)) throw new Error('A pretend partner has a short name');
  const account = privateKeyToAccount(`0x${createHmac('sha256', secret).update(`pretend partner/${name}/1`).digest('hex')}`);
  return {
    address: () => account.address,
    /** EIP-712, as `paidTypedData`, `notPaidTypedData` and `refundTypedData` write it. */
    sign: ({ domain, types, primaryType, message }) => account.signTypedData({ domain, types, primaryType, message }),
  };
}
export const partnerKeyFrom = (file, name) => partnerKey(readFileSync(file), name);

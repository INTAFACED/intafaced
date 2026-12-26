import { createHash, randomBytes } from 'node:crypto';
import { keccak256, toHex, type Hex } from 'viem';

export { randomUUID as newId } from 'node:crypto';

export const newCode = (): string => randomBytes(18).toString('base64url');
export const newFirmKey = (): string => `pdk_test_${randomBytes(32).toString('base64url')}`;
export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The payout's id on the chain. The contract pays one id of a firm once, whichever version of the list reaches it. */
export const chainPayoutId = (payoutId: string): Hex => keccak256(toHex(`intafaced/payout-desk/payout/v1/${payoutId}`));

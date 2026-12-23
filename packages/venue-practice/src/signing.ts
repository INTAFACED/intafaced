import { hashTypedData, recoverTypedDataAddress, type Hex } from 'viem';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { canonicalIntent, TEST_VENUE_TYPES } from '@intafaced/venue-sim';

/** What a wallet shows as the site it signs for. No real exchange knows this name, so nothing signed here means anything there. */
export const PRACTICE_DOMAIN_NAME = 'INTAFACED Practice';

export function practiceTypedData(
  venueId: string,
  chainId: number,
  {
    account,
    signer,
    intent,
    nonce,
    signedExpiryMs,
  }: Pick<PreparedVenueAction, 'account' | 'signer' | 'intent' | 'nonce' | 'signedExpiryMs'>,
) {
  return {
    domain: { name: PRACTICE_DOMAIN_NAME, version: '1', chainId },
    types: TEST_VENUE_TYPES,
    primaryType: 'Action' as const,
    message: {
      venue: venueId,
      owner: account.owner.toLowerCase(),
      subAccount: account.subAccount ?? '',
      signer: signer.address.toLowerCase(),
      signerRole: signer.role,
      kind: intent.kind,
      payload: canonicalIntent(intent, signedExpiryMs),
      nonce,
    },
  };
}

export type PracticeTypedData = ReturnType<typeof practiceTypedData>;

export const digestOf = (typedData: PracticeTypedData): Hex => hashTypedData(typedData);

const isHex = (value: string): value is Hex => /^0x[0-9a-fA-F]+$/.test(value);

export async function signerOf(typedData: PracticeTypedData, signature: string): Promise<string | null> {
  if (!isHex(signature)) return null;
  try {
    return (await recoverTypedDataAddress({ ...typedData, signature })).toLowerCase();
  } catch {
    return null;
  }
}

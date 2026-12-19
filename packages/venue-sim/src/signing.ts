import { hashTypedData, recoverTypedDataAddress, type Hex } from 'viem';
import { formatAmount, type Amount } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction, VenueIntent } from '@intafaced/venue-contracts';

export const TEST_VENUE_CHAIN_ID = 1_337_000;

export interface TestVenueDomain {
  readonly name: 'INTAFACED TEST venue simulator';
  readonly version: '1';
  readonly chainId: number;
}

export function testVenueDomain(chainId: number = TEST_VENUE_CHAIN_ID): TestVenueDomain {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error(`TEST venue chain id must be a positive integer, got ${chainId}`);
  return { name: 'INTAFACED TEST venue simulator', version: '1', chainId };
}

export const TEST_VENUE_DOMAIN: TestVenueDomain = testVenueDomain();

export const TEST_VENUE_TYPES = {
  Action: [
    { name: 'venue', type: 'string' },
    { name: 'owner', type: 'string' },
    { name: 'subAccount', type: 'string' },
    { name: 'signer', type: 'string' },
    { name: 'signerRole', type: 'string' },
    { name: 'kind', type: 'string' },
    { name: 'payload', type: 'string' },
    { name: 'nonce', type: 'string' },
  ],
} as const;

export interface TestVenueTypedData {
  readonly domain: TestVenueDomain;
  readonly types: typeof TEST_VENUE_TYPES;
  readonly primaryType: 'Action';
  readonly message: {
    readonly venue: string;
    readonly owner: string;
    readonly subAccount: string;
    readonly signer: string;
    readonly signerRole: string;
    readonly kind: string;
    readonly payload: string;
    readonly nonce: string;
  };
}

export function canonicalIntent(intent: VenueIntent, signedExpiryMs?: number): string {
  const plain = (value: unknown): unknown => {
    if (typeof value === 'bigint') return formatAmount(value as Amount);
    if (value instanceof Date) return value.toISOString();
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(plain);
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = plain((value as Record<string, unknown>)[key]);
    return out;
  };
  return JSON.stringify(plain(signedExpiryMs === undefined ? intent : { ...intent, expiresAfter: String(signedExpiryMs) }));
}

export function buildTypedData(
  action: Pick<PreparedVenueAction, 'venueId' | 'account' | 'signer' | 'intent' | 'nonce' | 'signedExpiryMs'>,
  chainId: number = TEST_VENUE_CHAIN_ID,
): TestVenueTypedData {
  const { account, signer, intent } = action;
  return {
    domain: testVenueDomain(chainId),
    types: TEST_VENUE_TYPES,
    primaryType: 'Action',
    message: {
      venue: action.venueId,
      owner: account.owner.toLowerCase(),
      subAccount: account.subAccount ?? '',
      signer: signer.address.toLowerCase(),
      signerRole: signer.role,
      kind: intent.kind,
      payload: canonicalIntent(intent, action.signedExpiryMs),
      nonce: action.nonce,
    },
  };
}

export function digestOf(typedData: TestVenueTypedData): Hex {
  return hashTypedData(typedData);
}

export async function recoverSigner(typedData: TestVenueTypedData, signature: string): Promise<string | null> {
  try {
    const address = await recoverTypedDataAddress({ ...typedData, signature: signature as Hex });
    return address.toLowerCase();
  } catch {
    return null;
  }
}

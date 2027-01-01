import type { TypedDataDocument } from './eip1193';

/**
 * External: Hyperliquid has the owner sign some actions as a hash, in a domain of its own that names chain 1337 on every
 * network. A wallet can show only that hash. So the caller says which action it is, the person reads that, and the
 * signature goes on only when the hash worked out here from the same words is the one to be signed.
 */
export type HashedAction = { readonly nonce: string } & (
  | { readonly kind: 'open_sub_account'; readonly name: string }
  | { readonly kind: 'name_referrer'; readonly code: string }
  | { readonly kind: 'move_sub_account'; readonly direction: 'in' | 'out'; readonly subAccount: string; readonly usdc: string }
);

const DOMAIN_NAME = 'Exchange';
const DOMAIN_TYPES = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

/** The same document whatever order its keys come in. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  return Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, inner]) => [key, canonical(inner)]);
}

/** External: a move between the main account and a sub-account counts whole millionths of a dollar. */
function millionths(usdc: string): number | null {
  const match = /^([0-9]{1,9})(?:\.([0-9]{1,18}))?$/.exec(usdc);
  const fraction = (match?.[2] ?? '').replace(/0+$/, '');
  if (!match || fraction.length > 6) return null;
  const units = Number(match[1]) * 1_000_000 + Number(fraction.padEnd(6, '0'));
  return units > 0 ? units : null;
}

export const isHashed = (typedData: TypedDataDocument): boolean =>
  typedData.primaryType === 'Agent' && typedData.domain.name === DOMAIN_NAME;

/** True only when `typedData` is, field for field, the exchange's own signature for exactly this action. */
export async function signsExactly(typedData: TypedDataDocument, action: HashedAction): Promise<boolean> {
  if (!/^[0-9]{1,16}$/.test(action.nonce)) return false;
  const { actionHash, createSubAccountAction, l1TypedData, setReferrerAction, subAccountTransferAction } =
    await import('@intafaced/venue-hyperliquid/signing');
  let hash: `0x${string}`;
  if (action.kind === 'open_sub_account') hash = actionHash(createSubAccountAction(action.name), null, BigInt(action.nonce));
  else if (action.kind === 'name_referrer') hash = actionHash(setReferrerAction(action.code), null, BigInt(action.nonce));
  else {
    const usd = millionths(action.usdc);
    if (usd === null || !/^0x[0-9a-f]{40}$/.test(action.subAccount)) return false;
    const move = { subAccountUser: action.subAccount, isDeposit: action.direction === 'in', usd };
    hash = actionHash(subAccountTransferAction(move), null, BigInt(action.nonce));
  }
  const { types, ...rest } = l1TypedData(hash);
  const expected = { ...rest, types: { EIP712Domain: DOMAIN_TYPES, ...types } };
  return JSON.stringify(canonical(typedData)) === JSON.stringify(canonical(expected));
}

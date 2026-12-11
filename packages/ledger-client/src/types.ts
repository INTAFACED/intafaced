import { z } from 'zod';
import type { Amount, AmountString } from './money.js';

export const OWNER_TYPES = ['user', 'subaccount', 'module', 'house', 'treasury'] as const;
export type OwnerType = (typeof OWNER_TYPES)[number];

export type OwnerIdSpace = 'uuid' | 'platform';

export const UUID_OWNER_TYPES: readonly OwnerType[] = ['user', 'subaccount'];

/**
 * Lowercase only, on purpose.
 *
 * `550E8400-…` and `550e8400-…` are the same human and two different rows under
 * `accounts_identity_purpose_idx` — the same dual-book failure in different
 * clothing. Postgres renders `uuid` lowercase, `crypto.randomUUID()` emits
 * lowercase and Java's `UUID.toString()` emits lowercase, so the canonical form
 * is the only form anything legitimately produces. Version and variant nibbles
 * are not pinned: rows predating this constraint are not all v4, and refusing
 * them would strand real balances for no safety gain.
 */
export const UUID_OWNER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const PLATFORM_OWNER_ID_PATTERN = /^[a-z][a-z0-9_-]*(:[A-Za-z0-9._-]+)*$/;

export function ownerIdSpace(ownerType: OwnerType): OwnerIdSpace {
  return UUID_OWNER_TYPES.includes(ownerType) ? 'uuid' : 'platform';
}

export function isValidOwnerId(ownerType: OwnerType, ownerId: string): boolean {
  if (ownerIdSpace(ownerType) === 'uuid') return UUID_OWNER_ID_PATTERN.test(ownerId);
  return PLATFORM_OWNER_ID_PATTERN.test(ownerId) && !UUID_OWNER_ID_PATTERN.test(ownerId);
}

export function describeOwnerIdSpace(ownerType: OwnerType): string {
  return ownerIdSpace(ownerType) === 'uuid'
    ? 'a lowercase canonical UUID (identity.users.id / identity.sub_accounts.id)'
    : 'a namespaced platform slug starting with a lowercase letter, e.g. "fees:trade" or "rail:card-sandbox"';
}

export const ACCOUNT_KINDS = ['available', 'hold', 'escrow', 'stake', 'collateral'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const ACCOUNT_KIND_CLASS = {
  available: 'spendable',
  hold: 'locked',
  escrow: 'locked',
  stake: 'locked',
  collateral: 'locked',
} as const satisfies Record<AccountKind, 'spendable' | 'locked'>;

export const LOCK_KIND_LIST: readonly AccountKind[] = ACCOUNT_KINDS.filter((kind) => ACCOUNT_KIND_CLASS[kind] === 'locked');

export const ASSET_KINDS = ['crypto', 'fiat', 'native', 'commodity'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export type Direction = 'debit' | 'credit';

export interface AccountRef {
  readonly ownerType: OwnerType;
  readonly ownerId: string;
  readonly assetId: string;
  readonly kind: AccountKind;
  readonly purpose?: string;
}

export function accountPurpose(ref: AccountRef): string {
  return (ref.purpose ?? '').trim();
}

export interface Account extends AccountRef {
  readonly id: string;
  readonly createdAt: Date;
}

export interface EntryInput {
  readonly account: AccountRef;
  readonly direction: Direction;
  readonly amount: Amount;
}

export interface PostedEntry {
  readonly id: string;
  readonly txId: string;
  readonly accountId: string;
  readonly assetId: string;
  readonly direction: Direction;
  readonly amount: Amount;
  readonly balanceAfter: Amount;
}

export interface PostRequest {
  readonly idempotencyKey: string;
  readonly module: string;
  readonly reason: string;
  readonly entries: readonly EntryInput[];
  readonly meta?: Record<string, unknown>;
  readonly correlationId?: string;
}

export interface LedgerTx {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly module: string;
  readonly reason: string;
  readonly meta: Record<string, unknown>;
  readonly postedAt: Date;
  readonly hash: string;
  readonly previousHash: string | null;
  readonly entries: readonly PostedEntry[];
  readonly assetHashes?: Readonly<Record<string, string>>;
  readonly previousAssetHashes?: Readonly<Record<string, string | null>>;
  readonly crossShardAnchor?: string;
}

export interface Balance {
  readonly account: AccountRef;
  readonly accountId: string;
  readonly amount: Amount;
}

export class LedgerError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'LedgerError';
  }
}

export class UnbalancedTransactionError extends LedgerError {
  constructor(readonly perAsset: Record<string, AmountString>) {
    super(
      `Transaction does not sum to zero per asset: ${Object.entries(perAsset)
        .map(([asset, delta]) => `${asset} off by ${delta}`)
        .join(', ')}`,
      'ledger.unbalanced',
    );
    this.name = 'UnbalancedTransactionError';
  }
}

export class InsufficientFundsError extends LedgerError {
  constructor(
    readonly accountId: string,
    readonly assetId: string,
    readonly requested: AmountString,
    readonly availableBalance: AmountString,
  ) {
    super(`Insufficient ${assetId}: requested ${requested}, available ${availableBalance}`, 'ledger.insufficient_funds');
    this.name = 'InsufficientFundsError';
  }
}

export class InvalidEntryError extends LedgerError {
  constructor(message: string) {
    super(message, 'ledger.invalid_entry');
    this.name = 'InvalidEntryError';
  }
}

export class OwnerIdentitySpaceError extends LedgerError {
  constructor(
    readonly ownerType: OwnerType,
    readonly ownerId: string,
  ) {
    super(
      `owner_type "${ownerType}" requires ${describeOwnerIdSpace(ownerType)}, but got "${ownerId}". ` +
        `An account is never opened for an owner whose identifier space is undeclared: a bigint member id ` +
        `where a user UUID belongs would open a SECOND conformant account for the same human, and every ` +
        `invariant would still report clean (§4.2, ADR 2026-08-02).`,
      'ledger.owner_identity_space',
    );
    this.name = 'OwnerIdentitySpaceError';
  }
}

export const accountRefSchema = z
  .object({
    ownerType: z.enum(OWNER_TYPES),
    ownerId: z.string().min(1),
    assetId: z.string().min(1).max(16),
    kind: z.enum(ACCOUNT_KINDS),
    purpose: z.string().max(128).optional(),
  })
  .superRefine((ref, ctx) => {
    if (isValidOwnerId(ref.ownerType, ref.ownerId)) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['ownerId'],
      message: `owner_type "${ref.ownerType}" requires ${describeOwnerIdSpace(ref.ownerType)} — got "${ref.ownerId}"`,
    });
  });

export const entryInputSchema = z.object({
  account: accountRefSchema,
  direction: z.enum(['debit', 'credit']),
  amount: z.string().regex(/^\d{1,20}(\.\d{1,18})?$/, 'entry amounts are unsigned decimal strings'),
});

export const postRequestSchema = z.object({
  idempotencyKey: z.string().min(8).max(200),
  module: z.string().min(1),
  reason: z.string().min(1),
  entries: z.array(entryInputSchema).min(2),
  meta: z.record(z.string(), z.unknown()).optional(),
  correlationId: z.string().optional(),
});

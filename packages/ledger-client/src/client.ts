import { createHash } from 'node:crypto';
import { formatAmount, isNegative, isZero, sum, type Amount } from './money.js';
import type { PostRecipeCall } from './post-recipe-record.js';
import {
  UnbalancedTransactionError,
  InvalidEntryError,
  OwnerIdentitySpaceError,
  accountPurpose,
  isValidOwnerId,
  LOCK_KIND_LIST,
  type AccountKind,
  type AccountRef,
  type Balance,
  type EntryInput,
  type LedgerTx,
  type PostRequest,
} from './types.js';

export interface LedgerClient {
  postRecipe(call: PostRecipeCall): Promise<LedgerTx>;

  balance(ref: AccountRef): Promise<Balance>;

  balances(ownerType: AccountRef['ownerType'], ownerId: string): Promise<Balance[]>;

  getTx(txId: string): Promise<LedgerTx | null>;

  getTxByKey(idempotencyKey: string): Promise<LedgerTx | null>;
}

export type ReadOnlyLedgerClient = Pick<LedgerClient, 'balance' | 'balances' | 'getTx' | 'getTxByKey'>;

export function readOnly(client: LedgerClient): ReadOnlyLedgerClient {
  return {
    balance: client.balance.bind(client),
    balances: client.balances.bind(client),
    getTx: client.getTx.bind(client),
    getTxByKey: client.getTxByKey.bind(client),
  };
}

export function accountKey(ref: AccountRef): string {
  return `${ref.ownerType}:${ref.ownerId}:${ref.assetId}:${ref.kind}:${accountPurpose(ref)}`;
}

export function signedDelta(entry: EntryInput): Amount {
  return entry.direction === 'debit' ? entry.amount : -entry.amount;
}

export function assertBalanced(entries: readonly EntryInput[]): void {
  if (entries.length < 2) {
    throw new InvalidEntryError('A ledger transaction needs at least two entries — value moves between accounts, never from nowhere');
  }

  const perAsset = new Map<string, Amount>();

  for (const e of entries) {
    if (isNegative(e.amount)) {
      throw new InvalidEntryError(
        `Entry amounts are unsigned; direction carries the sign. Got ${formatAmount(e.amount)} on ${accountKey(e.account)}`,
      );
    }
    if (isZero(e.amount)) {
      throw new InvalidEntryError(`Zero-amount entry on ${accountKey(e.account)} — a movement of nothing is not a movement`);
    }
    perAsset.set(e.account.assetId, (perAsset.get(e.account.assetId) ?? 0n) + signedDelta(e));
  }

  const offenders: Record<string, string> = {};
  for (const [assetId, delta] of perAsset) {
    if (delta !== 0n) offenders[assetId] = formatAmount(delta);
  }

  if (Object.keys(offenders).length > 0) throw new UnbalancedTransactionError(offenders);
}

export const LOCK_KINDS: ReadonlySet<AccountKind> = new Set(LOCK_KIND_LIST);

export function assertPairedLocks(entries: readonly EntryInput[]): void {
  const lockGain = new Map<string, Amount>();
  const availableGiven = new Map<string, Amount>();

  for (const e of entries) {
    const key = `${e.account.ownerType}:${e.account.ownerId}:${e.account.assetId}`;
    const delta = signedDelta(e);

    if (LOCK_KINDS.has(e.account.kind)) {
      if (delta > 0n) lockGain.set(key, (lockGain.get(key) ?? 0n) + delta);
    } else if (e.account.kind === 'available') {
      if (delta < 0n) availableGiven.set(key, (availableGiven.get(key) ?? 0n) - delta);
    } else {
      throw new InvalidEntryError(
        `Unknown account kind "${e.account.kind}" on ${accountKey(e.account)} — a kind outside the lock list is not available ` +
          `and cannot fund a hold, escrow, stake, or collateral (§4.2)`,
      );
    }
  }

  for (const [key, gained] of lockGain) {
    const given = availableGiven.get(key) ?? 0n;
    if (given < gained) {
      throw new InvalidEntryError(
        `Unfunded lock for ${key}: ${formatAmount(gained)} moved into a locked account but only ` +
          `${formatAmount(given)} left the same owner's available balance — locks must be paired with an ` +
          `available counter-entry (§4.2)`,
      );
    }
  }
}

export function assertPurposedHolds(entries: readonly EntryInput[]): void {
  assertPurposedLockKinds(entries, ['hold'], 'hold', 'P0-3, §4.2');
}

export function assertPurposedLocks(entries: readonly EntryInput[]): void {
  assertPurposedLockKinds(entries, LOCK_KIND_LIST, 'lock pot', 'P0-3 / L3-4 / L1-L3-5 / §8.1');
}

function assertPurposedLockKinds(entries: readonly EntryInput[], kinds: readonly string[], label: string, doctrine: string): void {
  for (const entry of entries) {
    if (!kinds.includes(entry.account.kind)) continue;
    const purpose = (entry.account.purpose ?? '').trim();
    if (purpose.length === 0) {
      throw new InvalidEntryError(
        `${label} account for ${entry.account.ownerType}:${entry.account.ownerId} in ${entry.account.assetId} has no purpose — ` +
          `a ${entry.account.kind} must name its claim (e.g. "order:<id>", "trade:<id>", "token:stake:<id>") so one claim cannot spend ` +
          `another's reservation (${doctrine})`,
      );
    }
    // Migration 0008 refuses `legacy:%` at the database. Refuse here too so a
    // MemoryLedger / pure-guard path cannot mint a stamp the DB would reject —
    // and so an adapter never learns the hard way that "legacy:uuid" is not a
    // claim name (0007's temporary backfill prefix, never a product purpose).
    if (purpose.startsWith('legacy:')) {
      throw new InvalidEntryError(
        `${label} account for ${entry.account.ownerType}:${entry.account.ownerId} in ${entry.account.assetId} ` +
          `uses forbidden purpose "${purpose}" — the legacy: prefix was a one-time migration stamp, not a claim ` +
          `(migration 0008 / ${doctrine})`,
      );
    }
  }
}

export function assertAvailableUnpurposed(entries: readonly EntryInput[]): void {
  for (const entry of entries) {
    if (entry.account.kind !== 'available') continue;
    const purpose = entry.account.purpose;
    if (purpose != null && purpose.trim().length > 0) {
      throw new InvalidEntryError(
        `available account for ${entry.account.ownerType}:${entry.account.ownerId} in ${entry.account.assetId} ` +
          `must not carry purpose "${purpose}" — available is fungible; only lock pots name a claim (P0-3 / §4.2)`,
      );
    }
  }
}

export function assertOwnerIdentifierSpace(entries: readonly EntryInput[]): void {
  for (const entry of entries) {
    const { ownerType, ownerId } = entry.account;
    if (!isValidOwnerId(ownerType, ownerId)) throw new OwnerIdentitySpaceError(ownerType, ownerId);
  }
}

export function assertIdempotencyKey(idempotencyKey: string | undefined): void {
  if (!idempotencyKey || idempotencyKey.length < 8) {
    throw new InvalidEntryError('An idempotency key of at least 8 characters is required on every post');
  }
}

export const IDEMPOTENCY_CONFLICT_CODE = 'ledger.idempotency_conflict' as const;

export type IdempotencyConflictMode = 'refuse' | 'detect';

export interface IdempotencyMismatchInfo {
  readonly idempotencyKey: string;
  readonly module: string;
  readonly reason: string;
}

export interface IdempotencyConflictOptions {
  readonly idempotencyConflict?: IdempotencyConflictMode;
  readonly onIdempotencyMismatch?: (info: IdempotencyMismatchInfo) => void;
}

export function postFingerprint(request: Pick<PostRequest, 'module' | 'reason' | 'entries'>): string {
  let canonical: string;
  try {
    const entries = request.entries
      .map((e) =>
        JSON.stringify([
          e.account.ownerType,
          e.account.ownerId,
          e.account.assetId,
          e.account.kind,
          (e.account.purpose ?? '').trim(),
          e.direction,
          typeof e.amount === 'bigint' ? e.amount.toString() : `!${String(e.amount)}`,
        ]),
      )
      .sort();
    canonical = JSON.stringify([request.module, request.reason, entries]);
  } catch {
    canonical = `unreadable:${Math.random()}`;
  }
  return createHash('sha256').update('ledger-post-body-v1\0').update(canonical).digest('hex');
}

const WITHDRAW_META_BOUND = new Set(['withdraw.held', 'withdraw.settled', 'withdraw.reversed']);

export function replayMetaDiffers(posted: Record<string, unknown>, request: Pick<PostRequest, 'module' | 'reason' | 'meta'>): boolean {
  if (request.module !== 'ledger' || !WITHDRAW_META_BOUND.has(request.reason)) return false;
  const asked = request.meta ?? {};
  return ['fee', 'rail'].some((field) => String(posted[field] ?? '') !== String(asked[field] ?? ''));
}

export function assertValidPost(request: PostRequest): void {
  assertIdempotencyKey(request.idempotencyKey);
  assertOwnerIdentifierSpace(request.entries);
  assertBalanced(request.entries);
  assertPairedLocks(request.entries);
  assertPurposedLocks(request.entries);
  assertAvailableUnpurposed(request.entries);
}

export function volumeByAsset(entries: readonly EntryInput[]): Record<string, string> {
  const out: Record<string, Amount> = {};
  for (const e of entries) {
    if (e.direction !== 'debit') continue;
    out[e.account.assetId] = (out[e.account.assetId] ?? 0n) + e.amount;
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, formatAmount(v)]));
}

export function totalDebits(entries: readonly EntryInput[]): Amount {
  return sum(entries.filter((e) => e.direction === 'debit').map((e) => e.amount));
}

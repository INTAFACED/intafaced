import { formatAmount, mulBps, type Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError, LedgerError, isValidOwnerId } from '../types.js';
import { insuranceFund, merchantProceeds, railBoundary } from '../accounts.js';

const MERCHANT_RESERVE_MODULE = 'pay';
export const MERCHANT_RESERVE_UNSET_CODE = 'ledger.merchant_reserve_unset';
export const MERCHANT_RESERVE_NOT_DUE_CODE = 'ledger.merchant_reserve_not_due';
export const MERCHANT_RESERVE_PARTIAL_RELEASE_CODE = 'ledger.merchant_reserve_partial_release';
export const MERCHANT_RESERVE_OVER_USE_CODE = 'ledger.merchant_reserve_over_use';

const KEY_MAX = 200;
const MAX_BPS = 10_000;
const MAX_HOLD_DAYS = 365;
const DAY_MS = 86_400_000;
const WINDOW = /^[^\s]{1,64}$/;
const ASSET = /^[^\s:]{1,16}$/;
const RAIL = /^[A-Za-z0-9._-]{1,64}$/;
const LOSS_ID = /^[^\s:]{1,96}$/;
const LOSS_KINDS = ['chargeback', 'refund'] as const;
const LOSS_KIND_SET: ReadonlySet<string> = new Set(LOSS_KINDS);

export type MerchantReserveLossKind = (typeof LOSS_KINDS)[number];

export type MerchantReserveCover = { readonly to: 'rail'; readonly rail: string } | { readonly to: 'insurance' };

export interface MerchantReserveTerms {
  readonly rollingReserveBps?: number | null;
  readonly holdDays?: number | null;
}

export class MerchantReserveUnsetError extends LedgerError {
  constructor(readonly merchantId: string) {
    super(
      `A rolling reserve for business ${merchantId} cannot be held while its percentage and hold period are blank. ` +
        'Both are the owner’s numbers with no default, so nothing is held until they are set.',
      MERCHANT_RESERVE_UNSET_CODE,
    );
    this.name = 'MerchantReserveUnsetError';
  }
}

export class MerchantReserveNotDueError extends LedgerError {
  constructor(
    readonly window: string,
    readonly releaseDueAt: string,
  ) {
    super(
      `The reserve held from settlement ${window} is not due for release until ${releaseDueAt}. Nothing was posted.`,
      MERCHANT_RESERVE_NOT_DUE_CODE,
    );
    this.name = 'MerchantReserveNotDueError';
  }
}

export class MerchantReservePartialReleaseError extends LedgerError {
  constructor(readonly window: string) {
    super(
      `The reserve held from settlement ${window} is released whole, as what it still holds, never in part. Nothing was posted.`,
      MERCHANT_RESERVE_PARTIAL_RELEASE_CODE,
    );
    this.name = 'MerchantReservePartialReleaseError';
  }
}

export class MerchantReserveOverUseError extends LedgerError {
  constructor(
    readonly window: string,
    readonly amount: string,
    readonly remaining: string,
  ) {
    super(
      `A loss of ${amount} cannot be taken from the reserve held from settlement ${window}, which still holds ${remaining}. ` +
        'Take at most what it holds and cover the rest elsewhere. Nothing was posted.',
      MERCHANT_RESERVE_OVER_USE_CODE,
    );
    this.name = 'MerchantReserveOverUseError';
  }
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requireMerchant(merchantId: unknown): string {
  if (typeof merchantId !== 'string' || !isValidOwnerId('user', merchantId)) {
    throw new InvalidEntryError("merchantId must be the business's id as stored (a lowercase UUID)");
  }
  return merchantId;
}

function requireAsset(assetId: unknown): string {
  if (typeof assetId !== 'string' || !ASSET.test(assetId)) {
    throw new InvalidEntryError('assetId must be at most 16 characters with no spaces or colons');
  }
  return assetId;
}

function requireWindow(window: unknown): string {
  if (typeof window !== 'string' || !WINDOW.test(window)) {
    throw new InvalidEntryError('window must be the settlement window, at most 64 characters with no spaces');
  }
  return window;
}

function requireAmount(name: string, value: unknown): Amount {
  if (typeof value !== 'bigint' || value <= 0n) throw new InvalidEntryError(`${name} must be above zero`);
  return value;
}

function requireInstant(name: string, value: unknown): string {
  if (typeof value !== 'string') throw new InvalidEntryError(`${name} must be an ISO-8601 UTC time`);
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) {
    throw new InvalidEntryError(`${name} must be an ISO-8601 UTC time as toISOString() writes it`);
  }
  return value;
}

function requireKey(key: string): string {
  if (key.length > KEY_MAX) throw new InvalidEntryError(`the post key would be longer than ${KEY_MAX} characters`);
  return key;
}

interface Tranche {
  readonly merchantId: string;
  readonly assetId: string;
  readonly window: string;
}

function tranche(input: { merchantId: unknown; assetId: unknown; window: unknown }): Tranche {
  return { merchantId: requireMerchant(input.merchantId), assetId: requireAsset(input.assetId), window: requireWindow(input.window) };
}

export function merchantReserveAccount(merchantId: string, assetId: string, window: string): AccountRef {
  const t = tranche({ merchantId, assetId, window });
  return {
    ownerType: 'module',
    ownerId: `pay:proceeds:${t.merchantId}`,
    assetId: t.assetId,
    kind: 'hold',
    purpose: `reserve:${t.window}`,
  };
}

function holdKey(t: Tranche): string {
  return `pay.reserve.hold:${t.merchantId}:${t.window}:${t.assetId}`;
}

function releaseKey(t: Tranche): string {
  return `pay.reserve.release:${t.merchantId}:${t.window}:${t.assetId}`;
}

function useKey(t: Tranche, lossKind: MerchantReserveLossKind, lossId: string): string {
  return `pay.reserve.use:${t.merchantId}:${t.window}:${t.assetId}:${lossKind}:${lossId}`;
}

interface ResolvedTerms {
  readonly bps: number;
  readonly holdDays: number;
}

function resolveTerms(merchantId: string, terms: MerchantReserveTerms | null | undefined): ResolvedTerms {
  const bps = terms?.rollingReserveBps ?? null;
  const holdDays = terms?.holdDays ?? null;
  if (bps === null && holdDays === null) throw new MerchantReserveUnsetError(merchantId);
  if (bps === null || holdDays === null) {
    throw new InvalidEntryError('a rolling reserve needs both a percentage and a hold period, or neither');
  }
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_BPS) {
    throw new InvalidEntryError('the reserve must be whole basis points from 0 to 10000');
  }
  if (!Number.isInteger(holdDays) || holdDays < 0 || holdDays > MAX_HOLD_DAYS) {
    throw new InvalidEntryError(`the hold period must be whole days from 0 to ${MAX_HOLD_DAYS}`);
  }
  return { bps, holdDays };
}

export function merchantReserveOf(merchantId: string, settledNet: Amount, terms: MerchantReserveTerms | null | undefined): Amount {
  const { bps } = resolveTerms(requireMerchant(merchantId), terms);
  return mulBps(requireAmount('the settled amount', settledNet), bps, 'floor');
}

export interface MerchantReserveHoldInput {
  readonly merchantId: string;
  readonly assetId: string;
  readonly window: string;
  readonly settledNet: Amount;
  readonly terms: MerchantReserveTerms | null | undefined;
  readonly settledAt: string;
}

export function merchantReserveHold(input: MerchantReserveHoldInput): PostRequest {
  const t = tranche(input);
  const settledNet = requireAmount('the settled amount', input.settledNet);
  const terms = resolveTerms(t.merchantId, input.terms);
  const settledAt = requireInstant('settledAt', input.settledAt);
  const amount = mulBps(settledNet, terms.bps, 'floor');
  if (amount === 0n) throw new InvalidEntryError('the reserve on this settlement rounds to zero; a reserve of zero posts nothing');
  const releaseDueAt = new Date(Date.parse(settledAt) + terms.holdDays * DAY_MS).toISOString();

  return {
    idempotencyKey: requireKey(holdKey(t)),
    module: MERCHANT_RESERVE_MODULE,
    reason: 'pay.reserve.held',
    meta: {
      merchantId: t.merchantId,
      window: t.window,
      assetId: t.assetId,
      settledNet: formatAmount(settledNet),
      reserveBps: terms.bps,
      holdDays: terms.holdDays,
      settledAt,
      releaseDueAt,
    },
    entries: [
      credit(merchantProceeds(t.merchantId, t.assetId), amount),
      debit(merchantReserveAccount(t.merchantId, t.assetId, t.window), amount),
    ],
  };
}

export interface MerchantReserveReleaseInput {
  readonly merchantId: string;
  readonly assetId: string;
  readonly window: string;
  readonly amount: Amount;
  readonly remaining: Amount;
  readonly releaseDueAt: string;
  readonly now: string;
}

export function merchantReserveRelease(input: MerchantReserveReleaseInput): PostRequest {
  const t = tranche(input);
  const amount = requireAmount('the release', input.amount);
  const remaining = requireAmount('what the reserve still holds', input.remaining);
  const releaseDueAt = requireInstant('releaseDueAt', input.releaseDueAt);
  const now = requireInstant('now', input.now);
  if (Date.parse(now) < Date.parse(releaseDueAt)) throw new MerchantReserveNotDueError(t.window, releaseDueAt);
  if (amount !== remaining) throw new MerchantReservePartialReleaseError(t.window);

  return {
    idempotencyKey: requireKey(releaseKey(t)),
    module: MERCHANT_RESERVE_MODULE,
    reason: 'pay.reserve.released',
    meta: { merchantId: t.merchantId, window: t.window, assetId: t.assetId, releaseDueAt },
    entries: [
      credit(merchantReserveAccount(t.merchantId, t.assetId, t.window), amount),
      debit(merchantProceeds(t.merchantId, t.assetId), amount),
    ],
  };
}

export interface MerchantReserveUseInput {
  readonly merchantId: string;
  readonly assetId: string;
  readonly window: string;
  readonly lossKind: MerchantReserveLossKind;
  readonly lossId: string;
  readonly cover: MerchantReserveCover;
  readonly amount: Amount;
  readonly remaining: Amount;
}

function coverAccount(
  cover: MerchantReserveCover | null | undefined,
  assetId: string,
): { account: AccountRef; meta: Record<string, string> } {
  if (cover?.to === 'insurance') return { account: insuranceFund(assetId), meta: { cover: 'insurance' } };
  if (cover?.to === 'rail') {
    if (typeof cover.rail !== 'string' || !RAIL.test(cover.rail)) throw new InvalidEntryError('a loss covered at a rail names the rail');
    return { account: railBoundary(cover.rail, assetId), meta: { cover: 'rail', rail: cover.rail } };
  }
  throw new InvalidEntryError('a loss is covered at the rail that took it or back to the insurance fund that paid it');
}

export function merchantReserveUse(input: MerchantReserveUseInput): PostRequest {
  const t = tranche(input);
  if (!LOSS_KIND_SET.has(input.lossKind)) throw new InvalidEntryError('lossKind must be chargeback or refund');
  if (typeof input.lossId !== 'string' || !LOSS_ID.test(input.lossId)) {
    throw new InvalidEntryError('lossId must be the dispute or refund id, at most 96 characters with no spaces or colons');
  }
  const amount = requireAmount('the loss taken from the reserve', input.amount);
  const remaining = requireAmount('what the reserve still holds', input.remaining);
  const cover = coverAccount(input.cover, t.assetId);
  if (amount > remaining) throw new MerchantReserveOverUseError(t.window, formatAmount(amount), formatAmount(remaining));

  return {
    idempotencyKey: requireKey(useKey(t, input.lossKind, input.lossId)),
    module: MERCHANT_RESERVE_MODULE,
    reason: 'pay.reserve.used',
    meta: { merchantId: t.merchantId, window: t.window, assetId: t.assetId, lossKind: input.lossKind, lossId: input.lossId, ...cover.meta },
    entries: [credit(merchantReserveAccount(t.merchantId, t.assetId, t.window), amount), debit(cover.account, amount)],
  };
}

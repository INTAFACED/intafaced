import type { Sql } from 'postgres';
import { z } from 'zod';
import {
  earnedMerchantFeeKey,
  earnedPartnerFeeKey,
  houseFees,
  merchantClearing,
  merchantFeeReceivableAccount,
  mulBps,
  parseAmount,
  partnerFeeReceivableAccount,
  railBoundary,
  type Amount,
  type LedgerClient,
  type LedgerTx,
} from '@intafaced/ledger-client';
import type { PaymentCustody } from './payment-service.js';
import type { CaptureRailStatus, RailResult } from './rails/rail-adapter.js';
import { writeAudit } from './control/audit.js';

/**
 * Payments left `authorized` after the capture already landed outside this service:
 * - `platform` custody: `payment.capture:<id>` committed in svc-ledger, status update did not.
 * - `merchant_wallet` / `partner` custody (launch money model): the fee post
 *   (`merchantFeeEarn` or `partnerFeeEarn`) committed in svc-ledger, status update did not; or
 *   when the fee rounds to zero (nothing posted), the rail already captured it (proved by
 *   `adapter.queryCapture` or a recorded `rail.capture` event).
 *
 * One bounded pass. It does not call `ledger.post`. Completion is the same
 * function a normal capture runs after its post (`finishBookedCapture`).
 * Two runners: a session try-lock around the pass (a busy lock returns, it does
 * not wait), and the merchant row then the payment row inside each payment's
 * transaction (the capture lock order). One payment's failure is counted and
 * the pass continues. A cursor `(created_at, id)` lets the caller walk past a
 * healthy or mismatched head; a short page returns no cursor so the next run
 * starts again.
 *
 * The HTTP ledger client returns `meta: {}` from `getTx`. Account ids and
 * directions are what prove the booked legs are this payment's expected accounts
 * (clearing/boundary for platform, `fees:pay` and the merchant or partner
 * receivable for outside-custody). A payment with no rail reference is a
 * mismatch, the same as a live capture. Account ids that cannot be read are a
 * mismatch too: there is no rail-reference-only fallback.
 *
 * `off` refuses and reads nothing. A blank limit refuses — this file does not
 * pick a batch size.
 */

export type CaptureReconcileMode = 'off' | 'required';

export type CaptureReconcileErrorCode =
  'pay.capture_reconcile_disabled' | 'pay.capture_reconcile_batch_limit_unset' | 'pay.validation_failed';

export class CaptureReconcileError extends Error {
  constructor(
    message: string,
    readonly code: CaptureReconcileErrorCode,
  ) {
    super(message);
    this.name = 'CaptureReconcileError';
  }
}

/** Resume after this row. `createdAt` is the UTC timestamp the pass returned, microseconds included. */
export interface CaptureReconcileCursor {
  readonly createdAt: string;
  readonly id: string;
}

export interface CaptureReconcileInput {
  readonly limit?: number;
  /**
   * Absent means start at the oldest authorized row. `null` is a bad body,
   * not "start over", and is refused.
   */
  readonly cursor?: CaptureReconcileCursor | null;
}

export interface CaptureReconcileReport {
  readonly busy: boolean;
  readonly examined: number;
  readonly reconciled: number;
  readonly leftAuthorized: number;
  readonly alreadyCaptured: number;
  readonly mismatched: number;
  readonly failed: number;
  /** Last row of a full page. Null when the page was short: the caller starts over. */
  readonly nextCursor: CaptureReconcileCursor | null;
}

/** Payment columns the capture completion path already reads. */
export interface AuthorizedPaymentRow {
  id: string;
  merchant_id: string;
  profile_id: string | null;
  amount: string;
  currency: string;
  method: string;
  rail_adapter: string;
  rail_ref: string | null;
  status: string;
  created_at: Date;
  /** Who holds the payment's money. Absent means `platform` (the custodial layer). */
  custody?: PaymentCustody;
}

export interface BookedCaptureCompletion {
  /** The ledger transaction the capture booked; null for a payment held outside our book whose fee rounds to nothing. */
  readonly ledgerTxId: string | null;
  readonly amount: Amount;
  readonly railRef: string;
  /**
   * When the ledger booked the capture. The reconciler passes it into the
   * intake guard so the cap period is that instant, not the run.
   */
  readonly postedAt?: Date;
  /** Funds hold the rail reported on this capture, when present, so recovery restores `funds.pending`. */
  readonly funds?: RailResult['funds'];
}

/** Account ids `balance(railBoundary)` and `balance(merchantClearing)` returned. Empty means the book has no id yet. */
export interface CaptureAccountIds {
  readonly railBoundaryAccountId: string;
  readonly merchantClearingAccountId: string;
}

/** Account ids `balance(houseFees)` and `balance(receivable)` returned for a fee-only outside-custody capture. */
export interface FeeCaptureAccountIds {
  readonly houseFeesAccountId: string;
  readonly receivableAccountId: string;
}

export interface CaptureReconcileDeps {
  readonly sql: Sql;
  readonly ledger: Pick<LedgerClient, 'getTxByKey' | 'balance'>;
  readonly lockMerchant: (tx: Sql, merchantId: string) => Promise<void>;
  readonly complete: (tx: Sql, row: AuthorizedPaymentRow, booked: BookedCaptureCompletion) => Promise<{ status: string }>;
  readonly onReconciled?: (view: { status: string }) => void;
  /**
   * Fee rate (in bps) an outside-custody payment books at capture: business pricing/default for `merchant_wallet`,
   * partner contract rate for `partner`. When `asOf` is supplied (the ledger booking instant), returns the rate
   * effective at that instant when pricing history is recorded. Required when reconciling outside-custody rows.
   */
  readonly feeBpsFor?: (
    tx: Sql,
    row: Pick<AuthorizedPaymentRow, 'merchant_id' | 'rail_adapter' | 'custody'>,
    asOf?: Date,
  ) => Promise<number>;
  /** Ask the rail whether an authorization has already been captured (for zero-fee outside-custody recovery). */
  readonly queryRailCapture?: (railAdapter: string, railRef: string) => Promise<CaptureRailStatus>;
}

export interface CaptureReconcileLog {
  warn: (fields: Record<string, unknown>, message: string) => void;
}

const noopLog: CaptureReconcileLog = { warn: () => undefined };
let reconcileLog: CaptureReconcileLog = noopLog;

/** Wired from the service log at boot. A throw here must not stop the pass. */
export function setCaptureReconcileLogger(log: CaptureReconcileLog): void {
  reconcileLog = log;
}

export function resetCaptureReconcileLoggerForTests(): void {
  reconcileLog = noopLog;
}

function safeWarn(fields: Record<string, unknown>, message: string): void {
  try {
    reconcileLog.warn(fields, message);
  } catch {
    // A broken logger must not stop the pass or undo a decision already committed.
  }
}

/** Session advisory lock for this job. Not a commercial magnitude. */
export const CAPTURE_RECONCILE_LOCK_A = 7411;
export const CAPTURE_RECONCILE_LOCK_B = 2075;

/**
 * A reserved postgres.js connection can run `BEGIN` (the driver allows it
 * there, and does not attach `begin` to that handle). The row lock is the
 * total order, so read committed queues instead of aborting the pass.
 */
async function inReservedTransaction<T>(conn: Sql, fn: (tx: Sql) => Promise<T>): Promise<T> {
  await conn`BEGIN ISOLATION LEVEL READ COMMITTED`;
  try {
    const result = await fn(conn);
    await conn`COMMIT`;
    return result;
  } catch (error) {
    await conn`ROLLBACK`.catch(() => undefined);
    throw error;
  }
}

/** The ceiling the other internal jobs already use. A request past it is refused, not shrunk. */
const MAX_BATCH = 500;

const CURSOR_AT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:?\d{2})?$/;
const PAYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function captureIdempotencyKey(paymentId: string): string {
  return `payment.capture:${paymentId.toLowerCase()}`;
}

/** The ledger key `capture()` posts for this payment's custody mode. */
export function captureLedgerKey(payment: { id: string; custody?: PaymentCustody; rail_adapter: string }): string {
  const custody = payment.custody ?? 'platform';
  const id = payment.id.toLowerCase();
  if (custody === 'merchant_wallet') return earnedMerchantFeeKey('pay', id);
  if (custody === 'partner') return earnedPartnerFeeKey(payment.rail_adapter, id);
  return captureIdempotencyKey(id);
}

export function captureAccountsVerifiable(accounts: CaptureAccountIds): boolean {
  return accounts.railBoundaryAccountId !== '' && accounts.merchantClearingAccountId !== '';
}

function feeCaptureAccountsVerifiable(accounts: FeeCaptureAccountIds): boolean {
  return (
    accounts.houseFeesAccountId !== '' &&
    accounts.receivableAccountId !== '' &&
    accounts.houseFeesAccountId !== accounts.receivableAccountId
  );
}

/**
 * The two legs `recipes.paymentCapture` books: credit the rail boundary, debit merchant clearing.
 * Any other account or direction is a different movement under this payment's key.
 */
function entriesOnCaptureAccounts(entries: LedgerTx['entries'], accounts: CaptureAccountIds): boolean {
  if (entries.length !== 2) return false;
  let credit = false;
  let debit = false;
  for (const entry of entries) {
    if (entry.direction === 'credit' && entry.accountId === accounts.railBoundaryAccountId) {
      if (credit) return false;
      credit = true;
    } else if (entry.direction === 'debit' && entry.accountId === accounts.merchantClearingAccountId) {
      if (debit) return false;
      debit = true;
    } else {
      return false;
    }
  }
  return credit && debit;
}

/**
 * The two legs `recipes.merchantFeeEarn` / `recipes.partnerFeeEarn` book: debit `fees:pay`,
 * credit the business or partner fee receivable account.
 */
function entriesOnFeeAccounts(entries: LedgerTx['entries'], accounts: FeeCaptureAccountIds): boolean {
  if (entries.length !== 2) return false;
  let debit = false;
  let credit = false;
  for (const entry of entries) {
    if (entry.direction === 'debit' && entry.accountId === accounts.houseFeesAccountId) {
      if (debit) return false;
      debit = true;
    } else if (entry.direction === 'credit' && entry.accountId === accounts.receivableAccountId) {
      if (credit) return false;
      credit = true;
    } else {
      return false;
    }
  }
  return debit && credit;
}

/**
 * The booked capture is this payment's, for this amount, on this merchant's
 * clearing account and this rail's boundary account. The payment must already
 * have a rail reference: a live capture refuses without one, and so does this.
 */
export function matchBookedCapture(
  row: AuthorizedPaymentRow,
  booked: LedgerTx,
  accounts: CaptureAccountIds,
): BookedCaptureCompletion | null {
  if ((row.custody ?? 'platform') !== 'platform') return null;
  // Same refusal as capture(): no rail reference, no completion. Do not borrow
  // the ledger meta's rail reference to fill one in.
  if (!row.rail_ref) return null;
  const key = captureIdempotencyKey(row.id);
  if (booked.idempotencyKey !== key || booked.module !== 'pay' || booked.reason !== 'payment.captured') return null;
  if (booked.entries.length === 0) return null;
  let authorized: Amount;
  try {
    authorized = parseAmount(row.amount);
  } catch {
    return null;
  }
  if (authorized <= 0n) return null;
  for (const entry of booked.entries) {
    if (entry.assetId !== row.currency || entry.amount !== authorized) return null;
  }
  const metaPayment = booked.meta?.paymentId;
  if (typeof metaPayment === 'string' && metaPayment.toLowerCase() !== row.id.toLowerCase()) return null;
  const metaRail = booked.meta?.railRef;
  if (typeof metaRail === 'string' && metaRail !== row.rail_ref) return null;

  const postedAt = booked.postedAt;
  if (!(postedAt instanceof Date) || !Number.isFinite(postedAt.getTime())) return null;

  if (!captureAccountsVerifiable(accounts) || !entriesOnCaptureAccounts(booked.entries, accounts)) return null;
  return { ledgerTxId: booked.id, amount: authorized, railRef: row.rail_ref, postedAt };
}

export interface ExpectedFeeCapture {
  readonly accounts: FeeCaptureAccountIds;
  readonly expectedFeeBps: number;
}

/**
 * The booked fee-only capture is this outside-custody payment's (`merchant_wallet` or `partner`),
 * for this payment's expected fee, in this asset, on `fees:pay` and this merchant's or partner's
 * receivable account. Strict parity with `matchBookedCapture`.
 */
export function matchBookedFeeCapture(
  row: AuthorizedPaymentRow,
  booked: LedgerTx,
  expected: ExpectedFeeCapture,
): BookedCaptureCompletion | null {
  const { accounts, expectedFeeBps } = expected;
  const custody = row.custody ?? 'platform';
  if (custody !== 'merchant_wallet' && custody !== 'partner') return null;
  if (!row.rail_ref) return null;
  if (!Number.isInteger(expectedFeeBps) || expectedFeeBps < 0 || expectedFeeBps > 10_000) return null;

  const key = captureLedgerKey(row);
  const expectedReason = custody === 'merchant_wallet' ? 'merchant_fee.earned' : 'partner_fee.earned';
  if (booked.idempotencyKey !== key || booked.module !== 'pay' || booked.reason !== expectedReason) return null;
  if (booked.entries.length === 0) return null;

  let authorized: Amount;
  try {
    authorized = parseAmount(row.amount);
  } catch {
    return null;
  }
  if (authorized <= 0n) return null;

  const expectedFee = mulBps(authorized, expectedFeeBps, 'floor');
  if (expectedFee <= 0n) return null;

  for (const entry of booked.entries) {
    if (entry.assetId !== row.currency || entry.amount !== expectedFee) return null;
  }

  const metaPayment = booked.meta?.paymentId;
  if (metaPayment !== undefined && (typeof metaPayment !== 'string' || metaPayment.toLowerCase() !== row.id.toLowerCase())) return null;
  if (custody === 'merchant_wallet') {
    const metaMerchant = booked.meta?.merchantId;
    if (metaMerchant !== undefined && (typeof metaMerchant !== 'string' || metaMerchant.toLowerCase() !== row.merchant_id.toLowerCase())) {
      return null;
    }
  } else {
    const metaPartner = booked.meta?.partnerId;
    if (metaPartner !== undefined && (typeof metaPartner !== 'string' || metaPartner !== row.rail_adapter)) return null;
  }
  const metaGross = booked.meta?.grossAmount;
  if (metaGross !== undefined) {
    if (typeof metaGross !== 'string') return null;
    let parsedGross: Amount;
    try {
      parsedGross = parseAmount(metaGross);
    } catch {
      return null;
    }
    if (parsedGross !== authorized) return null;
  }
  const metaRate = booked.meta?.rateBps;
  if (metaRate !== undefined && (typeof metaRate !== 'number' || metaRate !== expectedFeeBps)) return null;

  const postedAt = booked.postedAt;
  if (!(postedAt instanceof Date) || !Number.isFinite(postedAt.getTime())) return null;

  if (!feeCaptureAccountsVerifiable(accounts) || !entriesOnFeeAccounts(booked.entries, accounts)) return null;
  return { ledgerTxId: booked.id, amount: authorized, railRef: row.rail_ref, postedAt };
}

/**
 * A zero-fee outside-custody capture proved by the rail's own capture query: exact rail reference,
 * authorized amount, asset and capture timestamp. Never matches when a positive fee is owed.
 */
export function matchZeroFeeRailCapture(
  row: AuthorizedPaymentRow,
  queried: CaptureRailStatus,
  expectedFeeBps: number,
): BookedCaptureCompletion | null {
  const custody = row.custody ?? 'platform';
  if (custody !== 'merchant_wallet' && custody !== 'partner') return null;
  if (!row.rail_ref) return null;
  if (!Number.isInteger(expectedFeeBps) || expectedFeeBps < 0 || expectedFeeBps > 10_000) return null;
  if (queried.status !== 'captured') return null;

  let authorized: Amount;
  try {
    authorized = parseAmount(row.amount);
  } catch {
    return null;
  }
  if (authorized <= 0n || mulBps(authorized, expectedFeeBps, 'floor') !== 0n) return null;
  if (queried.railRef !== row.rail_ref || queried.assetId !== row.currency || queried.amount !== authorized) return null;
  if (!(queried.at instanceof Date) || !Number.isFinite(queried.at.getTime())) return null;

  return {
    ledgerTxId: null,
    amount: authorized,
    railRef: row.rail_ref,
    postedAt: queried.at,
    ...(queried.funds ? { funds: queried.funds } : {}),
  };
}

/**
 * A zero-fee outside-custody capture proved by a recorded `rail.capture` event on this payment:
 * exact `ok: true`, `status: 'captured'`, `railRef`, `amount`, `assetId` and valid timestamp.
 */
export function matchZeroFeeRailCaptureEvent(
  row: AuthorizedPaymentRow,
  payload: Record<string, unknown>,
  expectedFeeBps: number,
): BookedCaptureCompletion | null {
  const custody = row.custody ?? 'platform';
  if (custody !== 'merchant_wallet' && custody !== 'partner') return null;
  if (!row.rail_ref) return null;
  if (!Number.isInteger(expectedFeeBps) || expectedFeeBps < 0 || expectedFeeBps > 10_000) return null;

  if (payload.ok !== true || payload.status !== 'captured') return null;
  if (typeof payload.railRef !== 'string' || payload.railRef !== row.rail_ref) return null;
  if (typeof payload.assetId !== 'string' || payload.assetId !== row.currency) return null;
  if (typeof payload.amount !== 'string' || typeof payload.at !== 'string') return null;

  let authorized: Amount;
  let captured: Amount;
  try {
    authorized = parseAmount(row.amount);
    captured = parseAmount(payload.amount);
  } catch {
    return null;
  }
  if (authorized <= 0n || captured !== authorized || mulBps(authorized, expectedFeeBps, 'floor') !== 0n) return null;

  const at = new Date(payload.at);
  if (!Number.isFinite(at.getTime())) return null;
  return { ledgerTxId: null, amount: authorized, railRef: row.rail_ref, postedAt: at };
}

async function expectedCaptureAccounts(
  ledger: Pick<LedgerClient, 'balance'>,
  row: { merchant_id: string; currency: string; rail_adapter: string },
): Promise<CaptureAccountIds> {
  const boundary = await ledger.balance(railBoundary(row.rail_adapter, row.currency));
  const clearing = await ledger.balance(merchantClearing(row.merchant_id, row.currency));
  return { railBoundaryAccountId: boundary.accountId, merchantClearingAccountId: clearing.accountId };
}

async function expectedFeeAccounts(
  ledger: Pick<LedgerClient, 'balance'>,
  row: { custody: 'merchant_wallet' | 'partner'; merchant_id: string; currency: string; rail_adapter: string },
): Promise<FeeCaptureAccountIds> {
  const fees = await ledger.balance(houseFees('pay', row.currency));
  const receivable = await ledger.balance(
    row.custody === 'merchant_wallet'
      ? merchantFeeReceivableAccount('pay', row.merchant_id, row.currency)
      : partnerFeeReceivableAccount(row.rail_adapter, row.currency),
  );
  return { houseFeesAccountId: fees.accountId, receivableAccountId: receivable.accountId };
}

function assertBatchLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new CaptureReconcileError(
      'capture reconcile batch size is unset. Blank refuses — never a default. Pass a positive integer (50 is allowed if explicit).',
      'pay.capture_reconcile_batch_limit_unset',
    );
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH) {
    throw new CaptureReconcileError(`limit must be an integer 1..${MAX_BATCH}, got ${limit}`, 'pay.validation_failed');
  }
  return limit;
}

function assertCursor(cursor: unknown): CaptureReconcileCursor | null {
  if (cursor === undefined) return null;
  if (cursor === null || typeof cursor !== 'object' || Array.isArray(cursor)) {
    throw new CaptureReconcileError('cursor is not an object', 'pay.validation_failed');
  }
  const createdAt = (cursor as { createdAt?: unknown }).createdAt;
  const id = (cursor as { id?: unknown }).id;
  // Type-check before any string method. A number here used to throw and surface as 500.
  if (typeof createdAt !== 'string' || !CURSOR_AT.test(createdAt)) {
    throw new CaptureReconcileError('cursor.createdAt is not an instant', 'pay.validation_failed');
  }
  // `Date.parse` only keeps milliseconds. The cursor string keeps the microseconds
  // Postgres stored, and that string is what the next query casts.
  const millisecond = createdAt.replace(/(\.\d{3})\d+/, '$1');
  if (!Number.isFinite(Date.parse(millisecond))) {
    throw new CaptureReconcileError('cursor.createdAt is not an instant', 'pay.validation_failed');
  }
  if (typeof id !== 'string' || !PAYMENT_ID.test(id)) {
    throw new CaptureReconcileError('cursor.id is not a payment id', 'pay.validation_failed');
  }
  return { createdAt, id };
}

/**
 * The cron body, checked before a connection is reserved. A missing cursor
 * starts at the oldest row. `null`, a non-object, or a non-string `createdAt`
 * is refused here so the route can answer 400 instead of letting a method
 * throw on the wrong shape.
 */
export function captureReconcileInputFromBody(body: unknown): CaptureReconcileInput {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new CaptureReconcileError('reconcile body is not an object', 'pay.validation_failed');
  }
  const record = body as { limit?: unknown; cursor?: unknown };
  const input: { limit?: number; cursor?: CaptureReconcileCursor } = {};
  if ('limit' in record) input.limit = record.limit as number;
  if ('cursor' in record) {
    const cursor = assertCursor(record.cursor);
    if (cursor) input.cursor = cursor;
  }
  return input;
}

interface Candidate {
  id: string;
  merchant_id: string;
  amount: string;
  currency: string;
  rail_adapter: string;
  rail_ref: string | null;
  custody: PaymentCustody;
  cursor_at: string;
}

type OneOutcome =
  | { kind: 'left' }
  | { kind: 'already' }
  | { kind: 'reconciled'; view: { status: string } }
  | { kind: 'mismatch'; paymentId: string; merchantId: string; merchantStatus: string };

const BUSY: CaptureReconcileReport = {
  busy: true,
  examined: 0,
  reconciled: 0,
  leftAuthorized: 0,
  alreadyCaptured: 0,
  mismatched: 0,
  failed: 0,
  nextCursor: null,
};

export async function runCaptureReconcile(
  deps: CaptureReconcileDeps,
  input: CaptureReconcileInput,
  mode: CaptureReconcileMode,
): Promise<CaptureReconcileReport> {
  if (mode !== 'required') {
    throw new CaptureReconcileError(
      'PAY_CAPTURE_RECONCILE is off. The reconciler moves nothing until an owner sets it to required.',
      'pay.capture_reconcile_disabled',
    );
  }
  const limit = assertBatchLimit(input.limit);
  const cursor = assertCursor(input.cursor);

  const conn = await deps.sql.reserve();
  let examined = 0;
  let reconciled = 0;
  let leftAuthorized = 0;
  let alreadyCaptured = 0;
  let mismatched = 0;
  let failed = 0;
  let nextCursor: CaptureReconcileCursor | null = null;
  try {
    const [lock] = await conn<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_lock(${CAPTURE_RECONCILE_LOCK_A}, ${CAPTURE_RECONCILE_LOCK_B}) AS locked
    `;
    if (lock?.locked !== true) return BUSY;
    try {
      const candidates = cursor
        ? await conn<Candidate[]>`
            SELECT id, merchant_id, amount, currency, rail_adapter, rail_ref, custody,
                   to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
              FROM pay.payments
             WHERE status = 'authorized'
               AND (created_at, id) > (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)
             ORDER BY created_at, id
             LIMIT ${limit}
          `
        : await conn<Candidate[]>`
            SELECT id, merchant_id, amount, currency, rail_adapter, rail_ref, custody,
                   to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
              FROM pay.payments
             WHERE status = 'authorized'
             ORDER BY created_at, id
             LIMIT ${limit}
          `;
      examined = candidates.length;
      if (examined === limit) {
        const last = candidates[candidates.length - 1]!;
        nextCursor = { createdAt: last.cursor_at, id: last.id };
      }
      for (const candidate of candidates) {
        try {
          const outcome = await reconcileOne(deps, conn, candidate);
          if (outcome.kind === 'left') leftAuthorized += 1;
          else if (outcome.kind === 'already') alreadyCaptured += 1;
          else if (outcome.kind === 'mismatch') {
            mismatched += 1;
            safeWarn(
              {
                event: 'payment.capture_reconcile_mismatch',
                paymentId: outcome.paymentId,
                merchantId: outcome.merchantId,
                merchantStatus: outcome.merchantStatus,
              },
              'authorized payment capture key does not match this payment',
            );
          } else {
            reconciled += 1;
            try {
              deps.onReconciled?.(outcome.view);
            } catch (error) {
              safeWarn(
                {
                  event: 'payment.capture_reconcile_notice_failed',
                  paymentId: candidate.id,
                  err: error instanceof Error ? error.message : 'capture notice failed',
                },
                'capture reconcile notice failed after the payment was captured',
              );
            }
          }
        } catch (error) {
          failed += 1;
          safeWarn(
            {
              event: 'payment.capture_reconcile_failed',
              paymentId: candidate.id,
              err: error instanceof Error ? error.message : 'capture reconcile failed',
            },
            'capture reconcile left the payment authorized',
          );
        }
      }
    } finally {
      await conn`SELECT pg_advisory_unlock(${CAPTURE_RECONCILE_LOCK_A}, ${CAPTURE_RECONCILE_LOCK_B})`;
    }
  } finally {
    conn.release();
  }

  return { busy: false, examined, reconciled, leftAuthorized, alreadyCaptured, mismatched, failed, nextCursor };
}

const IdRow = z.object({ id: z.string() });
const MerchantIdRow = z.object({ merchant_id: z.string() });
const MerchantStatusRow = z.object({ status: z.string() });
const RailCapturePayloadRow = z.object({ payload: z.record(z.string(), z.unknown()) });
const LockedAuthorizedPaymentRow = z.object({
  id: z.string(),
  merchant_id: z.string(),
  profile_id: z.string().nullable(),
  amount: z.string(),
  currency: z.string(),
  method: z.string(),
  rail_adapter: z.string(),
  rail_ref: z.string().nullable(),
  status: z.string(),
  created_at: z.instanceof(Date),
  custody: z.enum(['platform', 'merchant_wallet', 'partner']),
});

/**
 * One mismatch row per ledger transaction (or per payment when there is no ledger transaction,
 * as on a zero-fee outside-custody capture). The pass lock is held, so the existence check
 * and the insert cannot race another runner. A later pass sees the row and does not append again.
 */
async function writeMismatchAuditOnce(
  tx: Sql,
  row: AuthorizedPaymentRow,
  detail: { readonly ledgerTxId: string | null; readonly key: string | null; readonly merchantStatus: string },
): Promise<void> {
  const existing = IdRow.array().parse(
    detail.ledgerTxId !== null
      ? await tx`
          SELECT id FROM pay.control_audit
           WHERE kind = 'payment.capture_reconcile_mismatch'
             AND after->>'ledgerTxId' = ${detail.ledgerTxId}
           LIMIT 1
        `
      : await tx`
          SELECT id FROM pay.control_audit
           WHERE kind = 'payment.capture_reconcile_mismatch'
             AND after->>'paymentId' = ${row.id}
             AND after->>'ledgerTxId' IS NULL
           LIMIT 1
        `,
  );
  if (existing.length > 0) return;
  await writeAudit(tx, {
    scope: 'merchant',
    scopeId: row.merchant_id,
    merchantId: row.merchant_id,
    kind: 'payment.capture_reconcile_mismatch',
    outcome: 'mismatch',
    actorId: 'system:capture_reconcile',
    reason: 'booked capture does not match this authorization',
    before: { status: detail.merchantStatus },
    after: { paymentId: row.id, ledgerTxId: detail.ledgerTxId, idempotencyKey: detail.key },
  });
}

async function latestRailCaptureEvent(sql: Sql, paymentId: string): Promise<Record<string, unknown> | null> {
  const rows = RailCapturePayloadRow.array().parse(
    await sql`
      SELECT payload
        FROM pay.payment_events
       WHERE payment_id = ${paymentId}
         AND event = 'rail.capture'
         AND payload->>'ok' = 'true'
         AND payload->>'status' = 'captured'
       ORDER BY seq DESC
       LIMIT 1
    `,
  );
  return rows[0]?.payload ?? null;
}

async function requireFeeBps(
  deps: CaptureReconcileDeps,
  conn: Sql,
  input: { readonly row: Pick<AuthorizedPaymentRow, 'merchant_id' | 'rail_adapter' | 'custody'>; readonly asOf?: Date },
): Promise<number> {
  if (!deps.feeBpsFor) throw new Error('capture reconciler cannot verify outside-custody fee without feeBpsFor');
  return deps.feeBpsFor(conn, input.row, input.asOf);
}

async function recordMismatch(
  tx: Sql,
  row: AuthorizedPaymentRow,
  detail: { readonly ledgerTxId: string | null; readonly key: string | null },
): Promise<OneOutcome> {
  const statusRows = MerchantStatusRow.array().parse(await tx`SELECT status FROM pay.merchants WHERE id = ${row.merchant_id}`);
  const merchantStatus = statusRows[0]?.status ?? 'missing';
  await writeMismatchAuditOnce(tx, row, { ledgerTxId: detail.ledgerTxId, key: detail.key, merchantStatus });
  return { kind: 'mismatch', paymentId: row.id, merchantId: row.merchant_id, merchantStatus };
}

async function inLockedAuthorizedPayment(
  deps: CaptureReconcileDeps,
  conn: Sql,
  input: { readonly paymentId: string; readonly run: (tx: Sql, row: AuthorizedPaymentRow) => Promise<OneOutcome> },
): Promise<OneOutcome> {
  return inReservedTransaction(conn, async (tx) => {
    const peek = MerchantIdRow.array().parse(await tx`SELECT merchant_id FROM pay.payments WHERE id = ${input.paymentId}`);
    const merchantId = peek[0]?.merchant_id;
    if (!merchantId) throw new Error(`Payment ${input.paymentId} disappeared during reconcile`);
    // Merchant row, then payment row. The same order capture uses, so the two cannot deadlock.
    await deps.lockMerchant(tx, merchantId);
    const locked = LockedAuthorizedPaymentRow.array().parse(
      await tx`
        SELECT id, merchant_id, profile_id, amount, currency, method, rail_adapter, rail_ref, status, created_at, custody
          FROM pay.payments WHERE id = ${input.paymentId} FOR UPDATE
      `,
    );
    const row = locked[0];
    if (!row) throw new Error(`Payment ${input.paymentId} disappeared during reconcile`);
    if (row.status !== 'authorized') return { kind: 'already' };
    return input.run(tx, row);
  });
}

async function reconcileOne(deps: CaptureReconcileDeps, conn: Sql, candidate: Candidate): Promise<OneOutcome> {
  const custody: PaymentCustody = candidate.custody ?? 'platform';
  const key = captureLedgerKey({ id: candidate.id, custody, rail_adapter: candidate.rail_adapter });
  const booked = await deps.ledger.getTxByKey(key);

  if (custody === 'platform') {
    if (!booked) return { kind: 'left' };
    const accounts = await expectedCaptureAccounts(deps.ledger, candidate);
    return inLockedAuthorizedPayment(deps, conn, {
      paymentId: candidate.id,
      run: async (tx, row) => {
        const sameIdentity =
          (row.custody ?? 'platform') === 'platform' &&
          row.merchant_id === candidate.merchant_id &&
          row.currency === candidate.currency &&
          row.rail_adapter === candidate.rail_adapter;
        const ids = sameIdentity ? accounts : await expectedCaptureAccounts(deps.ledger, row);
        const match = matchBookedCapture(row, booked, ids);
        if (!match) return recordMismatch(tx, row, { ledgerTxId: booked.id, key });
        const view = await deps.complete(tx, row, match);
        await writeAudit(tx, {
          scope: 'merchant',
          scopeId: row.merchant_id,
          merchantId: row.merchant_id,
          kind: 'payment.capture_reconciled',
          outcome: 'reconciled',
          actorId: 'system:capture_reconcile',
          reason: 'authorized payment already had a ledger capture key',
          before: { status: 'authorized' },
          after: { paymentId: row.id, ledgerTxId: match.ledgerTxId, idempotencyKey: key },
        });
        return { kind: 'reconciled', view };
      },
    });
  }

  if (booked) {
    const feeAccounts = await expectedFeeAccounts(deps.ledger, {
      custody,
      merchant_id: candidate.merchant_id,
      currency: candidate.currency,
      rail_adapter: candidate.rail_adapter,
    });
    const partnerRailStatus =
      custody === 'partner' && candidate.rail_ref && deps.queryRailCapture
        ? await deps.queryRailCapture(candidate.rail_adapter, candidate.rail_ref)
        : null;
    return inLockedAuthorizedPayment(deps, conn, {
      paymentId: candidate.id,
      run: async (tx, row) => {
        const rowCustody: PaymentCustody = row.custody ?? 'platform';
        if (rowCustody !== 'merchant_wallet' && rowCustody !== 'partner') return { kind: 'left' };
        const feeBps = await requireFeeBps(deps, tx, { row, asOf: booked.postedAt });
        const sameIdentity =
          rowCustody === custody &&
          row.merchant_id === candidate.merchant_id &&
          row.currency === candidate.currency &&
          row.rail_adapter === candidate.rail_adapter;
        const ids = sameIdentity
          ? feeAccounts
          : await expectedFeeAccounts(deps.ledger, {
              custody: rowCustody,
              merchant_id: row.merchant_id,
              currency: row.currency,
              rail_adapter: row.rail_adapter,
            });
        const matched = matchBookedFeeCapture(row, booked, { accounts: ids, expectedFeeBps: feeBps });
        if (!matched) return recordMismatch(tx, row, { ledgerTxId: booked.id, key });
        const funds =
          rowCustody === 'partner' &&
          partnerRailStatus?.status === 'captured' &&
          partnerRailStatus.railRef === row.rail_ref &&
          partnerRailStatus.funds?.state === 'pending'
            ? partnerRailStatus.funds
            : undefined;
        const match: BookedCaptureCompletion = funds ? { ...matched, funds } : matched;
        const view = await deps.complete(tx, row, match);
        await writeAudit(tx, {
          scope: 'merchant',
          scopeId: row.merchant_id,
          merchantId: row.merchant_id,
          kind: 'payment.capture_reconciled',
          outcome: 'reconciled',
          actorId: 'system:capture_reconcile',
          reason: 'authorized outside-custody payment already had a ledger fee key',
          before: { status: 'authorized' },
          after: { paymentId: row.id, ledgerTxId: match.ledgerTxId, idempotencyKey: key },
        });
        return { kind: 'reconciled', view };
      },
    });
  }

  const candidateFeeBps = await requireFeeBps(deps, conn, { row: candidate });
  const candidateAuthorized = parseAmount(candidate.amount);
  if (candidateAuthorized <= 0n || mulBps(candidateAuthorized, candidateFeeBps, 'floor') > 0n) {
    return { kind: 'left' };
  }

  const railCapture =
    candidate.rail_ref && deps.queryRailCapture ? await deps.queryRailCapture(candidate.rail_adapter, candidate.rail_ref) : null;
  const candidateRailEvent = railCapture?.status === 'captured' ? null : await latestRailCaptureEvent(conn, candidate.id);
  if (railCapture?.status !== 'captured' && !candidateRailEvent) return { kind: 'left' };

  return inLockedAuthorizedPayment(deps, conn, {
    paymentId: candidate.id,
    run: async (tx, row) => {
      const rowCustody: PaymentCustody = row.custody ?? 'platform';
      if (rowCustody !== 'merchant_wallet' && rowCustody !== 'partner') return { kind: 'left' };

      const feeBps = await requireFeeBps(deps, tx, { row });
      const authorized = parseAmount(row.amount);
      if (authorized <= 0n || mulBps(authorized, feeBps, 'floor') > 0n) return { kind: 'left' };

      let match: BookedCaptureCompletion | null;
      let source: 'rail.query_capture' | 'rail.capture_event';
      if (railCapture?.status === 'captured' && row.rail_adapter === candidate.rail_adapter && row.rail_ref === candidate.rail_ref) {
        match = matchZeroFeeRailCapture(row, railCapture, feeBps);
        source = 'rail.query_capture';
      } else {
        const eventPayload = await latestRailCaptureEvent(tx, row.id);
        if (!eventPayload) return { kind: 'left' };
        match = matchZeroFeeRailCaptureEvent(row, eventPayload, feeBps);
        source = 'rail.capture_event';
      }

      if (!match) return recordMismatch(tx, row, { ledgerTxId: null, key: null });
      const view = await deps.complete(tx, row, match);
      await writeAudit(tx, {
        scope: 'merchant',
        scopeId: row.merchant_id,
        merchantId: row.merchant_id,
        kind: 'payment.capture_reconciled',
        outcome: 'reconciled',
        actorId: 'system:capture_reconcile',
        reason: 'authorized zero-fee outside-custody payment was already captured at the rail',
        before: { status: 'authorized' },
        after: { paymentId: row.id, ledgerTxId: null, idempotencyKey: null, source },
      });
      return { kind: 'reconciled', view };
    },
  });
}

import { z } from 'zod';
import {
  LEDGER_ACK_INVALID_MESSAGE,
  createLedgerTransport,
  parseAmount,
  postRecipeOverTransport,
  type AccountRef,
  type Amount,
  type Direction,
  type LedgerTx,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { recipePosterOver, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

/**
 * Budget for svc-ledger's `postRecipe` door and original-key receipt verification reads.
 *
 * The affiliate payout (`postAffiliatePayout`) posts a sweep then a payout for each leg of the plan, one after another.
 * The plan is at most `MAX_PAYOUT_TIER_DEPTH` (5) legs, so at most 10 posts. NO database transaction is open around any
 * of them: the plan is read first, the single-use approval is consumed, then the posts run. So the budget protects the
 * caller (an operator's `affiliates.payout` call, or a producer service's best-effort `/internal/affiliates/payout`
 * waiting on identity) and the connection pool, not an idle-in-transaction timer (the shared `createDb` default is 60s;
 * svc-identity's own pool in `index.ts` sets none, so there is no tighter config to anchor to).
 *
 *   - postRecipe: 10s per attempt, 2 retries, 25s for the whole call including backoffs. Retrying is safe because the
 *     same body is the same recipe key, which the ledger answers with the original transaction (every key is derived from
 *     the fee event and the beneficiary row, never from a clock), or refuses a different body (`ledger.idempotency_conflict`).
 *
 * Worst case for a full plan is 10 x 25s, which only a ledger that is down for the whole fan-out reaches; the first post
 * that exhausts its budget throws and stops the fan-out, so a dead ledger costs one 25s budget, not ten. A crash or throw
 * mid-fan-out leaves the tree partially paid, and re-running the same plan completes it paying nobody twice (the keys).
 */
const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;

/** One booked entry from a ledger receipt — real fields only, never invented entry id or zero balanceAfter. */
export type VerifiedReceiptEntry = {
  readonly accountId: string;
  readonly assetId: string;
  readonly direction: Direction;
  readonly amount: Amount;
};

/** Original-key transaction receipt returned by receipt lookup — real fields only, never invented id or balanceAfter. */
export type VerifiedTxReceipt = {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly module: string;
  readonly reason: string;
  readonly hash: string;
  readonly postedAt: Date;
  readonly entries: readonly VerifiedReceiptEntry[];
};

/**
 * Narrow ledger capability for svc-identity's affiliate payouts:
 *   - `postRecipe`: post named recipes (`sweepFeesToRewards`, `rewardPay`) with strict entry validation;
 *   - `getTxReceiptByKey`: read-only original-key receipt lookup to reconcile lost acknowledgements;
 *   - `resolveAccountId`: read-only account-id resolution for receipt account matching (discards balance amounts).
 *
 * Deliberately exposes NO raw `post`, NO `balance`, NO `balances`, and NO arbitrary `getTx`: svc-identity
 * stores no balances and never reads balance amounts.
 */
export interface AffiliatePayoutLedger extends RecipePoster {
  getTxReceiptByKey(idempotencyKey: string): Promise<VerifiedTxReceipt | null>;
  resolveAccountId(ref: AccountRef): Promise<string | null>;
}

const nonBlank = (what: string) => z.string().refine((s) => s.trim() !== '', what);

const txByKeyWire = z.discriminatedUnion('found', [
  z.object({ found: z.literal(false) }),
  z.object({
    found: z.literal(true),
    txId: nonBlank('txId'),
    hash: nonBlank('hash'),
    postedAt: z.string(),
    module: z.string(),
    reason: z.string(),
  }),
]);

const txByIdWire = z.discriminatedUnion('found', [
  z.object({ found: z.literal(false) }),
  z.object({
    found: z.literal(true),
    txId: nonBlank('txId'),
    idempotencyKey: nonBlank('idempotencyKey'),
    hash: nonBlank('hash'),
    postedAt: z.string(),
    module: z.string(),
    reason: z.string(),
    entries: z
      .array(
        z.object({
          accountId: nonBlank('accountId'),
          assetId: nonBlank('assetId'),
          direction: z.enum(['debit', 'credit']),
          amount: nonBlank('amount'),
        }),
      )
      .min(2),
  }),
]);

const accountIdWire = z.object({ accountId: z.string(), amount: z.string() });

function parseIsoInstant(value: string): Date | null {
  const at = new Date(value);
  return Number.isFinite(at.getTime()) && at.toISOString() === value ? at : null;
}

function assertValidPostReceipt(tx: LedgerTx): LedgerTx {
  if (tx.id.trim() === '' || tx.idempotencyKey.trim() === '' || tx.hash.trim() === '') {
    throw new Error(LEDGER_ACK_INVALID_MESSAGE);
  }
  if (!(tx.postedAt instanceof Date) || !Number.isFinite(tx.postedAt.getTime())) {
    throw new Error(LEDGER_ACK_INVALID_MESSAGE);
  }
  if (tx.entries.length < 2) {
    throw new Error(LEDGER_ACK_INVALID_MESSAGE);
  }
  for (const entry of tx.entries) {
    if (
      entry.id.trim() === '' ||
      entry.txId !== tx.id ||
      entry.accountId.trim() === '' ||
      entry.assetId.trim() === '' ||
      entry.amount <= 0n
    ) {
      throw new Error(LEDGER_ACK_INVALID_MESSAGE);
    }
  }
  return tx;
}

const LOOKUP_INVALID_MESSAGE = 'svc-ledger answered a transaction receipt lookup malformed';

function lookupError(path: string, detail: string): Error {
  return new Error(`${LOOKUP_INVALID_MESSAGE} (${path}: ${detail})`);
}

/**
 * svc-identity's client for svc-ledger: the shared signed transport for `postRecipe`,
 * original-key receipt reconciliation (`txByKey` -> `txById`), and account-id resolution.
 *
 * §0.6 / §2: svc-identity stores no balances and owns none of the balance graph. The one money path it has is the
 * affiliate / IB fan-out: it names a recipe (`sweepFeesToRewards`, `rewardPay`) and its inputs, and the ledger builds the
 * post. svc-identity never assembles entries, holds no raw `post`, and never exposes balance amounts.
 *
 * Service credentials (§2, L2-6): the shared transport signs the exact bytes it sends, once per attempt, so a captured
 * header stops working after the skew window and a service-only signature cannot be replayed against another body.
 *
 * Both post acknowledgements and receipt lookups require real booked entries with non-blank accountId and assetId, and
 * never invent entry IDs, blank fields, or zero `balanceAfter`.
 */
export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode },
): AffiliatePayoutLedger {
  const callTransport = createLedgerTransport({
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-identity', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    // Resolved per call, not captured at construction: whatever instruments or replaces the global `fetch` after this
    // client is built (telemetry, a test door) still sees every ledger call.
    fetch: (input, init) => globalThis.fetch(input, init),
    ...POST_BUDGET,
  });

  return {
    async postRecipe(call: PostRecipeCall): Promise<LedgerTx> {
      const tx = await postRecipeOverTransport(callTransport, call);
      return assertValidPostReceipt(tx);
    },

    async getTxReceiptByKey(idempotencyKey: string): Promise<VerifiedTxReceipt | null> {
      const keyParsed = txByKeyWire.safeParse(await callTransport<unknown>('/trpc/txByKey', { idempotencyKey }));
      if (!keyParsed.success) throw lookupError('/trpc/txByKey', keyParsed.error.issues[0]?.message ?? 'invalid');
      if (!keyParsed.data.found) return null;
      const keyMeta = keyParsed.data;
      const keyPostedAt = parseIsoInstant(keyMeta.postedAt);
      if (!keyPostedAt) throw lookupError('/trpc/txByKey', 'postedAt is not an ISO instant');

      const idParsed = txByIdWire.safeParse(await callTransport<unknown>('/trpc/txById', { txId: keyMeta.txId }));
      if (!idParsed.success) throw lookupError('/trpc/txById', idParsed.error.issues[0]?.message ?? 'invalid');
      if (!idParsed.data.found) {
        throw new Error(`svc-ledger inconsistent: txByKey found ${keyMeta.txId} for the key but txById did not`);
      }
      const detail = idParsed.data;
      if (detail.txId !== keyMeta.txId) {
        throw lookupError('/trpc/txById', 'answered a different txId');
      }
      if (detail.idempotencyKey !== idempotencyKey) {
        throw new Error(
          `svc-ledger inconsistent: txByKey found ${keyMeta.txId} for the key but txById says it was booked under another key`,
        );
      }
      if (
        detail.hash !== keyMeta.hash ||
        detail.module !== keyMeta.module ||
        detail.reason !== keyMeta.reason ||
        detail.postedAt !== keyMeta.postedAt
      ) {
        throw lookupError('/trpc/txById', 'disagreed with txByKey metadata');
      }
      const postedAt = parseIsoInstant(detail.postedAt);
      if (!postedAt) throw lookupError('/trpc/txById', 'postedAt is not an ISO instant');

      let entries: VerifiedReceiptEntry[];
      try {
        entries = detail.entries.map((e) => {
          const amount = parseAmount(e.amount);
          if (amount <= 0n) throw new Error('non-positive entry amount');
          return {
            accountId: e.accountId,
            assetId: e.assetId,
            direction: e.direction,
            amount,
          };
        });
      } catch (error) {
        throw lookupError('/trpc/txById', error instanceof Error ? error.message : 'bad entry amount');
      }

      return {
        id: detail.txId,
        idempotencyKey: detail.idempotencyKey,
        module: detail.module,
        reason: detail.reason,
        hash: detail.hash,
        postedAt,
        entries,
      };
    },

    async resolveAccountId(ref: AccountRef): Promise<string | null> {
      const parsed = accountIdWire.safeParse(await callTransport<unknown>('/trpc/balance', ref));
      if (!parsed.success) throw lookupError('/trpc/balance', parsed.error.issues[0]?.message ?? 'invalid');
      const id = parsed.data.accountId.trim();
      return id === '' ? null : id;
    },
  };
}

/**
 * In-process `AffiliatePayoutLedger` over `MemoryLedger` for unit tests: posts with the same `postRecipeRequest`
 * builder as svc-ledger's door, reads receipts by original key with real fields only, and resolves account IDs.
 */
export function affiliatePayoutLedgerOver(ledger: MemoryLedgerBook): AffiliatePayoutLedger {
  const poster = recipePosterOver(ledger);
  return {
    postRecipe: (call: PostRecipeCall): Promise<LedgerTx> => poster.postRecipe(call),
    getTxReceiptByKey: async (idempotencyKey: string): Promise<VerifiedTxReceipt | null> => {
      const tx = await ledger.getTxByKey(idempotencyKey);
      if (!tx) return null;
      return {
        id: tx.id,
        idempotencyKey: tx.idempotencyKey,
        module: tx.module,
        reason: tx.reason,
        hash: tx.hash,
        postedAt: tx.postedAt,
        entries: tx.entries.map((e) => ({
          accountId: e.accountId,
          assetId: e.assetId,
          direction: e.direction,
          amount: e.amount,
        })),
      };
    },
    resolveAccountId: async (ref: AccountRef): Promise<string | null> => {
      const bal = await ledger.balance(ref);
      const id = bal.accountId.trim();
      return id === '' ? null : id;
    },
  };
}

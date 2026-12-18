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

const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;

export type VerifiedReceiptEntry = {
  readonly accountId: string;
  readonly assetId: string;
  readonly direction: Direction;
  readonly amount: Amount;
};

export type VerifiedTxReceipt = {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly module: string;
  readonly reason: string;
  readonly hash: string;
  readonly postedAt: Date;
  readonly entries: readonly VerifiedReceiptEntry[];
};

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

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AffiliatePayoutLedger {
  const callTransport = createLedgerTransport({
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-identity', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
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

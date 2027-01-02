import { createHash } from 'node:crypto';
import { formatAmount, type Amount } from './money.js';
import {
  IDEMPOTENCY_CONFLICT_CODE,
  POSTING_REVERSED_CODE,
  accountKey,
  assertIdempotencyKey,
  assertValidPost,
  postFingerprint,
  replayMetaDiffers,
  signedDelta,
  type IdempotencyConflictOptions,
  type LedgerClient,
} from './client.js';
import {
  InsufficientFundsError,
  LedgerError,
  type Account,
  type AccountRef,
  type Balance,
  type LedgerTx,
  type PostRequest,
  type PostedEntry,
} from './types.js';
import { assetIds, crossShardAnchor, hashAssetTx } from './sharding.js';
import { balanceAllowed, heldForRefusal } from './accounts.js';
import { POST_ATTEMPTS_FIELD, stampPostAttempts } from './post-outcome.js';
import { postRecipeRequest, type PostRecipeCall } from './post-recipe-record.js';
import { OPERATOR_REVERSAL_REASON } from './recipes/operator-reverse.js';

export type MemoryLedgerBook = Pick<MemoryLedger, 'post' | 'balance' | 'balances' | 'getTx' | 'getTxByKey'>;

export class MemoryLedger implements LedgerClient {
  private readonly accounts = new Map<string, Account>();
  private readonly balancesByAccountId = new Map<string, Amount>();
  private readonly txs = new Map<string, LedgerTx>();
  private readonly txByKey = new Map<string, string>();
  private readonly fingerprintByKey = new Map<string, string>();

  constructor(private readonly options: IdempotencyConflictOptions = {}) {}
  private readonly txOrder: string[] = [];
  private tip: string | null = null;
  private readonly assetTips = new Map<string, string>();

  async postRecipe(call: PostRecipeCall): Promise<LedgerTx> {
    return this.post(postRecipeRequest(call).request);
  }

  async post(request: PostRequest): Promise<LedgerTx> {
    try {
      return await this.postOnce(request);
    } catch (err) {
      if (err !== null && typeof err === 'object' && !(POST_ATTEMPTS_FIELD in err)) stampPostAttempts(err, 1);
      throw err;
    }
  }

  /** The reversal that keeps this booking out of the books now. A reversal made by mistake is reversed itself, and then the booking stands. */
  private takenBackBy(booked: string): LedgerTx | null {
    const reversalOf = (id: string) => this.journal().find((tx) => tx.reason === OPERATOR_REVERSAL_REASON && tx.meta['reverses'] === id);
    let out: LedgerTx | null = null;
    for (let next = reversalOf(booked); next; next = reversalOf(next.id)) out = out === null ? next : null;
    return out;
  }

  private async postOnce(request: PostRequest): Promise<LedgerTx> {
    assertIdempotencyKey(request.idempotencyKey);

    const existingId = this.txByKey.get(request.idempotencyKey);
    if (existingId) {
      const existing = this.txs.get(existingId);
      if (!existing) throw new LedgerError('Idempotency index corrupted', 'ledger.corrupt_index');
      if (this.fingerprintByKey.get(request.idempotencyKey) !== postFingerprint(request) || replayMetaDiffers(existing.meta, request)) {
        if ((this.options.idempotencyConflict ?? 'refuse') === 'refuse') {
          throw new LedgerError(
            `Idempotency key ${request.idempotencyKey} already booked a different movement; a retry must carry the same body`,
            IDEMPOTENCY_CONFLICT_CODE,
          );
        }
        try {
          this.options.onIdempotencyMismatch?.({ idempotencyKey: request.idempotencyKey, module: request.module, reason: request.reason });
        } catch {}
      }
      const reversal = this.takenBackBy(existing.id);
      if (reversal)
        throw new LedgerError(
          `${request.idempotencyKey} was booked as ${existing.id} and taken back by reversal ${reversal.id}; it is not in the books, and nothing was booked now`,
          POSTING_REVERSED_CODE,
        );
      return existing;
    }

    assertValidPost(request);

    const staged = new Map<string, Amount>();
    const pendingAccounts = new Map<string, Account>();
    const postedEntries: PostedEntry[] = [];
    const txId = crypto.randomUUID();

    for (const entry of request.entries) {
      const key = accountKey(entry.account);
      const live = this.accounts.get(key);
      const account = this.stageAccount(entry.account, pendingAccounts);
      const held = live ? (this.balancesByAccountId.get(live.id) ?? 0n) : 0n;
      const current = staged.get(account.id) ?? held;
      const next = current + signedDelta(entry);

      if (!balanceAllowed(entry.account, next)) {
        throw new InsufficientFundsError(
          live?.id ?? '',
          entry.account.assetId,
          formatAmount(entry.amount),
          formatAmount(heldForRefusal(entry.account, held)),
        );
      }

      staged.set(account.id, next);
      postedEntries.push({
        id: crypto.randomUUID(),
        txId,
        accountId: account.id,
        assetId: entry.account.assetId,
        direction: entry.direction,
        amount: entry.amount,
        balanceAfter: next,
      });
    }

    const postedAt = new Date();
    const previousHash = this.tip;
    const previousAssetHashes: Record<string, string | null> = {};
    const assetHashes: Record<string, string> = {};
    for (const assetId of assetIds({ entries: postedEntries })) {
      const prior = this.assetTips.get(assetId) ?? null;
      previousAssetHashes[assetId] = prior;
      assetHashes[assetId] = hashAssetTx(
        { id: txId, module: request.module, reason: request.reason, postedAt, entries: postedEntries },
        assetId,
        prior,
      );
    }
    for (const [assetId, hash] of Object.entries(assetHashes)) this.assetTips.set(assetId, hash);
    const anchor = crossShardAnchor(assetHashes);
    const tx: LedgerTx = {
      id: txId,
      idempotencyKey: request.idempotencyKey,
      module: request.module,
      reason: request.reason,
      meta: request.meta ?? {},
      postedAt,
      previousHash,
      hash: hashTxV2(
        {
          id: txId,
          idempotencyKey: request.idempotencyKey,
          module: request.module,
          reason: request.reason,
          meta: request.meta ?? {},
          postedAt,
          entries: postedEntries,
          assetHashes,
          previousAssetHashes,
          crossShardAnchor: anchor,
        },
        previousHash,
      ),
      entries: postedEntries,
      assetHashes,
      previousAssetHashes,
      crossShardAnchor: anchor,
    };

    for (const [key, account] of pendingAccounts) this.accounts.set(key, account);
    for (const [accountId, balance] of staged) this.balancesByAccountId.set(accountId, balance);
    this.txs.set(tx.id, tx);
    this.txByKey.set(tx.idempotencyKey, tx.id);
    this.fingerprintByKey.set(tx.idempotencyKey, postFingerprint(request));
    this.txOrder.push(tx.id);
    this.tip = tx.hash;

    return tx;
  }

  async balance(ref: AccountRef): Promise<Balance> {
    const account = this.accounts.get(accountKey(ref));
    if (!account) return { account: ref, accountId: '', amount: 0n };
    return { account: ref, accountId: account.id, amount: this.balancesByAccountId.get(account.id) ?? 0n };
  }

  async balances(ownerType: AccountRef['ownerType'], ownerId: string): Promise<Balance[]> {
    const out: Balance[] = [];
    for (const account of this.accounts.values()) {
      if (account.ownerType !== ownerType || account.ownerId !== ownerId) continue;
      out.push({
        account,
        accountId: account.id,
        amount: this.balancesByAccountId.get(account.id) ?? 0n,
      });
    }
    return out;
  }

  async getTx(txId: string): Promise<LedgerTx | null> {
    return this.txs.get(txId) ?? null;
  }

  async getTxByKey(idempotencyKey: string): Promise<LedgerTx | null> {
    const id = this.txByKey.get(idempotencyKey);
    return id ? (this.txs.get(id) ?? null) : null;
  }

  journal(): LedgerTx[] {
    return this.txOrder.map((id) => this.txs.get(id)!).filter(Boolean);
  }

  reconcile(): { ok: true } | { ok: false; drift: Array<{ accountId: string; live: string; replayed: string }> } {
    const replayed = new Map<string, Amount>();
    for (const tx of this.journal()) {
      for (const entry of tx.entries) {
        const delta = entry.direction === 'debit' ? entry.amount : -entry.amount;
        replayed.set(entry.accountId, (replayed.get(entry.accountId) ?? 0n) + delta);
      }
    }

    const drift: Array<{ accountId: string; live: string; replayed: string }> = [];
    const ids = new Set([...this.balancesByAccountId.keys(), ...replayed.keys()]);
    for (const id of ids) {
      const live = this.balancesByAccountId.get(id) ?? 0n;
      const rep = replayed.get(id) ?? 0n;
      if (live !== rep) drift.push({ accountId: id, live: formatAmount(live), replayed: formatAmount(rep) });
    }

    return drift.length === 0 ? { ok: true } : { ok: false, drift };
  }

  verifyChain(): { ok: true } | { ok: false; brokenAt: string } {
    let previous: string | null = null;
    const priorAssetTip = new Map<string, string>();
    for (const tx of this.journal()) {
      const version = hashTxVersion(tx.hash);
      if (version === null) return { ok: false, brokenAt: tx.id };
      const expected: string =
        version === 1
          ? hashTxV1(
              {
                id: tx.id,
                module: tx.module,
                reason: tx.reason,
                postedAt: tx.postedAt,
                entries: tx.entries,
                assetHashes: tx.assetHashes,
                previousAssetHashes: tx.previousAssetHashes,
                crossShardAnchor: tx.crossShardAnchor,
              },
              previous,
            )
          : hashTxV2(
              {
                id: tx.id,
                idempotencyKey: tx.idempotencyKey,
                module: tx.module,
                reason: tx.reason,
                meta: tx.meta,
                postedAt: tx.postedAt,
                entries: tx.entries,
                assetHashes: tx.assetHashes,
                previousAssetHashes: tx.previousAssetHashes,
                crossShardAnchor: tx.crossShardAnchor,
              },
              previous,
            );
      if (tx.previousHash !== previous || tx.hash !== expected) return { ok: false, brokenAt: tx.id };
      if (tx.assetHashes !== undefined || tx.previousAssetHashes !== undefined || tx.crossShardAnchor !== undefined) {
        if (tx.assetHashes === undefined || tx.previousAssetHashes === undefined) return { ok: false, brokenAt: tx.id };
        const linked = new Set<string>([...assetIds(tx), ...Object.keys(tx.assetHashes), ...Object.keys(tx.previousAssetHashes)]);
        for (const assetId of linked) {
          const priorTip = priorAssetTip.get(assetId) ?? null;
          const claimedParent = tx.previousAssetHashes[assetId] ?? null;
          if (claimedParent !== priorTip) return { ok: false, brokenAt: tx.id };
          const storedAsset = tx.assetHashes[assetId];
          const expectedAsset = hashAssetTx(tx, assetId, priorTip);
          if (storedAsset !== expectedAsset) return { ok: false, brokenAt: tx.id };
          priorAssetTip.set(assetId, storedAsset);
        }
        if (tx.crossShardAnchor !== crossShardAnchor(tx.assetHashes)) return { ok: false, brokenAt: tx.id };
      }
      previous = tx.hash;
    }
    return { ok: true };
  }

  totalsByAsset(): Record<string, string> {
    const totals = new Map<string, Amount>();
    for (const account of this.accounts.values()) {
      const balance = this.balancesByAccountId.get(account.id) ?? 0n;
      totals.set(account.assetId, (totals.get(account.assetId) ?? 0n) + balance);
    }
    return Object.fromEntries([...totals].map(([asset, total]) => [asset, formatAmount(total)]));
  }

  private stageAccount(ref: AccountRef, pending: Map<string, Account>): Account {
    const key = accountKey(ref);
    const existing = this.accounts.get(key) ?? pending.get(key);
    if (existing) return existing;

    const account: Account = { ...ref, id: crypto.randomUUID(), createdAt: new Date() };
    pending.set(key, account);
    return account;
  }
}

export const TX_HASH_V2_PREFIX = 'v2:' as const;

const HEX_64 = /^[0-9a-f]{64}$/;
const V2_HEX_64 = /^v2:[0-9a-f]{64}$/;

export function hashTxVersion(hash: string): 1 | 2 | null {
  if (HEX_64.test(hash)) return 1;
  if (V2_HEX_64.test(hash)) return 2;
  return null;
}

function canonicalJsonObject(src: object): Record<string, unknown> {
  const entries = new Map<string, unknown>(Object.entries(src));
  const out: Record<string, unknown> = {};
  for (const key of [...entries.keys()].sort()) {
    const child = entries.get(key);
    if (child === undefined) continue;
    Object.defineProperty(out, key, {
      value: canonicalJsonValue(child),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return out;
}

function canonicalJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if ('toJSON' in value && typeof value.toJSON === 'function') {
    return canonicalJsonValue(value.toJSON());
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicalJsonValue(item)));
  }
  return canonicalJsonObject(value);
}

export function canonicalMeta(meta?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (!meta) return {};
  return canonicalJsonObject(meta);
}

export interface HashableTx {
  id: string;
  idempotencyKey?: string;
  module: string;
  reason: string;
  meta?: Readonly<Record<string, unknown>>;
  postedAt: Date;
  entries: readonly PostedEntry[];
  assetHashes?: Readonly<Record<string, string>>;
  previousAssetHashes?: Readonly<Record<string, string | null>>;
  crossShardAnchor?: string;
}

export interface HashableTxV2 extends HashableTx {
  idempotencyKey: string;
}

export function hashTxV1(tx: HashableTx, previousHash: string | null): string {
  const body: {
    id: string;
    module: string;
    reason: string;
    postedAt: string;
    entries: Array<{ accountId: string; assetId: string; direction: PostedEntry['direction']; amount: string }>;
    assetHashes?: Readonly<Record<string, string>>;
    previousAssetHashes?: Readonly<Record<string, string | null>>;
    crossShardAnchor?: string;
  } = {
    id: tx.id,
    module: tx.module,
    reason: tx.reason,
    postedAt: tx.postedAt.toISOString(),
    entries: tx.entries.map((e) => ({
      accountId: e.accountId,
      assetId: e.assetId,
      direction: e.direction,
      amount: formatAmount(e.amount),
    })),
  };
  if (tx.assetHashes !== undefined) body.assetHashes = tx.assetHashes;
  if (tx.previousAssetHashes !== undefined) body.previousAssetHashes = tx.previousAssetHashes;
  if (tx.crossShardAnchor !== undefined) body.crossShardAnchor = tx.crossShardAnchor;

  const canonical = JSON.stringify(body);

  return createHash('sha256')
    .update(previousHash ?? '')
    .update(' ')
    .update(canonical)
    .digest('hex');
}

export function hashTxV2(tx: HashableTxV2, previousHash: string | null): string {
  const body: {
    v: 2;
    id: string;
    idempotencyKey: string;
    module: string;
    reason: string;
    meta: Record<string, unknown>;
    postedAt: string;
    entries: Array<{ accountId: string; assetId: string; direction: PostedEntry['direction']; amount: string }>;
    assetHashes?: Readonly<Record<string, string>>;
    previousAssetHashes?: Readonly<Record<string, string | null>>;
    crossShardAnchor?: string;
  } = {
    v: 2,
    id: tx.id,
    idempotencyKey: tx.idempotencyKey,
    module: tx.module,
    reason: tx.reason,
    meta: canonicalMeta(tx.meta),
    postedAt: tx.postedAt.toISOString(),
    entries: tx.entries.map((e) => ({
      accountId: e.accountId,
      assetId: e.assetId,
      direction: e.direction,
      amount: formatAmount(e.amount),
    })),
  };
  if (tx.assetHashes !== undefined) body.assetHashes = tx.assetHashes;
  if (tx.previousAssetHashes !== undefined) body.previousAssetHashes = tx.previousAssetHashes;
  if (tx.crossShardAnchor !== undefined) body.crossShardAnchor = tx.crossShardAnchor;

  const canonical = JSON.stringify(body);

  return (
    TX_HASH_V2_PREFIX +
    createHash('sha256')
      .update('v2\0')
      .update(previousHash ?? '')
      .update(' ')
      .update(canonical)
      .digest('hex')
  );
}

import { createHash } from 'node:crypto';
import { formatAmount, type Amount } from './money.js';
import {
  IDEMPOTENCY_CONFLICT_CODE,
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

/** Reference in-memory book surface used by conformance tests and in-process door wrappers (`recipePosterOver`). */
export type MemoryLedgerBook = Pick<MemoryLedger, 'post' | 'balance' | 'balances' | 'getTx' | 'getTxByKey'>;

/**
 * Reference ledger implementation, in memory.
 *
 * This is not a toy. It is the executable specification of §4.2 that
 * svc-ledger's Postgres implementation must match entry for entry:
 *
 *   1. Sum-to-zero per asset, checked before anything is written.
 *   2. `available` never negative (except `treasury`, the external boundary).
 *   3. Locks funded from the owner's own available balance.
 *   4. Idempotency: the same key returns the original transaction, never a second one.
 *   5. Hash chain: hash = SHA-256(previousHash ‖ canonical(tx)).
 *      Asset-chain fields join that body only when the row stores them.
 *
 * The invariant suite in ledger.test.ts runs against this. When svc-ledger
 * lands, the same suite runs against both — that is the Phase 1 exit gate.
 */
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

  // Which balances an entry may leave is `balanceAllowed` (accounts.ts): `treasury`, the boundary with the outside world,
  // may run negative (by exactly what is out there); every other owner is hard non-negative; and an own-funds place, whose
  // negative balance is our money there, may never go above zero. Postgres applies the same function.

  /**
   * In-process `postRecipe` door: builds the post with the same function svc-ledger runs
   * and books it through this in-memory engine.
   */
  async postRecipe(call: PostRecipeCall): Promise<LedgerTx> {
    return this.post(postRecipeRequest(call).request);
  }

  /**
   * One in-process call is one attempt, so a refusal carries the count the HTTP client would stamp on a single attempt
   * (`provesPostNotCommitted` reads it). A count already on the error (a wrapper that retried) is left as it is.
   */
  async post(request: PostRequest): Promise<LedgerTx> {
    try {
      return await this.postOnce(request);
    } catch (err) {
      if (err !== null && typeof err === 'object' && !(POST_ATTEMPTS_FIELD in err)) stampPostAttempts(err, 1);
      throw err;
    }
  }

  private async postOnce(request: PostRequest): Promise<LedgerTx> {
    // The shared order, documented at `assertIdempotencyKey` (STOP §4.2b #4):
    // key, then idempotency, then body. This engine already checked idempotency
    // before the body; what it did not do was validate the KEY first, so a post
    // with no key at all reached a `Map.get(undefined)` before being refused.
    // Same outcome, different route — and "different route" is how two engines
    // drift while every test passes.
    assertIdempotencyKey(request.idempotencyKey);

    // Idempotency before validation: a retry must never re-run the invariant
    // checks against a book that already contains its effects.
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
        } catch {
          // Reporting a mismatch must never change the answer: detect mode returns the original, always.
        }
      }
      return existing;
    }

    assertValidPost(request);

    // Stage every mutation off the live maps, then commit. A refusal must not
    // insert an account or a zero balance: those rows would survive the throw,
    // and the error would name a staged balance the book does not hold.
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

    // Commit. New accounts land with the resulting balance, not a placeholder zero.
    for (const [key, account] of pendingAccounts) this.accounts.set(key, account);
    for (const [accountId, balance] of staged) this.balancesByAccountId.set(accountId, balance);
    this.txs.set(tx.id, tx);
    this.txByKey.set(tx.idempotencyKey, tx.id);
    this.fingerprintByKey.set(tx.idempotencyKey, postFingerprint(request));
    this.txOrder.push(tx.id);
    this.tip = tx.hash;

    return tx;
  }

  /**
   * Reading a balance creates nothing — the contract `LedgerClient.balance`
   * states, and what `PostgresLedger.balance` has always done.
   *
   * The reference implementation called `ensureAccount` here, so a read minted
   * the account. Harmless while an account was only ever a bucket; not harmless
   * once "does this owner have an account?" is the question that decides
   * whether an adapter is about to open a second book for one human. A
   * divergence between the two engines is exactly what the conformance suite
   * exists to forbid, and this one sat on the read path where nobody looked.
   */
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

  // ── Reconciliation surface (§4.2) ──────────────────────────────────────────

  /** Every transaction in commit order — the replay source. */
  journal(): LedgerTx[] {
    return this.txOrder.map((id) => this.txs.get(id)!).filter(Boolean);
  }

  /**
   * Replay the journal from zero and compare to live balances.
   * Any mismatch is the condition that pages the operator and freezes a module.
   */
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

  /** Verify the hash chain end to end — tamper evidence. */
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
          // Parent is the prior journal tip for this asset, or null until that asset appears.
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

  /**
   * The books must close: every asset nets to zero across all accounts.
   * A non-zero total means value was created or destroyed.
   */
  totalsByAsset(): Record<string, string> {
    const totals = new Map<string, Amount>();
    for (const account of this.accounts.values()) {
      const balance = this.balancesByAccountId.get(account.id) ?? 0n;
      totals.set(account.assetId, (totals.get(account.assetId) ?? 0n) + balance);
    }
    return Object.fromEntries([...totals].map(([asset, total]) => [asset, formatAmount(total)]));
  }

  // ── internals ──────────────────────────────────────────────────────────────

  /**
   * An account this post needs that the book does not have yet.
   *
   * Minted into `pending` only. The live maps are written after every entry
   * has passed the funds check, so a refusal cannot leave the account — or a
   * zero balance — behind.
   */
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

/** Identify the digest version carried by a stored `ledger_tx.hash`, or `null` for an unknown/malformed format. */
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

/**
 * Canonical metadata object: keys sorted at every depth in JavaScript UTF-16 order (array-index keys ascending first,
 * then non-index keys in UTF-16 order), matching `svc-ledger`'s `rules::canonical_meta` byte for byte.
 */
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

/**
 * Historical v1 transaction hash (bare 64-char hex SHA-256). Preserved unchanged so old journals continue to verify.
 *
 * `assetHashes`, `previousAssetHashes`, and `crossShardAnchor` are covered
 * only when the row stores them. A transaction that omits all three keeps the
 * digest from before those fields existed.
 */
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

  return (
    createHash('sha256')
      .update(previousHash ?? '')
      // Space, not NUL. ledger_tx.hash was written with this byte. Reconcile
      // recomputes it. A second separator would fail every stored row.
      .update(' ')
      .update(canonical)
      .digest('hex')
  );
}

/**
 * Version 2 transaction hash (`v2:<64-hex>`): binds the original `idempotencyKey` and canonical `meta` alongside the
 * movement fields, domain-separated from historical v1 digests. Field order is fixed and amounts are canonical
 * decimal strings, so the same transaction hashes identically in TypeScript and in Rust `svc-ledger`.
 */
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

/**
 * Canonical transaction hash. Produces a versioned `v2:<64-hex>` digest binding `idempotencyKey` and canonical `meta`
 * when `idempotencyKey` is provided, and preserves the historical v1 digest when omitted.
 */
export function hashTx(tx: HashableTx, previousHash: string | null): string {
  if (tx.idempotencyKey !== undefined) {
    return hashTxV2({ ...tx, idempotencyKey: tx.idempotencyKey }, previousHash);
  }
  return hashTxV1(tx, previousHash);
}

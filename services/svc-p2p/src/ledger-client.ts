import {
  createHttpLedgerClient,
  ledgerPostWire,
  parseAmount,
  InsufficientFundsError,
  LedgerError,
  type AccountRef,
  type HttpLedgerOptions,
  type LedgerClient,
  type MemoryLedger,
} from '@intafaced/ledger-client';
import {
  LEDGER_POST_RECIPE,
  createHttpRecipePoster,
  postRecipeRequest,
  recipePosterOver,
  type RecipePoster,
} from '@intafaced/ledger-client/post-recipe';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

export interface P2pLedger extends RecipePoster {
  balance: LedgerClient['balance'];
  getTxByKey: LedgerClient['getTxByKey'];
}

export function p2pLedgerOver(ledger: Pick<MemoryLedger, 'post' | 'balance' | 'getTxByKey'>): P2pLedger {
  return {
    ...recipePosterOver(ledger),
    balance: (ref) => ledger.balance(ref),
    getTxByKey: (key) => ledger.getTxByKey(key),
  };
}

/**
 * Budgets for svc-ledger calls.
 *
 * `postRecipe` of `escrowLock` runs while a p2p transaction is open (`ensureEscrowed`: the trade row is locked FOR UPDATE and
 * Postgres sees the connection as idle-in-transaction while p2p waits on HTTP; this service's own pool sets no idle
 * bound, so the 60s `createDb` default in packages/db is the budget to stay under). The release and refund posts in
 * `settle`, and the reads (`escrowIntegrity`), run outside a transaction.
 *
 *   - post: 15s per attempt and NO retry. This is not the svc-pay budget on purpose. p2p counts every remote
 *     invocation: `claimEscrowLockAttempt` commits an intent row BEFORE each dispatch, and a definitive funds refusal only
 *     voids a trade when that was the first and only attempt (a timed-out earlier attempt may still post). A retry inside
 *     the client would be a second invocation the service never claimed, so a timed-out first attempt that later lands
 *     could be followed by a retry's funds refusal and the trade voided with its escrow locked. The sweep re-drives with
 *     a claim instead, which is the existing retry.
 *   - the read (`balance`): 3s per attempt, 1 retry, 5s for the whole call. A read is
 *     idempotent, so it may retry.
 *
 * Worst case for the lock transaction: 15s for the post, plus, only when the ledger refused for funds, one identity
 * `balance` read of at most 5s = 20s. Under the 60s bound with 40s left for SQL.
 *
 * `options.timeoutMs` replaces the per-attempt budget of both clients (a read stays capped by its 5s deadline).
 */
const POST_TIMEOUT_MS = 15_000;

const REBUILT_FROM_WIRE: Readonly<Record<string, true>> = { 'ledger.insufficient_funds': true };
const READ_BUDGET = { timeoutMs: 3_000, retries: 1, deadlineMs: 5_000 } as const;

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  options: { timeoutMs?: number; s2s?: { signer: ServiceSigner; mode: ServiceAuthMode } } = {},
): P2pLedger {
  const { timeoutMs, s2s } = options;
  if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647)) {
    throw new RangeError('P2P ledger HTTP timeoutMs must be a positive integer at most 2147483647');
  }
  const shared: Pick<HttpLedgerOptions, 'baseUrl' | 'sign' | 'fetch'> = {
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-p2p', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
  };
  const reader = createHttpLedgerClient({ ...shared, ...READ_BUDGET, timeoutMs: timeoutMs ?? READ_BUDGET.timeoutMs });

  const unknown = () => new Error('svc-ledger incomplete or inconsistent funds refusal; outcome unknown');

  async function definitiveFundsRefusal(expected: string, detail: string, request: unknown): Promise<InsufficientFundsError> {
    let raw: unknown;
    try {
      raw = JSON.parse(detail);
    } catch {
      throw unknown();
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw unknown();
    const { code, message, accountId, assetId, requested, availableBalance } = raw as Record<string, unknown>;
    if (
      code !== expected ||
      typeof message !== 'string' ||
      !message.trim() ||
      typeof accountId !== 'string' ||
      accountId !== accountId.trim() ||
      typeof assetId !== 'string' ||
      !assetId ||
      typeof requested !== 'string' ||
      requested !== requested.trim() ||
      typeof availableBalance !== 'string' ||
      availableBalance !== availableBalance.trim()
    )
      throw unknown();
    let needed: ReturnType<typeof parseAmount>;
    let available: ReturnType<typeof parseAmount>;
    try {
      needed = parseAmount(requested);
      available = parseAmount(availableBalance);
    } catch {
      throw unknown();
    }
    if (needed <= 0n || available < 0n || available >= needed) throw unknown();
    const mentioned = /Insufficient (\S+): requested (\S+), available (\S+)/.exec(message);
    if (mentioned) {
      try {
        if (mentioned[1] !== assetId || parseAmount(mentioned[2]!) !== needed || parseAmount(mentioned[3]!) !== available) throw unknown();
      } catch {
        throw unknown();
      }
    }
    const entries = (request as { entries?: unknown } | null)?.entries;
    if (!Array.isArray(entries)) throw unknown();
    const credits = entries.filter((entry: { direction?: unknown; account?: { assetId?: unknown }; amount?: unknown }) => {
      if (entry?.direction !== 'credit' || entry.account?.assetId !== assetId || typeof entry.amount !== 'string') return false;
      try {
        return parseAmount(entry.amount) === needed;
      } catch {
        return false;
      }
    });
    if (credits.length !== 1) throw unknown();
    let identity: Awaited<ReturnType<LedgerClient['balance']>>;
    try {
      identity = await reader.balance((credits[0] as { account: AccountRef }).account);
    } catch {
      throw unknown();
    }
    if (identity.accountId !== accountId) throw unknown();
    return new InsufficientFundsError(accountId, assetId, requested, availableBalance);
  }

  const writer = createHttpRecipePoster({
    ...shared,
    timeoutMs: timeoutMs ?? POST_TIMEOUT_MS,
    retries: 0,
    mapError: async (error, { path, detail, body }) => {
      if (path !== LEDGER_POST_RECIPE.path || !(error instanceof LedgerError) || REBUILT_FROM_WIRE[error.code] !== true) return error;
      try {
        return await definitiveFundsRefusal(error.code, detail, ledgerPostWire(postRecipeRequest(body).request));
      } catch (refusal) {
        return refusal instanceof Error ? refusal : unknown();
      }
    },
  });

  return {
    postRecipe: (call) => writer.postRecipe(call),
    balance: (ref) => reader.balance(ref),
    getTxByKey: (key) => reader.getTxByKey(key),
  };
}

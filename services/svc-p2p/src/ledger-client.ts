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

const POST_TIMEOUT_MS = 15_000;

const REBUILT_FROM_WIRE: Readonly<Record<string, true>> = { 'ledger.insufficient_funds': true };
const READ_BUDGET = { timeoutMs: 3_000, retries: 1, deadlineMs: 5_000 } as const;

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  options: { timeoutMs?: number; s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined },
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

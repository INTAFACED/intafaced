import { z } from 'zod';
import { formatAmount, parseAmount } from './money.js';
import { rehydrateLedgerHttpError } from './http-errors.js';
import { stampPostAttempts } from './post-outcome.js';
import { LEDGER_POST_RECIPE, postRecipeRequest, type PostRecipeCall } from './post-recipe-record.js';
import type { LedgerClient } from './client.js';
import type { AccountRef, Balance, LedgerTx, PostRequest, PostedEntry } from './types.js';

export interface LedgerSignRequest {
  readonly method: 'POST';
  readonly url: URL;
  readonly contentType: 'application/json';
}

export interface HttpLedgerOptions {
  readonly baseUrl: string;
  readonly sign: (payload: string, request: LedgerSignRequest) => Record<string, string>;
  readonly timeoutMs?: number;
  readonly retries?: number;
  readonly retryBaseDelayMs?: number;
  readonly deadlineMs?: number;
  readonly mapError?: (error: Error, failure: { path: string; status: number; detail: string; body: unknown }) => Promise<Error> | Error;
  readonly fetch?: typeof globalThis.fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

export type LedgerTransport = <T>(path: string, body: unknown) => Promise<T>;

const MAX_TIMEOUT_MS = 2_147_483_647;
const RETRYABLE_STATUS = new Set([502, 503, 504]);

export const LEDGER_ACK_INVALID_MESSAGE = 'svc-ledger invalid post acknowledgement; outcome unknown';

function assertOptions(options: HttpLedgerOptions): {
  timeoutMs: number;
  retries: number;
  retryBaseDelayMs: number;
  deadlineMs: number | undefined;
} {
  const timeoutMs = options.timeoutMs ?? 15_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new RangeError('ledger HTTP timeoutMs must be a positive integer at most 2147483647');
  }
  const retries = options.retries ?? 2;
  if (!Number.isInteger(retries) || retries < 0 || retries > 5) throw new RangeError('ledger HTTP retries must be an integer from 0 to 5');
  const retryBaseDelayMs = options.retryBaseDelayMs ?? 150;
  if (!Number.isInteger(retryBaseDelayMs) || retryBaseDelayMs < 0 || retryBaseDelayMs > 60_000) {
    throw new RangeError('ledger HTTP retryBaseDelayMs must be an integer from 0 to 60000');
  }
  const deadlineMs = options.deadlineMs;
  if (deadlineMs !== undefined && (!Number.isInteger(deadlineMs) || deadlineMs <= 0 || deadlineMs > MAX_TIMEOUT_MS)) {
    throw new RangeError('ledger HTTP deadlineMs must be a positive integer at most 2147483647');
  }
  return { timeoutMs, retries, retryBaseDelayMs, deadlineMs };
}

export function createLedgerTransport(options: HttpLedgerOptions): LedgerTransport {
  const { timeoutMs, retries, retryBaseDelayMs, deadlineMs } = assertOptions(options);
  const url = options.baseUrl.replace(/\/$/, '');
  const doFetch = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  return async function call<T>(path: string, body: unknown): Promise<T> {
    const payload = JSON.stringify(body);
    const startedAt = Date.now();
    const remainingMs = () => (deadlineMs === undefined ? Infinity : deadlineMs - (Date.now() - startedAt));
    const backoff = async (attempt: number, error: () => Promise<Error> | Error | unknown): Promise<void> => {
      const delay = retryBaseDelayMs * 2 ** attempt;
      if (attempt >= retries || remainingMs() <= delay) throw await error();
      await sleep(delay);
      if (remainingMs() <= 0) throw await error();
    };

    let attempts = 0;
    try {
      return await runAttempts();
    } catch (error) {
      stampPostAttempts(error, attempts);
      throw error;
    }

    async function runAttempts(): Promise<T> {
      for (let attempt = 0; ; attempt += 1) {
        attempts = attempt + 1;
        const attemptTimeoutMs = Math.min(timeoutMs, remainingMs());
        if (attemptTimeoutMs <= 0) throw new Error(`svc-ledger call to ${path} exceeded its ${deadlineMs}ms deadline`);
        let response: Response;
        try {
          const target = `${url}${path}`;
          response = await doFetch(target, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...options.sign(payload, { method: 'POST', url: new URL(target), contentType: 'application/json' }),
            },
            body: payload,
            signal: AbortSignal.timeout(attemptTimeoutMs),
          });
        } catch (error) {
          await backoff(attempt, () => error);
          continue;
        }

        if (response.ok) {
          try {
            return (await response.json()) as T;
          } catch (error) {
            await backoff(attempt, () => error);
            continue;
          }
        }

        const detail = await response.text().catch(() => '');
        const refusal = async () => {
          const error = rehydrateLedgerHttpError(path, response.status, detail);
          return options.mapError ? await options.mapError(error, { path, status: response.status, detail, body }) : error;
        };
        if (!RETRYABLE_STATUS.has(response.status)) throw await refusal();
        await backoff(attempt, refusal);
      }
    }
  };
}

const postedEntryWire = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  txId: z.string().min(1),
  accountId: z.string().min(1),
  assetId: z.string().min(1),
  direction: z.enum(['debit', 'credit']),
  amount: z.string().min(1),
  balanceAfter: z.string().min(1),
});

const postAckWire = z.object({
  txId: z.string().refine((s) => s.trim() !== '', 'txId'),
  hash: z.string().refine((s) => s.trim() !== '', 'hash'),
  postedAt: z.string(),
  entries: z.array(postedEntryWire).optional(),
});

const balanceWire = z.object({ accountId: z.string(), amount: z.string() });
const balancesWire = z.array(
  z.object({
    accountId: z.string(),
    assetId: z.string(),
    kind: z.string(),
    purpose: z.string().optional(),
    amount: z.string(),
  }),
);

const nonBlank = (what: string) => z.string().refine((s) => s.trim() !== '', what);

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
    meta: z.record(z.string(), z.unknown()).optional(),
    entries: z
      .array(
        z.object({
          accountId: z.string().min(1),
          assetId: z.string().min(1),
          direction: z.enum(['debit', 'credit']),
          amount: z.string().min(1),
        }),
      )
      .min(2),
  }),
]);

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

function parseIsoInstant(value: string): Date | null {
  const at = new Date(value);
  return Number.isFinite(at.getTime()) && at.toISOString() === value ? at : null;
}

export function ledgerPostWire(request: PostRequest) {
  return {
    idempotencyKey: request.idempotencyKey,
    module: request.module,
    reason: request.reason,
    meta: request.meta ?? {},
    correlationId: request.correlationId,
    entries: request.entries.map((e) => ({ account: e.account, direction: e.direction, amount: formatAmount(e.amount) })),
  };
}

export function parseLedgerPostAck(request: PostRequest, raw: unknown): LedgerTx {
  const parsed = postAckWire.safeParse(raw);
  if (!parsed.success) throw new Error(LEDGER_ACK_INVALID_MESSAGE);
  const ack = parsed.data;
  const postedAt = parseIsoInstant(ack.postedAt);
  if (!postedAt) throw new Error(LEDGER_ACK_INVALID_MESSAGE);
  let entries: PostedEntry[];
  try {
    entries = (ack.entries ?? []).map((e) => {
      if (e.txId !== ack.txId) throw new Error('entry txId mismatch');
      return {
        id: e.id,
        txId: e.txId,
        accountId: e.accountId,
        assetId: e.assetId,
        direction: e.direction,
        amount: parseAmount(e.amount),
        balanceAfter: parseAmount(e.balanceAfter),
      };
    });
  } catch (cause) {
    throw new Error(LEDGER_ACK_INVALID_MESSAGE, { cause });
  }
  return {
    id: ack.txId,
    idempotencyKey: request.idempotencyKey,
    module: request.module,
    reason: request.reason,
    meta: request.meta ?? {},
    postedAt,
    hash: ack.hash,
    previousHash: null,
    entries,
  };
}

const LOOKUP_INVALID_MESSAGE = 'svc-ledger answered a transaction lookup malformed';

function lookupError(path: string, detail: string): Error {
  return new Error(`${LOOKUP_INVALID_MESSAGE} (${path}: ${detail})`);
}

export async function postRecipeOverTransport(call: LedgerTransport, input: PostRecipeCall): Promise<LedgerTx> {
  const { request } = postRecipeRequest(input);
  const raw = await call<unknown>(LEDGER_POST_RECIPE.path, LEDGER_POST_RECIPE.input.parse(input));
  const receipt = LEDGER_POST_RECIPE.output.safeParse(raw);
  if (
    !receipt.success ||
    receipt.data.idempotencyKey !== request.idempotencyKey ||
    receipt.data.module !== request.module ||
    receipt.data.reason !== request.reason
  ) {
    throw new Error(LEDGER_ACK_INVALID_MESSAGE);
  }
  return parseLedgerPostAck(request, raw);
}

export function createHttpLedgerClient(options: HttpLedgerOptions): LedgerClient {
  const call = createLedgerTransport(options);

  async function getTx(txId: string): Promise<LedgerTx | null> {
    const parsed = txByIdWire.safeParse(await call<unknown>('/trpc/txById', { txId }));
    if (!parsed.success) throw lookupError('/trpc/txById', parsed.error.issues[0]?.message ?? 'invalid');
    const result = parsed.data;
    if (!result.found) return null;
    if (result.txId !== txId) throw lookupError('/trpc/txById', 'answered a different txId');
    const postedAt = parseIsoInstant(result.postedAt);
    if (!postedAt) throw lookupError('/trpc/txById', 'postedAt is not an ISO instant');
    let entries: PostedEntry[];
    try {
      entries = result.entries.map((e) => ({
        id: '',
        txId: result.txId,
        accountId: e.accountId,
        assetId: e.assetId,
        direction: e.direction,
        amount: parseAmount(e.amount),
        balanceAfter: 0n,
      }));
    } catch (error) {
      throw lookupError('/trpc/txById', error instanceof Error ? error.message : 'bad amount');
    }
    return {
      id: result.txId,
      idempotencyKey: result.idempotencyKey,
      module: result.module,
      reason: result.reason,
      meta: result.meta ?? {},
      postedAt,
      hash: result.hash,
      previousHash: null,
      entries,
    };
  }

  return {
    async postRecipe(input: PostRecipeCall): Promise<LedgerTx> {
      return postRecipeOverTransport(call, input);
    },

    async balance(ref: AccountRef): Promise<Balance> {
      const result = balanceWire.parse(await call<unknown>('/trpc/balance', ref));
      return { account: ref, accountId: result.accountId, amount: parseAmount(result.amount) };
    },

    async balances(ownerType: AccountRef['ownerType'], ownerId: string): Promise<Balance[]> {
      const result = balancesWire.parse(await call<unknown>('/trpc/balances', { ownerType, ownerId }));
      return result.map((b) => ({
        account: {
          ownerType,
          ownerId,
          assetId: b.assetId,
          kind: b.kind as AccountRef['kind'],
          ...(b.purpose ? { purpose: b.purpose } : {}),
        },
        accountId: b.accountId,
        amount: parseAmount(b.amount),
      }));
    },

    getTx,

    async getTxByKey(idempotencyKey: string): Promise<LedgerTx | null> {
      const parsed = txByKeyWire.safeParse(await call<unknown>('/trpc/txByKey', { idempotencyKey }));
      if (!parsed.success) throw lookupError('/trpc/txByKey', parsed.error.issues[0]?.message ?? 'invalid');
      if (!parsed.data.found) return null;
      const byKey = parsed.data;
      const tx = await getTx(byKey.txId);
      if (!tx) {
        throw new Error(`svc-ledger inconsistent: txByKey found ${byKey.txId} for the key but txById did not`);
      }
      if (tx.idempotencyKey !== idempotencyKey) {
        throw new Error(`svc-ledger inconsistent: txByKey found ${byKey.txId} for the key but txById says it was booked under another key`);
      }
      if (tx.hash !== byKey.hash) {
        throw new Error(`svc-ledger inconsistent: txByKey and txById disagreed on hash for ${byKey.txId}`);
      }
      if (tx.module !== byKey.module) {
        throw new Error(`svc-ledger inconsistent: txByKey and txById disagreed on module for ${byKey.txId}`);
      }
      if (tx.reason !== byKey.reason) {
        throw new Error(`svc-ledger inconsistent: txByKey and txById disagreed on reason for ${byKey.txId}`);
      }
      if (tx.postedAt.toISOString() !== byKey.postedAt) {
        throw new Error(`svc-ledger inconsistent: txByKey and txById disagreed on postedAt for ${byKey.txId}`);
      }
      return tx;
    },
  };
}

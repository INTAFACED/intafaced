import { describe, expect, it } from 'vitest';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { rewardsEngine } from './accounts.js';
import { LEDGER_ACK_INVALID_MESSAGE, createHttpLedgerClient, createLedgerTransport } from './http-client.js';
import { postRecipeRequest, type PostRecipeCall } from './post-recipe-record.js';
import { LedgerError } from './types.js';
const recipeCall: PostRecipeCall = {
  recipe: 'sweepFeesToRewards',
  input: { windowId: 'http-client-1', sourceModule: 'trade', assetId: 'USDT', amount: '50' },
};
const request = postRecipeRequest(recipeCall).request;
const AT = '2026-10-13T12:00:00.000Z';
const DEFAULT_ENTRIES = [
  { id: '7', txId: 'tx-1', accountId: 'a-1', assetId: 'USDT', direction: 'debit', amount: '50', balanceAfter: '50' },
  { id: '8', txId: 'tx-1', accountId: 'a-2', assetId: 'USDT', direction: 'credit', amount: '50', balanceAfter: '-50' },
];
const ack = (extra: Record<string, unknown> = {}) => ({
  txId: 'tx-1',
  hash: 'h-1',
  postedAt: AT,
  idempotencyKey: request.idempotencyKey,
  module: request.module,
  reason: request.reason,
  entries: DEFAULT_ENTRIES,
  ...extra,
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function harness(responses: Array<Response | Error>, over: Partial<Parameters<typeof createHttpLedgerClient>[0]> = {}) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: string; signal: AbortSignal | null | undefined }> = [];
  const queue = [...responses];
  const sleeps: number[] = [];
  let signed = 0;
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body), signal: init.signal });
    const next = queue.shift();
    if (!next) throw new Error('no more responses queued');
    if (next instanceof Error) throw next;
    return next;
  }) as typeof globalThis.fetch;
  const options = {
    baseUrl: 'http://ledger.internal:4001/',
    sign: (payload: string) => ({ 'x-sig': `sig-${(signed += 1)}:${payload.length}` }),
    fetch,
    sleep: async (ms: number) => void sleeps.push(ms),
    ...over,
  };
  return { client: createHttpLedgerClient(options), transport: createLedgerTransport(options), calls, sleeps, queue };
}

describe('createHttpLedgerClient.postRecipe', () => {
  it.each([
    ['not an object', 'ok'],
    ['no txId', { hash: 'h', postedAt: AT }],
    ['blank txId', ack({ txId: '  ' })],
    ['blank hash', ack({ hash: '' })],
    ['impossible date', ack({ postedAt: '2026-02-31T00:00:00.000Z' })],
    ['non-ISO date', ack({ postedAt: 'Tue Oct 13 2026' })],
    [
      'bad entry amount',
      ack({ entries: [{ id: '1', txId: 'tx-1', accountId: 'a', assetId: 'USDT', direction: 'debit', amount: 'abc', balanceAfter: '1' }] }),
    ],
    [
      'entry naming a foreign txId',
      ack({
        entries: [{ id: '1', txId: 'tx-other', accountId: 'a', assetId: 'USDT', direction: 'debit', amount: '50', balanceAfter: '50' }],
      }),
    ],
  ])('treats a malformed acknowledgement (%s) as an unknown outcome, never a success', async (_label, body) => {
    await expect(harness([json(body)]).client.postRecipe(recipeCall)).rejects.toThrow(LEDGER_ACK_INVALID_MESSAGE);
  });
});

const TX_ID = 'tx-9';
const KEY = 'idem-key-9';
const foundById = (extra: Record<string, unknown> = {}) => ({
  found: true,
  txId: TX_ID,
  idempotencyKey: KEY,
  hash: 'h-9',
  postedAt: AT,
  module: 'deposit',
  reason: 'test deposit',
  entries: [
    { accountId: 'a-1', assetId: 'USDT', direction: 'debit', amount: '50' },
    { accountId: 'a-2', assetId: 'USDT', direction: 'credit', amount: '50.25' },
  ],
  ...extra,
});
const foundByKey = (extra: Record<string, unknown> = {}) => ({
  found: true,
  txId: TX_ID,
  hash: 'h-9',
  postedAt: AT,
  module: 'deposit',
  reason: 'test deposit',
  ...extra,
});

describe('getTx', () => {
  it.each([
    ['no found verdict', { txId: TX_ID, hash: 'h' }],
    ['found is not a boolean', { found: 'yes' }],
    ['found is null', { found: null }],
    ['not an object', 'ok'],
    ['float amount', foundById({ entries: [{ accountId: 'a', assetId: 'USDT', direction: 'debit', amount: 50.5 }] })],
    ['exponent amount', foundById({ entries: [{ accountId: 'a', assetId: 'USDT', direction: 'debit', amount: '1e3' }] })],
    ['garbage amount', foundById({ entries: [{ accountId: 'a', assetId: 'USDT', direction: 'debit', amount: 'abc' }] })],
    ['bad direction', foundById({ entries: [{ accountId: 'a', assetId: 'USDT', direction: 'sideways', amount: '1' }] })],
    ['entries missing', foundById({ entries: undefined })],
    ['impossible postedAt', foundById({ postedAt: '2026-02-31T00:00:00.000Z' })],
    ['non-ISO postedAt', foundById({ postedAt: 'Tue Oct 13 2026' })],
    ['blank txId', foundById({ txId: ' ' })],
    ['blank hash', foundById({ hash: '' })],
    ['no entries (a booked tx always has at least two legs)', foundById({ entries: [] })],
    ['a single leg', foundById({ entries: [{ accountId: 'a', assetId: 'USDT', direction: 'debit', amount: '1' }] })],
    ['meta is an array', foundById({ meta: ['not', 'an', 'object'] })],
    ['meta is null', foundById({ meta: null })],
    ['meta is a string', foundById({ meta: 'bad' })],
  ])('throws, never null or a success, on a malformed answer (%s)', async (_label, body) => {
    await expect(harness([json(body)]).client.getTx(TX_ID)).rejects.toThrow();
  });
});

describe('getTxByKey', () => {
  it.each([
    ['hash', { hash: 'v2:different' }],
    ['module', { module: 'other' }],
    ['reason', { reason: 'other.reason' }],
    ['postedAt', { postedAt: '2026-10-14T00:00:00.000Z' }],
  ])('throws when txByKey and txById disagree on %s', async (field, override) => {
    const h = harness([json(foundByKey()), json(foundById(override))]);
    await expect(h.client.getTxByKey(KEY)).rejects.toThrow(new RegExp(`inconsistent.*${field}`));
  });

  it.each([
    ['no found verdict', { txId: TX_ID, hash: 'h' }],
    ['found is not a boolean', { found: 1 }],
    ['blank txId', foundByKey({ txId: '' })],
    ['bad postedAt on the chained read', null],
  ])('throws, never null, on a malformed answer (%s)', async (_label, body) => {
    const responses = body === null ? [json(foundByKey()), json(foundById({ postedAt: 'yesterday' }))] : [json(body)];
    await expect(harness(responses).client.getTxByKey(KEY)).rejects.toThrow();
  });
});

describe('statuses that are still not retried', () => {
  it.each([429, 500, 401, 409])('does not retry a %i', async (status) => {
    const h = harness([json({ code: 'ledger.something', message: 'no' }, status), json(ack())], { deadlineMs: 10_000 });
    await expect(h.client.postRecipe(recipeCall)).rejects.toBeInstanceOf(LedgerError);
    expect(h.calls).toHaveLength(1);
    expect(h.sleeps).toEqual([]);
  });
});

describe('a balance read', () => {
  const POT = rewardsEngine('IFC');

  it('gives the exact amount, and refuses one that is not a plain decimal', async () => {
    const read = (amount: unknown) => harness([json({ accountId: 'a-1', amount })]).client.balance(POT);
    expect((await read('0.000000000000000001')).amount).toBe(1n);
    for (const amount of ['97.5e2', 'abc', 97.5, null, undefined]) await expect(read(amount), String(amount)).rejects.toThrow();
  });

  it('is signed again for its retry, and never carries the raw secret', async () => {
    const secret = 'test-internal-service-secret-32-chars';
    const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-ledger', legacySecret: secret, s2s: undefined });
    const h = harness([json('busy', 503), json('busy', 503)], { sign, retries: 1 });
    const failure = await h.client.balance(POT).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(h.calls).toHaveLength(2);
    for (const { headers, body } of h.calls) {
      const rawBody = { retained: true as const, bytes: Buffer.from(body, 'utf8') };
      expect(verifyServiceHeaders(headers, secret, { rawBody, mode: 'require' })).toMatchObject({ service: 'svc-trade', rejected: null });
      expect(JSON.stringify(headers) + body + String(failure)).not.toContain(secret);
    }
  });
});

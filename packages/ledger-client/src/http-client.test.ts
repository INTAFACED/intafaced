import { describe, expect, it, vi } from 'vitest';
import { LEDGER_ACK_INVALID_MESSAGE, createHttpLedgerClient, createLedgerTransport } from './http-client.js';
import { parseAmount as amt } from './money.js';
import { postRecipeRequest, type PostRecipeCall } from './post-recipe-record.js';
import { InsufficientFundsError, LedgerError } from './types.js';

const USER = '11111111-1111-4111-8111-111111111111';
const recipeCall: PostRecipeCall = {
  recipe: 'deposit',
  input: { userId: USER, assetId: 'USDT', amount: '50', rail: 'test', railRef: 'http-client-1' },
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

describe('the signer is told what is being sent', () => {
  it('passes the method, the full URL and the content type, so a key-signed call covers them', async () => {
    const seen: Array<{ payload: string; method: string; url: string; contentType: string }> = [];
    const h = harness([json(ack())], {
      sign: (payload: string, req?: { method: string; url: URL; contentType: string }) => {
        seen.push({ payload, method: req!.method, url: req!.url.href, contentType: req!.contentType });
        return { 'x-sig': 'k' };
      },
    });
    await h.client.postRecipe(recipeCall);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', url: 'http://ledger.internal:4001/trpc/postRecipe', contentType: 'application/json' });
    expect(seen[0]!.url).toBe(h.calls[0]!.url);
    expect(seen[0]!.payload).toBe(h.calls[0]!.body);
  });

  it('signs each retry with its own request info', async () => {
    const urls: string[] = [];
    const h = harness([new Error('connection reset'), json(ack())], {
      sign: (_payload: string, req?: { method: string; url: URL; contentType: string }) => {
        urls.push(req!.url.pathname);
        return { 'x-sig': 'k' };
      },
    });
    await h.client.postRecipe(recipeCall);
    expect(urls).toEqual(['/trpc/postRecipe', '/trpc/postRecipe']);
  });
});

describe('createHttpLedgerClient.postRecipe', () => {
  it('signs the exact bytes it sends, with a timeout armed', async () => {
    const h = harness([json(ack())]);
    await h.client.postRecipe(recipeCall);
    const call = h.calls[0]!;
    expect(call.url).toBe('http://ledger.internal:4001/trpc/postRecipe');
    expect(call.headers['x-sig']).toBe(`sig-1:${call.body.length}`);
    expect(call.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(call.body)).toEqual(recipeCall);
  });


  it('rejects a receipt missing entries or with a mismatched key/module/reason', async () => {
    await expect(harness([json(ack({ entries: undefined }))]).client.postRecipe(recipeCall)).rejects.toThrow(LEDGER_ACK_INVALID_MESSAGE);
    await expect(harness([json(ack({ idempotencyKey: 'wrong-key' }))]).client.postRecipe(recipeCall)).rejects.toThrow(
      LEDGER_ACK_INVALID_MESSAGE,
    );
  });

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

describe('retries', () => {

  it('gives up after the budget and surfaces the last error', async () => {
    const h = harness([new TypeError('a'), new TypeError('b'), new TypeError('c')]);
    await expect(h.client.postRecipe(recipeCall)).rejects.toThrow('c');
    expect(h.calls).toHaveLength(3);
    const none = harness([new TypeError('x')], { retries: 0 });
    await expect(none.client.postRecipe(recipeCall)).rejects.toThrow('x');
    expect(none.calls).toHaveLength(1);
  });


  it('never retries a ledger refusal or any 4xx', async () => {
    for (const [status, body] of [
      [409, { code: 'ledger.idempotency_conflict', message: 'taken' }],
      [412, { code: 'ledger.frozen', message: 'frozen' }],
      [
        400,
        {
          code: 'ledger.insufficient_funds',
          message: 'Insufficient USDT: requested 5, available 1',
          accountId: 'a',
          assetId: 'USDT',
          requested: '5',
          availableBalance: '1',
        },
      ],
      [401, { code: 'ledger.unauthenticated', message: 'no' }],
      [500, { code: 'ledger.something', message: 'bug' }],
    ] as const) {
      const h = harness([json(body, status), json(ack())]);
      await expect(h.client.postRecipe(recipeCall)).rejects.toBeInstanceOf(LedgerError);
      expect(h.calls).toHaveLength(1);
    }
  });

  it('rehydrates a funds refusal and a conflict with their codes', async () => {
    const funds = harness([
      json(
        {
          code: 'ledger.insufficient_funds',
          message: 'Insufficient USDT: requested 5, available 1',
          accountId: 'a',
          assetId: 'USDT',
          requested: '5',
          availableBalance: '1',
        },
        400,
      ),
    ]);
    await expect(funds.client.postRecipe(recipeCall)).rejects.toBeInstanceOf(InsufficientFundsError);
    const conflict = harness([json({ code: 'ledger.idempotency_conflict', message: 'taken' }, 409)]);
    await expect(conflict.client.postRecipe(recipeCall)).rejects.toMatchObject({ code: 'ledger.idempotency_conflict' });
  });

  it('lets the caller map a refusal (typed funds failure) without a second copy of the client', async () => {
    const mapError = vi.fn(
      async (error: Error, f: { status: number; path: string }) => new Error(`mapped ${f.status} ${f.path} ${error.message}`),
    );
    const h = harness([json({ code: 'ledger.frozen', message: 'frozen' }, 412)], { mapError });
    await expect(h.client.postRecipe(recipeCall)).rejects.toThrow('mapped 412 /trpc/postRecipe frozen');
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



  it('preserves booked metadata returned by txById instead of dropping it to empty object', async () => {
    const meta = { rail: 'test', railRef: 'r-4533', nested: { fee: '0.25' } };
    const tx = await harness([json(foundById({ meta }))]).client.getTx(TX_ID);
    expect(tx?.meta).toEqual(meta);
  });

});

describe('getTxByKey', () => {
  it('chains txByKey to txById so the result carries the real entries and metadata', async () => {
    const meta = { rail: 'test', railRef: 'dep-9' };
    const h = harness([json(foundByKey()), json(foundById({ meta }))]);
    const tx = await h.client.getTxByKey(KEY);
    expect(h.calls.map((c) => c.url)).toEqual(['http://ledger.internal:4001/trpc/txByKey', 'http://ledger.internal:4001/trpc/txById']);
    expect(JSON.parse(h.calls[0]!.body)).toEqual({ idempotencyKey: KEY });
    expect(JSON.parse(h.calls[1]!.body)).toEqual({ txId: TX_ID });
    expect(tx).toMatchObject({ id: TX_ID, idempotencyKey: KEY, hash: 'h-9', module: 'deposit', meta, postedAt: new Date(AT) });
    expect(tx!.entries).toEqual([
      { id: '', txId: TX_ID, accountId: 'a-1', assetId: 'USDT', direction: 'debit', amount: amt('50'), balanceAfter: 0n },
      { id: '', txId: TX_ID, accountId: 'a-2', assetId: 'USDT', direction: 'credit', amount: amt('50.25'), balanceAfter: 0n },
    ]);
  });



  it.each([
    ['hash', { hash: 'v2:different' }],
    ['module', { module: 'other' }],
    ['reason', { reason: 'other.reason' }],
    ['postedAt', { postedAt: '2026-10-14T00:00:00.000Z' }],
  ])('throws when txByKey and txById disagree on %s', async (field, override) => {
    const h = harness([json(foundByKey()), json(foundById(override))]);
    await expect(h.client.getTxByKey(KEY)).rejects.toThrow(new RegExp(`inconsistent.*${field}`));
  });

});

describe('deadlineMs', () => {
  const unavailable = () => Array.from({ length: 10 }, () => json({ error: 'busy' }, 503));

  it('stops retrying once the budget cannot cover the next backoff, and surfaces the last error', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const sleeps: number[] = [];
      const h = harness(unavailable(), {
        retries: 5,
        retryBaseDelayMs: 100,
        deadlineMs: 250,
        sleep: async (ms: number) => {
          sleeps.push(ms);
          vi.setSystemTime(Date.now() + ms);
        },
      });
      await expect(h.client.postRecipe(recipeCall)).rejects.toThrow(/503/);
      expect(h.calls).toHaveLength(2);
      expect(sleeps).toEqual([100]);
    } finally {
      vi.useRealTimers();
    }
  });


  it('throws when a slow failure has already spent the whole budget', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let n = 0;
      const options = {
        baseUrl: 'http://ledger.internal:4001',
        sign: () => ({}),
        retries: 5,
        retryBaseDelayMs: 0,
        deadlineMs: 1_000,
        sleep: async () => {},
        fetch: (async () => {
          n += 1;
          vi.setSystemTime(Date.now() + 1_000);
          throw new TypeError(`slow failure ${n}`);
        }) as typeof globalThis.fetch,
      };
      await expect(createLedgerTransport(options)('/trpc/postRecipe', {})).rejects.toThrow('slow failure 1');
      expect(n).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('changes nothing when unset: the full retry budget still runs', async () => {
    const h = harness(unavailable(), { retries: 3 });
    await expect(h.client.postRecipe(recipeCall)).rejects.toThrow();
    expect(h.calls).toHaveLength(4);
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

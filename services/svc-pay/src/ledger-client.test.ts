import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatAmount, MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { serviceAuthHeaders, verifyServiceHeaders } from '@intafaced/contracts';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

function retained(body: string) {
  return { retained: true as const, bytes: Buffer.from(body, 'utf8') };
}

const USER = '11111111-1111-4111-8111-111111111111';
const MERCHANT = '55555555-5555-4555-8555-555555555555';

const captureCall = (paymentId = 'p-1', amount = '1', rail = 'card-sandbox', railRef = `ch_${paymentId}`): PostRecipeCall => ({
  recipe: 'paymentCapture',
  input: { paymentId, merchantId: MERCHANT, assetId: 'USDT', amount, rail, railRef },
});

const settlementCall = (window = '2026-07-27', gross = '100', fee = '2'): PostRecipeCall => ({
  recipe: 'merchantSettlement',
  input: { merchantId: MERCHANT, window, assetId: 'USDT', gross, fee },
});

const refundCall = (paymentId = 'p-1', amount = '40', source: 'clearing' | 'settled' = 'clearing'): PostRecipeCall => ({
  recipe: 'paymentRefund',
  input: {
    refundId: `${paymentId}:1`,
    paymentId,
    merchantId: MERCHANT,
    merchantUserId: USER,
    assetId: 'USDT',
    amount,
    rail: 'card-sandbox',
    source,
  },
});

const ackFor = (body: unknown, txId = 'tx-1', hash = 'h1') => {
  const { idempotencyKey, module, reason } = postRecipeRequest(body).request;
  return { txId, idempotencyKey, module, reason, hash, postedAt: '2026-07-27T12:00:00.000Z', entries: [] };
};

interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  raw: string;
  body: unknown;
}

const realFetch = globalThis.fetch;
let sent: Captured[];
let respond: (path: string, body: unknown) => { status: number; body: unknown };

beforeEach(() => {
  sent = [];
  respond = (_path, body) => ({ status: 200, body: ackFor(body) });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const raw = typeof init?.body === 'string' ? init.body : '';
    const parsed = raw ? JSON.parse(raw) : undefined;
    sent.push({
      url,
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      raw,
      body: parsed,
    });

    const { status, body } = respond(new URL(url).pathname, parsed);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const SECRET = 'test-internal-service-secret-32-chars';
const client = () => createLedgerClient('http://ledger.test', SECRET);

function numbersIn(value: unknown, path = '$'): string[] {
  if (typeof value === 'number') return [path];
  if (Array.isArray(value)) return value.flatMap((v, i) => numbersIn(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => numbersIn(v, `${path}.${k}`));
  }
  return [];
}

describe('postRecipe — amounts leave as decimal strings', () => {
  it('names the recipe and sends its amount as a decimal string', async () => {
    await client().postRecipe(captureCall('p-1', '100.5', 'card-sandbox', 'ch_1'));

    const body = sent[0]!.body as { recipe: string; input: { amount: unknown } };
    expect(body.recipe).toBe('paymentCapture');
    expect(typeof body.input.amount).toBe('string');
    expect(body.input.amount).toBe('100.5');
  });


  it('preserves 18 decimal places exactly, where a float would not', async () => {
    const dust = '0.000000000000000001';
    await client().postRecipe(captureCall('p-dust', dust, 'crypto-native', '0x1'));

    const body = sent[0]!.body as { input: { amount: string } };
    expect(body.input.amount).toBe(dust);
    expect(amt(body.input.amount)).toBe(amt(dust));
  });

  it('preserves a value far beyond what a double can represent', async () => {
    const huge = '9007199254740993.000000000000000001';
    await client().postRecipe(captureCall('p-huge', huge, 'crypto-native', '0xhuge'));

    const body = sent[0]!.body as { input: { amount: string } };
    expect(body.input.amount).toBe(huge);
    expect(Number(body.input.amount).toString()).not.toBe(huge);
  });

  it('returns the business key, module and reason the recipe decided', async () => {
    const tx = await client().postRecipe(settlementCall('2026-07-27', '100', '2'));

    expect(tx.idempotencyKey).toBe(`settlement:${MERCHANT}:2026-07-27:USDT`);
    expect(tx.module).toBe('pay');
    expect(tx.reason).toBe('pay.settled');
  });

  it('posts to the ledger postRecipe door, as JSON, and nowhere else', async () => {
    await client().postRecipe(captureCall('p-2', '1', 'card-sandbox', 'ch_2'));

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/postRecipe');
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.headers['content-type']).toBe('application/json');
  });


  it('binds /trpc/postRecipe to the body so a captured v1 header with a mutated amount is not what pay sends', async () => {
    await client().postRecipe(captureCall('p-bind', '1', 'card-sandbox', 'ch_bind'));

    const captured = sent[0]!;
    expect(captured.url).toBe('http://ledger.test/trpc/postRecipe');
    expect(captured.headers['x-intafaced-service-body']).toMatch(/^[0-9a-f]{64}$/);

    const honest = captured.raw;
    const mutated = honest.replaceAll('"amount":"1"', '"amount":"99999"');
    expect(mutated).not.toBe(honest);

    expect(
      verifyServiceHeaders(captured.headers, SECRET, {
        rawBody: retained(honest),
        mode: 'require',
      }),
    ).toEqual({ service: 'svc-pay', rejected: null, scheme: 'v2' });

    expect(
      verifyServiceHeaders(captured.headers, SECRET, {
        rawBody: retained(mutated),
        mode: 'accept-both',
      }).rejected,
    ).toBe('body-mismatch');

    const v1 = serviceAuthHeaders('svc-pay', SECRET);
    expect(v1['x-intafaced-service-body']).toBeUndefined();
    expect(
      verifyServiceHeaders(v1, SECRET, {
        rawBody: retained(mutated),
        mode: 'accept-both',
      }).scheme,
    ).toBe('v1');
    expect(captured.headers['x-intafaced-service-sig']).not.toBe(v1['x-intafaced-service-sig']);
  });

  it('normalises a trailing slash on the base URL rather than doubling it', async () => {
    await createLedgerClient('http://ledger.test/', SECRET).postRecipe(captureCall('p-3', '1', 'card-sandbox', 'ch_3'));
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/postRecipe');
  });
});


describe('errors', () => {
  it('preserves the ledger’s own error code rather than collapsing it', async () => {
    respond = () => ({ status: 422, body: 'ledger.insufficient_funds' });

    await expect(client().postRecipe(refundCall('p-5', '1', 'settled'))).rejects.toThrow(/ledger\.insufficient_funds/);
  });


});

describe('retries — bounded, same body, re-signed', () => {
  const capture = () => captureCall('p-retry', '1', 'card-sandbox', 'ch_retry');


  it('gives up after two retries (three attempts) and throws the ledger’s refusal', async () => {
    respond = () => ({ status: 502, body: 'bad gateway' });
    await expect(client().postRecipe(capture())).rejects.toThrow(/\/trpc\/postRecipe failed \(502\)/);
    expect(sent).toHaveLength(3);
  });

  it('refuses a malformed acknowledgement as an unknown outcome, never a success', async () => {
    respond = () => ({ status: 200, body: { txId: '', hash: 'h', postedAt: 'invalid' } });
    await expect(client().postRecipe(capture())).rejects.toThrow('svc-ledger invalid post acknowledgement; outcome unknown');
  });
});

describe('against a fake ledger door', () => {
  const DOOR_SECRET = 'door-internal-service-secret-32-chars!!';
  let book: MemoryLedger;
  let calls: DoorCall[];

  beforeEach(() => {
    book = new MemoryLedger();
    calls = [];
    globalThis.fetch = fakeLedgerDoor(book, DOOR_SECRET, calls);
  });

  const door = () => createLedgerClient('http://ledger.test', DOOR_SECRET);
  const capture = (paymentId = 'p-door', amount = '12.5') => captureCall(paymentId, amount, 'card-sandbox', `ch_${paymentId}`);


  it('returns the entries the ledger booked on the post receipt, as scaled bigints', async () => {
    const call = capture();
    const expected = postRecipeRequest(call).request;
    const tx = await door().postRecipe(call);

    expect(tx.entries).toHaveLength(expected.entries.length);
    expect(tx.entries.every((e) => e.txId === tx.id)).toBe(true);
    expect(tx.entries.map((e) => [e.assetId, e.direction, e.amount]).sort()).toEqual(
      expected.entries.map((e) => ['USDT', e.direction, e.amount]).sort(),
    );
    for (const entry of tx.entries) expect(typeof entry.amount).toBe('bigint');
  });

  it('reads a booked transaction back by id and by key, with the same legs', async () => {
    const call = capture();
    const expected = postRecipeRequest(call).request;
    const posted = await door().postRecipe(call);

    const byId = await door().getTx(posted.id);
    const byKey = await door().getTxByKey(expected.idempotencyKey);

    for (const read of [byId, byKey]) {
      expect(read).toMatchObject({ id: posted.id, idempotencyKey: expected.idempotencyKey, module: 'pay', hash: posted.hash });
      expect(read!.entries.map((e) => [e.accountId, e.direction, e.amount]).sort()).toEqual(
        posted.entries.map((e) => [e.accountId, e.direction, e.amount]).sort(),
      );
    }
  });



  it('rehydrates a ledger refusal with its own error text', async () => {
    await door().postRecipe(capture());
    await expect(door().postRecipe(capture('p-door', '99'))).rejects.toThrow(/already booked a different movement/);
  });

});

describe('getTxByKey — the txByKey door, chained to txById', () => {
  const KEY_TX = '9d2a8a4e-6f31-4c0e-9a55-0d7f4b1c2e11';
  const keyHit = {
    found: true,
    txId: KEY_TX,
    hash: 'h9',
    postedAt: '2026-10-14T01:02:03.000Z',
    module: 'withdraw',
    reason: 'withdraw.hold',
  };
  const byId = (idempotencyKey: string, txId = KEY_TX) => ({
    ...keyHit,
    txId,
    idempotencyKey,
    entries: [
      { accountId: 'a-1', assetId: 'USDT', direction: 'credit', amount: '10' },
      { accountId: 'a-2', assetId: 'USDT', direction: 'debit', amount: '10' },
    ],
  });

  it('asks /trpc/txByKey with the key alone, signed over the exact bytes, as svc-pay', async () => {
    respond = () => ({ status: 200, body: { found: false } });
    await client().getTxByKey('withdraw.hold:s-1:0');

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/txByKey');
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.headers['content-type']).toBe('application/json');
    expect(sent[0]!.body).toEqual({ idempotencyKey: 'withdraw.hold:s-1:0' });
    expect(verifyServiceHeaders(sent[0]!.headers, SECRET, { rawBody: retained(sent[0]!.raw), mode: 'require' })).toEqual({
      service: 'svc-pay',
      rejected: null,
      scheme: 'v2',
    });
  });

  it('answers null for a key the ledger has not booked', async () => {
    respond = () => ({ status: 200, body: { found: false } });
    await expect(client().getTxByKey('withdraw.hold:never:0')).resolves.toBeNull();
  });



  it('throws on an answer with no found verdict, rather than reading it as "not booked"', async () => {
    respond = () => ({ status: 200, body: { txId: 'tx-1', hash: 'h1', postedAt: '2026-10-14T00:00:00.000Z' } });
    await expect(client().getTxByKey('withdraw.hold:s-1:0')).rejects.toThrow(/malformed/);
    await expect(client().getTx('9d2a8a4e-6f31-4c0e-9a55-0d7f4b1c2e10')).rejects.toThrow(/malformed/);
  });

  it('throws when the ledger cannot answer, rather than reading it as "not booked"', async () => {
    respond = () => ({ status: 503, body: 'down' });
    await expect(client().getTxByKey('withdraw.hold:s-1:0')).rejects.toThrow(/\/trpc\/txByKey failed \(503\)/);
  });
});

describe('getTx — the txById door', () => {
  const TX_ID = '9d2a8a4e-6f31-4c0e-9a55-0d7f4b1c2e10';

  it('asks /trpc/txById with the id alone, signed over the exact bytes, as svc-pay', async () => {
    respond = () => ({ status: 200, body: { found: false } });
    await client().getTx(TX_ID);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/txById');
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.body).toEqual({ txId: TX_ID });
    expect(verifyServiceHeaders(sent[0]!.headers, SECRET, { rawBody: retained(sent[0]!.raw), mode: 'require' })).toEqual({
      service: 'svc-pay',
      rejected: null,
      scheme: 'v2',
    });
  });

  it('answers the transaction with its entries, amounts as scaled bigints', async () => {
    respond = () => ({
      status: 200,
      body: {
        found: true,
        txId: TX_ID,
        idempotencyKey: 'withdraw.hold:s-1:0',
        hash: 'h1',
        postedAt: '2026-10-14T01:02:03.000Z',
        module: 'withdraw',
        reason: 'withdraw.hold',
        entries: [
          { accountId: 'a-1', assetId: 'USDT', direction: 'credit', amount: '10.000000000000000001' },
          { accountId: 'a-2', assetId: 'USDT', direction: 'debit', amount: '10.000000000000000001' },
        ],
      },
    });
    const tx = await client().getTx(TX_ID);
    expect(tx?.id).toBe(TX_ID);
    expect(tx?.idempotencyKey).toBe('withdraw.hold:s-1:0');
    expect(tx?.entries.map((e) => [e.accountId, e.assetId, e.direction, e.amount])).toEqual([
      ['a-1', 'USDT', 'credit', amt('10.000000000000000001')],
      ['a-2', 'USDT', 'debit', amt('10.000000000000000001')],
    ]);
    expect(formatAmount(tx!.entries[0]!.amount)).toBe('10.000000000000000001');
  });

  it('throws when the ledger refuses, rather than reading it as "not booked"', async () => {
    respond = () => ({ status: 400, body: { message: 'txId must be a uuid', code: 'BAD_REQUEST' } });
    await expect(client().getTx('nope')).rejects.toThrow();
  });
});


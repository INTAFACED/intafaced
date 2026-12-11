import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, mintBoundary, parseAmount as amt, userAvailable, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { serviceAuthHeaders, verifyServiceHeaders } from '@intafaced/contracts';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

function retained(body: string) {
  return { retained: true as const, bytes: Buffer.from(body, 'utf8') };
}

const SERVICE = 'svc-market';
const ASSET = 'USDT';
const USER = '11111111-1111-4111-8111-111111111111';
const VENDOR = '55555555-5555-4555-8555-555555555555';

const pid = (name: string): string => {
  const h = createHash('sha256').update(name).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const LISTING = '66666666-6666-4666-8666-666666666666';
const movement = (id = 'p-1', amount = '1'): PostRecipeCall => ({
  recipe: 'marketPurchase',
  input: { purchaseId: pid(id), listingId: LISTING, buyerId: USER, vendorUserId: VENDOR, assetId: ASSET, price: amount, commissionBps: 0 },
});
const posted = (call: unknown): PostRequest => postRecipeRequest(call).request;
const named = (call: unknown) => {
  const { idempotencyKey, module, reason } = posted(call);
  return { idempotencyKey, module, reason };
};
const secondMovement = (amount = '100'): PostRecipeCall => movement('purchase-2', amount);
const MOVEMENT_KEY = (id: string) => `market.purchase:${pid(id)}`;
const SECOND_KEY = MOVEMENT_KEY('purchase-2');
const SECOND_MODULE = 'market';
const SECOND_REASON = 'market.purchase';
const unfundedMovement = (key: string, amount: string): PostRequest => ({
  idempotencyKey: key,
  module: 'market',
  reason: 'test',
  entries: [
    { account: mintBoundary(ASSET), direction: 'credit', amount: amt(amount) },
    { account: userAvailable(USER, ASSET), direction: 'debit', amount: amt(amount) },
  ],
});
const fund = (book: MemoryLedger) => book.post(unfundedMovement('seed:funds', '1000'));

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
const ack = (call: unknown, txId = 'tx-1', hash = 'h1') => ({
  txId,
  hash,
  postedAt: '2026-07-27T12:00:00.000Z',
  ...named(call),
  entries: [],
});

beforeEach(() => {
  sent = [];
  respond = (_path, body) => ({ status: 200, body: ack(body) });

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    const raw = typeof init?.body === 'string' ? init.body : '';
    sent.push({
      url,
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      raw,
      body: raw ? JSON.parse(raw) : undefined,
    });

    const { status, body } = respond(new URL(url).pathname, raw ? JSON.parse(raw) : undefined);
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
  it('names the recipe and sends its price as a decimal string', async () => {
    await client().postRecipe(movement('p-amt', '100.5'));

    const body = sent[0]!.body as { recipe: string; input: { price: unknown } };
    expect(body.recipe).toBe('marketPurchase');
    expect(typeof body.input.price).toBe('string');
    expect(body.input.price).toBe('100.5');
    expect(body.input).toEqual({
      purchaseId: pid('p-amt'),
      listingId: LISTING,
      buyerId: USER,
      vendorUserId: VENDOR,
      assetId: ASSET,
      price: '100.5',
      commissionBps: 0,
    });
  });


  it('survives JSON at all — a leaked bigint would throw before the request went out', async () => {
    await expect(client().postRecipe(movement('p-json', '40'))).resolves.toMatchObject({
      id: 'tx-1',
      idempotencyKey: MOVEMENT_KEY('p-json'),
    });

    expect(sent[0]!.raw).toContain('"price":"40"');
  });

  it('preserves 18 decimal places exactly, where a float would not', async () => {
    const dust = '0.000000000000000001';
    await client().postRecipe(movement('p-dust', dust));

    const body = sent[0]!.body as { input: { price: string } };
    expect(body.input.price).toBe(dust);
    expect(amt(body.input.price)).toBe(amt(dust));
  });

  it('preserves a value far beyond what a double can represent', async () => {
    const huge = '9007199254740993.000000000000000001';
    await client().postRecipe(movement('huge-amount-test', huge));

    const body = sent[0]!.body as { input: { price: string } };
    expect(body.input.price).toBe(huge);
    expect(Number(body.input.price).toString()).not.toBe(huge);
  });

  it('sends no key of its own: the door builds the business key, module and reason from the recipe, and the receipt names them', async () => {
    const tx = await client().postRecipe(secondMovement('100'));

    expect(Object.keys(sent[0]!.body as object).sort()).toEqual(['input', 'recipe']);
    expect(posted(sent[0]!.body).idempotencyKey).toBe(SECOND_KEY);
    expect([tx.idempotencyKey, tx.module, tx.reason]).toEqual([SECOND_KEY, SECOND_MODULE, SECOND_REASON]);
  });

  it('refuses a receipt that names another key as an unknown outcome, never a success', async () => {
    respond = () => ({ status: 200, body: ack(movement('another-purchase')) });
    await expect(client().postRecipe(movement('p-own'))).rejects.toThrow('svc-ledger invalid post acknowledgement; outcome unknown');
    expect(sent).toHaveLength(1);
  });


  it('binds /trpc/postRecipe to the body so a captured v1 header with a mutated amount is not what svc-market sends', async () => {
    await client().postRecipe(movement('p-bind', '1'));

    const captured = sent[0]!;
    expect(captured.url).toBe('http://ledger.test/trpc/postRecipe');
    expect(captured.headers['x-intafaced-service-body']).toMatch(/^[0-9a-f]{64}$/);

    const honest = captured.raw;
    const mutated = honest.replaceAll('"price":"1"', '"price":"99999"');
    expect(mutated).not.toBe(honest);

    expect(
      verifyServiceHeaders(captured.headers, SECRET, {
        rawBody: retained(honest),
        mode: 'require',
      }),
    ).toEqual({ service: SERVICE, rejected: null, scheme: 'v2' });

    expect(
      verifyServiceHeaders(captured.headers, SECRET, {
        rawBody: retained(mutated),
        mode: 'accept-both',
      }).rejected,
    ).toBe('body-mismatch');

    const v1 = serviceAuthHeaders(SERVICE, SECRET);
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
    await createLedgerClient('http://ledger.test/', SECRET).postRecipe(movement('p-3'));
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/postRecipe');
  });

});


describe('errors', () => {
  it('preserves the ledger’s own error code rather than collapsing it', async () => {
    respond = () => ({ status: 422, body: 'ledger.insufficient_funds' });

    await expect(client().postRecipe(movement('p-5'))).rejects.toThrow(/ledger\.insufficient_funds/);
  });



  it('gives reads a smaller budget than posts: one retry, not two', async () => {
    respond = () => ({ status: 503, body: 'busy' });
    await expect(client().balance(userAvailable(USER, ASSET))).rejects.toThrow();
    expect(sent).toHaveLength(2);
    sent.length = 0;
    await expect(client().postRecipe(movement('p-budget'))).rejects.toThrow(/\/trpc\/postRecipe failed \(503\)/);
    expect(sent).toHaveLength(3);
  });

});

describe('retries — bounded, same body, re-signed', () => {

  it('gives up after two retries (three attempts) and throws the ledger’s refusal', async () => {
    respond = () => ({ status: 502, body: 'bad gateway' });
    await expect(client().postRecipe(movement('p-502'))).rejects.toThrow(/\/trpc\/postRecipe failed \(502\)/);
    expect(sent).toHaveLength(3);
  });

  it('refuses a malformed acknowledgement as an unknown outcome, never a success', async () => {
    respond = (_path, body) => ({ status: 200, body: { ...ack(body), txId: '', postedAt: 'invalid' } });
    await expect(client().postRecipe(movement('p-bad-ack'))).rejects.toThrow('svc-ledger invalid post acknowledgement; outcome unknown');
  });
});

describe('against a fake ledger door', () => {
  const DOOR_SECRET = 'door-internal-service-secret-32-chars!!';
  let book: MemoryLedger;
  let calls: DoorCall[];

  beforeEach(async () => {
    book = new MemoryLedger();
    await fund(book);
    calls = [];
    globalThis.fetch = fakeLedgerDoor(book, DOOR_SECRET, calls);
  });

  const door = () => createLedgerClient('http://ledger.test', DOOR_SECRET);
  const request = (id = 'p-door') => movement(id, '12.5');


  it('returns the entries the ledger booked on the door receipt, as scaled bigints', async () => {
    const req = posted(request());
    const tx = await door().postRecipe(request());

    expect(tx.entries).toHaveLength(req.entries.length);
    expect(tx.entries.every((e) => e.txId === tx.id)).toBe(true);
    expect(tx.entries.map((e) => [e.assetId, e.direction, e.amount]).sort()).toEqual(
      req.entries.map((e) => [ASSET, e.direction, e.amount]).sort(),
    );
    for (const entry of tx.entries) expect(typeof entry.amount).toBe('bigint');
  });

  it('a retry of the same key returns the original booking, not a second one', async () => {
    const req = request();
    const first = await door().postRecipe(req);
    const again = await door().postRecipe(req);
    expect(again.id).toBe(first.id);
    expect(calls.map((c) => c.path)).toEqual(['/trpc/postRecipe', '/trpc/postRecipe']);
    expect((await book.balance(userAvailable(USER, ASSET))).amount).toBe(amt('1000') - amt('12.5'));
  });


});

describe('getTxByKey — the txByKey door, chained to txById with verified meta', () => {
  it('recovers a booked marketPurchase with its real meta and entries over the body-bound door', async () => {
    const book = new MemoryLedger();
    await fund(book);
    const secret = 'door-internal-service-secret-32-chars!!';
    const request = posted(movement('p-meta', '5'));
    const booked = await book.post(request);
    expect(Object.keys(request.meta ?? {}).length).toBeGreaterThan(0);

    const calls: DoorCall[] = [];
    const restoreFetch = globalThis.fetch;
    globalThis.fetch = fakeLedgerDoor(book, secret, calls);
    try {
      const market = createLedgerClient('http://ledger.test', secret);
      const tx = await market.getTxByKey(request.idempotencyKey);
      expect(tx).not.toBeNull();
      expect(tx!.id).toBe(booked.id);
      expect(tx!.idempotencyKey).toBe(request.idempotencyKey);
      expect(tx!.meta).toEqual(request.meta);
      expect(tx!.entries).toHaveLength(booked.entries.length);
      expect(calls.map((c) => [c.path, c.service])).toEqual([
        ['/trpc/txByKey', SERVICE],
        ['/trpc/txById', SERVICE],
      ]);
      expect(await market.getTxByKey('market.purchase:never-booked')).toBeNull();
    } finally {
      globalThis.fetch = restoreFetch;
    }
  });

  it('refuses a foreign receipt whose txById key disagrees and throws on unavailable lookup', async () => {
    const KEY_TX = '9d2a8a4e-6f31-4c0e-9a55-0d7f4b1c2e11';
    const keyHit = {
      found: true,
      txId: KEY_TX,
      hash: 'v2:' + 'a'.repeat(64),
      postedAt: '2026-10-14T01:02:03.000Z',
      module: 'market',
      reason: 'market.purchase',
    };
    respond = (path) => ({
      status: 200,
      body:
        path === '/trpc/txByKey'
          ? keyHit
          : {
              ...keyHit,
              idempotencyKey: 'market.purchase:someone-else',
              meta: { purchaseId: 'someone-else' },
              entries: [
                { accountId: 'a-1', assetId: 'USDT', direction: 'credit', amount: '5' },
                { accountId: 'a-2', assetId: 'USDT', direction: 'debit', amount: '5' },
              ],
            },
    });
    await expect(client().getTxByKey('market.purchase:p-1')).rejects.toThrow(/another key/);

    respond = () => ({ status: 503, body: 'down' });
    await expect(client().getTxByKey('market.purchase:p-1')).rejects.toThrow(/\/trpc\/txByKey failed \(503\)/);
  });
});

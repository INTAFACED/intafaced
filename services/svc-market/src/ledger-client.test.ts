import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, mintBoundary, parseAmount as amt, houseFees, userAvailable, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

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
const READ_REF = houseFees('market', ASSET);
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
const client = () => createLedgerClient('http://ledger.test', SECRET, undefined);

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

  const door = () => createLedgerClient('http://ledger.test', DOOR_SECRET, undefined);
  const request = (id = 'p-door') => movement(id, '12.5');

  it(`authenticates as exactly ${SERVICE} on every call (a wrong secret would be a 401)`, async () => {
    await door().postRecipe(request());
    await door().balance(READ_REF);
    expect(calls.map((c) => [c.path, c.service])).toEqual([
      ['/trpc/postRecipe', SERVICE],
      ['/trpc/balance', SERVICE],
    ]);
    await expect(
      createLedgerClient('http://ledger.test', 'a-different-secret-of-32-characters!!', undefined).balance(userAvailable(USER, ASSET)),
    ).rejects.toThrow(/401|unauthenticated/);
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
      const market = createLedgerClient('http://ledger.test', secret, undefined);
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

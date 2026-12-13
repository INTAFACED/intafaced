import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, formatAmount, mintBoundary, parseAmount as amt, rewardsEngine, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

const SERVICE = 'svc-identity';
const ASSET = 'USDT';
const USER = '11111111-1111-4111-8111-111111111111';

const movement = (id = 'p-1', amount = '1'): PostRecipeCall => ({
  recipe: 'rewardPay',
  input: { rewardId: id, userId: USER, assetId: ASSET, amount, reason: 'affiliate.commission.paid' },
});
const built = (call: PostRecipeCall): PostRequest => postRecipeRequest(call).request;
const unfundedMovement = (key: string, amount: string): PostRequest => ({
  idempotencyKey: key,
  module: 'token',
  reason: 'test',
  entries: [
    { account: mintBoundary(ASSET), direction: 'credit', amount: amt(amount) },
    { account: rewardsEngine(ASSET), direction: 'debit', amount: amt(amount) },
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

function receipt(body: unknown, txId = 'tx-1', hash = 'h1') {
  const req = built(body as PostRecipeCall);
  const entries = req.entries.map((e, i) => ({
    id: `entry-${i + 1}`,
    txId,
    accountId: `acc-${e.direction}-${i + 1}`,
    assetId: e.account.assetId,
    direction: e.direction,
    amount: formatAmount(e.amount),
    balanceAfter: formatAmount(e.amount),
  }));
  return {
    txId,
    idempotencyKey: req.idempotencyKey,
    module: req.module,
    reason: req.reason,
    hash,
    postedAt: '2026-07-27T12:00:00.000Z',
    entries,
  };
}

beforeEach(() => {
  sent = [];
  respond = (_path, body) => ({ status: 200, body: receipt(body) });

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

describe('retries — bounded, same body, re-signed', () => {
  it('refuses a post acknowledgement with omitted/empty entries or blank account/asset as an unknown outcome', async () => {
    respond = (_path, body) => ({ status: 200, body: { ...receipt(body), entries: [] } });
    await expect(client().postRecipe(movement('p-empty-entries'))).rejects.toThrow(
      'svc-ledger invalid post acknowledgement; outcome unknown',
    );

    respond = (_path, body) => {
      const r = receipt(body);
      return { status: 200, body: { ...r, entries: [{ ...r.entries[0]!, accountId: ' ' }, r.entries[1]!] } };
    };
    await expect(client().postRecipe(movement('p-blank-acct'))).rejects.toThrow('svc-ledger invalid post acknowledgement; outcome unknown');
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

  const door = () => createLedgerClient('http://ledger.test', DOOR_SECRET, undefined);
  const request = (id = 'p-door') => movement(id, '12.5');

  it(`authenticates as exactly ${SERVICE} on every call (a wrong secret would be a 401)`, async () => {
    await door().postRecipe(request('p-auth-1'));
    await door().postRecipe(request('p-auth-1b'));
    expect(calls.map((c) => [c.path, c.service])).toEqual([
      ['/trpc/postRecipe', SERVICE],
      ['/trpc/postRecipe', SERVICE],
    ]);
    await expect(
      createLedgerClient('http://ledger.test', 'a-different-secret-of-32-characters!!', undefined).postRecipe(request('p-auth-2')),
    ).rejects.toThrow(/401|unauthenticated/);
  });
});

describe('capability — narrow affiliate payout surface only', () => {
  it('hands identity only postRecipe, getTxReceiptByKey, and resolveAccountId: no raw post, no balance, no balances, no getTx', () => {
    expect(Object.keys(client())).toEqual(['postRecipe', 'getTxReceiptByKey', 'resolveAccountId']);
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, mintBoundary, parseAmount as amt, rewardsEngine, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { verifyServiceHeaders } from '@intafaced/contracts';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

function retained(body: string) {
  return { retained: true as const, bytes: Buffer.from(body, 'utf8') };
}

const SERVICE = 'svc-mining-pool';
const ASSET = 'USDT';
const USER = '11111111-1111-4111-8111-111111111111';

const movement = (id = 'p-1', amount = '1'): PostRecipeCall => ({
  recipe: 'rewardPay',
  input: {
    rewardId: `mining:pplns:${id}:${USER}`,
    userId: USER,
    assetId: ASSET,
    amount,
    reason: 'mining.pplns.payout',
  },
});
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

function ackFor(body: unknown, extra: Record<string, unknown> = {}) {
  const { request } = postRecipeRequest(body as PostRecipeCall);
  const txId = typeof extra.txId === 'string' ? extra.txId : 'tx-1';
  return {
    txId,
    hash: 'h1',
    postedAt: '2026-07-27T12:00:00.000Z',
    idempotencyKey: request.idempotencyKey,
    module: request.module,
    reason: request.reason,
    entries: [
      { id: '1', txId, accountId: 'a-1', assetId: ASSET, direction: 'credit', amount: '1', balanceAfter: '0' },
      { id: '2', txId, accountId: 'a-2', assetId: ASSET, direction: 'debit', amount: '1', balanceAfter: '1' },
    ],
    ...extra,
  };
}

beforeEach(() => {
  sent = [];
  respond = (_path, body) => ({ status: 200, body: ackFor(body) });

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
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
const client = () => createLedgerClient('http://ledger.test', SECRET, undefined);

describe('retries — bounded, same body, re-signed', () => {
  it('retries a 503 with the identical bytes and a fresh, valid signature each attempt', async () => {
    let attempts = 0;
    respond = (_path, body) => {
      attempts += 1;
      return attempts === 1 ? { status: 503, body: 'busy' } : { status: 200, body: ackFor(body, { txId: 'tx-r', hash: 'hr' }) };
    };

    const tx = await client().postRecipe(movement('p-retry'));

    expect(tx.id).toBe('tx-r');
    expect(sent).toHaveLength(2);
    expect(sent[1]!.raw).toBe(sent[0]!.raw);
    for (const attempt of sent) {
      expect(verifyServiceHeaders(attempt.headers, SECRET, { rawBody: retained(attempt.raw), mode: 'require' })).toEqual({
        service: SERVICE,
        rejected: null,
        scheme: 'v2',
      });
    }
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

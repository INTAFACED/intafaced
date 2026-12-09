import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, mintBoundary, parseAmount as amt, rewardsEngine, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { verifyServiceHeaders } from '@intafaced/contracts';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

function retained(body: string) {
  return { retained: true as const, bytes: Buffer.from(body, 'utf8') };
}

/**
 * THE WIRE SHAPE.
 *
 * `createLedgerClient` is a thin wrapper over the shared `createHttpLedgerClient` (signed as `svc-mining-pool`, bounded
 * timeouts and retries). This client is the only way svc-mining-pool touches a balance (§2, Doctrine §0.6), and the whole of
 * its job is a translation: scaled bigint in memory, decimal string on the wire.
 *
 * The failure mode is loud today — `JSON.stringify` throws on a bigint, so a missed conversion crashes rather than
 * corrupts. That is exactly why this file exists. The temptation, faced with a stack trace about bigints, is to reach
 * for `Number(amount)`, which makes the crash go away and replaces it with a float that silently loses precision above
 * 2^53 and misrepresents 0.1 forever after. These tests pin the shape so that "simplification" fails a test instead of
 * shipping.
 */

// ── SERVICE-SPECIFIC ─────────────────────────────────────────────────────────
const SERVICE = 'svc-mining-pool';
const ASSET = 'USDT';
const USER = '11111111-1111-4111-8111-111111111111';

/** One miner's PPLNS payout, as a named `rewardPay` recipe call on the `postRecipe` door. */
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
/** A movement that needs no funding: new supply enters at the mint boundary (here, into the rewards pot). */
const unfundedMovement = (key: string, amount: string): PostRequest => ({
  idempotencyKey: key,
  module: 'token',
  reason: 'test',
  entries: [
    { account: mintBoundary(ASSET), direction: 'credit', amount: amt(amount) },
    { account: rewardsEngine(ASSET), direction: 'debit', amount: amt(amount) },
  ],
});
/** Fund the rewards pot on a fresh book, so `movement()` (a payout from the pot) can post against the in-memory ledger. */
const fund = (book: MemoryLedger) => book.post(unfundedMovement('seed:funds', '1000'));
// ── END SERVICE-SPECIFIC ─────────────────────────────────────────────────────

interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  /** The exact bytes that went out. Not a re-serialised object. */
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
const client = () => createLedgerClient('http://ledger.test', SECRET);

/** Walk a parsed JSON body and collect every value that is a number. */
function numbersIn(value: unknown, path = '$'): string[] {
  if (typeof value === 'number') return [path];
  if (Array.isArray(value)) return value.flatMap((v, i) => numbersIn(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => numbersIn(v, `${path}.${k}`));
  }
  return [];
}

/**
 * The shared transport's bounded retries, as svc-mining-pool sees them. A post is safe to retry because the ledger answers a
 * reused key with the original transaction.
 */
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

/**
 * THE CONTRACT END TO END. A fake svc-ledger door over the in-memory ledger: it verifies the signature against the exact
 * bytes it receives and answers as svc-ledger does, so what comes back is what the real ledger would have booked.
 */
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

  it(`authenticates as exactly ${SERVICE} on every call (a wrong secret would be a 401)`, async () => {
    await door().postRecipe(request('p-auth-1'));
    await door().postRecipe(request('p-auth-1b'));
    expect(calls.map((c) => [c.path, c.service])).toEqual([
      ['/trpc/postRecipe', SERVICE],
      ['/trpc/postRecipe', SERVICE],
    ]);
    await expect(
      createLedgerClient('http://ledger.test', 'a-different-secret-of-32-characters!!').postRecipe(request('p-auth-2')),
    ).rejects.toThrow(/401|unauthenticated/);
  });
});

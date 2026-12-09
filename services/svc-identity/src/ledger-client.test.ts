import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, formatAmount, mintBoundary, parseAmount as amt, rewardsEngine, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

/**
 * THE WIRE SHAPE.
 *
 * `createLedgerClient` is a thin wrapper over the shared `createHttpRecipePoster` (signed as `svc-identity`, bounded
 * timeouts and retries): it names a recipe and its inputs on svc-ledger's `postRecipe` door, and the ledger builds the post. This client is the only way svc-identity touches a balance (§2, Doctrine §0.6), and the whole of
 * its job is a translation: scaled bigint in memory, decimal string on the wire.
 *
 * The failure mode is loud today — `JSON.stringify` throws on a bigint, so a missed conversion crashes rather than
 * corrupts. That is exactly why this file exists. The temptation, faced with a stack trace about bigints, is to reach
 * for `Number(amount)`, which makes the crash go away and replaces it with a float that silently loses precision above
 * 2^53 and misrepresents 0.1 forever after. These tests pin the shape so that "simplification" fails a test instead of
 * shipping.
 */

// ── SERVICE-SPECIFIC ─────────────────────────────────────────────────────────
const SERVICE = 'svc-identity';
const ASSET = 'USDT';
const USER = '11111111-1111-4111-8111-111111111111';

/** One payout leg, as the affiliate engine names it (`planAffiliatePayout`): the beneficiary payout. */
const movement = (id = 'p-1', amount = '1'): PostRecipeCall => ({
  recipe: 'rewardPay',
  input: { rewardId: id, userId: USER, assetId: ASSET, amount, reason: 'affiliate.commission.paid' },
});
/** The post the ledger builds for a call: what a receipt must name. */
const built = (call: PostRecipeCall): PostRequest => postRecipeRequest(call).request;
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

/** svc-ledger's receipt for a call: it names the key, module, reason and real booked entries as the record requires. */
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
 * The shared transport's bounded retries, as svc-identity sees them. A post is safe to retry because the ledger answers a
 * reused key with the original transaction.
 */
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

/**
 * The affiliate payout needs `postRecipe`, read-only original-key receipt lookup (`getTxReceiptByKey`), and account-id
 * resolution (`resolveAccountId`) — and nothing else: no raw post, no balance amounts, no balances list, no arbitrary getTx.
 */
describe('capability — narrow affiliate payout surface only', () => {
  it('hands identity only postRecipe, getTxReceiptByKey, and resolveAccountId: no raw post, no balance, no balances, no getTx', () => {
    expect(Object.keys(client())).toEqual(['postRecipe', 'getTxReceiptByKey', 'resolveAccountId']);
  });
});

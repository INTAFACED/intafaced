import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  InsufficientFundsError,
  LedgerError,
  MemoryLedger,
  formatAmount,
  mintBoundary,
  parseAmount as amt,
  rewardsEngine,
  type PostRequest,
} from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { serviceAuthHeaders, verifyServiceHeaders } from '@intafaced/contracts';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

function retained(body: string) {
  return { retained: true as const, bytes: Buffer.from(body, 'utf8') };
}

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
/** The leg's other half: the pot sweep, which is a different recipe with its own module/reason/key. */
const secondMovement = (amount = '100'): PostRecipeCall => ({
  recipe: 'sweepFeesToRewards',
  input: { windowId: 'fee-event-1:b-1:0', sourceModule: 'pay', assetId: ASSET, amount },
});
/** The post the ledger builds for a call: what a receipt must name. */
const built = (call: PostRecipeCall): PostRequest => postRecipeRequest(call).request;
const MOVEMENT_KEY = (id: string) => `reward:${id}`;
const SECOND_KEY = 'token.fee.sweep:fee-event-1:b-1:0:pay:USDT';
const SECOND_MODULE = 'token';
const SECOND_REASON = 'token.fee.swept';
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
/** Integer fields that are not amounts, allowed in the payload. */
const ALLOWED_NUMBER_PATHS: string[] = [];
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

describe('postRecipe — amounts leave as decimal strings', () => {
  it('sends the amount as a decimal string, and no entries: the ledger builds them', async () => {
    await client().postRecipe(movement('p-amt', '100.5'));

    const body = sent[0]!.body as { recipe: string; input: { amount: unknown }; entries?: unknown };
    expect(body.recipe).toBe('rewardPay');
    expect(typeof body.input.amount).toBe('string');
    expect(body.input.amount).toBe('100.5');
    expect(body.entries).toBeUndefined();
  });

  it('puts NO number anywhere in the payload — not one', async () => {
    await client().postRecipe(secondMovement('1000'));

    // A blanket check rather than a per-field one: a future field carrying a number would otherwise slip in unnoticed
    // beside the ones asserted above.
    expect(numbersIn(sent[0]!.body).filter((path) => !ALLOWED_NUMBER_PATHS.includes(path))).toEqual([]);
  });

  it('survives JSON at all — a leaked bigint would throw before the request went out', async () => {
    // The regression this guards: dropping `formatAmount` and passing the bigint straight through. `JSON.stringify`
    // throws on bigint, so the failure is loud — but only if something exercises the path.
    await expect(client().postRecipe(movement('p-json', '40'))).resolves.toBeDefined();

    expect(sent[0]!.raw).toContain('"amount":"40"');
  });

  it('preserves 18 decimal places exactly, where a float would not', async () => {
    const dust = '0.000000000000000001';
    await client().postRecipe(movement('p-dust', dust));

    const body = sent[0]!.body as { input: { amount: string } };
    expect(body.input.amount).toBe(dust);
    // Round-trips back to the same scaled bigint — the property a float breaks.
    expect(amt(body.input.amount)).toBe(amt(dust));
  });

  it('preserves a value far beyond what a double can represent', async () => {
    // 2^53 is where Number stops being able to count. The ledger carries 38 digits, so this is an ordinary amount to it
    // and an impossible one to a float.
    const huge = '9007199254740993.000000000000000001';
    await client().postRecipe(movement('huge-amount-test', huge));

    const body = sent[0]!.body as { input: { amount: string } };
    expect(body.input.amount).toBe(huge);
    expect(Number(body.input.amount).toString()).not.toBe(huge); // the float would have lost it
  });

  it('names the recipe and its inputs, never a key of its own: the ledger keys it, and the receipt must name that key', async () => {
    const tx = await client().postRecipe(secondMovement('100'));

    const body = sent[0]!.body as { recipe: string; idempotencyKey?: unknown };
    expect(body.recipe).toBe('sweepFeesToRewards');
    expect(body.idempotencyKey).toBeUndefined();
    expect(tx.idempotencyKey).toBe(SECOND_KEY);
    expect(tx.module).toBe(SECOND_MODULE);
    expect(tx.reason).toBe(SECOND_REASON);
  });

  it('refuses a receipt for another key as an unknown outcome, never a success', async () => {
    respond = () => ({ status: 200, body: receipt(movement('someone-else')) });
    await expect(client().postRecipe(movement('p-mine'))).rejects.toThrow('svc-ledger invalid post acknowledgement; outcome unknown');
  });

  it('posts to the ledger, as JSON, and nowhere else', async () => {
    await client().postRecipe(movement('p-2'));

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/postRecipe');
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.headers['content-type']).toBe('application/json');
  });

  /**
   * The credential actually leaves the process (§2).
   *
   * Worth its own assertion because the failure mode is silent in the wrong direction: a client that quietly omits
   * these still works against a ledger that is not yet enforcing, and breaks only where it matters. `postRecipe` is a
   * service door — an unsigned call is refused.
   */
  it('presents service credentials on every call', async () => {
    await client().postRecipe(movement('p-auth'));

    const headers = sent[0]!.headers;
    expect(headers['x-intafaced-service']).toBe(SERVICE);
    expect(headers['x-intafaced-service-sig']).toMatch(/^[0-9a-f]{64}$/);
    // v2 marker. A v1 pin (identity + timestamp, no body) used to pass here via verifyServiceCall without a digest —
    // that is the hole this closes.
    expect(headers['x-intafaced-service-body']).toMatch(/^[0-9a-f]{64}$/);

    // Verified as the ledger will after INTERNAL_SERVICE_BODY_BIND=require, against the exact bytes that left the process.
    expect(
      verifyServiceHeaders(headers, SECRET, {
        rawBody: retained(sent[0]!.raw),
        mode: 'require',
      }),
    ).toEqual({ service: SERVICE, rejected: null, scheme: 'v2' });
  });

  /**
   * v1 signed identity and a timestamp only. A captured header plus a mutated amount still authenticated for 300
   * seconds, and ledger accept-both still admits that. svc-identity must not send that shape: /trpc/postRecipe carries a body
   * digest, so a v1 replay of a different amount is not what left this client.
   */
  it('binds /trpc/postRecipe to the body so a captured v1 header with a mutated amount is not what svc-identity sends', async () => {
    await client().postRecipe(movement('p-bind', '1'));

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
    ).toEqual({ service: SERVICE, rejected: null, scheme: 'v2' });

    // Same headers, different amount — refused even under accept-both, because the bytes disagree with a digest we can
    // actually check.
    expect(
      verifyServiceHeaders(captured.headers, SECRET, {
        rawBody: retained(mutated),
        mode: 'accept-both',
      }).rejected,
    ).toBe('body-mismatch');

    // A captured v1 header replayed with that mutated amount still verifies under accept-both. That is the hole. It is
    // not what this service sent.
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

  it('returns the ledger transaction with its own id and hash', async () => {
    const tx = await client().postRecipe(movement('p-4'));

    expect(tx.id).toBe('tx-1');
    expect(tx.hash).toBe('h1');
    expect(tx.idempotencyKey).toBe(MOVEMENT_KEY('p-4'));
    expect(tx.postedAt).toEqual(new Date('2026-07-27T12:00:00.000Z'));
  });

  it('resolves fetch per call, so a fetch installed after the client was built still sees the call', async () => {
    const poster = client();
    const seen: string[] = [];
    const inner = globalThis.fetch;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      seen.push(new URL(String(input)).pathname);
      return inner(input, init);
    }) as typeof fetch;

    await poster.postRecipe(movement('p-late'));
    expect(seen).toEqual(['/trpc/postRecipe']);
  });
});

describe('errors', () => {
  it('preserves the ledger’s own error code rather than collapsing it', async () => {
    respond = () => ({ status: 422, body: 'ledger.insufficient_funds' });

    // 'insufficient funds' is a user who cannot cover it, 'frozen' is an operator having stopped the module. A caller
    // that cannot tell them apart cannot act on either.
    await expect(client().postRecipe(movement('p-5'))).rejects.toThrow(/ledger\.insufficient_funds/);
  });

  it('rebuilds InsufficientFundsError from a 400 with its amounts: a payout from an empty pot is a typed refusal', async () => {
    respond = () => ({
      status: 400,
      body: {
        message: 'Insufficient IFC: requested 5, available 2',
        code: 'ledger.insufficient_funds',
        accountId: 'a-1',
        assetId: ASSET,
        requested: '5',
        availableBalance: '2',
      },
    });
    const err = await client()
      .postRecipe(movement('p-funds'))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InsufficientFundsError);
    expect(sent).toHaveLength(1);
  });

  it('keeps a frozen ledger a LedgerError with its code, and does not retry it', async () => {
    respond = () => ({ status: 412, body: { message: 'frozen', code: 'ledger.frozen' } });
    const err = await client()
      .postRecipe(movement('p-frozen'))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LedgerError);
    expect((err as LedgerError).code).toBe('ledger.frozen');
    expect(sent).toHaveLength(1);
  });

  it('names the path and the status when the ledger refuses', async () => {
    respond = () => ({ status: 503, body: 'ledger.frozen' });
    await expect(client().postRecipe(movement('p-503'))).rejects.toThrow(/\/trpc\/postRecipe failed \(503\)/);
  });

  it('never retries a refusal: a 4xx is the ledger’s answer, sent once', async () => {
    respond = () => ({ status: 422, body: 'ledger.insufficient_funds' });
    await expect(client().postRecipe(movement('p-422'))).rejects.toThrow(/insufficient_funds/);
    expect(sent).toHaveLength(1);
  });
});

/**
 * The shared transport's bounded retries, as svc-identity sees them. A post is safe to retry because the ledger answers a
 * reused key with the original transaction.
 */
describe('retries — bounded, same body, re-signed', () => {
  it('retries a 503 with the identical bytes and a fresh, valid signature each attempt', async () => {
    let attempts = 0;
    respond = () => {
      attempts += 1;
      return attempts === 1 ? { status: 503, body: 'busy' } : { status: 200, body: receipt(movement('p-retry'), 'tx-r', 'hr') };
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

  it('gives up after two retries (three attempts) and throws the ledger’s refusal', async () => {
    respond = () => ({ status: 502, body: 'bad gateway' });
    await expect(client().postRecipe(movement('p-502'))).rejects.toThrow(/\/trpc\/postRecipe failed \(502\)/);
    expect(sent).toHaveLength(3);
  });

  it('refuses a malformed acknowledgement as an unknown outcome, never a success', async () => {
    respond = (_path, body) => ({ status: 200, body: { ...receipt(body), txId: '', postedAt: 'invalid' } });
    await expect(client().postRecipe(movement('p-bad-ack'))).rejects.toThrow('svc-ledger invalid post acknowledgement; outcome unknown');
  });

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

  it('returns the entries the ledger booked on the post receipt, as scaled bigints', async () => {
    const call = request();
    const req = built(call);
    const tx = await door().postRecipe(call);

    expect(tx.entries).toHaveLength(req.entries.length);
    expect(tx.entries.every((e) => e.txId === tx.id)).toBe(true);
    expect(tx.entries.map((e) => [e.assetId, e.direction, e.amount]).sort()).toEqual(
      req.entries.map((e) => [ASSET, e.direction, e.amount]).sort(),
    );
    for (const entry of tx.entries) expect(typeof entry.amount).toBe('bigint');
  });

  it('a retry of the same key returns the original booking, not a second one', async () => {
    const call = request();
    const first = await door().postRecipe(call);
    const again = await door().postRecipe(call);
    expect(again.id).toBe(first.id);
    expect((await book.balance(rewardsEngine(ASSET))).amount).toBe(amt('1000') - amt('12.5'));
  });

  it('rehydrates a ledger refusal with its own error text, and keeps it a LedgerError with its code', async () => {
    // The same key with a different body is the ledger refusing, not an outage.
    await door().postRecipe(request());
    const err = await door()
      .postRecipe(movement('p-door', '99'))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LedgerError);
    expect((err as LedgerError).code).toBe('ledger.idempotency_conflict');
    expect((err as Error).message).toMatch(/already booked a different movement/);
  });

  it('a refused payout over the wire is an InsufficientFundsError, as the service branches on it', async () => {
    const err = await door()
      .postRecipe(movement('p-broke', '5000'))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InsufficientFundsError);
  });

  it('never leaks the raw secret: not in a header, a body, or an error', async () => {
    const seen: string[] = [];
    const spy = fakeLedgerDoor(book, DOOR_SECRET, calls);
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push(JSON.stringify(init?.headers ?? {}), String(init?.body ?? ''));
      return spy(input, init);
    }) as typeof fetch;

    await door().postRecipe(request());
    await expect(createLedgerClient('http://ledger.test', DOOR_SECRET + 'x').postRecipe(request('p-leak-1'))).rejects.toThrow();
    const failure = await createLedgerClient('http://ledger.test', DOOR_SECRET + 'x')
      .postRecipe(request('p-leak-2'))
      .catch((e: Error) => e);

    expect(seen.length).toBeGreaterThan(0);
    for (const text of seen) {
      expect(text).not.toContain(DOOR_SECRET);
      expect(text).not.toContain(DOOR_SECRET + 'x');
    }
    expect(String((failure as Error).message)).not.toContain(DOOR_SECRET);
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

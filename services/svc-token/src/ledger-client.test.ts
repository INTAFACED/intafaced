import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  formatAmount,
  InsufficientFundsError,
  LedgerError,
  MemoryLedger,
  mintBoundary,
  parseAmount as amt,
  rewardsEngine,
  userAvailable,
  type PostRequest,
} from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { serviceAuthHeaders, verifyServiceHeaders } from '@intafaced/contracts';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

function retained(body: string) {
  return { retained: true as const, bytes: Buffer.from(body, 'utf8') };
}

const SERVICE = 'svc-token';
const ASSET = 'IFC';
const USER = '11111111-1111-4111-8111-111111111111';
const stakeId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const movement = (n = 1, amount = '1'): PostRecipeCall => ({
  recipe: 'stake',
  input: { stakeId: stakeId(n), userId: USER, assetId: ASSET, amount, tier: 'flex' },
});
const secondMovement = (amount = '100'): PostRecipeCall => ({
  recipe: 'rewardPay',
  input: { rewardId: 'yield:w-1:u-1', userId: USER, assetId: ASSET, amount, reason: 'token.yield.distributed' },
});
const MOVEMENT_KEY = (n: number) => `token.stake:${stakeId(n)}`;
const SECOND_KEY = 'reward:yield:w-1:u-1';
const SECOND_MODULE = 'token';
const SECOND_REASON = 'token.yield.distributed';
const READ_REF = rewardsEngine(ASSET);
const READ_BODY = { ownerType: 'house', ownerId: 'rewards-engine', assetId: ASSET, kind: 'available' };
const unfundedMovement = (key: string, amount: string): PostRequest => ({
  idempotencyKey: key,
  module: 'token',
  reason: 'test',
  entries: [
    { account: mintBoundary(ASSET), direction: 'credit', amount: amt(amount) },
    { account: userAvailable(USER, ASSET), direction: 'debit', amount: amt(amount) },
  ],
});
const fund = (book: MemoryLedger) => book.post(unfundedMovement('seed:funds', '1000'));
const ALLOWED_NUMBER_PATHS: string[] = [];

interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  raw: string;
  body: unknown;
}

function receiptFor(call: unknown, txId = 'tx-1', hash = 'h1') {
  const { request } = postRecipeRequest(call);
  return {
    txId,
    idempotencyKey: request.idempotencyKey,
    module: request.module,
    reason: request.reason,
    hash,
    postedAt: '2026-07-27T12:00:00.000Z',
    entries: request.entries.map((e, i) => ({
      id: `e-${i}`,
      txId,
      accountId: `a-${i}`,
      assetId: e.account.assetId,
      direction: e.direction,
      amount: formatAmount(e.amount),
      balanceAfter: '0',
    })),
  };
}

const realFetch = globalThis.fetch;
let sent: Captured[];
let respond: (path: string, body: unknown) => { status: number; body: unknown };

beforeEach(() => {
  sent = [];
  respond = (_path, body) => ({ status: 200, body: receiptFor(body) });

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    const raw = typeof init?.body === 'string' ? init.body : '';
    const parsed: unknown = raw ? JSON.parse(raw) : undefined;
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

function numbersIn(value: unknown, path = '$'): string[] {
  if (typeof value === 'number') return [path];
  if (Array.isArray(value)) return value.flatMap((v, i) => numbersIn(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => numbersIn(v, `${path}.${k}`));
  }
  return [];
}

const inputOf = (c: Captured) => (c.body as { input: { amount: unknown } }).input;

describe('postRecipe — the recipe and its inputs, amounts as decimal strings', () => {
  it('sends the amount as a decimal string', async () => {
    await client().postRecipe(movement(1, '100.5'));

    expect(typeof inputOf(sent[0]!).amount).toBe('string');
    expect(inputOf(sent[0]!).amount).toBe('100.5');
  });

  it('puts NO number anywhere in the payload — not one', async () => {
    await client().postRecipe(secondMovement('1000'));

    expect(numbersIn(sent[0]!.body).filter((path) => !ALLOWED_NUMBER_PATHS.includes(path))).toEqual([]);
  });

  it('preserves 18 decimal places exactly, where a float would not', async () => {
    const dust = '0.000000000000000001';
    await client().postRecipe(movement(3, dust));

    const amount = inputOf(sent[0]!).amount as string;
    expect(amount).toBe(dust);
    expect(amt(amount)).toBe(amt(dust));
  });

  it('preserves a value far beyond what a double can represent', async () => {
    const huge = '9007199254740993.000000000000000001';
    await client().postRecipe(movement(4, huge));

    expect(inputOf(sent[0]!).amount).toBe(huge);
    expect(Number(huge).toString()).not.toBe(huge);
  });

  it('sends the recipe and its inputs, and nothing the caller built: no key, module, reason or legs', async () => {
    const tx = await client().postRecipe(secondMovement('100'));

    expect(sent[0]!.body).toEqual(secondMovement('100'));
    expect(tx.idempotencyKey).toBe(SECOND_KEY);
    expect(tx.module).toBe(SECOND_MODULE);
    expect(tx.reason).toBe(SECOND_REASON);
  });

  it('posts to the ledger’s postRecipe door, as JSON, and nowhere else', async () => {
    await client().postRecipe(movement(5));

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/postRecipe');
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.headers['content-type']).toBe('application/json');
  });

  it('refuses inputs the door would refuse before anything is sent', async () => {
    const bad = { recipe: 'stake', input: { ...movement(6).input, stakeId: 'not-a-uuid' } } as PostRecipeCall;
    const err = await client()
      .postRecipe(bad)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LedgerError);
    expect((err as LedgerError).code).toBe('ledger.recipe_input_invalid');
    expect(sent).toHaveLength(0);
  });

  it('presents service credentials on every call', async () => {
    await client().postRecipe(movement(7));

    const headers = sent[0]!.headers;
    expect(headers['x-intafaced-service']).toBe(SERVICE);
    expect(headers['x-intafaced-service-sig']).toMatch(/^[0-9a-f]{64}$/);
    expect(headers['x-intafaced-service-body']).toMatch(/^[0-9a-f]{64}$/);

    expect(
      verifyServiceHeaders(headers, SECRET, {
        rawBody: retained(sent[0]!.raw),
        mode: 'require',
      }),
    ).toEqual({ service: SERVICE, rejected: null, scheme: 'v2' });
  });

  it('binds /trpc/postRecipe to the body so a captured v1 header with a mutated amount is not what svc-token sends', async () => {
    await client().postRecipe(movement(8, '1'));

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
    await createLedgerClient('http://ledger.test/', SECRET, undefined).postRecipe(movement(9));
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/postRecipe');
  });

  it('returns the ledger transaction with its own id and hash', async () => {
    const tx = await client().postRecipe(movement(10));

    expect(tx.id).toBe('tx-1');
    expect(tx.hash).toBe('h1');
    expect(tx.idempotencyKey).toBe(MOVEMENT_KEY(10));
    expect(tx.postedAt).toEqual(new Date('2026-07-27T12:00:00.000Z'));
  });
});

describe('balances — amounts come back as decimal strings and become bigints', () => {
  it('parses a balance into a scaled bigint', async () => {
    respond = () => ({ status: 200, body: { accountId: 'acc-1', amount: '97.5' } });

    const balance = await client().balance(userAvailable(USER, ASSET));

    expect(typeof balance.amount).toBe('bigint');
    expect(balance.amount).toBe(amt('97.5'));
    expect(formatAmount(balance.amount)).toBe('97.5');
  });

  it('parses a balance at full precision', async () => {
    respond = () => ({ status: 200, body: { accountId: 'acc-2', amount: '0.000000000000000001' } });
    const balance = await client().balance(READ_REF);
    expect(balance.amount).toBe(1n);
  });

  it('sends the account reference the service asked about', async () => {
    respond = () => ({ status: 200, body: { accountId: 'acc-3', amount: '0' } });
    await client().balance(READ_REF);

    expect(sent[0]!.body).toEqual(READ_BODY);
  });

  it('parses every balance in a list', async () => {
    respond = () => ({
      status: 200,
      body: [
        { accountId: 'a', assetId: ASSET, kind: 'available', amount: '10.5' },
        { accountId: 'b', assetId: ASSET, kind: 'hold', amount: '2' },
      ],
    });

    const balances = await client().balances('user', USER);

    expect(balances.map((b) => formatAmount(b.amount))).toEqual(['10.5', '2']);
    for (const b of balances) expect(typeof b.amount).toBe('bigint');
    expect(balances[1]!.account).toMatchObject({ ownerType: 'user', ownerId: USER, kind: 'hold' });
  });

  it('refuses a malformed amount instead of coercing it', async () => {
    respond = () => ({ status: 200, body: { accountId: 'acc-4', amount: '97.5e2' } });
    await expect(client().balance(userAvailable(USER, ASSET))).rejects.toThrow();
  });
});

describe('errors', () => {
  it('preserves the ledger’s own error code rather than collapsing it', async () => {
    respond = () => ({ status: 422, body: 'ledger.insufficient_funds' });

    await expect(client().postRecipe(movement(12))).rejects.toThrow(/ledger\.insufficient_funds/);
  });

  it('rebuilds InsufficientFundsError from a 400 with its amounts: `stake` keys its claim cleanup on the type', async () => {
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
      .postRecipe(movement(13))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InsufficientFundsError);
    expect(sent).toHaveLength(1);
  });

  it('keeps a frozen ledger a LedgerError with its code, and does not retry it', async () => {
    respond = () => ({ status: 412, body: { message: 'frozen', code: 'ledger.frozen' } });
    const err = await client()
      .postRecipe(movement(14))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LedgerError);
    expect((err as LedgerError).code).toBe('ledger.frozen');
    expect(sent).toHaveLength(1);
  });

  it('gives reads a smaller budget than posts: one retry, not two', async () => {
    respond = () => ({ status: 503, body: 'busy' });
    await expect(client().balance(userAvailable(USER, ASSET))).rejects.toThrow();
    expect(sent).toHaveLength(2);
    sent.length = 0;
    await expect(client().getTxByKey('token.burn:IFC:r-1')).rejects.toThrow();
    expect(sent).toHaveLength(2);
  });

  it('never retries a refusal: a 4xx is the ledger’s answer, sent once', async () => {
    respond = () => ({ status: 422, body: 'ledger.insufficient_funds' });
    await expect(client().balance(userAvailable(USER, ASSET))).rejects.toThrow(/insufficient_funds/);
    expect(sent).toHaveLength(1);
  });
});

describe('retries — bounded, same body, re-signed', () => {
  it('retries a 503 with the identical bytes and a fresh, valid signature each attempt', async () => {
    let attempts = 0;
    respond = () => {
      attempts += 1;
      return attempts === 1 ? { status: 503, body: 'busy' } : { status: 200, body: receiptFor(movement(15), 'tx-r', 'hr') };
    };

    const tx = await client().postRecipe(movement(15));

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
    await expect(client().postRecipe(movement(16))).rejects.toThrow(/\/trpc\/postRecipe failed \(502\)/);
    expect(sent).toHaveLength(3);
  });

  it('refuses a malformed acknowledgement as an unknown outcome, never a success', async () => {
    respond = () => ({ status: 200, body: { txId: '', hash: 'h', postedAt: 'invalid' } });
    await expect(client().postRecipe(movement(17))).rejects.toThrow('svc-ledger invalid post acknowledgement; outcome unknown');
  });

  it('refuses a receipt booked under another key as an unknown outcome, never a success', async () => {
    respond = () => ({ status: 200, body: receiptFor(movement(99)) });
    await expect(client().postRecipe(movement(18))).rejects.toThrow('svc-ledger invalid post acknowledgement; outcome unknown');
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
  const request = (n = 100) => movement(n, '12.5');

  it(`authenticates as exactly ${SERVICE} on every call (a wrong secret would be a 401)`, async () => {
    await door().postRecipe(request());
    await door().getTxByKey(MOVEMENT_KEY(100));
    await door().balance(READ_REF);
    expect(calls.map((c) => [c.path, c.service])).toEqual([
      ['/trpc/postRecipe', SERVICE],
      ['/trpc/txByKey', SERVICE],
      ['/trpc/txById', SERVICE],
      ['/trpc/balance', SERVICE],
    ]);
    await expect(
      createLedgerClient('http://ledger.test', 'a-different-secret-of-32-characters!!', undefined).balance(userAvailable(USER, ASSET)),
    ).rejects.toThrow(/401|unauthenticated/);
  });

  it('returns the entries the ledger booked on the post receipt, as scaled bigints', async () => {
    const req = postRecipeRequest(request()).request;
    const tx = await door().postRecipe(request());

    expect(tx.entries).toHaveLength(req.entries.length);
    expect(tx.entries.every((e) => e.txId === tx.id)).toBe(true);
    expect(tx.entries.map((e) => [e.assetId, e.direction, e.amount]).sort()).toEqual(
      req.entries.map((e) => [ASSET, e.direction, e.amount]).sort(),
    );
    for (const entry of tx.entries) expect(typeof entry.amount).toBe('bigint');
  });

  it('reads a booked transaction back by id and by key, with the same legs', async () => {
    const posted = await door().postRecipe(request());

    const byId = await door().getTx(posted.id);
    const byKey = await door().getTxByKey(MOVEMENT_KEY(100));

    for (const read of [byId, byKey]) {
      expect(read).toMatchObject({ id: posted.id, idempotencyKey: MOVEMENT_KEY(100), module: 'token', hash: posted.hash });
      expect(read!.entries.map((e) => [e.accountId, e.direction, e.amount]).sort()).toEqual(
        posted.entries.map((e) => [e.accountId, e.direction, e.amount]).sort(),
      );
    }
  });

  it('answers null for an unbooked key and an unbooked id', async () => {
    await expect(door().getTxByKey('token.burn:IFC:never')).resolves.toBeNull();
    await expect(door().getTx('9d2a8a4e-6f31-4c0e-9a55-0d7f4b1c2e10')).resolves.toBeNull();
  });

  it('a retry of the same key returns the original booking, not a second one', async () => {
    const first = await door().postRecipe(request());
    const again = await door().postRecipe(request());
    expect(again.id).toBe(first.id);
    expect((await book.balance(userAvailable(USER, ASSET))).amount).toBe(amt('1000') - amt('12.5'));
  });

  it('a reply lost after the ledger booked is retried with the same bytes, and the stake is booked once', async () => {
    const booked = fakeLedgerDoor(book, DOOR_SECRET, calls);
    const bodies: unknown[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const reply = await booked(input, init);
      bodies.push(init?.body);
      if (bodies.length === 1) throw new TypeError('socket closed after the booking');
      return reply;
    }) as typeof fetch;

    const tx = await door().postRecipe(request());

    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toBe(bodies[0]);
    expect((await book.getTxByKey(MOVEMENT_KEY(100)))?.id).toBe(tx.id);
    expect((await book.balance(userAvailable(USER, ASSET))).amount).toBe(amt('1000') - amt('12.5'));
  });

  it('rehydrates a ledger refusal with its own error text, and keeps it a LedgerError with its code', async () => {
    await door().postRecipe(request());
    const err = await door()
      .postRecipe(movement(100, '99'))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LedgerError);
    expect((err as LedgerError).code).toBe('ledger.idempotency_conflict');
    expect((err as Error).message).toMatch(/already booked a different movement/);
  });

  it('a refused stake over the wire is an InsufficientFundsError, as the service branches on it', async () => {
    const err = await door()
      .postRecipe(movement(101, '5000'))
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
    await expect(
      createLedgerClient('http://ledger.test', DOOR_SECRET + 'x', undefined).balance(userAvailable(USER, ASSET)),
    ).rejects.toThrow();
    const failure = await createLedgerClient('http://ledger.test', DOOR_SECRET + 'x', undefined)
      .balance(userAvailable(USER, ASSET))
      .catch((e: Error) => e);

    expect(seen.length).toBeGreaterThan(0);
    for (const text of seen) {
      expect(text).not.toContain(DOOR_SECRET);
      expect(text).not.toContain(DOOR_SECRET + 'x');
    }
    expect(String((failure as Error).message)).not.toContain(DOOR_SECRET);
  });
});

describe('getTxByKey — the txByKey door, chained to txById', () => {
  const KEY_TX = '9d2a8a4e-6f31-4c0e-9a55-0d7f4b1c2e11';
  const keyHit = {
    found: true,
    txId: KEY_TX,
    hash: 'h9',
    postedAt: '2026-10-14T01:02:03.000Z',
    module: 'token',
    reason: 'token.burn',
  };
  const byId = (idempotencyKey: string, txId = KEY_TX) => ({
    ...keyHit,
    txId,
    idempotencyKey,
    entries: [
      { accountId: 'a-1', assetId: ASSET, direction: 'credit', amount: '10' },
      { accountId: 'a-2', assetId: ASSET, direction: 'debit', amount: '10' },
    ],
  });
  const KEY = 'token.burn:IFC:r-1';

  it(`asks /trpc/txByKey with the key alone, signed over the exact bytes, as ${SERVICE}`, async () => {
    respond = () => ({ status: 200, body: { found: false } });
    await client().getTxByKey(KEY);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/txByKey');
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.headers['content-type']).toBe('application/json');
    expect(sent[0]!.body).toEqual({ idempotencyKey: KEY });
    expect(verifyServiceHeaders(sent[0]!.headers, SECRET, { rawBody: retained(sent[0]!.raw), mode: 'require' })).toEqual({
      service: SERVICE,
      rejected: null,
      scheme: 'v2',
    });
  });

  it('answers null for a key the ledger has not booked', async () => {
    respond = () => ({ status: 200, body: { found: false } });
    await expect(client().getTxByKey(KEY)).resolves.toBeNull();
  });

  it('answers the booked transaction for a key it has, with its entries from /trpc/txById', async () => {
    respond = (path) => ({ status: 200, body: path === '/trpc/txByKey' ? keyHit : byId(KEY) });
    const tx = await client().getTxByKey(KEY);
    expect(sent.map((c) => new URL(c.url).pathname)).toEqual(['/trpc/txByKey', '/trpc/txById']);
    expect(sent[1]!.body).toEqual({ txId: KEY_TX });
    expect(tx).toMatchObject({ id: KEY_TX, idempotencyKey: KEY, hash: 'h9', module: 'token', reason: 'token.burn' });
    expect(tx?.entries).toHaveLength(2);
    expect(tx?.postedAt.toISOString()).toBe('2026-10-14T01:02:03.000Z');
  });

  it('throws when the key is found but its transaction is not, or was booked under another key', async () => {
    respond = (path) => ({ status: 200, body: path === '/trpc/txByKey' ? keyHit : { found: false } });
    await expect(client().getTxByKey(KEY)).rejects.toThrow(/inconsistent/);
    respond = (path) => ({ status: 200, body: path === '/trpc/txByKey' ? keyHit : byId('some-other-key') });
    await expect(client().getTxByKey(KEY)).rejects.toThrow(/another key/);
  });

  it('throws on an answer with no found verdict, rather than reading it as "not booked"', async () => {
    respond = () => ({ status: 200, body: { txId: 'tx-1', hash: 'h1', postedAt: '2026-10-14T00:00:00.000Z' } });
    await expect(client().getTxByKey(KEY)).rejects.toThrow(/malformed/);
    await expect(client().getTx('9d2a8a4e-6f31-4c0e-9a55-0d7f4b1c2e10')).rejects.toThrow(/malformed/);
  });

  it('throws when the ledger cannot answer, rather than reading it as "not booked"', async () => {
    respond = () => ({ status: 503, body: 'down' });
    await expect(client().getTxByKey(KEY)).rejects.toThrow(/\/trpc\/txByKey failed \(503\)/);
  });
});

describe('getTx — the txById door', () => {
  const TX_ID = '9d2a8a4e-6f31-4c0e-9a55-0d7f4b1c2e10';

  it(`asks /trpc/txById with the id alone, signed over the exact bytes, as ${SERVICE}`, async () => {
    respond = () => ({ status: 200, body: { found: false } });
    await client().getTx(TX_ID);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('http://ledger.test/trpc/txById');
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.body).toEqual({ txId: TX_ID });
    expect(verifyServiceHeaders(sent[0]!.headers, SECRET, { rawBody: retained(sent[0]!.raw), mode: 'require' })).toEqual({
      service: SERVICE,
      rejected: null,
      scheme: 'v2',
    });
  });

  it('answers null for an id the ledger has not booked', async () => {
    respond = () => ({ status: 200, body: { found: false } });
    await expect(client().getTx(TX_ID)).resolves.toBeNull();
  });

  it('answers the transaction with its entries, amounts as scaled bigints', async () => {
    respond = () => ({
      status: 200,
      body: {
        found: true,
        txId: TX_ID,
        idempotencyKey: 'token.burn:IFC:r-1',
        hash: 'h1',
        postedAt: '2026-10-14T01:02:03.000Z',
        module: 'token',
        reason: 'token.burn',
        entries: [
          { accountId: 'a-1', assetId: ASSET, direction: 'credit', amount: '10.000000000000000001' },
          { accountId: 'a-2', assetId: ASSET, direction: 'debit', amount: '10.000000000000000001' },
        ],
      },
    });
    const tx = await client().getTx(TX_ID);
    expect(tx?.id).toBe(TX_ID);
    expect(tx?.idempotencyKey).toBe('token.burn:IFC:r-1');
    expect(tx?.entries.map((e) => [e.accountId, e.assetId, e.direction, e.amount])).toEqual([
      ['a-1', ASSET, 'credit', amt('10.000000000000000001')],
      ['a-2', ASSET, 'debit', amt('10.000000000000000001')],
    ]);
    expect(formatAmount(tx!.entries[0]!.amount)).toBe('10.000000000000000001');
  });

  it('throws when the ledger refuses, rather than reading it as "not booked"', async () => {
    respond = () => ({ status: 400, body: { message: 'txId must be a uuid', code: 'BAD_REQUEST' } });
    await expect(client().getTx('nope')).rejects.toThrow();
  });
});

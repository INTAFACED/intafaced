import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatAmount, LedgerError, MemoryLedger, mintBoundary, parseAmount as amt, userAvailable, type PostRequest } from '@intafaced/ledger-client';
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
const client = () => createLedgerClient('http://ledger.test', SECRET);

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
    await createLedgerClient('http://ledger.test/', SECRET).postRecipe(movement(9));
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


describe('errors', () => {
  it('preserves the ledger’s own error code rather than collapsing it', async () => {
    respond = () => ({ status: 422, body: 'ledger.insufficient_funds' });

    await expect(client().postRecipe(movement(12))).rejects.toThrow(/ledger\.insufficient_funds/);
  });




});

describe('retries — bounded, same body, re-signed', () => {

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

  const door = () => createLedgerClient('http://ledger.test', DOOR_SECRET);
  const request = (n = 100) => movement(n, '12.5');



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





});



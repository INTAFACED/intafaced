import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, formatAmount, mintBoundary, parseAmount as amt, rewardsEngine, type PostRequest } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { serviceAuthHeaders, verifyServiceHeaders } from '@intafaced/contracts';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

function retained(body: string) {
  return { retained: true as const, bytes: Buffer.from(body, 'utf8') };
}

const SERVICE = 'svc-identity';
const ASSET = 'USDT';
const USER = '11111111-1111-4111-8111-111111111111';

const movement = (id = 'p-1', amount = '1'): PostRecipeCall => ({
  recipe: 'rewardPay',
  input: { rewardId: id, userId: USER, assetId: ASSET, amount, reason: 'affiliate.commission.paid' },
});
const secondMovement = (amount = '100'): PostRecipeCall => ({
  recipe: 'sweepFeesToRewards',
  input: { windowId: 'fee-event-1:b-1:0', sourceModule: 'pay', assetId: ASSET, amount },
});
const built = (call: PostRecipeCall): PostRequest => postRecipeRequest(call).request;
const SECOND_KEY = 'token.fee.sweep:fee-event-1:b-1:0:pay:USDT';
const SECOND_MODULE = 'token';
const SECOND_REASON = 'token.fee.swept';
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
  it('sends the amount as a decimal string, and no entries: the ledger builds them', async () => {
    await client().postRecipe(movement('p-amt', '100.5'));

    const body = sent[0]!.body as { recipe: string; input: { amount: unknown }; entries?: unknown };
    expect(body.recipe).toBe('rewardPay');
    expect(typeof body.input.amount).toBe('string');
    expect(body.input.amount).toBe('100.5');
    expect(body.entries).toBeUndefined();
  });


  it('survives JSON at all — a leaked bigint would throw before the request went out', async () => {
    await expect(client().postRecipe(movement('p-json', '40'))).resolves.toBeDefined();

    expect(sent[0]!.raw).toContain('"amount":"40"');
  });

  it('preserves 18 decimal places exactly, where a float would not', async () => {
    const dust = '0.000000000000000001';
    await client().postRecipe(movement('p-dust', dust));

    const body = sent[0]!.body as { input: { amount: string } };
    expect(body.input.amount).toBe(dust);
    expect(amt(body.input.amount)).toBe(amt(dust));
  });

  it('preserves a value far beyond what a double can represent', async () => {
    const huge = '9007199254740993.000000000000000001';
    await client().postRecipe(movement('huge-amount-test', huge));

    const body = sent[0]!.body as { input: { amount: string } };
    expect(body.input.amount).toBe(huge);
    expect(Number(body.input.amount).toString()).not.toBe(huge);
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



  it('never retries a refusal: a 4xx is the ledger’s answer, sent once', async () => {
    respond = () => ({ status: 422, body: 'ledger.insufficient_funds' });
    await expect(client().postRecipe(movement('p-422'))).rejects.toThrow(/insufficient_funds/);
    expect(sent).toHaveLength(1);
  });
});

describe('retries — bounded, same body, re-signed', () => {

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

describe('capability — narrow affiliate payout surface only', () => {
  it('hands identity only postRecipe, getTxReceiptByKey, and resolveAccountId: no raw post, no balance, no balances, no getTx', () => {
    expect(Object.keys(client())).toEqual(['postRecipe', 'getTxReceiptByKey', 'resolveAccountId']);
  });
});

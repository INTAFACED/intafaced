import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LedgerError,
  MemoryLedger,
  formatAmount,
  parseAmount as amt,
  railBoundary,
  rewardsEngine,
  tokenStakeAccount,
} from '@intafaced/ledger-client';
import { verifyServiceHeaders } from '@intafaced/contracts';
import { createLedgerClient } from './ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from './ledger-door-fake.js';

function retained(body: string) {
  return { retained: true as const, bytes: Buffer.from(body, 'utf8') };
}

const SERVICE = 'svc-token';
const ASSET = 'IFC';
const USER = '11111111-1111-4111-8111-111111111111';
const STAKE = tokenStakeAccount(USER, ASSET, '00000000-0000-4000-8000-000000000001');
const READ_REF = rewardsEngine(ASSET);
const READ_BODY = { ownerType: 'house', ownerId: 'rewards-engine', assetId: ASSET, kind: 'available' };

interface Captured {
  url: string;
  headers: Record<string, string>;
  raw: string;
  body: unknown;
}

const realFetch = globalThis.fetch;
let sent: Captured[];
let respond: () => { status: number; body: unknown };

beforeEach(() => {
  sent = [];
  respond = () => ({ status: 200, body: { accountId: 'acc-1', amount: '0' } });

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const raw = typeof init?.body === 'string' ? init.body : '';
    sent.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      raw,
      body: raw ? JSON.parse(raw) : undefined,
    });
    const { status, body } = respond();
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const SECRET = 'test-internal-service-secret-32-chars';
const client = () => createLedgerClient('http://ledger.test', SECRET, undefined);

describe('balances — amounts come back as decimal strings and become bigints', () => {
  it('parses a balance into a scaled bigint', async () => {
    respond = () => ({ status: 200, body: { accountId: 'acc-1', amount: '97.5' } });

    const balance = await client().balance(STAKE);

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

  it('refuses a malformed amount instead of coercing it', async () => {
    respond = () => ({ status: 200, body: { accountId: 'acc-4', amount: '97.5e2' } });
    await expect(client().balance(STAKE)).rejects.toThrow();
  });
});

describe('errors', () => {
  it('keeps a ledger refusal a LedgerError with its code, and does not retry it', async () => {
    respond = () => ({ status: 412, body: { message: 'frozen', code: 'ledger.frozen' } });
    const err = await client()
      .balance(STAKE)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LedgerError);
    expect((err as LedgerError).code).toBe('ledger.frozen');
    expect(sent).toHaveLength(1);
  });

  it('retries a read once, with a valid signature each time', async () => {
    respond = () => ({ status: 503, body: 'busy' });
    await expect(client().balance(STAKE)).rejects.toThrow();
    expect(sent).toHaveLength(2);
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
    await book.post({
      idempotencyKey: 'seed:rewards',
      module: 'token',
      reason: 'test',
      entries: [
        { account: railBoundary('test', ASSET), direction: 'credit', amount: amt('12.5') },
        { account: READ_REF, direction: 'debit', amount: amt('12.5') },
      ],
    });
    calls = [];
    globalThis.fetch = fakeLedgerDoor(book, DOOR_SECRET, calls);
  });

  it(`reads as exactly ${SERVICE} (a wrong secret would be a 401)`, async () => {
    const read = await createLedgerClient('http://ledger.test', DOOR_SECRET, undefined).balance(READ_REF);
    expect(formatAmount(read.amount)).toBe('12.5');
    expect(calls.map((c) => [c.path, c.service])).toEqual([['/trpc/balance', SERVICE]]);
    await expect(
      createLedgerClient('http://ledger.test', 'a-different-secret-of-32-characters!!', undefined).balance(STAKE),
    ).rejects.toThrow(/401|unauthenticated/);
  });

  it('never leaks the raw secret: not in a header, a body, or an error', async () => {
    const seen: string[] = [];
    const spy = fakeLedgerDoor(book, DOOR_SECRET, calls);
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push(JSON.stringify(init?.headers ?? {}), String(init?.body ?? ''));
      return spy(input, init);
    }) as typeof fetch;

    const failure = await createLedgerClient('http://ledger.test', DOOR_SECRET + 'x', undefined)
      .balance(STAKE)
      .catch((e: Error) => e);

    expect(seen.length).toBeGreaterThan(0);
    for (const text of seen) expect(text).not.toContain(DOOR_SECRET);
    expect(String((failure as Error).message)).not.toContain(DOOR_SECRET);
  });
});

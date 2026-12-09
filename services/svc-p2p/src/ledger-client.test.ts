import { afterEach, describe, expect, it, vi } from 'vitest';
import { InsufficientFundsError } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { createLedgerClient } from './ledger-client.js';

describe('P2P ledger transport budget', () => {
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.5, 2_147_483_648, null as unknown as number, '15' as unknown as number])(
    'refuses invalid timeoutMs %s instead of disabling its deadline',
    (timeoutMs) => {
      expect(() => createLedgerClient('http://fixture.invalid', 'synthetic-p2p-fixture-internal-secret', { timeoutMs })).toThrow(
        RangeError,
      );
    },
  );
});

it('accepts the actual published ACK fields without inventing transaction-ID or hash formats', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            txId: 'opaque-server-id',
            hash: 'opaque-server-hash',
            postedAt: '2026-10-11T00:00:00.000Z',
            ...named(lock()),
            entries: [],
          }),
        ),
    ),
  );
  try {
    const ledger = createLedgerClient('http://fixture.invalid', 'synthetic-p2p-fixture-internal-secret');
    await expect(ledger.postRecipe(lock())).resolves.toMatchObject({
      id: 'opaque-server-id',
      hash: 'opaque-server-hash',
      postedAt: new Date('2026-10-11T00:00:00.000Z'),
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

afterEach(() => vi.unstubAllGlobals());

const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const TRADE = '00000000-0000-4000-8000-0000000000a6';
const SCRIPT_SECRET = 'scripted-p2p-fixture-internal-secret';

/** svc-p2p's escrow lock as it names it on the door; `posted(call)` is the post the door builds from it. */
const lock = (amount = '100'): PostRecipeCall => ({
  recipe: 'escrowLock',
  input: { tradeId: TRADE, sellerId: SELLER, buyerId: BUYER, assetId: 'USDT', amount },
});
const posted = (call: PostRecipeCall) => postRecipeRequest(call).request;
/** What a door receipt names beside the booking: the key, module and reason the recipe builds. */
const named = (call: PostRecipeCall) => {
  const { idempotencyKey, module, reason } = posted(call);
  return { idempotencyKey, module, reason };
};

/** One recorded request, as the ledger saw it. */
interface Seen {
  path: string;
  headers: Record<string, string>;
  raw: string;
}

/** A scripted door: `answer(path, nth)` is the response for the nth call to that path. */
function scripted(answer: (path: string, nth: number) => { status: number; body: unknown } | 'hang') {
  const seen: Seen[] = [];
  const counts = new Map<string, number>();
  const fetchStub = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    seen.push({ path, headers: (init?.headers ?? {}) as Record<string, string>, raw: String(init?.body ?? '') });
    const nth = (counts.get(path) ?? 0) + 1;
    counts.set(path, nth);
    const verdict = answer(path, nth);
    if (verdict === 'hang') {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      });
    }
    return new Response(JSON.stringify(verdict.body), { status: verdict.status, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchStub);
  return seen;
}

/**
 * THE FUNDS REFUSAL. p2p-service voids a trade only on a typed, DEFINITIVE `InsufficientFundsError`. The client makes it
 * definitive only when the wire body is complete and consistent AND the ledger's own balance read names the same credited
 * account; every weaker answer is an unknown outcome (a plain Error), which leaves the trade re-drivable.
 */
describe('funds refusal is definitive only when the ledger body and the balance read agree', () => {
  const funds = (overrides: Record<string, unknown> = {}) => ({
    message: 'Insufficient funds',
    code: 'ledger.insufficient_funds',
    accountId: 'acct-seller',
    assetId: 'USDT',
    requested: '100',
    availableBalance: '3',
    ...overrides,
  });
  const UNKNOWN = 'svc-ledger incomplete or inconsistent funds refusal; outcome unknown';

  /** post -> 400 funds body; balance -> identity (default agrees with `accountId: 'acct-seller'`). */
  const door = (
    body: unknown,
    balance: { status: number; body: unknown } = { status: 200, body: { accountId: 'acct-seller', amount: '3' } },
  ) => scripted((path) => (path === '/trpc/postRecipe' ? { status: 400, body } : balance));

  const run = () =>
    createLedgerClient('http://ledger.test', SCRIPT_SECRET)
      .postRecipe(lock('100'))
      .catch((error: unknown) => error as Error);

  it.each([
    ['a blank message', funds({ message: ' ' })],
    ['a padded accountId', funds({ accountId: ' acct-seller' })],
    ['no assetId', funds({ assetId: '' })],
    ['a padded requested', funds({ requested: ' 100' })],
    ['an unparseable requested', funds({ requested: '1e2' })],
    ['availability not below the request', funds({ availableBalance: '100' })],
    ['a negative availability', funds({ availableBalance: '-1' })],
    ['a message that contradicts the fields', funds({ message: 'Insufficient BTC: requested 100, available 3' })],
    ['a request no credit leg matches', funds({ requested: '99' })],
    ['an asset no credit leg carries', funds({ assetId: 'BTC', requested: '100' })],
  ])('is an unknown outcome, not a refusal, for %s', async (_what, body) => {
    door(body);
    const error = await run();
    expect(error).not.toBeInstanceOf(InsufficientFundsError);
    expect((error as Error).message).toBe(UNKNOWN);
  });

  it.each([
    ['a body that is not an object', 'ledger.insufficient_funds'],
    ['a JSON array', [funds()]],
    ['another code', funds({ code: 'ledger.frozen' })],
  ])('never types %s as a funds refusal, and reads nothing more', async (_what, body) => {
    const seen = door(body);
    expect(await run()).not.toBeInstanceOf(InsufficientFundsError);
    expect(seen.map((c) => c.path)).toEqual(['/trpc/postRecipe']);
  });

  it.each([
    ['an account that is not the refused one', { status: 200, body: { accountId: 'someone-else', amount: '3' } }],
    ['a balance read that fails', { status: 500, body: { message: 'boom' } }],
    ['a balance read with no amount', { status: 200, body: { accountId: 'acct-seller' } }],
    ['a balance read with an unparseable amount', { status: 200, body: { accountId: 'acct-seller', amount: '3e1' } }],
    ['a balance read that is not an object', { status: 200, body: [] }],
  ])('is an unknown outcome, not a refusal, for %s', async (_what, balance) => {
    door(funds(), balance);
    const error = await run();
    expect(error).not.toBeInstanceOf(InsufficientFundsError);
    expect((error as Error).message).toBe(UNKNOWN);
  });
});

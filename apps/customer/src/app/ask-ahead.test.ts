import { BANK_OWN_MOVES_LIST } from '@intafaced/contracts/bank-own-moves-procedures';
import { BANK_PAY_YOURSELF_SUMMARY } from '@intafaced/contracts/bank-pay-yourself-procedures';
import { BANK_SPACES_LIST } from '@intafaced/contracts/bank-spaces-list';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';
import { IDENTITY_PREFERENCES_GET } from '@intafaced/contracts/identity-preferences-procedures';
import { SAFE_MONEY_NAMESPACE } from '@intafaced/contracts/safe-money-preferences';
import { WATCHLISTS_NAMESPACE } from '@intafaced/contracts/watchlists-preferences';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createProtocolApi } from '../features/protocol/api';
import { createEmbeddedWalletApi } from '../features/protocol/embedded-wallet/embedded-wallet-api';
import { createTradingSessionApi } from '../features/protocol/embedded-wallet/trading-session';
import { createVenueAccountApi } from '../features/protocol/venue-wallet/venue-account-api';
import { venueApi } from '../features/trade/venue-api';
import { askAhead } from '../shared/ahead';
import { createApiClient } from '../shared/api';
import { TRPC_BATCH_MODULES } from '../shared/trpc-batch';

const OWNER = '0x00000000000000000000000000000000000000aa';
const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid-testnet', displayName: 'TEST venue (testnet)', proofLevel: 'partner-sandbox' },
  test: true,
  label: 'TEST',
  chainId: 421614,
  builder: null,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const signedIn = (accessToken: string) => json({ result: { data: { accessToken, userId: 'TEST-person' } } });

/** Our services, as the head script asks them. `asked`: every question, with the sign-in it came with. */
function services({ status = STATUS as object, wallet = { address: OWNER.toUpperCase().replace('0X', '0x') } as object | null } = {}) {
  const asked: { url: string; bearer: string | null; parts: string[] }[] = [];
  const one = (url: string) => {
    if (url === '/api/v1/venue/status') return status;
    if (url.startsWith('/api/protocol/trpc/embeddedWallet.status')) return { result: { data: { wallet } } };
    return url.includes('/trpc/') ? { result: { data: { of: url } } } : { of: url };
  };
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input),
      at = new URL(url, 'https://intafaced.test'),
      batch = at.searchParams.has('batch'),
      parts = url.startsWith('/api/v1/together')
        ? at.searchParams.getAll('ask')
        : batch
          ? at.pathname.split('/').at(-1)!.split(',')
          : [url];
    asked.push({ url, bearer: new Headers(init?.headers).get('authorization'), parts });
    // a service that takes no two at once refuses them, as the bank's does
    if (batch && !TRPC_BATCH_MODULES.has(url.split('/')[2]!)) return json({}, 400);
    if (url.startsWith('/api/v1/together')) return json({ answers: parts.map((part) => ({ status: 200, body: one(part) })) });
    return json(batch ? parts.map((part) => one(`/trpc/${part}`)) : one(url));
  });
  vi.stubGlobal('fetch', fetcher);
  return asked;
}
const head = (signIn: Promise<Response>) => (new Function(`return (${askAhead})`)() as (one: Promise<Response>) => void)(signIn);
/** The app under a sign-in of its own. `asked`: what it still had to ask by itself. */
function app(token: string) {
  const asked: string[] = [];
  const api = createApiClient({
    token: () => token,
    fetch: async (url) => {
      asked.push(decodeURIComponent(String(url)));
      return json({ answers: [] }, 503);
    },
  });
  const read = (path: string) => api.rest(path, z.object({ of: z.string() }));
  return { api, asked, read };
}
/** Everything the head script asked for has its answer. What is about the wallet goes out only once that one is known, so it looks twice. */
async function settled() {
  const ahead: { who: Promise<unknown>; of: Record<string, Promise<unknown>> } = Reflect.get(globalThis, '__ifcAhead');
  await ahead.who;
  await Promise.all(Object.values(ahead.of));
  await Promise.all(Object.values(ahead.of));
}

beforeEach(() => vi.stubGlobal('window', globalThis));
afterEach(() => {
  delete (globalThis as { __ifcAhead?: unknown }).__ifcAhead;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('what the desk asks for while its code is still on the way', () => {
  // Catches: a question that the app has put into other words since. Its answer would come for nobody, and the desk would wait for the app's own again.
  it('is asked in the very words of the app, so nothing is asked twice', async () => {
    const theirs = services();
    head(Promise.resolve(signedIn('TEST-1')));
    await settled();
    const early = theirs.flatMap((one) => one.parts);
    expect(theirs.every((one) => one.bearer === 'Bearer TEST-1')).toBe(true);
    const { api, asked } = app('TEST-1');
    const [venue, account] = [venueApi(api), createVenueAccountApi(api)];
    const all = [
      venue.markets(),
      api.rest('/venue/tickers', z.unknown()),
      api.rest('/venue/market-states', z.unknown()),
      venue.status(),
      venue.accountSummary(OWNER),
      venue.positions(OWNER),
      venue.balances(OWNER),
      venue.openOrders(OWNER),
      venue.accountMode(OWNER),
      venue.protections(OWNER),
      venue.vaultHoldings(OWNER),
      venue.arrivals(OWNER),
      venue.spotOrders(OWNER),
      account.deposits(OWNER),
      account.withdrawals(OWNER),
      venue.feeTier(OWNER),
      venue.builderFeeApproval(OWNER),
      venue.protectionAgent(OWNER),
      createTradingSessionApi(api).session(OWNER),
      createProtocolApi(api).ammPairs(),
      createEmbeddedWalletApi(api).status(),
      api.call(IDENTITY_ME, undefined),
      api.call(IDENTITY_PREFERENCES_GET, { namespace: SAFE_MONEY_NAMESPACE }),
      api.call(IDENTITY_PREFERENCES_GET, { namespace: WATCHLISTS_NAMESPACE }),
      api.call(IDENTITY_KYC_STATUS, { limit: 1 }),
      api.call(BANK_SPACES_LIST, { limit: 200 }),
      api.call(BANK_PAY_YOURSELF_SUMMARY, undefined),
      api.call(BANK_OWN_MOVES_LIST, { limit: 100 }),
    ];
    // the account's status is read here and before the first own read
    expect(early).toHaveLength(all.length);
    await Promise.all(all);
    expect(asked).toEqual([]);
  });

  // Catches: one person's account shown to the next one who signs in on this device, or an answer given to somebody who isn't signed in.
  it('is given to nobody but the sign-in it was asked with', async () => {
    services();
    head(Promise.resolve(signedIn('TEST-1')));
    await settled();
    const other = app('TEST-2');
    expect(await other.read(`/venue/positions?owner=${OWNER}`)).toMatchObject({ ok: false });
    expect(other.asked).toHaveLength(1);
    const visitor = app('');
    expect(await visitor.read('/venue/spot-orders')).toMatchObject({ ok: false });
    expect(visitor.asked).toHaveLength(1);
  });

  // Catches: trades or orders from before something was sent, shown as if they were of now, and the same answer again at the next look.
  it('is given once, not after ten seconds, and never after something was changed', async () => {
    const once = `/venue/positions?owner=${OWNER}`;
    services();
    head(Promise.resolve(signedIn('TEST-1')));
    const mine = app('TEST-1');
    await settled();
    const said = { ok: true, data: { of: `/api/v1${once}` } };
    expect(await Promise.all([mine.read(once), mine.read(once)])).toMatchObject([said, said]);
    expect(mine.asked).toHaveLength(0);
    expect(await mine.read(once)).toMatchObject({ ok: false });
    expect(mine.asked).toHaveLength(1);

    await mine.api.rest('/venue/orders', z.unknown(), { method: 'POST', body: {} });
    expect(await mine.read(`/venue/orders/open?owner=${OWNER}`)).toMatchObject({ ok: false });
    expect(mine.asked).toHaveLength(3);

    head(Promise.resolve(signedIn('TEST-1')));
    await settled();
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 10_001);
    expect(await mine.read(`/venue/balances?owner=${OWNER}`)).toMatchObject({ ok: false });
    vi.mocked(performance.now).mockRestore();
    expect(mine.asked).toHaveLength(4);
  });

  // Catches: every question about the account asked twice when somebody comes back, whose wallet the app still knows and asks about at once.
  it('leaves out what the app asked by itself already', async () => {
    const theirs = services();
    head(Promise.resolve(signedIn('TEST-1')));
    const mine = app('TEST-1');
    await mine.read(`/venue/deposits?owner=${OWNER}`);
    expect(mine.asked).toHaveLength(1);
    await settled();
    const early = theirs.flatMap((one) => one.parts);
    expect(early).toContain(`/api/v1/venue/withdrawals?owner=${OWNER}`);
    expect(early).not.toContain(`/api/v1/venue/deposits?owner=${OWNER}`);
  });

  // Catches: the app asking a second time because it was quicker than the answer about who this is.
  it('is waited for while it is still on its way, and asked by the app itself where nothing came', async () => {
    services();
    let answer: (one: Response) => void = () => undefined;
    head(new Promise<Response>((go) => (answer = go)));
    const mine = app('TEST-1');
    const waits = mine.read('/venue/tickers');
    answer(signedIn('TEST-1'));
    expect(await waits).toMatchObject({ ok: true });
    expect(mine.asked).toHaveLength(0);
    vi.stubGlobal('fetch', async () => json({}, 503));
    head(Promise.resolve(signedIn('TEST-1')));
    expect(await mine.read('/venue/tickers')).toMatchObject({ ok: false });
    expect(mine.asked).toHaveLength(1);
  });

  // Catches: an address told to our service by somebody whose browser asks the exchange itself, and questions about an account that nobody has.
  it.each([
    ['reads the exchange itself', { status: { ...STATUS, walletReads: { baseUrl: 'https://exchange.test', perpDexs: [] } } }],
    ['finds the exchange away', { status: { ...STATUS, available: false } }],
    ['has no wallet of ours', { wallet: null }],
  ])('asks nothing about the account of somebody who %s', async (_who, now) => {
    const asked = services(now);
    head(Promise.resolve(signedIn('TEST-1')));
    await settled();
    expect(asked.length).toBeGreaterThan(3);
    expect(asked.flatMap((one) => one.parts).filter((url) => /owner=/.test(url))).toEqual([]);
  });

  it('asks nothing at all for a visitor', async () => {
    const asked = services();
    head(Promise.resolve(json({}, 401)));
    await settled();
    expect(asked).toEqual([]);
  });
});

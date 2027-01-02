import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createProtocolApi } from '../features/protocol/api';
import { venueApi } from '../features/trade/venue-api';
import { createApiClient } from '../shared/api';
import { askAhead, askPublicAhead } from './ask-ahead';
import { hasReadyPublic, PUBLIC_NAME, PUBLIC_URLS } from '../shared/ahead';

/** What our services answer the same to everybody. */
const SAME_FOR_ALL = [
  '/api/v1/venue/status',
  '/api/protocol/trpc/amm.pairs',
  '/api/v1/venue/markets',
  '/api/v1/venue/tickers',
  '/api/v1/venue/market-states',
];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const signedIn = (accessToken: string) => json({ result: { data: { accessToken, userId: 'TEST-person' } } });

/** Our services, as the head script asks them. `asked`: every question, with the sign-in it came with. */
function services() {
  const asked: { bearer: string | null; parts: string[] }[] = [];
  const one = (of: string) => (of.includes('/trpc/') ? { result: { data: { of } } } : { of });
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const at = new URL(input, 'https://intafaced.test'),
      many = at.pathname === '/api/v1/together',
      parts = many ? at.searchParams.getAll('ask') : [input];
    asked.push({ bearer: new Headers(init?.headers).get('authorization'), parts });
    return json(many ? { answers: parts.map((part) => ({ status: 200, body: one(part) })) } : one(input));
  });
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
  return { api, asked, read: (path: string) => api.rest(path, z.object({ of: z.string() })) };
}
async function settled() {
  const { of }: { of: Record<string, Promise<unknown>> } = Reflect.get(globalThis, '__ifcAhead');
  await Promise.all(Object.values(of));
}

beforeEach(() => vi.stubGlobal('window', globalThis));
afterEach(() => {
  delete (globalThis as { __ifcAhead?: unknown }).__ifcAhead;
  delete (globalThis as { [PUBLIC_NAME]?: unknown })[PUBLIC_NAME];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('what the desk asks for while its code is still on the way', () => {
  // Catches: a question about somebody, whose answer would lie here while nothing can hear yet that they signed out, changed their wallet or moved money.
  it('is the same for everybody', async () => {
    const theirs = services();
    head(Promise.resolve(signedIn('TEST-1')));
    await settled();
    expect(theirs.flatMap((one) => one.parts)).toEqual(SAME_FOR_ALL);
    expect(theirs.every((one) => one.bearer === 'Bearer TEST-1')).toBe(true);
  });

  // Catches: a question that the app has put into other words since. Its answer would come for nobody, and the desk would wait for the app's own again.
  it('is asked in the very words of the app, so nothing is asked twice', async () => {
    services();
    head(Promise.resolve(signedIn('TEST-1')));
    await settled();
    const { api, asked } = app('TEST-1');
    const venue = venueApi(api);
    await Promise.all([
      venue.status(),
      venue.markets(),
      api.rest('/venue/tickers', z.unknown()),
      api.rest('/venue/market-states', z.unknown()),
      createProtocolApi(api).ammPairs(),
    ]);
    // the desk shows it, and asks for it once more before its first own read
    await venue.status();
    expect(asked).toEqual([]);
  });

  it('is given to nobody but the sign-in it was asked with', async () => {
    services();
    head(Promise.resolve(signedIn('TEST-1')));
    await settled();
    for (const token of ['TEST-2', '']) {
      const other = app(token);
      expect(await other.read('/venue/tickers')).toMatchObject({ ok: false });
      expect(other.asked).toHaveLength(1);
    }
  });

  // Catches: the prices of the page's opening, shown again at the next look or long after it.
  it('is given once, and not after five seconds', async () => {
    services();
    head(Promise.resolve(signedIn('TEST-1')));
    await settled();
    const mine = app('TEST-1'),
      said = { ok: true, data: { of: '/api/v1/venue/tickers' } };
    expect(await Promise.all([mine.read('/venue/tickers'), mine.read('/venue/tickers')])).toMatchObject([said, said]);
    expect(mine.asked).toHaveLength(0);
    expect(await mine.read('/venue/tickers')).toMatchObject({ ok: false });
    expect(mine.asked).toHaveLength(1);
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 5_001);
    expect(await mine.read('/venue/market-states')).toMatchObject({ ok: false });
    expect(mine.asked).toHaveLength(2);
  });

  // Catches: the app asking a second time because it was quicker than the answer about who this is, and one that waits for an answer that never comes.
  it('is waited for while it is on its way, and asked by the app itself where nothing came', async () => {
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

  it('is nothing at all for a visitor', async () => {
    const asked = services();
    head(Promise.resolve(json({}, 401)));
    await settled();
    expect(asked).toEqual([]);
  });
});

describe('public venue prices and states asked in <head> before sign-in is known', () => {
  const headPublic = () => (new Function(`return (${askPublicAhead})`)() as () => void)();
  async function settledPublic() {
    const { of }: { of: Record<string, Promise<unknown>> } = Reflect.get(globalThis, PUBLIC_NAME);
    await Promise.all(Object.values(of));
  }

  it('asks only strictly public venue prices and states, never with an Authorization header', async () => {
    const asked = services();
    headPublic();
    await settledPublic();
    expect(asked.flatMap((one) => one.parts)).toEqual([...PUBLIC_URLS]);
    expect(asked.every((one) => one.bearer === null)).toBe(true);
    expect(PUBLIC_URLS.every((url) => hasReadyPublic(url))).toBe(true);
    expect(hasReadyPublic('/api/v1/account/balance')).toBe(false);
  });

  it('serves the public answers once to a visitor or signed-in reader, expires after 5s, and never serves non-public URLs', async () => {
    services();
    headPublic();
    await settledPublic();
    // Plant a non-public URL on the public map: takeAhead must ignore anything outside PUBLIC_URLS.
    Reflect.get(globalThis, PUBLIC_NAME).of['/api/v1/account/balance'] = Promise.resolve({ of: 'leaked' });

    const visitor = app('');
    expect(await visitor.read('/venue/tickers')).toMatchObject({ ok: true, data: { of: '/api/v1/venue/tickers' } });
    expect(visitor.asked).toEqual([]);
    expect(hasReadyPublic('/api/v1/venue/tickers')).toBe(false);
    expect(hasReadyPublic('/api/v1/venue/market-states')).toBe(true);
    // Consumed once: a second read asks the server anew.
    expect(await visitor.read('/venue/tickers')).toMatchObject({ ok: false });
    expect(visitor.asked).toHaveLength(1);
    // Non-public URL planted on public map is never served.
    expect(await visitor.read('/account/balance')).toMatchObject({ ok: false });
    expect(visitor.asked).toHaveLength(2);

    // Signed-in user can still take the remaining public market-states entry, while authenticated entries stay bound to their token.
    const signed = app('TEST-1');
    expect(await signed.read('/venue/market-states')).toMatchObject({ ok: true, data: { of: '/api/v1/venue/market-states' } });
    expect(signed.asked).toEqual([]);

    // Expired public entries are never served.
    headPublic();
    await settledPublic();
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5_001);
    const late = app('');
    expect(await late.read('/venue/tickers')).toMatchObject({ ok: false });
    expect(late.asked).toHaveLength(1);
  });

  it('does not re-fetch tickers and market-states under Bearer when askPublicAhead already fired them', async () => {
    const asked = services();
    headPublic();
    head(Promise.resolve(signedIn('TEST-1')));
    await settledPublic();
    await settled();
    const authedParts = asked.filter((one) => one.bearer === 'Bearer TEST-1').flatMap((one) => one.parts);
    expect(authedParts).toEqual(['/api/v1/venue/status', '/api/protocol/trpc/amm.pairs', '/api/v1/venue/markets']);
  });
});

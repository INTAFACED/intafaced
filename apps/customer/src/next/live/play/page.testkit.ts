/** The page of somebody who isn't signed in, with the account of this browser and an order path of its own. */
import { afterEach, beforeEach, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { venueApi } from '../../../features/trade/venue-api';
import type { Draft, Outcome, Reviewed } from '../../plug';
import { createAccess } from '../access';
import { createOrders, type Orders } from '../orders/engine';
import { browserLocks, pretendMarket } from './market.testkit';

export const BTC = 'BTC-PERP';
export const T0 = Date.parse('2026-12-27T03:30:00.000Z');

/** What ends the pages of a test. */
export const tabs: (() => void)[] = [];
/** Everything that left the page. */
export const left: { method: string; url: string; body: string | null }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: T0, shouldAdvanceTime: true, advanceTimeDelta: 50 });
  vi.resetModules();
  localStorage.clear();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: browserLocks() });
  left.length = 0;
  vi.stubGlobal('fetch', async (input: unknown, init?: RequestInit) => {
    left.push({ method: init?.method ?? 'GET', url: String(input), body: typeof init?.body === 'string' ? init.body : null });
    return new Response(JSON.stringify({ code: 'NotFound', message: 'nobody is there' }), { status: 404 });
  });
  return () => vi.useRealTimers();
});
afterEach(() => {
  for (const stop of tabs.splice(0)) stop();
  vi.unstubAllGlobals();
});

export async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(50);
  return job;
}

/** What stands between the page's questions and the account. */
export type Way = (url: string, init: RequestInit | undefined, go: () => Promise<Response>) => Promise<Response>;
/** A page as it opens for somebody who isn't signed in. A second one in the same browser is the page after a reload. */
export async function page(market = pretendMarket(), way: Way = (_u, _i, go) => go()) {
  vi.resetModules();
  const { fedBy, followTabs, here, hereFetch, offerHere } = await import('./index');
  // The clock of the test runs ahead of the disk, and a question waits only 15 seconds.
  await import('./exchange');
  fedBy(market.real);
  offerHere(true);
  tabs.push(followTabs());
  const account = here.read()!;
  const between: typeof fetch = (input, init) => way(String(input), init, () => hereFetch(input, init));
  const visitor = createApiClient({ fetch: between });
  /** Somebody who signed in asks our service itself. */
  const person = createApiClient({ fetch: (input, init) => globalThis.fetch(input, init) });
  let signedIn = false;
  const api = visitor;
  const turns = new Set<() => void>();
  const venue = venueApi(api);
  const access = createAccess(
    {
      userId: () => (signedIn ? 'a-person' : account.id),
      api: () => (signedIn ? person : visitor),
      watch: (tell) => (turns.add(tell), () => void turns.delete(tell)),
    },
    {
      address: () => (signedIn ? null : account.address),
      sign: () => Promise.resolve({ status: 'signed', signature: account.seal }),
      watch: (tell) => (turns.add(tell), () => void turns.delete(tell)),
    },
  );
  await running(access.look());
  const tab = createOrders({
    api: () => (signedIn ? person : visitor),
    venue: () => venueApi(signedIn ? person : visitor),
    status: access.status,
    acting: access.acting,
  });
  const of = account.address;
  const value = async <T>(read: Promise<{ ok: true; data: { value: T } } | { ok: false; message: string }>): Promise<T> => {
    const answer = await running(read);
    if (!answer.ok) throw new Error(answer.message);
    return answer.data.value;
  };
  return {
    market,
    account,
    hereFetch,
    /** The same page, a moment later, for somebody who has signed in. */
    signsIn() {
      signedIn = true;
      offerHere(false);
      for (const tell of Array.from(turns)) tell();
    },
    venue,
    tab,
    access,
    value,
    worth: async () => (await value(venue.accountSummary(of))).equity,
    positions: () => value(venue.positions(of)),
    orders: () => value(venue.openOrders(of)),
    fills: () => value(venue.fills(of, new Date(0).toISOString())),
  };
}
export type Page = Awaited<ReturnType<typeof page>>;

/** Exact: a `number` never holds an amount. */
export const units = (amount: string): bigint => {
  const [, minus, whole, rest = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount) ?? [];
  const at = BigInt(whole! + rest.padEnd(18, '0'));
  return minus ? -at : at;
};

export type Open = Extract<Draft, { do: 'open' }>;
export const buys = (over: Partial<Open> = {}): Open => ({
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'quote', amount: '500' },
  kind: 'market',
  stop: '49000',
  target: 'none',
  ...over,
});
export async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await running(tab.review(draft));
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
export async function sent(tab: Orders, made: Reviewed): Promise<Outcome> {
  const answer = await running(tab.send(made));
  await vi.advanceTimersByTimeAsync(500);
  return answer;
}

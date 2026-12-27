// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { venueApi } from '../../../features/trade/venue-api';
import type { Draft, Outcome, Reviewed } from '../../plug';
import { createAccess } from '../access';
import { createOrders, type Orders } from '../orders/engine';
import { browserLocks, pretendMarket } from './market.testkit';

const BTC = 'BTC-PERP';
const T0 = Date.parse('2026-12-27T03:30:00.000Z');

const seen: unknown[] = [];
/** Everything that left the page. */
const left: { method: string; url: string; body: string | null }[] = [];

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
afterEach(() => vi.unstubAllGlobals());

async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(50);
  return job;
}

/** A page as it opens for somebody who isn't signed in. A second one in the same browser is the page after a reload. */
async function page(market = pretendMarket()) {
  vi.resetModules();
  const { fedBy, here, hereFetch, offerHere } = await import('./index');
  // The clock of the test runs ahead of the disk, and a question waits only 15 seconds.
  await import('./exchange');
  fedBy(market.real);
  offerHere(true);
  const account = here.read()!;
  const api = createApiClient({
    fetch: async (i, init) => {
      const r = await hereFetch(i, init);
      if (init?.method === 'POST' || !r.ok) seen.push([String(i), init?.body, r.status, (await r.clone().text()).slice(0, 1500)]);
      return r;
    },
  });
  const venue = venueApi(api);
  const access = createAccess(
    { userId: () => account.id, api: () => api, watch: () => () => undefined },
    {
      address: () => account.address,
      sign: () => Promise.resolve({ status: 'signed', signature: account.seal }),
      watch: () => () => undefined,
    },
  );
  await running(access.look());
  const tab = createOrders({ api: () => api, venue: () => venue, status: access.status, acting: access.acting });
  const of = account.address;
  const value = async <T>(read: Promise<{ ok: true; data: { value: T } } | { ok: false; message: string }>): Promise<T> => {
    const answer = await running(read);
    if (!answer.ok) throw new Error(answer.message);
    return answer.data.value;
  };
  return {
    market,
    account,
    api,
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
type Page = Awaited<ReturnType<typeof page>>;

type Open = Extract<Draft, { do: 'open' }>;
const buys = (over: Partial<Open> = {}): Open => ({
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'quote', amount: '500' },
  kind: 'market',
  stop: '49000',
  target: 'none',
  ...over,
});
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await running(tab.review(draft));
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
async function sent(tab: Orders, made: Reviewed): Promise<Outcome> {
  const answer = await running(tab.send(made));
  if (answer.result !== 'accepted') process.stderr.write(JSON.stringify([answer, seen], null, 1).slice(0, 9000) + '\n');
  await vi.advanceTimersByTimeAsync(500);
  return answer;
}

describe('the account of this browser', () => {
  // Catches: somebody's first picture with another sum than 10,000.00, a trade they never made, or a past nobody had.
  it('begins with exactly 10,000 and nothing else, in the form the desk reads', async () => {
    const at = await page();
    at.market.to(BTC, '50000', '50001');
    expect(await at.worth()).toBe('10000');
    const { venue, account } = at;
    expect([await at.positions(), await at.orders(), await at.fills()]).toEqual([[], [], []]);
    expect(await at.value(venue.fundingPayments(account.address, new Date(0).toISOString()))).toEqual([]);
    expect(await at.value(venue.accountMode(account.address))).toBeTruthy();
    expect(await at.value(venue.feeTier(account.address))).toBeTruthy();
    expect(await at.value(venue.accountHistory(account.address, 'day'))).toBeTruthy();
    expect(await at.value(venue.leverage(account.address, BTC))).toBeTruthy();
    const history = await running(venue.orderHistory(account.address, {}));
    expect(history).toMatchObject({ ok: true, data: { orders: [] } });
    const markets = await running(venue.markets());
    expect(markets.ok && markets.data.value.map((m) => [m.symbol, m.status, m.mark])).toContainEqual([
      BTC,
      'trading',
      { known: true, value: '50000' },
    ]);
    expect(at.access.now.read()).toMatchObject({ value: { missing: [], unread: [], unsure: false } });
    expect(left).toEqual([]);
  });

  // Catches: the first order of a visitor that is refused, that comes without its stop, or whose sums aren't those of its review.
  it('takes 500 dollars of Bitcoin with a stop through the ordinary review, once, and keeps it over a reload', async () => {
    const at = await page();
    at.market.to(BTC, '50000', '50001');
    const made = await reviewed(at.tab, buys());
    expect(await sent(at.tab, made)).toMatchObject({ result: 'accepted' });
    const [position] = await at.positions();
    expect(position).toMatchObject({ symbol: BTC, side: 'long', entryPrice: '50001' });
    const [stop] = await at.orders();
    expect(stop).toMatchObject({ symbol: BTC, side: 'sell', reduceOnly: true, trigger: { price: '49000', role: 'stop_loss' } });
    expect(await at.fills()).toHaveLength(1);
    // The same review a second time is the same order.
    await sent(at.tab, made);
    expect(await at.fills()).toHaveLength(1);

    const again = await page(at.market);
    expect(again.account.address).toBe(at.account.address);
    expect(await again.positions()).toMatchObject([{ symbol: BTC, size: position!.size }]);
    expect(await again.orders()).toMatchObject([{ trigger: { price: '49000' } }]);
    again.market.to(BTC, '48900', '48901');
    await vi.advanceTimersByTimeAsync(2_000);
    expect([await again.positions(), await again.orders()]).toEqual([[], []]);
    expect(left).toEqual([]);
  });
});

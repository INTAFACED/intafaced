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

/** What ends the pages of a test. */
const tabs: (() => void)[] = [];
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
afterEach(() => {
  for (const stop of tabs.splice(0)) stop();
  vi.unstubAllGlobals();
});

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
  const { fedBy, followTabs, here, hereFetch, offerHere } = await import('./index');
  // The clock of the test runs ahead of the disk, and a question waits only 15 seconds.
  await import('./exchange');
  fedBy(market.real);
  offerHere(true);
  tabs.push(followTabs());
  const account = here.read()!;
  const visitor = createApiClient({ fetch: hereFetch });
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
type Page = Awaited<ReturnType<typeof page>>;

/** Exact: a `number` never holds an amount. */
const units = (amount: string): bigint => {
  const [, minus, whole, rest = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount) ?? [];
  const at = BigInt(whole! + rest.padEnd(18, '0'));
  return minus ? -at : at;
};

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
  await vi.advanceTimersByTimeAsync(500);
  return answer;
}

// Catches: "Not known" beside $10,000.00 for a whole minute, because the first question came before the list of markets and was refused at once.
it('a question that comes before the list of markets waits for it, and one that waits too long is refused', async () => {
  const market = pretendMarket();
  let listed = false;
  const { fedBy, here, hereFetch, offerHere } = await import('./index');
  await import('./exchange');
  fedBy({ ...market.real, markets: () => (listed ? market.real.markets() : null) });
  offerHere(true);
  const venue = venueApi(createApiClient({ fetch: hereFetch })),
    of = here.read()!.address;
  const never = await running(venue.accountHistory(of, 'day'));
  expect(never.ok).toBe(false);
  let answer: Awaited<ReturnType<typeof venue.accountHistory>> | null = null;
  void venue.accountHistory(of, 'day').then((now) => (answer = now));
  await vi.advanceTimersByTimeAsync(3_000);
  expect(answer).toBeNull();
  listed = true;
  market.to(BTC, '50000', '50001');
  await vi.advanceTimersByTimeAsync(500);
  expect(answer).toMatchObject({ ok: true });
  expect(left).toEqual([]);
});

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

  // Catches: a stop that is gone while its new price is asked about, or after the exchange has said no to it.
  it('keeps the old stop in force until the new one stands, and when changing it fails', async () => {
    const at = await page();
    at.market.to(BTC, '50000', '50001');
    await sent(at.tab, await reviewed(at.tab, buys()));
    const stops = async () => (await at.orders()).map((o) => [o.trigger?.price, o.reduceOnly]);
    const higher = await reviewed(at.tab, { do: 'protect', market: BTC, stop: '49500', target: 'keep' });
    expect(await stops()).toEqual([['49000', true]]);
    // The price falls through the new stop while its review stands there: the exchange refuses it, and the old one still guards the trade.
    at.market.to(BTC, '49400', '49401');
    expect((await sent(at.tab, higher)).result).toBe('refused');
    expect(await stops()).toEqual([['49000', true]]);
    expect(await at.positions()).toHaveLength(1);
    at.market.to(BTC, '48990', '48991');
    await vi.advanceTimersByTimeAsync(2_000);
    expect([await at.positions(), await at.orders()]).toEqual([[], []]);
    expect(left).toEqual([]);
  });

  // Catches: a stop that is moved and stands twice, or covers another size than the trade.
  it('has exactly one stop for all of the trade after each change of it', async () => {
    const at = await page();
    at.market.to(BTC, '50000', '50001');
    await sent(at.tab, await reviewed(at.tab, buys()));
    for (const stop of ['49500', '48000', '49900', '49000']) {
      const draft: Draft = { do: 'protect', market: BTC, stop, target: 'keep' };
      expect(await sent(at.tab, await reviewed(at.tab, draft))).toMatchObject({ result: 'accepted', protected: true });
      const [[position], orders] = [await at.positions(), await at.orders()];
      expect(orders.map((o) => [o.trigger?.price, o.amount, o.reduceOnly])).toEqual([[stop, position!.size, true]]);
    }
  });

  // Catches: a limit order that fills at once, that waits without holding its money, or that can't be taken back; a sale that opens a purchase.
  it('takes a limit order, a sale and a close through the same review, and every sum adds up', async () => {
    const at = await page();
    at.market.to(BTC, '50000', '50001');
    const waits = await sent(at.tab, await reviewed(at.tab, buys({ kind: 'limit', price: '49500', stop: 'none' })));
    expect(waits).toMatchObject({ result: 'accepted', filled: '0' });
    expect([await at.positions(), (await at.orders()).length, await at.worth()]).toEqual([[], 1, '10000']);
    await sent(at.tab, await reviewed(at.tab, { do: 'cancel', orders: 'all' }));
    expect(await at.orders()).toEqual([]);

    await sent(at.tab, await reviewed(at.tab, buys({ side: 'short', stop: '51000' })));
    expect(await at.positions()).toMatchObject([{ symbol: BTC, side: 'short', entryPrice: '50000' }]);
    at.market.to(BTC, '49000', '49001');
    await sent(at.tab, await reviewed(at.tab, { do: 'close', market: BTC, share: '1', kind: 'market', orders: 'cancel' }));
    expect([await at.positions(), await at.orders()]).toEqual([[], []]);
    // What is there now is what they began with, and what the fills made and cost, to the last digit.
    const fills = await at.fills();
    const sum = fills.reduce((all, f) => all + units(f.realisedPnl ?? '0') - units(f.venueFee) - units(f.builderFee), units('10000'));
    expect(units(await at.worth())).toBe(sum);
    expect(left).toEqual([]);
  });

  // Catches: two pages open side by side that fill one stop twice, or where one writes over the order of the other.
  it('is one account in two tabs: every order counts once, and a stop is filled once', async () => {
    const market = pretendMarket(),
      one = await page(market),
      two = await page(market);
    market.to(BTC, '50000', '50001');
    expect(two.account.address).toBe(one.account.address);
    const first = await sent(one.tab, await reviewed(one.tab, buys()));
    expect(first.result).toBe('accepted');
    // This tab hasn't heard of it yet: what it reviewed was another account than the one there is, so nothing of it goes out.
    expect(await sent(two.tab, await reviewed(two.tab, buys({ stop: 'none' })))).toMatchObject({
      result: 'refused',
      code: 'next.account_changed',
    });
    expect(await two.fills()).toHaveLength(1);
    expect((await sent(two.tab, await reviewed(two.tab, buys({ stop: 'none' })))).result).toBe('accepted');
    /** The browser says to the other tabs that something was written. */
    const wrote = () => window.dispatchEvent(new StorageEvent('storage', { key: 'intafaced.next.here.account' }));
    wrote();
    const size = async (at: Page) => (await at.positions()).map((p) => p.size);
    expect(await size(two)).toEqual(await size(one));
    expect(await two.fills()).toHaveLength(2);
    market.to(BTC, '48900', '48901');
    await vi.advanceTimersByTimeAsync(3_000);
    // The stop covered the first order only, so the second one is still open, in both.
    wrote();
    expect(await two.fills()).toHaveLength(3);
    expect(await one.fills()).toHaveLength(3);
    expect(await size(one)).toEqual(await size(two));
    expect(await one.orders()).toEqual([]);
    expect(await one.worth()).toBe(await two.worth());
  });

  // Catches: an order with play money that goes to a person's real account because they signed in while its review stood there.
  it('ends with the sign-in: nothing of it goes out then, and it is as they left it when they sign out', async () => {
    const at = await page();
    at.market.to(BTC, '50000', '50001');
    await sent(at.tab, await reviewed(at.tab, buys()));
    const waits = await reviewed(at.tab, buys({ size: { in: 'quote', amount: '700' }, stop: 'none' }));
    at.signsIn();
    left.length = 0;
    expect((await running(at.tab.send(waits))).result).toBe('refused');
    const late = await at.hereFetch('/api/v1/venue/prepare', { method: 'POST', body: JSON.stringify({ from: at.account.address }) });
    expect(late.status).toBe(422);
    expect(left.filter((q) => q.method !== 'GET' || `${q.url}${q.body}`.toLowerCase().includes(at.account.address))).toEqual([]);

    const back = await page(at.market);
    expect(await back.positions()).toHaveLength(1);
    expect(await back.fills()).toHaveLength(1);
  });

  // Catches: an order against a price nobody has, and one that takes more than the 10,000 there is.
  it('refuses without a price and without the money, and nothing changes', async () => {
    const at = await page();
    at.market.to(BTC, '50000', '50001');
    const waits = await reviewed(at.tab, buys());
    at.market.away(BTC);
    expect((await sent(at.tab, waits)).result).toBe('refused');
    at.market.to(BTC, '50000', '50001');
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(
      reviewed(at.tab, buys({ size: { in: 'quote', amount: '1000000' } }))
        .then((made) => sent(at.tab, made))
        .then((x) => {
          if (x.result === 'refused') throw new Error(x.words);
          return x;
        }),
    ).rejects.toThrow();
    expect([await at.positions(), await at.orders(), await at.fills(), await at.worth()]).toEqual([[], [], [], '10000']);
  });
});

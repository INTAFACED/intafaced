// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { venueApi } from '../../../features/trade/venue-api';
import { holdBook } from '../../../features/trade/venue/unanswered';
import { createOrders } from '../orders/engine';
import { browserLocks, pretendMarket } from './market.testkit';
import { BTC, buys, left, page, reviewed, running, sent } from './page.testkit';

const KEY = 'intafaced.next.here.account';
const REAL = `0x${'ab'.repeat(20)}`;
const wrote = () => window.dispatchEvent(new StorageEvent('storage', { key: KEY }));

// Catches: an order of the second tab gone for good, because the first one was still waiting for the hour's funding and then wrote its older book over it.
it('an order of the other tab is still there when an answer this tab waited for comes late', async () => {
  const market = pretendMarket();
  const rates: ((rows: unknown[]) => void)[] = [];
  const slow = {
    ...market.real,
    history: { ...market.real.history, fundingHistory: () => new Promise<never>((go) => rates.push(go as never)) },
  };
  const one = await page({ ...market, real: slow }),
    two = await page(market);
  market.to(BTC, '50000', '50001');
  expect((await sent(one.tab, await reviewed(one.tab, buys()))).result).toBe('accepted');
  wrote();
  await vi.advanceTimersByTimeAsync(Date.parse('2026-12-27T03:59:58Z') - Date.now());
  market.to(BTC, '50000', '50001');
  await vi.advanceTimersByTimeAsync(5_000);
  market.to(BTC, '50000', '50001');
  expect(rates.length).toBeGreaterThan(0);
  wrote();
  await running(two.tab.review(buys({ stop: 'none' })));
  expect((await sent(two.tab, await reviewed(two.tab, buys({ stop: 'none' })))).result).toBe('accepted');
  const [fills, size] = [(await two.fills()).length, (await two.positions())[0]!.size];
  wrote();
  await running(one.hereFetch('/api/v1/venue/preview', { method: 'POST', body: '{}' }));
  await vi.advanceTimersByTimeAsync(200);
  for (const go of rates) go([{ timeMs: Date.parse('2026-12-27T04:00:00.000Z'), rate: '0.0000125', premium: null }]);
  await vi.advanceTimersByTimeAsync(500);
  wrote();
  const again = await page(market);
  market.to(BTC, '50000', '50001');
  expect([(await again.fills()).length, (await again.positions())[0]!.size]).toEqual([fills, size]);
});

const unanswered = (owner: string, n: number, does: 'open' | 'close') =>
  ({
    review: `r${n}`,
    market: BTC,
    does,
    since: Date.now() + n,
    words: `order ${n}`,
    sent: [{ by: 'order', id: `0x${String(n).repeat(32)}`, key: `order:${owner}:btc-perp:abc${n}` }],
    asked: [],
    lost: false,
  }) as never;

// Catches: "It never reached the exchange, you can send it again" about an order of a real account that did, because its person signed out while it was
// being asked about and the account of this browser answered for it.
it('says nothing about an unanswered order of somebody who signed out meanwhile', async () => {
  const at = await page();
  at.market.to(BTC, '50000', '50001');
  const status = at.access.status();
  let signedIn = true;
  const service: typeof fetch = async (input) => {
    await new Promise((go) => setTimeout(go, 3_000));
    const settles = decodeURIComponent(String(input)).includes('venueAction.settle');
    return new Response(
      JSON.stringify(
        settles ? { result: { data: { state: 'waiting', detail: null } } } : { code: 'ExchangeNotAvailable', message: 'slow' },
      ),
      { status: settles ? 200 : 503, headers: { 'content-type': 'application/json' } },
    );
  };
  const person = createApiClient({ fetch: service, token: () => 'x' }),
    visitor = createApiClient({ fetch: at.hereFetch });
  const api = () => (signedIn ? person : visitor);
  const orders = createOrders({
    api,
    venue: () => venueApi(api()),
    status: () => status,
    acting: () => ({ ...at.access.acting(), owner: signedIn ? REAL : at.account.address, venue: venueApi(api()) }),
  });
  const book = holdBook(REAL, localStorage);
  book.put(unanswered(REAL, 1, 'open'));
  book.put(unanswered(REAL, 2, 'close'));
  const stop = orders.start();
  await vi.advanceTimersByTimeAsync(4_000);
  signedIn = false;
  await vi.advanceTimersByTimeAsync(12_000);
  stop();
  expect(book.list()).toHaveLength(2);
  // Asked directly it says that it doesn't know, never that nothing was sent.
  const said = await running(
    at.hereFetch(
      `/api/trade/trpc/venueAction.settle?input=${encodeURIComponent(JSON.stringify({ actionKey: `order:${REAL}:btc-perp:abc1` }))}`,
    ),
  );
  expect(said.status).toBe(400);
});

// Catches: the address and the order of this browser's account at our service, because somebody signed in while it was being asked about.
it('takes nothing of this browser’s own unanswered orders to our service after a sign-in', async () => {
  let slow = false;
  const at = await page(undefined, async (url, _init, go) => {
    if (slow && url.includes('by-client-id')) await new Promise((done) => setTimeout(done, 2_000));
    return go();
  });
  at.market.to(BTC, '50000', '50001');
  const me = at.account.address,
    book = holdBook(me, localStorage);
  book.put(unanswered(me, 1, 'open'));
  book.put(unanswered(me, 2, 'close'));
  slow = true;
  const stop = at.tab.start();
  await vi.advanceTimersByTimeAsync(3_500);
  left.length = 0;
  at.signsIn();
  await vi.advanceTimersByTimeAsync(8_000);
  stop();
  expect(left.filter(({ url, body }) => `${decodeURIComponent(url)}${body ?? ''}`.toLowerCase().includes(me))).toEqual([]);
});

// Catches: "It never reached the exchange, you can send it again" about margin that was added, and added twice by whoever believes it.
it('after a reload it still knows that margin was added and leverage was changed', async () => {
  for (const change of [
    { do: 'margin', market: BTC, change: 'add', amount: '20' },
    { do: 'leverage', market: BTC, leverage: '20', marginMode: 'isolated' },
  ] as const) {
    localStorage.clear();
    Object.defineProperty(navigator, 'locks', { configurable: true, value: browserLocks() });
    let hangs = false,
      dropped = 0;
    const at = await page(undefined, async (url, _init, go) => {
      const answer = await go();
      if (!hangs || !url.endsWith('/submit')) return answer;
      dropped += 1;
      return new Promise<never>(() => undefined);
    });
    at.market.to(BTC, '50000', '50001');
    await sent(at.tab, await reviewed(at.tab, buys({ leverage: '10', marginMode: 'isolated', stop: '49000' })));
    const made = await reviewed(at.tab, change);
    hangs = true;
    void at.tab.send(made);
    for (let i = 0; i < 60 && dropped === 0; i += 1) await vi.advanceTimersByTimeAsync(50);
    expect(dropped).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    // The page goes away before it heard the answer, and is opened again.
    Object.defineProperty(navigator, 'locks', { configurable: true, value: browserLocks() });
    const now = await page(at.market);
    const stop = now.tab.start();
    for (let i = 0; i < 12; i += 1) {
      at.market.to(BTC, '50000', '50001');
      await vi.advanceTimersByTimeAsync(1_000);
    }
    stop();
    const told = now.tab.told.read();
    expect([change.do, 'value' in told && told.value.map((one) => one.reached)]).toEqual([change.do, [true]]);
  }
});

// Catches: a page whose every price stands still, because what was kept can't be read and each question began one more engine that broke the line of prices.
it('begins again when what was kept can’t be read, keeps that beside it, and the prices go on', async () => {
  const broken = '{"epoch":"x","books":[{';
  localStorage.setItem(KEY, broken);
  const market = pretendMarket();
  let watchers = 0;
  const at = await page({ ...market, real: { ...market.real, watch: (tell) => ((watchers += 1), market.real.watch(tell)) } });
  let heard = 0;
  market.real.watch(() => void (heard += 1));
  market.to(BTC, '50000', '50001');
  expect(heard).toBe(1);
  expect([await at.worth(), await at.positions(), await at.fills()]).toEqual(['10000', [], []]);
  expect(watchers).toBe(1);
  expect((await sent(at.tab, await reviewed(at.tab, buys()))).result).toBe('accepted');
  expect(localStorage.getItem(`${KEY}.unread`)).toBe(broken);
  const again = await page(market);
  market.to(BTC, '50000', '50001');
  expect(await again.fills()).toHaveLength(1);
});

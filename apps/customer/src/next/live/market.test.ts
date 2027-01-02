// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Feed } from '../ui/desk/chart/feed';
import { startCandlesKept } from './candles-kept';
import { CANDLES_LATE, candles } from './market';

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const HOUR = 3_600_000;
const drawn = (now: number, catchingUp = false) =>
  reply(200, {
    venueId: 'TEST',
    asOf: new Date(now).toISOString(),
    test: true,
    depth: 2,
    ...(catchingUp ? { catchingUp: true } : {}),
    value: [2, 1].map((ago) => ({
      openAt: new Date((Math.floor(now / HOUR) - ago) * HOUR).toISOString(),
      openPrice: '100',
      highPrice: '101',
      lowPrice: '99',
      closePrice: '100',
      baseVolume: '1',
    })),
  });

describe('a chart whose candles did not come', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // Catches: "Something went wrong. Try again." on three charts of the desk while a service behind the front door started again, with no button to try.
  it('says quietly that they are late, asks again by itself and draws them when they come', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    let away = true;
    const asked = vi.fn((_url: unknown) =>
      Promise.resolve(
        away ? reply(503, { code: 'edge.authority_unavailable', message: 'Something went wrong. Try again.' }) : drawn(Date.now()),
      ),
    );
    vi.stubGlobal('fetch', asked);
    const feed = new Feed({ candles } as never, 'AAA-PERP', '1h', () => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    expect({ is: feed.state, why: feed.why }).toEqual({ is: 'unknown', why: CANDLES_LATE });
    expect(CANDLES_LATE).not.toMatch(/try again|went wrong/i);

    away = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(feed.state).toBe('known');
    expect(feed.list.length).toBeGreaterThanOrEqual(2);
    feed.end();
  });

  // Catches: a successful reply with saved bars looking live after a restart, even when this browser has never seen the market.
  it('draws a saved window at its old time until the complete page arrives', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    const saved = Date.now() - 2 * HOUR;
    let held = true;
    vi.stubGlobal('fetch', () => Promise.resolve(held ? drawn(saved, true) : drawn(Date.now())));
    // A fresh browser gets its own API client, independent of the previous test's fetch.
    vi.resetModules();
    const market = await import('./market');
    const feed = new Feed({ candles: market.candles } as never, 'HELD-PERP', '1h', () => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    expect([feed.state, feed.at]).toEqual(['old', saved]);
    expect(feed.list.length).toBeGreaterThanOrEqual(2);
    held = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(feed.state).toBe('known');
    expect(feed.at).toBeGreaterThan(saved);
    feed.end();
  });

  // Catches: the large chart of the desk on "Loading" for minutes after a reload, while the prices and the small charts beside it were long back
  // (a walk on the beta, 25 Dec 2026).
  it('draws the last candles after a reload, says that they are old, and takes the new ones as soon as they come', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    let away = false;
    vi.stubGlobal('fetch', () =>
      Promise.resolve(away ? reply(503, { code: 'edge.authority_unavailable', message: '' }) : drawn(Date.now())),
    );
    const stop = startCandlesKept();
    const before = new Feed({ candles } as never, 'BBB-PERP', '1h', () => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(before.state).toBe('known');
    before.end();
    stop();

    away = true;
    vi.resetModules();
    const [{ Feed: Again }, market] = [await import('../ui/desk/chart/feed'), await import('./market')];
    const after = new Again({ candles: market.candles } as never, 'BBB-PERP', '1h', () => undefined);
    expect(after.state).toBe('old');
    expect(after.list.length).toBeGreaterThanOrEqual(2);
    // a line of minutes from then would say nothing of now
    const minutes = new Again({ candles: market.candles } as never, 'BBB-PERP', '1m', () => undefined);
    expect(minutes.list).toEqual([]);
    away = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(after.state).toBe('known');
    after.end();
    minutes.end();
  });

  // Catches: a secondary 4h chart still showing the old close nearly a minute after the 15m chart of the same market moved.
  it.each(['4h', '1d', '1w'] as const)(
    'shares one live %s candle between charts without following the ticket or streaming a whole list',
    async (step) => {
      vi.useFakeTimers({ now: Date.parse('2026-12-21T01:00:00Z') });
      vi.resetModules();
      const { setLiveMarketForTests } = await import('../../features/trade/venue/shared-read');
      const { candles, inFront, book } = await import('./market');
      const open = Date.parse('2026-12-21T00:00:00Z');
      const span = { '4h': 4, '1d': 24, '1w': 168 }[step] * HOUR;
      const channels: string[] = [];
      const stopped: string[] = [];
      let tick: ((t: number, c: string) => void) | undefined;
      const was = setLiveMarketForTests({
        watch(channel, watcher) {
          if (channel.ch !== 'candles') return () => {};
          const key = channel.market + ' ' + channel.interval;
          channels.push(key);
          if (key === 'ETH-PERP ' + step)
            tick = (t, c) => watcher.update({ ch: 'candles', at: Date.now(), candle: { t, o: '100', h: c, l: '99', c, v: '2' } });
          return () => {
            stopped.push(key);
          };
        },
      });
      vi.stubGlobal('fetch', () =>
        Promise.resolve(
          reply(200, {
            venueId: 'TEST',
            asOf: new Date().toISOString(),
            test: true,
            depth: 2,
            value: [open - span, open].map((t) => ({
              openAt: new Date(t).toISOString(),
              openPrice: '100',
              highPrice: '101',
              lowPrice: '99',
              closePrice: '100',
              baseVolume: '1',
            })),
          }),
        ),
      );
      const front = book('BTC-PERP').watch(() => {});
      const list = candles('OTHER-PERP', step).watch(() => {});
      const show = () => new Feed({ candles } as never, 'ETH-PERP', step, () => undefined);
      const a = show(),
        b = show();
      try {
        await vi.advanceTimersByTimeAsync(1000);
        expect(inFront()).toBe('BTC-PERP');
        expect(channels).toEqual(['ETH-PERP ' + step]);
        expect(a.list.at(-1)?.c).toBe(100);
        tick!(open, '105');
        await vi.advanceTimersByTimeAsync(250);
        expect(a.list.at(-1)).toMatchObject({ t: open, c: 105, h: 105, v: 2 });
        expect(b.list.at(-1)?.c).toBe(105);
        tick!(open - span, '112');
        await vi.advanceTimersByTimeAsync(250);
        expect(a.list.slice(-2).map((x) => x.c)).toEqual([100, 105]);
        a.end();
        await vi.advanceTimersByTimeAsync(1000);
        expect(stopped).toEqual([]);
        expect(inFront()).toBe('BTC-PERP');
      } finally {
        a.end();
        b.end();
        list();
        front();
        await vi.advanceTimersByTimeAsync(1000);
        setLiveMarketForTests(was);
      }
      expect(stopped).toEqual(channels);
    },
  );

  it('asks for the market in front at once, whoever else still waits for an answer', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: unknown) => {
      asked.push(decodeURIComponent(String(url)));
      return new Promise(() => undefined);
    });
    vi.resetModules();
    const { candles, prints } = await import('./market');
    const small = ['S1', 'S2', 'S3', 'S4', 'S5'].map((one) => candles(`${one}-PERP`, '15m').watch(() => undefined));
    await vi.advanceTimersByTimeAsync(100);
    expect(asked.filter((url) => /S\d-PERP/.test(url))).toHaveLength(4);
    prints('FRONT-PERP');
    await vi.advanceTimersByTimeAsync(1);
    const front = candles('FRONT-PERP', '1h').watch(() => undefined);
    await vi.advanceTimersByTimeAsync(100);
    expect(asked.some((url) => url.includes('FRONT-PERP') && url.includes('candles'))).toBe(true);
    for (const end of [...small, front]) end();
  });

  // Catches: leaving Desk leaving inFront() pinned to BTC-PERP forever so Home quotes keep polling Desk-only best/tape channels.
  it('clears inFront after the last front book/prints watcher leaves, while bridging brief handovers and ignoring beside watchers', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    vi.resetModules();
    const { book, inFront } = await import('./market');

    // Beside watcher (e.g. Door warm-up or side chart) never takes front.
    const stopBeside = book('ETH-PERP', undefined, true).watch(() => undefined);
    await vi.advanceTimersByTimeAsync(1);
    expect(inFront()).toBeNull();

    // Primary Desk book watcher takes front.
    const stopFront = book('BTC-PERP').watch(() => undefined);
    await vi.advanceTimersByTimeAsync(1);
    expect(inFront()).toBe('BTC-PERP');

    // Brief handover (< 400ms) keeps front pinned.
    stopFront();
    await vi.advanceTimersByTimeAsync(100);
    expect(inFront()).toBe('BTC-PERP');
    const stopAgain = book('BTC-PERP').watch(() => undefined);
    await vi.advanceTimersByTimeAsync(500);
    expect(inFront()).toBe('BTC-PERP');

    // Leaving Desk completely clears front after 400ms even if a beside watcher still exists.
    stopAgain();
    await vi.advanceTimersByTimeAsync(450);
    expect(inFront()).toBeNull();
    stopBeside();
  });

  // Catches: StrictMode immediate watch()->unwatch() leaving the pre-watch microtask to cancel cleanup,
  // or an overlapping secondary front watcher leaving the departed market pinned.
  it('clears front after synchronous watch/unwatch and restores the remaining active front market on overlap', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    vi.resetModules();
    const { book, inFront } = await import('./market');

    book('BTC-PERP').watch(() => undefined)();
    await vi.advanceTimersByTimeAsync(450);
    expect(inFront()).toBeNull();

    const stopBtc = book('BTC-PERP').watch(() => undefined);
    await vi.advanceTimersByTimeAsync(1);
    expect(inFront()).toBe('BTC-PERP');

    const stopEth = book('ETH-PERP').watch(() => undefined);
    await vi.advanceTimersByTimeAsync(1);
    expect(inFront()).toBe('ETH-PERP');

    stopEth();
    expect(inFront()).toBe('BTC-PERP');

    stopBtc();
    await vi.advanceTimersByTimeAsync(450);
    expect(inFront()).toBeNull();
  });

  // Catches: a coin's page that drew itself again at every frame. Its buy form and the desk's order form behind it each named their market at every draw,
  // took the front from each other, and "24 hours" under the chart came and went.
  it('two screens that name their markets again at every draw leave the front where it is', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    vi.resetModules();
    const { book, inFront, prints, quote } = await import('./market');

    const stopDesk = book('BTC-PERP').watch(() => undefined);
    const stopForm = book('BTC-USDC').watch(() => undefined);
    await vi.advanceTimersByTimeAsync(1);
    expect(inFront()).toBe('BTC-USDC');
    const drawn = vi.fn();
    const ends = ['BTC-PERP', 'BTC-USDC'].map((one) => quote(one).watch(drawn));
    await vi.advanceTimersByTimeAsync(1);
    drawn.mockClear();
    for (let draw = 0; draw < 5; draw++) {
      book('BTC-PERP');
      prints('BTC-PERP');
      await vi.advanceTimersByTimeAsync(1);
      expect(inFront()).toBe('BTC-USDC');
      book('BTC-USDC');
      await vi.advanceTimersByTimeAsync(1);
      expect(inFront()).toBe('BTC-USDC');
    }
    expect(drawn).not.toHaveBeenCalled();

    // A market that nobody listens to yet comes in front as soon as it is named, before the screen has finished drawing.
    book('ETH-PERP');
    await vi.advanceTimersByTimeAsync(1);
    expect(inFront()).toBe('ETH-PERP');
    for (const end of [...ends, stopForm, stopDesk]) end();
  });

  // Catches: hidden <Activity> pre-rendering Desk calling book()/prints() without mounting a watcher, pinning inFront() to BTC-PERP on Home forever.
  it('releases inFront when a market is named during render but no front watcher ever mounts', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    vi.resetModules();
    const { book, inFront } = await import('./market');

    book('BTC-PERP');
    await vi.advanceTimersByTimeAsync(1);
    expect(inFront()).toBe('BTC-PERP');
    await vi.advanceTimersByTimeAsync(450);
    expect(inFront()).toBeNull();
  });
});

describe('the prices of all markets', () => {
  afterEach(() => {
    vi.doUnmock('./services');
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  async function asked(answer: (nth: number) => Response | Promise<Response>) {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    localStorage.clear();
    let times = 0;
    vi.stubGlobal('fetch', (url: unknown) =>
      String(url).includes('/venue/tickers') ? Promise.resolve(answer((times += 1))) : new Promise(() => undefined),
    );
    vi.resetModules();
    const watchers = new Set<() => void>();
    let step: 'sign-in' | 'verify' | null = 'sign-in';
    const firstStep = {
      read: () => step,
      watch: (tell: () => void) => {
        watchers.add(tell);
        return () => void watchers.delete(tell);
      },
    };
    vi.doMock('./services', async (actual) => ({ ...(await actual<typeof import('./services')>()), firstStep }));
    const { quotes } = await import('./market');
    const seen: string[] = [];
    const note = () => seen.push(quotes.read().is);
    const end = quotes.watch(note);
    note();
    const become = (next: typeof step) => {
      step = next;
      for (const tell of watchers) tell();
    };
    const mark = () => {
      const now = quotes.read();
      return 'value' in now ? now.value['AAA-PERP']?.mark : undefined;
    };
    return { times: () => times, seen, become, mark, quotes, end };
  }
  const row = {
    symbol: 'AAA-PERP',
    last: '100',
    bid: '99',
    ask: '101',
    spread: '2',
    high: '110',
    low: '90',
    open: '95',
    baseVolume: '1',
    quoteVolume: '100',
  };
  const priced = (mark: string) =>
    reply(200, { venueId: 'TEST', asOf: new Date().toISOString(), test: true, value: { 'AAA-PERP': { ...row, mark, index: '100' } } });
  const visible = (value: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  // Catches: a visitor returns from a frozen tab and sees the last mark called live while the next read is in flight.
  it('dates the last public prices immediately on return from a long pause until the new prices arrive', async () => {
    let finish: (one: Response) => void = () => undefined;
    const page = await asked((nth) => (nth === 1 ? priced('100') : new Promise((done) => (finish = done))));
    try {
      await vi.advanceTimersByTimeAsync(1_000);
      const first = page.quotes.read();
      expect(first.is).toBe('known');
      visible('hidden');
      vi.setSystemTime(Date.now() + 65_000);
      visible('visible');
      expect(page.quotes.read()).toMatchObject({ ...first, is: 'old' });
      await vi.advanceTimersByTimeAsync(50);
      expect(page.times()).toBe(2);
      expect(page.quotes.read().is).toBe('old');
      finish(priced('102'));
      await vi.advanceTimersByTimeAsync(1_000);
      expect([page.mark(), page.quotes.read().is]).toEqual(['102', 'known']);
      visible('hidden');
      vi.setSystemTime(Date.now() + 500);
      visible('visible');
      expect([page.mark(), page.quotes.read().is, page.times()]).toEqual(['102', 'known', 2]);
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
      page.end();
    }
  });

  const listed = (mark: string) => {
    const unknown = { known: false };
    const market = {
      symbol: row.symbol,
      kind: 'perpetual',
      baseAsset: 'AAA',
      quoteAsset: 'USDC',
      orderTypes: ['limit'],
      timeInForce: ['GTC'],
      marginModes: ['cross'],
      maxLeverageBps: null,
      tickSize: '0.1',
      lotSize: '0.001',
      makerFeeBps: unknown,
      takerFeeBps: unknown,
      listedBy: unknown,
      oracleRule: unknown,
      markRule: unknown,
      tradingHours: unknown,
      feed: unknown,
      session: unknown,
      contractSize: unknown,
      funding: unknown,
      mark: { known: true, value: mark },
    };
    return reply(200, { venueId: 'TEST', asOf: new Date(Date.now() - 250).toISOString(), test: true, value: [market] });
  };

  async function signedIn() {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    vi.resetModules();
    const { pageSession } = await import('../../features/session/page-session');
    const { setLiveMarketForTests } = await import('../../features/trade/venue/shared-read');
    let line: Parameters<Parameters<typeof setLiveMarketForTests>[0]['watch']>[1] | undefined;
    const was = setLiveMarketForTests({
      watch: (channel, hears) => {
        if (channel.ch === 'marks') line = hears;
        return () => undefined;
      },
    });
    let offline = false;
    const reads = { listing: 0, prices: 0 };
    let listing: (answer: Response) => void = () => undefined;
    let prices: (answer: Response) => void = () => undefined;
    vi.stubGlobal('fetch', async (url: string) => {
      if (offline) throw new TypeError('Failed to fetch');
      // Use the separate reads so either answer can come back first.
      if (url.includes('/together?')) return reply(404, {});
      // A service from before the two halves of the list, so that one answer holds all of it.
      if (url.includes('/venue/market-')) return reply(404, { message: 'Route not found' });
      if (url.includes('/venue/markets')) return ++reads.listing === 1 ? listed('101') : new Promise<Response>((done) => (listing = done));
      if (url.includes('/venue/tickers')) return ++reads.prices === 1 ? priced('100') : new Promise<Response>((done) => (prices = done));
      return new Promise<Response>(() => undefined);
    });
    pageSession.commit({ userId: '11111111-1111-4111-8111-111111111111', accessToken: 'TEST', expiresAt: '2026-12-25T02:00:00Z' });
    const { quotes, quote } = await import('./market');
    const one = quote(row.symbol);
    const seen: string[] = [];
    const stop = one.watch(() => seen.push(one.read().is));
    const check = (is: 'known' | 'old', at: number, mark: string) => {
      expect([quotes.read(), one.read()]).toMatchObject([
        { is, at, value: { [row.symbol]: { mark } } },
        { is, at, value: { mark } },
      ]);
    };
    const end = () => {
      Reflect.deleteProperty(document, 'visibilityState');
      stop();
      pageSession.clear();
      setLiveMarketForTests(was);
    };
    const marks = (mark: string) => line!.update({ ch: 'marks', whole: false, marks: new Map([[row.symbol, mark]]), at: Date.now() });
    const cut = () => {
      offline = true;
      line!.down();
    };
    const at = Date.now();
    await vi.advanceTimersByTimeAsync(1_000);
    seen.length = 0;
    return { at, check, reads, seen, end, listing: () => listing(listed('103')), prices: () => prices(priced('102')), marks, cut };
  }

  // Catches: after the signed-in listing expires, the last public mark looks live (#20551). A visitor never takes this fallback.
  it.each([
    { when: 'while hidden', first: 'prices', mark: '102', offset: 0 },
    { when: 'on return', first: 'listing', mark: '103', offset: -250 },
  ] as const)('dates signed-in prices when the listing expires $when', async ({ when, first, mark, offset }) => {
    const page = await signedIn();
    try {
      page.check('known', page.at - 250, '101');
      visible('hidden');
      if (when === 'while hidden') await vi.advanceTimersByTimeAsync(66_000);
      else vi.setSystemTime(Date.now() + 66_000);
      visible('visible');
      page.check('old', page.at, '100');
      await vi.advanceTimersByTimeAsync(500);
      expect(page.reads).toEqual({ listing: 2, prices: 2 });
      page.check('old', page.at, '100');
      expect(page.seen.at(-1)).toBe('old');
      const now = Date.now();
      page[first]();
      await vi.advanceTimersByTimeAsync(100);
      page.check('known', now + offset, mark);
    } finally {
      page.end();
    }
  });

  // Catches: half a minute offline the listing is thrown out, and the public prices behind it looked live for a minute, at an earlier price (#20619).
  it.each([5_000, 29_000])('dates signed-in prices for as long as they are offline, from %i ms on', async (until) => {
    const page = await signedIn();
    try {
      for (let ms = 1_000; ms < until; ms += 1_000) {
        page.marks(String(200 + ms / 1_000));
        await vi.advanceTimersByTimeAsync(1_000);
      }
      const [last, mark] = [Date.now(), '300'];
      page.marks(mark);
      await vi.advanceTimersByTimeAsync(200);
      page.check('known', last, mark);
      page.cut();
      await vi.advanceTimersByTimeAsync(12_000);
      page.check('old', last, mark);
      page.seen.length = 0;
      for (let seconds = 15; seconds <= 240; seconds += 3) {
        await vi.advanceTimersByTimeAsync(3_000);
        page.check('old', last, mark);
      }
      expect(page.seen).not.toContain('known');
    } finally {
      page.end();
    }
  });

  // Catches: a laptop can sleep with the desk still visible (#20551). No tab change tells the prices to catch up.
  it('dates signed-in prices when the feed detects sleep without a tab switch', async () => {
    const page = await signedIn();
    try {
      // Let the feed see the page awake once before its next tick comes a minute late.
      await vi.advanceTimersByTimeAsync(1_500);
      page.check('known', page.at - 250, '101');
      vi.setSystemTime(Date.now() + 66_000);
      await vi.advanceTimersByTimeAsync(2_500);
      page.check('old', page.at, '100');
      const now = Date.now();
      page.prices();
      await vi.advanceTimersByTimeAsync(100);
      page.check('known', now, '102');
    } finally {
      page.end();
    }
  });

  // Catches: a quick tab switch dating current marks or restarting both reads (#20551). Only the listing is due at five seconds.
  it.each([500, 5_000])('keeps signed-in prices current across a %i ms tab switch', async (away) => {
    const page = await signedIn();
    try {
      page.check('known', page.at - 250, '101');
      visible('hidden');
      vi.setSystemTime(Date.now() + away);
      visible('visible');
      page.check('known', page.at - 250, '101');
      await vi.advanceTimersByTimeAsync(500);
      page.check('known', page.at - 250, '101');
      expect(page.seen).not.toContain('old');
      expect(page.reads).toEqual({ listing: away === 500 ? 1 : 2, prices: 1 });
    } finally {
      page.end();
    }
  });

  // Catches: keeping a frozen `at` on an unchanged quiet market's quote makes Review and one-press orders refuse a current price after 15 s.
  it('advances quote.at for a quiet market as fresh marks confirm the stream while preserving unchanged Quote object identity', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    vi.resetModules();
    const { setLiveMarketForTests } = await import('../../features/trade/venue/shared-read');
    let line: Parameters<Parameters<typeof setLiveMarketForTests>[0]['watch']>[1] | undefined;
    const was = setLiveMarketForTests({
      watch: (channel, hears) => {
        if (channel.ch === 'marks') line = hears;
        return () => undefined;
      },
    });
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('/venue/tickers')) {
        return reply(200, {
          venueId: 'TEST',
          asOf: new Date(Date.now()).toISOString(),
          test: true,
          value: {
            'QUIET-PERP': { ...row, symbol: 'QUIET-PERP', mark: '10', index: '10' },
            'ACTIVE-PERP': { ...row, symbol: 'ACTIVE-PERP', mark: '100', index: '100' },
          },
        });
      }
      return new Promise<Response>(() => undefined);
    });
    const { quote } = await import('./market');
    const quiet = quote('QUIET-PERP');
    const stop = quiet.watch(() => undefined);
    try {
      await vi.advanceTimersByTimeAsync(500);
      const before = quiet.read();
      expect(before.is).toBe('known');
      if (before.is !== 'known') return;
      expect(before.value.mark).toBe('10');

      // Advance past the 15 s freshness limit while another market ticks and confirms the stream is alive.
      await vi.advanceTimersByTimeAsync(20_000);
      const tickAt = Date.now();
      line!.update({ ch: 'marks', whole: false, marks: new Map([['ACTIVE-PERP', '101']]), at: tickAt });
      await vi.advanceTimersByTimeAsync(200);

      const after = quiet.read();
      expect(after.is).toBe('known');
      if (after.is !== 'known') return;
      expect(after.value).toBe(before.value);
      expect(after.at).toBeGreaterThanOrEqual(tickAt);
      expect(Date.now() - after.at).toBeLessThan(15_000);
    } finally {
      stop();
      setLiveMarketForTests(was);
    }
  });

  // Catches: 250 prices loaded and read through twice, 4 ms apart, at every first visit (intafaced#19981).
  it('are asked for once by a visitor, and once more by whoever signs in, with the prices standing all the while', async () => {
    let late: (one: Response) => void = () => undefined;
    const page = await asked((nth) => (nth === 1 ? priced('100') : new Promise((done) => (late = done))));
    await vi.advanceTimersByTimeAsync(1_000);
    expect({ times: page.times(), mark: page.mark(), is: page.quotes.read().is }).toEqual({ times: 1, mark: '100', is: 'known' });

    page.seen.length = 0;
    page.become(null);
    await vi.advanceTimersByTimeAsync(1_000);
    expect({ times: page.times(), mark: page.mark(), is: page.quotes.read().is }).toEqual({ times: 2, mark: '100', is: 'known' });
    late(priced('102'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect({ times: page.times(), mark: page.mark(), is: page.quotes.read().is }).toEqual({ times: 2, mark: '102', is: 'known' });
    expect(new Set(page.seen)).toEqual(new Set(['known']));
    page.end();
  });

  it('come within seconds after a first read that failed, and say so when a later one fails', async () => {
    let away = true;
    const page = await asked(() => (away ? reply(503, { code: 'edge.authority_unavailable', message: '' }) : priced('100')));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(page.quotes.read()).toEqual({ is: 'unknown', why: 'The prices could not be read.' });
    away = false;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(page.mark()).toBe('100');
    away = true;
    await vi.advanceTimersByTimeAsync(35_000);
    expect({ mark: page.mark(), is: page.quotes.read().is }).toEqual({ mark: '100', is: 'old' });
    page.end();
  });
});

// Catches: an app that is open all day and keeps the candles, the book and the trades of every market somebody ever looked at.
describe('fifty markets, one after the other', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('leave only the last few behind, and what somebody still watches stays', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:30:00Z') });
    vi.stubGlobal('fetch', () => Promise.resolve(drawn(Date.now())));
    vi.resetModules();
    const { best, book, candles, pastPrices, prints, publicState, quote } = await import('./market');
    const kinds: Record<string, (market: string) => { read(): unknown; watch(tell: () => void): () => void }> = {
      best,
      // before the one in front, which stands on it
      'book beside': (market) => book(market, undefined, true),
      book: (market) => book(market),
      candles: (market) => candles(market, '1h'),
      prints,
      publicState,
      quote,
    };
    const open = (market: string) => Object.values(kinds).map((of) => of(market));
    const stay = open('STAY-PERP');
    const heard = vi.fn();
    const stops = stay.map((one) => one.watch(heard));

    const seen: [string, ReturnType<typeof open>][] = [];
    for (let at = 0; at < 50; at += 1) {
      const market = `M${at}-PERP`;
      const all = open(market);
      seen.push([market, all]);
      const ends = all.map((one) => one.watch(() => undefined));
      await vi.advanceTimersByTimeAsync(1);
      for (const end of ends) end();
      await vi.advanceTimersByTimeAsync(400);
    }

    expect(open('STAY-PERP').map((one, at) => one === stay[at])).toEqual(stay.map(() => true));
    expect(candles('STAY-PERP', '1h').read().is).toBe('known');
    Object.keys(kinds).forEach((kind, at) => {
      // the newest first: to ask for one that has gone makes it anew, and that takes the place of another
      const kept = [...seen].reverse().filter(([market, all]) => kinds[kind]!(market) === all[at]);
      expect(kept.length, kind).toBeGreaterThan(0);
      expect(kept.length, kind).toBeLessThanOrEqual(20);
    });

    // a sum over the past asks for many at once, so more of those stay, and they end too
    const past = pastPrices('M0-PERP 1d');
    for (let at = 1; at < 100; at += 1) pastPrices(`M${at}-PERP 1d`);
    expect(pastPrices('M0-PERP 1d')).toBe(past);
    for (let at = 100; at < 201; at += 1) pastPrices(`M${at}-PERP 1d`);
    expect(pastPrices('M0-PERP 1d')).not.toBe(past);
    for (const stop of stops) stop();
  });
});

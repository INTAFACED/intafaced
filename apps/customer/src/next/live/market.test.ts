// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Feed } from '../ui/desk/chart/feed';
import { startCandlesKept } from './candles-kept';
import { CANDLES_LATE, candles } from './market';

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const HOUR = 3_600_000;
const drawn = (now: number) =>
  reply(200, {
    venueId: 'TEST',
    asOf: new Date(now).toISOString(),
    test: true,
    depth: 2,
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

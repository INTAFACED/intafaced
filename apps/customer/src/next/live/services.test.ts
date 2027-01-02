// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { marketHalvesAnswer } from '../../features/trade/venue/market-halves.testkit';
import { attachRead, clockOf, readSnapshot, setLiveMarketForTests } from '../../features/trade/venue/shared-read';
import type { LiveChannel, LiveWatcher } from '../../features/trade/venue/live-market';
import { pageSession } from '../../features/session/page-session';
import { accountChanged, accountHeard } from '../../shared/account-stands';
import { answered, choice, describedBy, firstStep, listing, read, TIME_ALONE_MS, type Reading } from './services';
import { derive, LOADING, type Answer, type Store } from './store';

const failed = (retryAfterSeconds?: number): Reading<{ value: number }> => ({
  data: null,
  failure: {
    ok: false,
    reason: 'error',
    status: 503,
    code: 'trade.venue.venue_down',
    message: "The real market's history is on its way.",
    ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
  },
  at: 0,
});

// Catches: "The exchange can't be reached right now." over a chart that only waits its turn, as every new chart on play money can.
describe('a read that failed', () => {
  it('is still loading when our service says when it comes, and an exchange that is away otherwise', () => {
    expect(answered(failed(2))).toEqual({ missing: 'loading' });
    expect(answered(failed())).toEqual({ missing: 'unread', why: "The exchange can't be reached right now." });
  });

  it('leaves the last good answer standing, and calls it late', () => {
    expect(answered({ ...failed(2), data: { value: 7 }, at: 5 })).toEqual({ value: 7, at: 5, late: true });
  });
});

// Catches: the Money room stopping with "maximum update depth" because the exchange's clock was a little ahead of this computer's: the time of
// that answer was then "now", so every look at it found another one, and the page drew itself without end.
it('stays the same answer while its time still lies ahead of this computer’s clock', async () => {
  const ahead = new Date(Date.now() + 60_000).toISOString();
  const one = read('test-ahead', () => Promise.resolve({ ok: true as const, data: { value: 7, asOf: ahead } }), 60_000);
  const stop = one.watch(() => undefined);
  await vi.waitFor(() => expect(one.read().data).toMatchObject({ value: 7 }));
  const first = one.read();
  expect(first.at).toBeLessThanOrEqual(Date.now());
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5);
  expect(one.read()).toBe(first);
  later.mockRestore();
  stop();
});

describe('an answer that says the same figures with a newer time', () => {
  afterEach(() => void vi.useRealTimers());
  const SECOND = 1_000;
  /** What an exchange says each second: its figure, or no answer. */
  const said = (key: string) => {
    const now = { value: 7, down: false };
    const load = () =>
      Promise.resolve(
        now.down
          ? { ok: false as const, reason: 'error' as const, status: 503, code: 'x', message: 'No answer.' }
          : { ok: true as const, data: { value: now.value, asOf: new Date().toISOString() } },
      );
    return { now, one: read(key, load, SECOND) };
  };

  // Catches: an open page that works out every figure again several times a second although none of them changed.
  it('wakes the page seldom, for all of them at once', async () => {
    vi.useFakeTimers();
    const [a, b] = [said('test-time-a'), said('test-time-b')];
    let worked = 0;
    const both = derive((get) => {
      worked += 1;
      return [get(a.one).at, get(b.one).at];
    });
    const stop = both.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(TIME_ALONE_MS);
    worked = 0;
    await vi.advanceTimersByTimeAsync(3 * TIME_ALONE_MS);
    expect(worked).toBeGreaterThanOrEqual(2);
    expect(worked).toBeLessThanOrEqual(3);
    stop();
  });

  // Catches: a good order refused because the time of a price was held back, and a new price or a silent exchange told late.
  it('still gives the exact time to whoever asks, and a new figure or a failure at once', async () => {
    vi.useFakeTimers();
    const { now, one } = said('test-time-c');
    const heard: [number | undefined, boolean, number][] = [];
    const stop = one.watch(() => {
      const { data, failure, at } = one.read();
      heard.push([(data as { value: number } | null)?.value, failure !== null, Date.now() - at]);
    });
    await vi.advanceTimersByTimeAsync(4.5 * SECOND);
    expect(heard).toHaveLength(1);
    expect(Date.now() - one.read().at).toBeLessThanOrEqual(SECOND);

    now.value = 8;
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(heard.slice(1)).toEqual([[8, false, 0]]);

    now.down = true;
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(heard.slice(2)).toEqual([[8, true, SECOND]]);
    stop();
  });

  it('tells nobody who has left', async () => {
    vi.useFakeTimers();
    const heard = vi.fn();
    const stop = said('test-time-d').one.watch(heard);
    await vi.advanceTimersByTimeAsync(3 * SECOND);
    heard.mockClear();
    stop();
    await vi.advanceTimersByTimeAsync(2 * TIME_ALONE_MS);
    expect(heard).not.toHaveBeenCalled();
  });
});

// Catches: an old figure, an old time or another account's answer left standing for whoever asks, because a read is only compared again after
// `readChanges` went up, and one of the places that change an answer didn't raise it.
describe('whoever asks gets what stands at that moment', () => {
  afterEach(() => void vi.useRealTimers());
  /** Asks before every step, so that each change has to be noticed by itself. */
  const asked = (key: string, everyMs = 1_000) => {
    const now = { value: 7, down: false };
    const load = () =>
      Promise.resolve(
        now.down
          ? { ok: false as const, reason: 'error' as const, status: 503, code: 'x', message: 'No answer.' }
          : { ok: true as const, data: { value: now.value, asOf: new Date().toISOString() } },
      );
    return { now, load, one: read(key, load, everyMs, undefined, undefined, true) };
  };

  it('a figure, a newer time alone, a failure, nobody watching, and the kept answer when somebody comes back', async () => {
    vi.useFakeTimers();
    const { now, one } = asked('test-stands');
    expect(one.read().data).toBeNull();
    const stop = one.watch(() => undefined);
    expect(one.read().data).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    const first = one.read();
    expect(first.data).toMatchObject({ value: 7 });
    expect(one.read()).toBe(first);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(one.read().data).toBe(first.data);
    expect(one.read().at).toBe(first.at + 1_000);

    now.down = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(one.read()).toMatchObject({ data: { value: 7 }, failure: { status: 503 } });
    now.down = false;
    now.value = 8;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(one.read()).toMatchObject({ data: { value: 8 }, failure: null });

    stop();
    await vi.advanceTimersByTimeAsync(400);
    expect(one.read().data).toBeNull();
    const again = one.watch(() => undefined);
    expect(one.read().data).toMatchObject({ value: 8 });
    again();
    await vi.advanceTimersByTimeAsync(400);
  });

  it('the newer time, also for somebody who is told of it before the read itself is', async () => {
    vi.useFakeTimers();
    const { load, one } = asked('test-stands-first');
    // watches the same read past `services`, and so is there before it
    const asks = { load, everyMs: 1_000, retryMs: 1_000, live: undefined, keepsLastAnswer: false };
    const leave = attachRead('test-stands-first', { current: asks }, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    const seen: number[] = [];
    const unhear = clockOf(readSnapshot('test-stands-first').data as { asOf: string }).watch(() => seen.push(Date.now() - one.read().at));
    const stop = one.watch(() => undefined);
    one.read();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen).toEqual([0]);
    unhear();
    stop();
    leave();
    await vi.advanceTimersByTimeAsync(400);
  });

  it('nothing of the account that stood behind an address before', async () => {
    vi.useFakeTimers();
    const { one } = asked('b:0xstands', 60_000);
    const stop = one.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(one.read().data).toMatchObject({ value: 7 });
    accountHeard('0xstands', { account: 'one', asOf: new Date().toISOString() });
    accountChanged('0xstands', 'another');
    expect(one.read().data).toBeNull();
    stop();
    await vi.advanceTimersByTimeAsync(400);
  });
});

// Catches: a wallet of 14,000 dollars told as "TESTUSD has no price", and the total as that much less, because the exchange was silent or closed
// for a moment while the page opened.
it('keeps which dollars the exchange takes while it is closed, and doesn’t guess before it said so', () => {
  type Said = ReturnType<Parameters<typeof describedBy>[0]>;
  let now: Said = LOADING;
  const status: Store<Said> = { read: () => now, watch: () => () => undefined };
  const says = describedBy((get) => get(status));
  const say = (value: object): Answer<unknown> => {
    now = { value: value as Extract<Said, { value: unknown }>['value'], at: 1 };
    return says.read();
  };
  const [closed, open] = [
    { enabled: true, available: false, refusal: { detail: 'Closed for a moment.' } },
    { enabled: true, available: true, deposit: { token: '0xdollar' } },
  ];
  expect(says.read()).toEqual(LOADING);
  expect(say(closed)).toEqual({ missing: 'unread', why: 'Closed for a moment.' });
  expect(say(open)).toEqual({ value: open, at: 1 });
  expect(say(closed)).toEqual({ value: open, at: 1, late: true });
  expect(say({ enabled: false })).toEqual({ value: null, at: 1 });
});

describe('listing with live WS marks', () => {
  const sampleMarket = (symbol: string, mark: string, fundingRate = '0.0001') => ({
    symbol,
    kind: 'perpetual',
    baseAsset: symbol.replace(/-.*$/, ''),
    quoteAsset: 'USDC',
    orderTypes: ['limit', 'market'],
    timeInForce: ['GTC', 'IOC', 'ALO'],
    marginModes: ['cross', 'isolated'],
    maxLeverageBps: 200_000,
    tickSize: '0.1',
    lotSize: '0.001',
    makerFeeBps: { known: true, value: '1' },
    takerFeeBps: { known: true, value: '3.5' },
    listedBy: { known: false },
    oracleRule: { known: false },
    markRule: { known: true, value: 'live mark' },
    tradingHours: { known: false },
    feed: { known: false },
    session: { known: false },
    contractSize: { known: true, value: '1' },
    mark: { known: true, value: mark },
    funding: {
      known: true,
      value: { rate: fundingRate, intervalSeconds: 3600, nextFundingAt: '2026-12-25T01:00:00.000Z' },
    },
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    pageSession.clear();
  });

  it('patches marks live with exact decimal strings, slows /venue/markets to 60 s, falls back to 5 s on disconnect, and keeps firstStep verify unchanged', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T00:00:00.000Z') });
    let watcher: LiveWatcher | null = null;
    const prevLive = setLiveMarketForTests({
      watch: (channel: LiveChannel, next: LiveWatcher) => {
        if (channel.ch === 'marks') watcher = next;
        return () => {
          if (watcher === next) watcher = null;
        };
      },
    });
    let verifyRequired = true;
    let fundingRate = '0.0001';
    const fetched = vi.fn((url: string) => {
      if (verifyRequired) {
        return Promise.resolve(
          new Response(JSON.stringify({ code: 'denied.kyc_required', message: 'Verify your identity first.' }), {
            status: 403,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify(
            marketHalvesAnswer(String(url), {
              venueId: 'practice',
              asOf: new Date(Date.now()).toISOString(),
              value: [sampleMarket('BTC-PERP', '95000', fundingRate), sampleMarket('ETH-PERP', '3200', fundingRate)],
            } as { value: ReturnType<typeof sampleMarket>[] }),
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    vi.stubGlobal('fetch', fetched);
    pageSession.commit({
      userId: '11111111-1111-4111-8111-111111111111',
      accessToken: 'tok',
      expiresAt: '2026-12-25T02:00:00.000Z',
    });

    const stopStep = firstStep.watch(() => undefined);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(fetched).toHaveBeenCalledTimes(1);
      expect(firstStep.read()).toBe('verify');

      // Live marks arriving while /venue/markets refuses with verify-first must NOT clear the verify gate or invent listing data.
      watcher!.update({ ch: 'marks', whole: true, marks: new Map([['BTC-PERP', '95123.456789012345']]), at: Date.now() });
      expect(firstStep.read()).toBe('verify');
      expect(listing.read().data).toBeNull();

      // Once verified, /venue/markets loads and live marks take over, slowing HTTP polling to 60 s.
      verifyRequired = false;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetched).toHaveBeenCalledTimes(2);
      expect(firstStep.read()).toBeNull();

      const beforeRows = listing.read().data!.value;
      watcher!.update({
        ch: 'marks',
        whole: true,
        marks: new Map([
          ['BTC-PERP', '95123.456789012345'],
          ['ETH-PERP', '3200'],
        ]),
        at: Date.now() + 500,
      });
      await vi.advanceTimersByTimeAsync(500);
      const afterSnap = listing.read().data!.value;
      expect(afterSnap[0]?.mark).toEqual({ known: true, value: '95123.456789012345' });
      expect(afterSnap[1]).toBe(beforeRows[1]);

      // Keep marks flowing for 55 s: zero extra /venue/markets HTTP calls!
      for (let i = 0; i < 11; i += 1) {
        await vi.advanceTimersByTimeAsync(5_000);
        watcher!.update({ ch: 'marks', whole: false, marks: new Map([['BTC-PERP', `9512${i}.5`]]), at: Date.now() });
      }
      expect(fetched).toHaveBeenCalledTimes(2);

      // At 60 s: one metadata refresh updates funding rate.
      fundingRate = '0.00025';
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetched).toHaveBeenCalledTimes(3);
      expect(listing.read().data!.value[0]?.funding).toMatchObject({ known: true, value: { rate: '0.00025' } });

      // A listing that is refused after it was there: the next step is to verify, however long the public marks run on.
      verifyRequired = true;
      for (let i = 0; i < 14; i += 1) {
        await vi.advanceTimersByTimeAsync(5_000);
        watcher!.update({ ch: 'marks', whole: false, marks: new Map([['BTC-PERP', `9513${i}.5`]]), at: Date.now() });
      }
      expect(firstStep.read()).toBe('verify');
      expect(listing.read().data).toBeNull();
      verifyRequired = false;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(firstStep.read()).toBeNull();
      expect(listing.read().data).not.toBeNull();

      // Disconnect marks -> immediately resumes 5 s HTTP polling.
      const asked = fetched.mock.calls.length;
      watcher!.down();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetched).toHaveBeenCalledTimes(asked + 1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetched).toHaveBeenCalledTimes(asked + 2);
    } finally {
      stopStep();
      setLiveMarketForTests(prevLive);
    }
  });
});

describe('read handover linger across product/room transitions', () => {
  afterEach(() => {
    vi.useRealTimers();
    pageSession.clear();
  });

  // Catches: Home -> Desk hide/mount dropping shared account/market reads 1 -> 0 -> 1 and forcing redundant HTTP re-fetches + "Checking your account…".
  it('bridges an unsubscribe -> resubscribe handover within 350ms without dropping data or re-fetching, then closes idle subscriptions', async () => {
    vi.useFakeTimers();
    let loads = 0;
    const one = read(
      'test-handover-bridge',
      () => {
        loads += 1;
        return Promise.resolve({ ok: true as const, data: { value: loads, asOf: new Date().toISOString() } });
      },
      60_000,
    );

    const stopHome = one.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(loads).toBe(1);
    expect(one.read().data).toMatchObject({ value: 1 });

    // Home unmounts/hides, Desk subscribes moments later inside the handover window.
    stopHome();
    await vi.advanceTimersByTimeAsync(50);
    const stopDesk = one.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(50);
    expect(loads).toBe(1);
    expect(one.read().data).toMatchObject({ value: 1 });

    // Once all watchers leave and nobody takes over, the upstream subscription closes after the handover window.
    stopDesk();
    await vi.advanceTimersByTimeAsync(400);
    const stopLater = one.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(loads).toBe(2);
    stopLater();
    await vi.advanceTimersByTimeAsync(400);
  });

  // Catches: lingering handover keeping a previous user's subscription open past sign-out or account switch.
  it('flushes lingering handovers immediately on sign-out / account change', async () => {
    vi.useFakeTimers();
    pageSession.commit({
      userId: '22222222-2222-4222-8222-222222222222',
      accessToken: 'tok-a',
      expiresAt: '2026-12-25T02:00:00.000Z',
    });
    let loads = 0;
    const one = read(
      'test-handover-signout',
      () => {
        loads += 1;
        return Promise.resolve({ ok: true as const, data: { value: loads, asOf: new Date().toISOString() } });
      },
      60_000,
    );

    const stop = one.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(loads).toBe(1);
    stop();

    // Sign out immediately flushes the pending handover without waiting 350ms.
    pageSession.clear();
    const stopAfter = one.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(loads).toBe(2);
    stopAfter();
    await vi.advanceTimersByTimeAsync(400);
  });

  // Catches: sign-out, account switch, or wallet choice change firing before React unsubscribes, causing the old account's
  // 100ms read to linger for 350ms and poll under the new session's token.
  it('tears down actively watched reads at 0 ms when userId or wallet choice changes before unsubscribe', async () => {
    vi.useFakeTimers();
    pageSession.commit({
      userId: '33333333-3333-4333-8333-333333333333',
      accessToken: 'tok-a',
      expiresAt: '2026-12-25T02:00:00.000Z',
    });
    let loads = 0;
    const one = read(
      'test-handover-active-switch',
      () => {
        loads += 1;
        return Promise.resolve({ ok: true as const, data: { value: loads, asOf: new Date().toISOString() } });
      },
      100,
    );

    const stopA = one.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(loads).toBe(1);

    // Account switches from A -> B while A's watcher is still mounted; then React detaches A's watcher.
    pageSession.commit({
      userId: '44444444-4444-4444-8444-444444444444',
      accessToken: 'tok-b',
      expiresAt: '2026-12-25T02:00:00.000Z',
    });
    stopA();
    await vi.advanceTimersByTimeAsync(500);
    expect(loads).toBe(1);

    // Switching selected wallet via `choice.set(...)` also tears down at 0 ms on unsubscribe.
    let walletLoads = 0;
    const walletRead = read(
      'test-handover-wallet-choice',
      () => {
        walletLoads += 1;
        return Promise.resolve({ ok: true as const, data: { value: walletLoads, asOf: new Date().toISOString() } });
      },
      100,
    );
    const stopW = walletRead.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(walletLoads).toBe(1);
    choice.set('0x1111111111111111111111111111111111111111');
    stopW();
    await vi.advanceTimersByTimeAsync(500);
    expect(walletLoads).toBe(1);
    choice.set(null);
  });
});

describe('reads that nobody watches any more', () => {
  afterEach(() => void vi.useRealTimers());
  const load = () => Promise.resolve({ ok: true as const, data: { value: 1, asOf: new Date().toISOString() } });
  const asked = (key: string, by = load) => read(key, by, 60_000);

  // Catches: an app that is open all day and keeps the answers about every market somebody ever looked at.
  it('are let go once the handover is over, and the one somebody watches stays', async () => {
    vi.useFakeTimers();
    const watched = asked('test-gone-watched');
    const stop = watched.watch(() => undefined);
    const all = Array.from({ length: 50 }, (_, at) => `test-gone-${at}`).map((key) => ({ key, one: asked(key) }));
    const ends = all.map(({ one }) => one.watch(() => undefined));
    await vi.advanceTimersByTimeAsync(0);
    for (const end of ends) end();

    await vi.advanceTimersByTimeAsync(300);
    expect(all.filter(({ key, one }) => asked(key) === one)).toHaveLength(50);
    expect(all.filter(({ one }) => one.read().data !== null)).toHaveLength(50);

    await vi.advanceTimersByTimeAsync(100);
    expect(all.filter(({ key, one }) => asked(key) === one)).toHaveLength(0);
    expect(all.filter(({ one }) => one.read().data !== null)).toHaveLength(0);
    expect(asked('test-gone-watched')).toBe(watched);
    expect(watched.read().data).toMatchObject({ value: 1 });
    stop();
  });

  it('are shared again as soon as somebody who still held one watches it', async () => {
    vi.useFakeTimers();
    const loads = vi.fn(load);
    const held = asked('test-gone-back', loads);
    held.watch(() => undefined)();
    await vi.advanceTimersByTimeAsync(400);
    loads.mockClear();

    const stop = held.watch(() => undefined);
    expect(asked('test-gone-back', loads)).toBe(held);
    const other = asked('test-gone-back', loads).watch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(loads).toHaveBeenCalledTimes(1);
    expect(held.read().data).toMatchObject({ value: 1 });
    stop();
    other();
  });

  it('that were only asked for and never watched don’t pile up either', () => {
    const first = asked('test-never-first');
    expect(asked('test-never-first')).toBe(first);
    for (let at = 0; at < 50; at += 1) asked(`test-never-${at}`);
    expect(asked('test-never-first')).not.toBe(first);
  });
});

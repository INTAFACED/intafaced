import { sleep } from '@intafaced/contracts/sleep';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { Orders } from './engine';
import { exchange, OWNER } from './exchange.testkit';

/**
 * Every answer comes late: after 3, 8 or 20 seconds, or not at all. Somebody met it on the beta with a trade open: the review counted its half minute
 * from before its own reading, so the close came back as too slow, and then as too old while it still said "Valid for 9s". TEST figures throughout.
 */
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-25T00:00:00.000Z') });
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  return () => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  };
});
const BTC = 'BTC-PERP';
const buy: Draft = {
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'base', amount: '0.4' },
  kind: 'market',
  stop: '48000',
  target: 'none',
} as Draft;
const bare: Draft = { ...buy, stop: 'none' } as Draft;
const close: Draft = { do: 'close', market: BTC, share: '1', kind: 'market' };
const half: Draft = { do: 'close', market: BTC, share: '0.5', kind: 'market' };
const lift: Draft = { do: 'protect', market: BTC, stop: '49000', target: 'keep' };

/** How long the browser waits for an answer, as its client does. Making an order ready is given longer. */
const GIVES_UP_MS = 15_000;
const READY_MS = 30_000;
type Ask = (...asked: unknown[]) => Promise<unknown>;

/** The same exchange, each answer of it as late as `takes` says. What it was told to do is done all the same, also when nobody hears of it. */
function lateOne() {
  const x = exchange();
  const now = {
    takes: 0,
    /** Nothing is made ready any more: that step has no answer. */
    unready: false,
    /** On an exchange that takes its prices from the real market: whether it hears them. */
    prices: null as 'live' | 'stale' | null,
    /** Whether the market takes orders. */
    market: 'open' as 'open' | 'halted',
    /** How often the page was told to read everything anew, and how late every answer comes from then on: its many reads stand in line together. */
    waves: 0,
    wave: null as number | null,
  };
  const slowed = (ask: Ask, name: string): Ask => {
    const writes = name === 'submit' || name === 'prepare' || name === 'moveTrigger';
    const most = name === 'prepare' ? READY_MS : GIVES_UP_MS;
    return async (...asked) => {
      const { takes } = now;
      if (now.unready && name === 'prepare') return { ok: false, reason: 'uncertain', message: 'TEST no answer' };
      if (takes === 0) return ask(...asked);
      const said = sleep(takes / 2)
        .then(() => ask(...asked))
        .then(async (answer) => (await sleep(takes / 2), answer));
      const none = sleep(most).then(() => ({ ok: false, reason: writes ? 'uncertain' : 'unreachable', message: 'TEST no answer in time' }));
      return Promise.race([said, none]);
    };
  };
  const priced = (ask: Ask): Ask => {
    return async (...asked) => {
      const status = now.market;
      const answer = (await ask(...asked)) as { data: { value: object[] } };
      if (!now.prices) return { ...answer, data: { ...answer.data, value: answer.data.value.map((one) => ({ ...one, status })) } };
      const feed = { known: true, value: { state: now.prices, lastOracleUpdateAt: null, staleRule: { known: false } } };
      return { ...answer, data: { ...answer.data, value: answer.data.value.map((one) => ({ ...one, status, feed })) } };
    };
  };
  const venue = new Proxy(x.asked.venue as Record<string, Ask>, {
    get: (from, name: string) => {
      if (typeof from[name] !== 'function') return from[name];
      return slowed(name === 'markets' ? priced(from[name]!) : from[name]!, name);
    },
  });
  const api = { call: slowed((x.asked.api as { call: Ask }).call, 'call') };
  const over = {
    venue: () => venue,
    api: () => api,
    status: () => ({
      venue: { id: 'sim', practice: now.prices !== null },
      chainId: 1,
      tradesSignedBy: 'owner_wallet',
      builder: { address: '0x00000000000000000000000000000000000000b9', feeBps: '1' },
      closeSlippageBps: 1000,
      exitsWithEntry: true,
      cancelsPerAction: x.state.cancelsPerAction,
    }),
    acting: () => ({
      owner: OWNER,
      venue,
      sign: async () => ({ status: 'signed', signature: '0x1' }),
      connect: async () => ({ ok: true }),
      session: () => null,
      say: (words: string) => words,
    }),
    moved: () => {
      now.waves += 1;
      if (now.wave !== null) now.takes = now.wave;
    },
  } as never;
  return { x, now, tab: x.tab(over), other: () => x.tab(over) };
}

/** Runs until it is answered, and says after how long. */
async function timed<T>(job: Promise<T>, most = 300_000): Promise<{ said: T; after: number }> {
  const from = Date.now();
  let end: { said: T } | null = null;
  void job.then((said) => (end = { said }));
  while (!end && Date.now() - from < most) await vi.advanceTimersByTimeAsync(100);
  if (!end) throw new Error('never answered');
  return { said: (end as { said: T }).said, after: Date.now() - from };
}
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const { said } = await timed(tab.review(draft));
  if ('refused' in said) throw new Error(said.words);
  return said;
}
/** A trade that is open, with its stop, from when every answer was quick. */
async function open() {
  const one = lateOne();
  expect((await timed(one.tab.send(await reviewed(one.tab, buy)))).said).toMatchObject({ result: 'accepted', filled: '0.4' });
  one.x.took.length = 0;
  return one;
}
const stopsOf = (x: ReturnType<typeof exchange>) => x.resting(BTC).map((one) => one.trigger?.price);
/** What nobody may hear of a press that was made while the review was good. */
const TOLD_OFF = ['next.review_old', 'next.too_slow'];

describe('whoever presses Close gets out', () => {
  it.each([
    [3_000, close],
    [8_000, close],
    [20_000, close],
    [3_000, half],
    [8_000, half],
  ])('with one press, when every answer takes %i ms', async (takes, draft) => {
    const { x, now, tab } = await open();
    now.takes = takes;
    const made = await timed(tab.review(draft));
    // It doesn't wait for what it can do without.
    expect(made.after).toBeLessThanOrEqual(6_000);
    const review = made.said as Reviewed;
    expect(review).toMatchObject({ draft, until: Date.now() + 30_000 });
    // Pressed at the last moment that still says it is good, and pressed twice.
    await vi.advanceTimersByTimeAsync(29_900);
    const [one, two] = [tab.send(review), tab.send(review)];
    const { said } = await timed(one);
    expect(await two).toBe(said);
    if (takes < GIVES_UP_MS) expect(said).toMatchObject({ result: 'accepted' });
    else {
      // Its answer didn't come in time. It is found out, and nothing goes out a second time for it.
      expect(said).toMatchObject({ result: 'unanswered' });
      now.takes = 0;
      const stop = tab.start();
      await vi.advanceTimersByTimeAsync(30_000);
      stop();
      expect(tab.holds.read()).toMatchObject({ value: [] });
    }
    expect(x.took).toMatchObject([{ side: 'sell', reduceOnly: true, filled: draft === half ? '0.2' : '0.4' }]);
    expect(x.held(BTC)).toBe(draft === half ? '0.2' : '0');
  });

  it('also out of everything at once', async () => {
    const { x, now, tab } = await open();
    await timed(tab.send(await reviewed(tab, { ...buy, market: 'ETH-PERP', stop: '2900' } as Draft)));
    now.takes = 8_000;
    const { said } = await timed(tab.send(await reviewed(tab, { do: 'close all' })));
    expect(said).toMatchObject({ result: 'accepted', parts: [{ state: 'done' }, { state: 'done' }] });
    expect([x.held(BTC), x.held('ETH-PERP')]).toEqual(['0', '0']);
  });

  // Catches: a close that is sent back because making it ready had no answer, though nothing was signed yet.
  it('when making it ready has no answer the first time: the same order, once', async () => {
    const { x } = await open();
    let lost = 1;
    const venue = new Proxy(x.asked.venue as Record<string, Ask>, {
      get: (from, name: string) =>
        name === 'prepare'
          ? async (...asked: unknown[]) => {
              const answer = await from[name]!(...asked);
              return (lost -= 1) >= 0 ? { ok: false, reason: 'uncertain', message: 'TEST no answer' } : answer;
            }
          : from[name],
    });
    const own = x.tab({
      venue: () => venue,
      acting: () => ({
        owner: OWNER,
        venue,
        sign: async () => ({ status: 'signed', signature: '0x1' }),
        connect: async () => ({ ok: true }),
        session: () => null,
        say: (words: string) => words,
      }),
    } as never);
    expect((await timed(own.send(await reviewed(own, close)))).said).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(x.took).toHaveLength(1);
  });

  // Catches: "Declined. Waiting for fresh BTC prices." over a close whose review had just gone on, because a figure on the screen was read while the
  // prices were away and came in last. The last look then judged that older answer and not its own (#18504).
  it.each([0, 8_000])('when the prices are back, whatever an older look still says of them (answers take %i ms)', async (takes) => {
    const { x, now, tab } = await open();
    await vi.advanceTimersByTimeAsync(30_000);
    Object.assign(now, { prices: 'stale', takes: 6_000 });
    // Somebody looks at it, and that look is heard after the review.
    tab.preview(close);
    await vi.advanceTimersByTimeAsync(4_000);
    Object.assign(now, { prices: 'live', takes: 0 });
    const made = await reviewed(tab, close);
    await vi.advanceTimersByTimeAsync(3_000);
    now.takes = takes;
    expect((await timed(tab.send(made))).said).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(x.took).toMatchObject([{ side: 'sell', reduceOnly: true, filled: '0.4' }]);
    expect(x.held(BTC)).toBe('0');
  });

  // Catches: the same for whatever else that older look found against it, such as a market that was halted then. It may let a close go, never turn it away.
  it('when the market is open again, whatever an older look still says of it', async () => {
    const { x, now, tab } = await open();
    await vi.advanceTimersByTimeAsync(30_000);
    Object.assign(now, { market: 'halted', takes: 6_000 });
    tab.preview(close);
    await vi.advanceTimersByTimeAsync(4_000);
    Object.assign(now, { market: 'open', takes: 0 });
    const made = await reviewed(tab, close);
    await vi.advanceTimersByTimeAsync(3_000);
    now.takes = 8_000;
    expect((await timed(tab.send(made))).said).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(x.took).toHaveLength(1);
    // Its own look still counts.
    const next = await open();
    const again = await reviewed(next.tab, close);
    next.now.market = 'halted';
    expect((await timed(next.tab.send(again))).said).toMatchObject({ result: 'refused', code: 'next.market_halted' });
    expect(next.x.took).toEqual([]);
  });

  // Catches: the way out above taken too far, so that an order goes out though its own last look says that the prices are away.
  it('and nothing goes out while they are away', async () => {
    const { x, now, tab } = await open();
    now.prices = 'live';
    const made = await reviewed(tab, close);
    now.prices = 'stale';
    expect((await timed(tab.send(made))).said).toMatchObject({ result: 'refused', code: 'next.prices_away' });
    expect(x.took).toEqual([]);
    expect(x.held(BTC)).toBe('0.4');
  });

  // Catches: a receipt that comes seconds after the exchange has answered, because the one look it waits for stands in line behind everything the page
  // reads anew. The page isn't kept waiting for that look either.
  it('and the receipt goes before what the page reads anew', async () => {
    // Without a stop: then nothing is left to tidy up behind the close.
    const { x, now, tab } = lateOne();
    await timed(tab.send(await reviewed(tab, bare)));
    const calls = (each: Draft) => async () => {
      const made = await reviewed(tab, each);
      Object.assign(now, { takes: 300, waves: 0, wave: 5_000 });
      const { said, after } = await timed(tab.send(made));
      const { waves } = now;
      Object.assign(now, { takes: 0, wave: null });
      await vi.advanceTimersByTimeAsync(10_000);
      return { said, after, waves };
    };
    const more = await calls(bare)();
    expect(more).toMatchObject({ said: { result: 'accepted', left: { size: '0.8' } }, waves: 1 });
    expect(more.after).toBeLessThanOrEqual(2_000);
    const out = await calls(close)();
    expect(out).toMatchObject({ said: { result: 'accepted', left: null }, waves: 1 });
    expect(out.after).toBeLessThanOrEqual(1_600);
    expect(x.held(BTC)).toBe('0');
  });

  // Catches: a page that goes on showing the old trade for as long as that look takes.
  it('and a look that comes late keeps the page from reading for a second at most', async () => {
    const { now, tab } = await open();
    const made = await reviewed(tab, bare);
    Object.assign(now, { takes: 8_000, waves: 0 });
    const sent = tab.send(made);
    let told = false;
    void sent.then(() => (told = true));
    while (now.waves === 0 && !told) await vi.advanceTimersByTimeAsync(100);
    expect(told).toBe(false);
    expect((await timed(sent)).said).toMatchObject({ result: 'accepted' });
  });

  // Catches: two windows that both ask to close everything while the account is still being read, and two orders that go out.
  it('and only one of two closes that are pressed at the same moment goes out', async () => {
    const { x, now, tab, other } = await open();
    const second = other();
    const [a, b] = [await reviewed(tab, close), await reviewed(second, close)];
    now.takes = 3_000;
    const both = [tab.send(a), second.send(b)];
    const said = [(await timed(both[0]!)).said, (await timed(both[1]!)).said];
    expect(said.map((one) => one.result).sort()).toEqual(['accepted', 'refused']);
    expect(said.find((one) => one.result === 'refused')).toMatchObject({ code: 'next.turn_passed' });
    expect(x.took).toHaveLength(1);
  });

  // Catches: a close that rests on older figures and sells what isn't there any more, or at any price.
  it('never closes more than is there, and never beyond the price that was read', async () => {
    const { x, now, tab } = await open();
    now.takes = 8_000;
    const made = await reviewed(tab, close);
    // Half of it went elsewhere meanwhile, and the price fell further than the review allows.
    x.place({ symbol: BTC, side: 'sell', type: 'market', price: '45000', amount: '0.1', timeInForce: 'IOC', reduceOnly: true });
    x.took.length = 0;
    expect((await timed(tab.send(made))).said).toMatchObject({ result: 'accepted' });
    expect(x.took).toMatchObject([{ reduceOnly: true, filled: '0.3', to: '0' }]);

    now.takes = 0;
    await timed(tab.send(await reviewed(tab, { ...buy, stop: 'none' } as Draft)));
    now.takes = 8_000;
    const again = await reviewed(tab, close);
    x.took.length = 0;
    x.priceTo(BTC, '40000');
    expect((await timed(tab.send(again))).said).toMatchObject({ result: 'refused' });
    expect([x.took, x.held(BTC)]).toEqual([[], '0.4']);
  });

  // What the desk compares a new stop with, when its own look at the old one is of a moment ago.
  it.each([
    ['one for all of it', null, { stop: '48000', makes: expect.stringMatching(/^-/) }],
    ['none', [], null],
    ['several', ['0.1', '0.3'], undefined],
    ['one for a part', ['0.1'], undefined],
  ] as const)('and a review of a stop says where it stood: %s', async (_, parts, stood) => {
    const { x, tab } = await open();
    if (parts) await timed(tab.send(await reviewed(tab, { ...lift, stop: 'none' } as Draft)));
    for (const [i, amount] of (parts ?? []).entries()) {
      const price = String(47000 - i * 1000);
      const trigger = { price, source: 'mark', role: 'stop_loss' } as const;
      x.place({ symbol: BTC, side: 'sell', type: 'market', price, amount, reduceOnly: true, trigger });
    }
    await vi.advanceTimersByTimeAsync(5_000);
    const made = await reviewed(tab, lift);
    expect(made.preview.stood).toEqual(stood);
  });

  it('is said to rest on what was read last, and only then', async () => {
    const { now, tab } = await open();
    expect((await reviewed(tab, close)).words).not.toContain('this is how it was');
    now.takes = 8_000;
    expect((await reviewed(tab, close)).words).toContain('this is how it was at');
  });
});

describe('a close whose answer is lost', () => {
  it.each([
    ['cut after', '0', 1],
    ['cut before', '0.4', 0],
  ] as const)('is found out before another one is offered (%s)', async (fault, left, sent) => {
    const { x, tab } = await open();
    x.faults.set(BTC, fault);
    const first = await reviewed(tab, close);
    expect((await timed(tab.send(first))).said).toMatchObject({ result: 'unanswered' });
    x.faults.clear();
    expect((await timed(tab.review(close))).said).toMatchObject({ refused: 'next.held' });
    expect((await timed(tab.send(first))).said).toMatchObject({ result: 'unanswered' });
    const stop = tab.start();
    await vi.advanceTimersByTimeAsync(10_000);
    stop();
    expect([x.held(BTC), x.took.length]).toEqual([left, sent]);
    // It went through: nothing is left to close. It never arrived: the same close is offered again, and goes out once.
    const then = (await timed(tab.review(close))).said;
    if (sent) expect(then).toMatchObject({ refused: 'next.nothing_open' });
    else {
      expect((await timed(tab.send(then as Reviewed))).said).toMatchObject({ result: 'accepted' });
      expect([x.held(BTC), x.took.length]).toEqual(['0', 1]);
    }
  });

  // An exchange that never says what became of it doesn't keep anybody in a trade: this order can only make it smaller.
  it('doesn’t shut the way out for longer than half a minute', async () => {
    const { x, tab } = await open();
    x.faults.set(BTC, 'cut before');
    x.state.settle = false;
    await timed(tab.send(await reviewed(tab, close)));
    x.faults.clear();
    expect((await timed(tab.review(close))).said).toMatchObject({ refused: 'next.held' });
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await timed(tab.send(await reviewed(tab, close)))).said).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(x.held(BTC)).toBe('0');
  });
});

describe('a stop that is changed, and a trade that is opened', () => {
  it.each([3_000, 8_000])('go out once with one press, when every answer takes %i ms', async (takes) => {
    const { x, now, tab } = await open();
    now.takes = takes;
    const moved = await reviewed(tab, lift);
    await vi.advanceTimersByTimeAsync(moved.until - Date.now() - 100);
    const [a, b] = [tab.send(moved), tab.send(moved)];
    expect((await timed(a)).said).toMatchObject({ result: 'accepted' });
    expect(await b).toBe(await a);
    expect(stopsOf(x)).toEqual(['49000']);

    now.takes = 0;
    await timed(tab.send(await reviewed(tab, close)));
    x.took.length = 0;
    now.takes = takes;
    const opens = await reviewed(tab, buy);
    await vi.advanceTimersByTimeAsync(opens.until - Date.now() - 100);
    const press = [tab.send(opens), tab.send(opens)];
    expect((await timed(press[0]!)).said).toMatchObject({ result: 'accepted', filled: '0.4', protected: true });
    await press[1];
    expect(x.took).toMatchObject([{ side: 'buy', filled: '0.4' }]);
    expect(stopsOf(x)).toEqual(['48000']);
  });

  // They rest on what is true now, and nobody can say what that is: nothing goes out, and it is never the reader's fault.
  it.each([lift, buy])('send nothing when no answer comes in time, and say so', async (draft) => {
    const { x, now, tab } = await open();
    if (draft === buy) await timed(tab.send(await reviewed(tab, close)));
    x.took.length = 0;
    const before = stopsOf(x);
    const made = await reviewed(tab, draft);
    now.takes = 20_000;
    const said = (await timed(tab.send(made))).said as Extract<Outcome, { result: 'refused' }>;
    expect(said).toMatchObject({ result: 'refused', words: expect.stringContaining('Nothing was sent') });
    expect(TOLD_OFF).not.toContain(said.code);
    expect([x.took, stopsOf(x), tab.holds.read()]).toMatchObject([[], before, { value: [] }]);
    now.takes = 0;
    expect((await timed(tab.send(await reviewed(tab, draft)))).said).toMatchObject({ result: 'accepted' });
  });

  it('whose answer is lost is found out before anything else is offered there', async () => {
    const { x, tab } = await open();
    await timed(tab.send(await reviewed(tab, close)));
    x.took.length = 0;
    x.faults.set(BTC, 'cut after');
    const made = await reviewed(tab, buy);
    expect((await timed(tab.send(made))).said).toMatchObject({ result: 'unanswered' });
    x.faults.clear();
    expect((await timed(tab.review(buy))).said).toMatchObject({ refused: 'next.held' });
    // Whoever wants out of whatever it bought isn't kept in: that order says nothing about a close.
    expect((await timed(tab.review(close))).said).toMatchObject({ draft: close });
    const stop = tab.start();
    await vi.advanceTimersByTimeAsync(10_000);
    stop();
    expect(x.took).toHaveLength(1);
    expect(tab.told.read()).toMatchObject({ value: [{ market: BTC, reached: true }] });
  });
});

describe('what is said once the exchange has answered', () => {
  // Catches: "Sent. Waiting for the exchange · 9s" over a trade that has been closed for eight of them, while the page tidies up after it.
  it('is said at once, and what still runs behind it goes on', async () => {
    const { x, now, tab } = await open();
    const made = await reviewed(tab, close);
    now.takes = 3_000;
    const { said, after } = await timed(tab.send(made));
    // Nothing is left, and that is what the account shows: it is never told from the order alone.
    expect(said).toMatchObject({ result: 'accepted', filled: '0.4', left: null });
    // The last look (2.5 s at most), making it ready (3 s), the order itself (3 s), the account (3 s), and less than a second more.
    expect(after).toBeLessThanOrEqual(12_500);
    // Its answer is there, so nobody reads "no answer yet" beside it.
    expect(tab.holds.read()).toMatchObject({ value: [] });
    // Whoever trades on right away waits for the turn, and isn't sent back.
    const next = await reviewed(tab, buy);
    expect((await timed(tab.send(next))).said).toMatchObject({ result: 'accepted', filled: '0.4', protected: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(stopsOf(x)).toEqual(['48000']);
  });

  // Catches: a receipt that says "Unconfirmed" or "Checking" for good, because it was written before the account was read.
  it('says what is left and that it is protected, once the account shows it, also when that comes late', async () => {
    const { now, tab } = await open();
    now.takes = 3_000;
    expect((await timed(tab.send(await reviewed(tab, lift)))).said).toMatchObject({ result: 'accepted', protected: true });
    const part = (await timed(tab.send(await reviewed(tab, half)))).said;
    expect(part).toMatchObject({ result: 'accepted', left: { side: 'long', size: '0.2' }, protected: true });
    const more = { ...buy, size: { in: 'base', amount: '0.1' }, stop: '49000' } as Draft;
    expect((await timed(tab.send(await reviewed(tab, more)))).said).toMatchObject({ result: 'accepted', protected: true });
  });

  // Catches: an order whose first step has left, and which then tries for ever to make the next one ready: no answer, and a market that stays shut.
  it('ends in its time also after a first step has left, and says what isn’t there', async () => {
    const { x, now, tab } = await open();
    const made = await reviewed(tab, { do: 'flip', market: BTC, stop: 'none' } as Draft);
    x.state.onTheWay = () => (now.unready = true);
    const { said, after } = await timed(tab.send(made));
    expect(after).toBeLessThanOrEqual(60_000);
    expect(JSON.stringify(said)).toContain('The new short wasn');
    expect([x.held(BTC), x.took.length]).toEqual(['0', 1]);
  });

  // Catches: an old stop that couldn't be taken away behind a close that was told already, and nobody hears of it.
  it('leaves nothing unsaid that went wrong behind it', async () => {
    const { x, now, tab } = await open();
    const made = await reviewed(tab, { ...close, orders: 'cancel' } as Draft);
    now.takes = 3_000;
    x.faults.set(BTC, 'cancels');
    expect((await timed(tab.send(made))).said).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(stopsOf(x)).toEqual(['48000']);
    const stop = tab.start();
    await vi.advanceTimersByTimeAsync(60_000);
    stop();
    expect(tab.told.read()).toMatchObject({ value: [{ market: BTC, reached: true, words: expect.stringContaining('cancels are down') }] });
  });

  // Catches: "closed" while an order that opens a trade again couldn't be taken back, and the page says so only a while later.
  it('says it in the answer itself where an order stays that could open a trade', async () => {
    const { x, tab } = await open();
    x.place({ symbol: BTC, side: 'sell', type: 'limit', price: '60000', amount: '0.1' });
    const made = await reviewed(tab, { ...close, orders: 'cancel' } as Draft);
    x.faults.set(BTC, 'cancels');
    const { said } = await timed(tab.send(made));
    expect(said).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(JSON.stringify(said)).toContain('cancels are down');
  });
});

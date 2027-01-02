import { beforeEach, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { Orders } from './engine';
import { exchange } from './exchange.testkit';

// A trade once stood on "Sending…" for half a minute with nothing sent, and Escape said nothing. TEST figures throughout.
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-24T00:00:00.000Z') });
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
const half: Draft = { do: 'close', market: BTC, share: '0.5', kind: 'market' };

/** The exchange, with a switch for each step that makes it say nothing until it is let go. */
function slow(more: object = {}) {
  const x = exchange();
  /** True: always. A market: only about that one. */
  const quiet: Record<'positions' | 'prepare' | 'submit' | 'builderFeeApproval' | 'protectionAgent' | 'feeTier', boolean | string> = {
    positions: false,
    prepare: false,
    submit: false,
    builderFeeApproval: false,
    protectionAgent: false,
    feeTier: false,
  };
  let speak: (() => void)[] = [];
  const venue = new Proxy(x.asked.venue as Record<string, (...asked: unknown[]) => Promise<unknown>>, {
    get: (from, name: string) =>
      name in quiet
        ? async (...asked: unknown[]) => {
            const about = quiet[name as keyof typeof quiet];
            if (typeof about === 'string' ? JSON.stringify(asked).includes(about) : about) await new Promise<void>((go) => speak.push(go));
            return from[name]!(...asked);
          }
        : from[name],
  });
  const acting = () => ({
    owner: '0x00000000000000000000000000000000000000a1',
    venue,
    sign: async () => ({ status: 'signed', signature: '0x1' }),
    connect: async () => ({ ok: true }),
    session: () => null,
    say: (words: string) => words,
  });
  const tab = x.tab({ venue: () => venue, acting, ...more } as never);
  return {
    x,
    tab,
    quiet,
    async speaks() {
      Object.assign(quiet, {
        positions: false,
        prepare: false,
        submit: false,
        builderFeeApproval: false,
        protectionAgent: false,
        feeTier: false,
      });
      for (const go of speak) go();
      speak = [];
      await vi.advanceTimersByTimeAsync(5_000);
    },
  };
}
async function soon<T>(job: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(5_000);
  return job;
}
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await soon(tab.review(draft));
  if ('refused' in made) throw new Error(made.words);
  return made;
}
/** Sends it, and notes the answer and the moment it leaves. */
function pressed(tab: Orders, made: Reviewed) {
  const over = new AbortController();
  const one = { answer: null as Outcome | null, left: 0, stop: () => over.abort() };
  void tab.send(made, undefined, undefined, { stop: over.signal, left: () => void (one.left += 1) }).then((said) => (one.answer = said));
  return one;
}

// Its time counts from the press. It once counted from when its review was read, so a press near the end of that had no time at all.
it.each(['positions', 'prepare'] as const)('ends by itself when the exchange says nothing for long (%s)', async (step) => {
  const { x, tab, quiet, speaks } = slow();
  const made = await reviewed(tab, buy);
  await vi.advanceTimersByTimeAsync(made.until - Date.now() - 1);
  quiet[step] = true;
  const one = pressed(tab, made);
  await vi.advanceTimersByTimeAsync(44_999);
  expect(one.answer).toBeNull();
  await vi.advanceTimersByTimeAsync(1);
  expect(one).toMatchObject({ answer: { result: 'refused', code: 'next.too_slow' }, left: 0 });
  // The answer that comes late moves nothing, and the same review never goes out again.
  await speaks();
  expect(await soon(tab.send(made))).toMatchObject({ code: 'next.too_slow' });
  expect(x.state.submits).toBe(0);
  expect(tab.holds.read()).toMatchObject({ value: [] });
});

// Catches: an order held in the last seconds of its review, which came back as too old though its page had called it good.
it('goes out when it was held near the end of its review, and not when that was over', async () => {
  const { x, tab, quiet, speaks } = slow();
  const made = await reviewed(tab, buy);
  const later = await reviewed(tab, buy);
  await vi.advanceTimersByTimeAsync(made.until - Date.now() - 3_000);
  quiet.positions = true;
  const one = pressed(tab, made);
  await vi.advanceTimersByTimeAsync(12_000);
  expect(one).toMatchObject({ answer: null, left: 0 });
  await speaks();
  expect(one).toMatchObject({ answer: { result: 'accepted', filled: '0.4' }, left: 1 });
  expect(await tab.send(later)).toMatchObject({ code: 'next.review_old' });
  expect(x.state.submits).toBe(1);
});

// Catches: a close that waits for a slow answer about permissions, or stays behind for a yes to our fee.
it.each(['protectionAgent', 'builderFeeApproval'] as const)('closes at once when %s hangs, whatever they agreed to', async (waits) => {
  const { x, tab, quiet, speaks } = slow();
  await soon(tab.send(await reviewed(tab, buy)));
  const made = await reviewed(tab, half);
  const sent = x.state.submits;
  quiet[waits] = true;
  x.state.feeAgreed = '0';
  const one = pressed(tab, made);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(one.answer).toMatchObject({ result: 'accepted' });
  await speaks();
  expect(x.state.submits).toBe(sent + 1);
});

// Catches: "Hold to long BTC" beside two blanks, because one question of ten hung until its time was up.
// Catches: a way out that a slow account shut, and one that goes twice or bigger than it was read.
it('lets a close go for half a minute more than its review speaks, once and never bigger, and nothing else', async () => {
  const { x, tab } = slow();
  await soon(tab.send(await reviewed(tab, buy)));
  const [out, more] = [await reviewed(tab, half), await reviewed(tab, buy)];
  expect(more.goesUntil).toBeUndefined();
  expect(out.goesUntil! - out.until).toBe(30_000);
  const before = x.state.submits;
  await vi.advanceTimersByTimeAsync(more.until - Date.now());
  expect(await soon(tab.send(more))).toMatchObject({ result: 'refused', code: 'next.review_old' });
  await vi.advanceTimersByTimeAsync(out.goesUntil! - Date.now() - 1);
  const both = Promise.all([tab.send(out), tab.send(out)]);
  for (const one of await soon(both)) expect(one).toMatchObject({ result: 'accepted', filled: '0.2' });
  expect(x.state.submits).toBe(before + 1);
  const late = await reviewed(tab, half);
  await vi.advanceTimersByTimeAsync(late.goesUntil! - Date.now());
  expect(await soon(tab.send(late))).toMatchObject({ result: 'refused', code: 'next.review_old' });
  expect(x.state.submits).toBe(before + 1);
});

it('offers no trade beside what it would leave free, unread, and has it at the next try', async () => {
  const { x } = slow();
  let away = true;
  const venue = new Proxy(x.asked.venue as Record<string, (...asked: unknown[]) => Promise<unknown>>, {
    get: (from, name: string) =>
      name === 'leverage' && away ? async () => ({ ok: false, reason: 'unreachable', message: 'TEST no answer' }) : from[name],
  });
  const tab = x.tab({ venue: () => venue } as never);
  expect(await soon(tab.review(buy))).toMatchObject({ refused: 'next.account_unread', again: true });
  away = false;
  expect((await reviewed(tab, buy)).preview.after).toMatchObject({ free: expect.any(String), marginUsed: expect.any(String) });
  // What only the person can change is no reason to ask again by itself.
  expect(await soon(tab.review({ ...buy, size: { in: 'base', amount: '0' } } as Draft))).not.toHaveProperty('again');
});

// Catches: "A new version is just starting. Try again in a moment." with nothing to press, for as long as the beta changes its version (seen there).
it('asks again by itself when the order was judged by nobody, because a new version was starting', async () => {
  const { x } = slow();
  let starts = true;
  const venue = new Proxy(x.asked.venue as Record<string, (...asked: unknown[]) => Promise<unknown>>, {
    get: (from, name: string) =>
      name === 'preview' && starts
        ? async () => ({ ok: false, reason: 'error', code: 'edge.not_sent', message: 'TEST a new version is starting' })
        : from[name],
  });
  const tab = x.tab({ venue: () => venue } as never);
  expect(await soon(tab.review(buy))).toMatchObject({ refused: 'edge.not_sent', again: true });
  starts = false;
  expect(await soon(tab.review(buy))).toMatchObject({ draft: buy });
});

it.each(['positions', 'prepare'] as const)('is stopped at once before it left, and the next one goes out once (%s)', async (step) => {
  const { x, tab, quiet, speaks } = slow();
  const made = await reviewed(tab, buy);
  quiet[step] = true;
  const one = pressed(tab, made);
  await vi.advanceTimersByTimeAsync(2_000);
  one.stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(one).toMatchObject({ answer: { result: 'refused', code: 'next.stopped' }, left: 0 });
  // The stopped one is still being answered when the next is sent: it neither holds it back nor goes out beside it.
  quiet[step] = false;
  const next = pressed(tab, await reviewed(tab, buy));
  await vi.advanceTimersByTimeAsync(5_000);
  await speaks();
  expect(next).toMatchObject({ answer: { result: 'accepted', filled: '0.4' }, left: 1 });
  expect(x.took).toHaveLength(1);
});

// Catches: a cancel stopped while it was being made ready, which ended as an error of the app that nobody caught (#23157).
it('stops a cancel before it left without breaking anything, and the order stands until the next one', async () => {
  const { x, tab, quiet, speaks } = slow();
  const broke = vi.fn();
  vi.stubGlobal('reportError', broke);
  const rests = { ...buy, kind: 'limit', price: '49000', stop: 'none' } as Draft;
  await soon(tab.send(await reviewed(tab, rests)));
  const before = x.state.submits;
  const cancel: Draft = { do: 'cancel', orders: 'all' };
  const made = await reviewed(tab, cancel);
  quiet.prepare = true;
  const one = pressed(tab, made);
  await vi.advanceTimersByTimeAsync(2_000);
  one.stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(one).toMatchObject({ answer: { result: 'refused', code: 'next.stopped' }, left: 0 });
  await speaks();
  expect(broke).not.toHaveBeenCalled();
  expect(x.state.submits).toBe(before);
  expect(await soon(tab.send(await reviewed(tab, cancel)))).toMatchObject({ result: 'accepted' });
  expect(x.state.submits).toBe(before + 1);
});

it('is never called back once it left: the answer that comes is told, and one that never comes is looked up', async () => {
  const { x, tab, quiet, speaks } = slow();
  await soon(tab.send(await reviewed(tab, buy)));
  quiet.submit = true;
  const made = await reviewed(tab, half);
  const one = pressed(tab, made);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(one.left).toBe(1);
  one.stop();
  await vi.advanceTimersByTimeAsync(made.until - Date.now() + 1_000);
  expect(one.answer).toBeNull();
  await speaks();
  expect(one.answer).toMatchObject({ result: 'accepted', filled: '0.2' });

  x.faults.set(BTC, 'cut after');
  const lost = pressed(tab, await reviewed(tab, half));
  lost.stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(lost.answer).toMatchObject({ code: 'next.stopped' });
  const gone = pressed(tab, await reviewed(tab, half));
  await vi.advanceTimersByTimeAsync(5_000);
  gone.stop();
  expect(gone.answer).toMatchObject({ result: 'unanswered' });
  expect(tab.holds.read()).toMatchObject({ value: [{ market: BTC }] });
  expect(x.took.map((one) => one.filled)).toEqual(['0.4', '0.2', '0.1']);
});

// Catches: "Close all" that says it can't be stopped any more, and still leaves a position open.
it('is one press for several markets: once the first has left, the others go too', async () => {
  const { x, tab, quiet, speaks } = slow();
  await soon(tab.send(await reviewed(tab, buy)));
  await soon(tab.send(await reviewed(tab, { ...buy, market: 'ETH-PERP', stop: '2900' } as Draft)));
  const made = await reviewed(tab, { do: 'close all' });
  quiet.prepare = 'ETH-PERP';
  const one = pressed(tab, made);
  await vi.advanceTimersByTimeAsync(1_000);
  expect([one.left, x.held(BTC), x.held('ETH-PERP')]).toEqual([1, '0', '0.4']);
  one.stop();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(one.answer).toBeNull();
  await speaks();
  expect(one.answer).toMatchObject({ result: 'accepted', parts: [{ state: 'done' }, { state: 'done' }] });
  expect([one.left, x.held('ETH-PERP')]).toEqual([1, '0']);
  // Stopped before the first has left, none goes.
  await soon(tab.send(await reviewed(tab, buy)));
  const all = await reviewed(tab, { do: 'close all' });
  quiet.positions = true;
  const none = pressed(tab, all);
  none.stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(none.answer).toMatchObject({ result: 'refused' });
  expect(x.held(BTC)).toBe('0.4');
});

type Run = (lock: { name: string }) => Promise<unknown>;
/** The same browser after a reload: what it kept is there, and nobody holds a turn any more. */
const afterReload = (x: ReturnType<typeof exchange>): Orders =>
  x.tab({ locks: { request: (_: string, a: unknown, b?: unknown) => ((b ?? a) as Run)({ name: 'own' }) } } as never);
// Catches: a close whose page was loaded again before it left, and nothing ever says that it was not sent.
it('is told as not sent when its page goes away before it left, and only then', async () => {
  const { x, tab, quiet, speaks } = slow();
  await soon(tab.send(await reviewed(tab, buy)));
  let news = 0;
  const starts = async (one: Orders) => {
    one.became.watch(() => (news += 1));
    const stop = one.start();
    await vi.advanceTimersByTimeAsync(4_000);
    stop();
    return [one.told.read(), one.holds.read()];
  };
  const none = { is: 'known', value: [] };
  const made = await reviewed(tab, half);
  quiet.prepare = true;
  const checked = pressed(tab, made);
  await vi.advanceTimersByTimeAsync(1_000);
  // Another tab, while the first one still checks it.
  expect(await starts(x.tab())).toMatchObject([none, none]);
  expect(checked).toMatchObject({ answer: null, left: 0 });
  const said = { market: BTC, reached: false, words: expect.stringMatching(/^Your close of BTC at .+ was not sent.+Nothing went out\.$/) };
  expect(await starts(afterReload(x))).toMatchObject([{ value: [said] }, none]);
  expect(news).toBe(1);
  // It says so once, and nothing goes out by it.
  expect(await starts(afterReload(x))).toMatchObject([{ value: [said] }, none]);
  expect(x.took).toHaveLength(1);
  await speaks();
});

it('is never told as not sent once it left: its page may be gone, and the exchange is asked', async () => {
  const { x, tab, quiet, speaks } = slow();
  await soon(tab.send(await reviewed(tab, buy)));
  quiet.submit = true;
  const one = pressed(tab, await reviewed(tab, half));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(one.left).toBe(1);
  const reloaded = afterReload(x);
  const stop = reloaded.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(reloaded.told.read()).toMatchObject({ value: [] });
  expect(reloaded.holds.read()).toMatchObject({ value: [{ market: BTC }] });
  stop();
  await speaks();
  expect(one.answer).toMatchObject({ result: 'accepted', filled: '0.2' });
});

// Catches: right after a copy, "We can't see right now whether you agreed" while that was only on its way; and a review that takes a yes from anywhere
// but the exchange's own answer to it.
it('shows what was read ahead about our fee, says that it is reading it, and confirms nothing before its own answer', async () => {
  let ahead: boolean | null = null;
  const { x, tab, quiet, speaks } = slow({ feeAgreed: () => ahead });
  quiet.builderFeeApproval = true;
  tab.preview(buy);
  await vi.advanceTimersByTimeAsync(100);
  const account = () => tab.preview(buy).problems.filter((one) => one.field === 'account');
  expect(account()).toMatchObject([{ words: 'Reading whether you agreed to our fee.', weight: 'stops', reading: true }]);
  // Known either way, the figures stand. A no is said by the review, with its amount and the step to agree.
  for (ahead of [false, true]) expect(account()).toEqual([]);

  let said: unknown = null;
  void tab.review(buy).then((now) => (said = now));
  await vi.advanceTimersByTimeAsync(3_000);
  expect(said).toBeNull();
  x.state.feeAgreed = 'unread';
  await speaks();
  expect(said).toMatchObject({ refused: 'next.fee_unread', words: expect.stringMatching(/^We can't see right now/) });
  expect(x.state.submits).toBe(0);
});

// Catches: Home saying on every load that the fees aren't known, while the first answer about them was only on its way (#19619).
it('says that it is reading the fees until the first answer about them, and only then that they are not known', async () => {
  const known = (value: string) => ({ known: true as const, value });
  for (const own of [{ makerFeeBps: known('1.5'), takerFeeBps: known('4.5') }, null]) {
    const x = slow();
    const venue = x.x.asked.venue as Record<'markets' | 'feeTier', () => Promise<{ data: { value: object[] } }>>;
    const { markets, feeTier } = venue;
    // The exchange's public list names no fee: only the account's own answer does.
    Object.assign(venue, {
      markets: async () => {
        const all = await markets();
        const value = all.data.value.map((one) => ({ ...one, takerFeeBps: { known: false }, makerFeeBps: { known: false } }));
        return { ...all, data: { ...all.data, value } };
      },
      feeTier: async () => {
        const all = await feeTier();
        return { ...all, data: { ...all.data, value: { account: own && { perpetual: own, spot: own } } } };
      },
    });
    x.quiet.feeTier = true;
    const size = { in: 'risk', amount: '100' } as const;
    const byRisk = { ...buy, size } as Draft;
    const ladder: Draft = {
      do: 'ladder',
      market: BTC,
      side: 'long',
      size,
      from: '49500',
      to: '49000',
      count: 3,
      stop: '48000',
      target: 'none',
    };
    x.tab.preview(byRisk);
    await vi.advanceTimersByTimeAsync(100);
    const about = (draft: Draft) => x.tab.preview(draft).problems.filter((one) => one.field === 'size');
    for (const draft of [byRisk, ladder]) {
      expect(about(draft)).toMatchObject([{ words: 'Reading the fees.', weight: 'stops', reading: true }]);
      expect(x.tab.preview(draft).size).toBeNull();
    }
    await x.speaks();
    for (const draft of [byRisk, ladder]) {
      if (own) expect(about(draft)).toEqual([]);
      else {
        expect(about(draft)).toMatchObject([{ words: expect.stringMatching(/^The fees aren't known right now/), weight: 'stops' }]);
        expect(about(draft)[0]).not.toHaveProperty('reading');
      }
    }
  }
});

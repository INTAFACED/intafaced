/** Parts of the engine whose file is still on the way. Whoever presses then must never change another account, stay signed in, or be told that nothing is there. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../shared/api';
import type { Known, Live } from '../plug';
import type { MarketsPart } from '../plug/markets';
import type { ReplayPart } from '../plug/replay';
import type { RunsNow, RunsPart } from '../plug/runs';
import type { Shared } from '../plug/shared';
import type { Around } from './around';
import { daily } from './around-later';
import { cell } from './cell';
import { runsLater } from './copy/runs-later';
import { later } from './later';
import { replayLater } from './replay-later';
import { sharedLater } from './shared-link';
import type { Acts } from './you/acts';
import type { Whole } from './you/index';
import { personLater } from './you/later';

const left = vi.hoisted(() => vi.fn(async () => ({ result: 'done', words: 'Signed out.' })));
vi.mock('./you/leave', () => ({ leave: left }));
beforeEach(() => {
  left.mockClear();
  vi.stubGlobal('reportError', vi.fn());
});

const partial = <T>(one: unknown): T => one as T;
/** A file that arrives, or doesn't, when the test says so. */
function onTheWay<T>() {
  const waiting: { go(part: T): void; fail(): void }[] = [];
  const load = vi.fn(() => new Promise<T>((go, no) => waiting.push({ go, fail: () => no(new Error('no file')) })));
  return { load, part: later(load), last: () => waiting.at(-1)! };
}
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
function user(id: string | null) {
  let now = id;
  return { read: () => now, watch: () => () => undefined, is: (next: string | null) => void (now = next) };
}

it('says that it loads until its file is here, tells whoever watches, and keeps one object for each answer', async () => {
  const { load, part, last } = onTheWay<{ sum: Live<number> }>();
  const sum = cell<number>(known(1));
  const seen = part.live((now) => now.sum);
  expect(seen.read()).toEqual({ is: 'loading' });
  expect(load).not.toHaveBeenCalled();
  const told = vi.fn();
  const stop = seen.watch(told);
  last().go({ sum });
  await vi.waitFor(() => expect(told).toHaveBeenCalled());
  expect(seen.read()).toBe(sum.read());
  // Asked for the first time after that, it never says that it loads.
  expect(part.live((now) => now.sum).read()).toBe(sum.read());
  told.mockClear();
  sum.set(known(2));
  expect(told).toHaveBeenCalledTimes(1);
  stop();
  sum.set(known(3));
  expect(told).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
});

it('says so when the file doesn’t come, and asks for it again at the next look', async () => {
  const { load, part, last } = onTheWay<{ sum: Live<number> }>();
  const seen = part.live((now) => now.sum);
  const stop = seen.watch(() => undefined);
  last().fail();
  await vi.waitFor(() => expect(seen.read().is).toBe('unknown'));
  stop();
  seen.watch(() => undefined);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  last().go({ sum: cell<number>(known(1)) });
  await vi.waitFor(() => expect(seen.read()).toEqual(known(1)));
});

function account(id: string | null) {
  const person = onTheWay<Whole>(),
    acts = onTheWay<Acts>(),
    userId = user(id),
    set = vi.fn(() => ({ result: 'done' as const, words: 'Your amounts are hidden.' }));
  const own = () => ({ now: cell(), again: () => undefined });
  const you = personLater(person.part, acts.part, {
    api: () => partial<ApiClient>({}),
    userId,
    own: partial(own),
    settings: { now: cell(known({ hideAmounts: false })), set },
  });
  return { you, acts, userId, set };
}

it('signs somebody out and hides their amounts without waiting for a file', async () => {
  const { you, acts, set } = account('one');
  expect(you.can('sign out')).toBe(true);
  expect(await you.do({ do: 'sign out' })).toEqual({ result: 'done', words: 'Signed out.' });
  expect(left).toHaveBeenCalledWith({}, 'one');
  await you.do({ do: 'set', settings: { hideAmounts: true } });
  expect(set).toHaveBeenCalledWith({ hideAmounts: true });
  expect(acts.load).not.toHaveBeenCalled();
});

it('offers a visitor nothing that belongs to an account', () => {
  const { you } = account(null);
  expect(you.can('sign out')).toBe(false);
  expect(you.can('freeze')).toBe(false);
  expect(you.can('make a wallet')).toBe(false);
  expect(you.can('set')).toBe(true);
});

it('never changes the account of somebody who came meanwhile, and says when the file didn’t come', async () => {
  const { you, acts, userId } = account('one');
  const work = vi.fn(async () => ({ result: 'done' as const, words: 'Frozen.' }));
  const pressed = you.do({ do: 'freeze', why: 'a break' });
  userId.is('two');
  acts.last().go(partial<Acts>({ do: work }));
  expect(await pressed).toMatchObject({ result: 'refused', code: 'next.other_account' });
  expect(work).not.toHaveBeenCalled();
  expect(await you.do({ do: 'freeze', why: 'a break' })).toEqual({ result: 'done', words: 'Frozen.' });

  const lost = account('one');
  const again = lost.you.do({ do: 'freeze', why: 'a break' });
  lost.acts.last().fail();
  expect(await again).toMatchObject({ result: 'refused', code: 'next.not_loaded' });
});

it('sets no alert for somebody who came meanwhile, and offers none before it can look', async () => {
  const around = onTheWay<Around>(),
    userId = user('one'),
    make = vi.fn();
  const day = daily(around.part, { userId, lists: partial<MarketsPart['lists']>({}), swap: partial<MarketsPart['swap']>(null) });
  const ask = { market: 'BTC-PERP', price: '1' };
  expect(day.alerts.look(ask).problem).not.toBeNull();
  const made = day.alerts.make(ask);
  userId.is('two');
  around.last().go(partial<Around>({ daily: { alerts: { make } } }));
  expect(await made).toMatchObject({ refused: 'next.other_account' });
  expect(make).not.toHaveBeenCalled();
});

it('asks a replay in the order in which it was asked, and says when its file didn’t come', async () => {
  const replay = onTheWay<ReplayPart>(),
    order: string[] = [];
  const part = replayLater(replay.part, cell(known(null)) as never);
  part.ahead!({ address: '0x1' });
  const found = part.fromAddress({ address: '0x1' });
  replay.last().go(
    partial<ReplayPart>({
      ahead: () => (order.push('ahead'), cell<number | null>()),
      fromAddress: async () => (order.push('from address'), { ok: false, words: 'Nothing.' }),
    }),
  );
  await found;
  // What was begun early is what whoever asks takes over, so it has to stand there first.
  expect(order).toEqual(['ahead', 'from address']);
  const lost = onTheWay<ReplayPart>();
  const asked = replayLater(lost.part, cell(known(null)) as never).scenarios();
  lost.last().fail();
  expect(await asked).toMatchObject({ ok: false });
});

it('gives no draft of a shared trade before its reader is here', async () => {
  const shared = onTheWay<Shared>();
  const part = sharedLater(shared.part);
  expect(part.draft('x', { risk: '1' })).toMatchObject({ refused: 'next.shared_unread' });
  const taken = part.take('x', { risk: '1' });
  shared.last().fail();
  expect(await taken).toMatchObject({ refused: 'next.shared_unread' });
});

// Catches: a press for more dollars that is lost with its file, or sent twice, and an account that is shown as one without any before anybody asked.
it('adds dollars once when its file is here, says when it didn’t come, and shows what stands there only once it is read', async () => {
  const runs = onTheWay<RunsPart>(),
    add = vi.fn(async () => ({ result: 'done' as const, words: '$50 added.' })),
    now = cell<RunsNow | null>(known(null));
  const part = runsLater(runs.part);
  expect(part.now.read()).toEqual({ is: 'loading' });
  expect(runs.load).not.toHaveBeenCalled();
  const pressed = part.add('50');
  runs.last().go(partial<RunsPart>({ now, add }));
  expect(await pressed).toEqual({ result: 'done', words: '$50 added.' });
  expect(add).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledWith('50');
  expect(part.now.read()).toEqual(known(null));

  const lost = onTheWay<RunsPart>();
  const begun = runsLater(lost.part).begin('100');
  lost.last().fail();
  expect(await begun).toMatchObject({ result: 'refused', words: expect.stringContaining('nothing was sent') });
});

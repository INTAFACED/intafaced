/** Test an idea against a lab that answers in its own contract: whose it is, what begins only by a press, and what is refused instead of guessed. */
import { beforeEach, expect, it, vi } from 'vitest';
import { hashSchema, strategySchema, testReplySchema, type RefusalCode, type Strategy } from '@intafaced/strategy-lab-contract';
import draft from '@intafaced/strategy-lab-contract/examples/draft-understood.json';
import lost from '@intafaced/strategy-lab-contract/examples/test-lost-after-costs.json';
import type { ApiResult } from '../../../shared/api';
import { labLater } from '../lab-later';
import { later } from '../later';
import type { Reading } from '../services';
import type { Answer, Store } from '../store';
import { createLab, type LabDeps, type LabGoing } from '.';
import { apart, changed, numbersOf } from './numbers';
import { LOST } from './said';

type Call = { readonly method: string; readonly path: string; readonly body: unknown };
const ONE = '11111111-1111-4111-8111-111111111111',
  TWO = '22222222-2222-4222-8222-222222222222';
const STRATEGY = strategySchema.parse(draft.strategy),
  TEST = testReplySchema.parse(lost);
/** As the front door hands it on: "still fetching" comes as a 503, which for whatever writes means that it may have happened. */
const refused = (code: RefusalCode): ApiResult<never> => ({
  ok: false,
  reason: code === 'lab.collecting' ? 'uncertain' : 'error',
  message: 'its own words',
  code,
});

function labOf(answers: (call: Call, nth: number) => ApiResult<unknown> | undefined = () => undefined, going?: LabDeps['going']) {
  let user: string | null = ONE;
  const calls: Call[] = [],
    told = new Set<() => void>(),
    kept = new Map<string, { of: Reading<unknown>; load: () => void }>();
  const ideaOf = (of: string) => ({
    ideaId: TEST.ideaId,
    name: of === ONE ? 'only the first person’s' : 'only the second person’s',
    coin: 'BTC',
    interval: '1h',
    test: { from: TEST.from, to: TEST.to, data: TEST.data },
    heldBack: { from: TEST.to, to: TEST.to, state: 'closed', openedAt: null },
    tries: { thisIdea: 1, thisMarket: 1, elsewhere: 0 },
  });
  const usual = ({ method, path }: Call): unknown => {
    if (path === '/v1/drafts') return draft;
    if (path.endsWith('/confirm')) return { ...draft, strategyId: TEST.strategyId, from: 'words', confirmedAt: TEST.from };
    if (path === '/v1/strategies')
      return { strategies: [{ ...draft, strategyId: TEST.strategyId, from: 'words', confirmedAt: TEST.from }] };
    if (path.startsWith('/v1/markets/'))
      return { coin: 'BTC', spreadBps: '0.5', venueFeeBps: '4.5', appFeeBps: '2.5', earliest: [{ interval: '1h', day: '2026-06-01' }] };
    if (path === '/v1/ideas') return method === 'POST' ? ideaOf(user ?? '') : { ideas: [] };
    return TEST;
  };
  const api = {
    scopedRest: async (_module: string, path: string, _schema: unknown, opts: { method?: string; body?: unknown } = {}) => {
      const call = { method: opts.method ?? 'GET', path, body: opts.body };
      calls.push(call);
      const nth = calls.filter((one) => one.method === call.method && one.path === path).length;
      return answers(call, nth) ?? { ok: true, data: usual(call) };
    },
  };
  const read = <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>): Store<Reading<T>> => {
    const go = (): void =>
      void load(new AbortController().signal).then((answer) => {
        const next = answer.ok ? { data: answer.data, failure: null, at: 1 } : ({ data: null, failure: answer, at: 1 } as never),
          one = kept.get(key)!;
        // Like the app's own reader: the same answer once more is no change, and nobody is told.
        if (JSON.stringify(one.of) === JSON.stringify(next)) return;
        one.of = next;
        for (const tell of told) tell();
      });
    if (!kept.has(key)) {
      kept.set(key, { of: { data: null, failure: null, at: 0 } as Reading<unknown>, load: go });
      go();
    }
    return { read: () => kept.get(key)!.of as Reading<T>, watch: (tell) => (told.add(tell), () => void told.delete(tell)) };
  };
  const lab = createLab({
    api: () => api as never,
    userId: { read: () => user, watch: (tell) => (told.add(tell), () => void told.delete(tell)) },
    read,
    answered: <T>(one: Reading<{ value: T }>): Answer<T> =>
      one.data ? { value: one.data.value, at: 1 } : one.failure ? { missing: 'unread', why: one.failure.message } : { missing: 'loading' },
    again: (...keys) => keys.forEach((key) => kept.get(key)?.load()),
    ...(going ? { going } : {}),
  });
  return {
    lab,
    calls,
    sent: (end: string) => calls.filter((one) => one.method === 'POST' && one.path.endsWith(end)),
    become(next: string | null) {
      user = next;
      for (const tell of told) tell();
    },
  };
}
const SAID = { text: 'buy when the quick average crosses above the slow one', by: 'words', settings: {} } as const;
beforeEach(() => void vi.useRealTimers());

// Catches: another person's ideas on the page after a change of account, from the list or from an answer that was still on its way. No type knows
// whose an idea is.
it('shows nobody another person’s ideas', async () => {
  const { lab, become } = labOf(({ method, path }) =>
      method === 'GET' && path === '/v1/ideas'
        ? {
            ok: true,
            data: {
              ideas: [
                {
                  ideaId: TEST.ideaId,
                  name: 'of the first',
                  coin: 'BTC',
                  interval: '1h',
                  test: { from: TEST.from, to: TEST.to },
                  heldBack: { from: TEST.to, to: TEST.to, state: 'closed', openedAt: null },
                  tries: { thisIdea: 1, thisMarket: 1, elsewhere: 0 },
                },
              ],
            },
          }
        : undefined,
    ),
    stop = lab.ideas.watch(() => undefined);
  lab.ideas.read();
  await vi.waitFor(() => expect(lab.ideas.read()).toMatchObject({ is: 'known', value: [{ name: 'of the first' }] }));
  become(TWO);
  expect(lab.ideas.read()).toEqual({ is: 'loading' });
  become(null);
  expect(lab.ideas.read()).toMatchObject({ is: 'unknown' });
  stop();

  const slow = labOf();
  const asked = slow.lab.read(SAID);
  slow.become(TWO);
  expect(await asked).toMatchObject({ ok: false });
  // What the first one had understood can't be tested by the second.
  slow.become(ONE);
  const mine = await slow.lab.read(SAID);
  slow.become(TWO);
  if (!mine.ok) throw new Error(mine.words);
  expect(await slow.lab.confirm(mine.value.id)).toMatchObject({ ok: false });
  expect(slow.sent('/tests')).toEqual([]);
});

// Catches: a sign-out, or a sign-in that ran out, that leaves somebody's idea in the room for whoever sits down next. The room begins anew at each turn.
it('keeps nothing of a person who left, and what a visitor typed only for the next one', async () => {
  vi.useFakeTimers();
  let isFetching = true;
  const { lab, become } = labOf(({ method, path }) =>
      method === 'POST' && path === '/v1/ideas' && isFetching ? refused('lab.collecting') : undefined,
    ),
    turnNow = (): number => (lab.turn.read() as { value: number }).value,
    begun = turnNow();
  // Signed in all along: nothing begins anew.
  const mine = await lab.read(SAID);
  if (!mine.ok) throw new Error(mine.words);
  become(ONE);
  expect(turnNow()).toBe(begun);
  const waiting = lab.confirm(mine.value.id);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(lab.waits.read()).toMatchObject({ value: { for: 'past' } });

  become(null);
  expect(turnNow()).toBe(begun + 1);
  expect(lab.waits.read()).toMatchObject({ value: null });
  isFetching = false;
  await vi.advanceTimersByTimeAsync(5_000);
  expect((await waiting).ok).toBe(false);
  expect(lab.waits.read()).toMatchObject({ value: null });

  // A visitor's words go along with whoever signs in, and not to the one after.
  lab.carry('buy the dip');
  become(TWO);
  expect([turnNow(), lab.carried()]).toEqual([begun + 1, 'buy the dip']);
  become(ONE);
  expect([turnNow(), lab.carried()]).toEqual([begun + 2, '']);
  // The first one is back, and what they had read back before they left is gone all the same.
  expect(await lab.confirm(mine.value.id)).toMatchObject({ ok: false });
});

// Catches: a trade that ended because its money was used up, called the person's own stop.
it('tells a trade whose money ran out from one that ended at its stop', async () => {
  const trades = TEST.trades.map((one, i) => (i < 2 ? { ...one, exit: 'stop' as const } : one)),
    [stopped, ranOut] = [trades[0]!, trades[1]!],
    endsOf = async (checks: readonly object[]) => {
      const { lab } = labOf(({ path }) =>
          path === `/v1/tests/${TEST.testId}`
            ? { ok: true, data: { ...TEST, trades, trust: { ...TEST.trust, checks: [...TEST.trust!.checks, ...checks] } } }
            : undefined,
        ),
        live = lab.test(TEST.testId),
        done = live.watch(() => void live.read());
      live.read();
      await vi.waitFor(() => expect(live.read()).toMatchObject({ value: { state: { is: 'done' } } }));
      done();
      const now = live.read();
      if (!('value' in now) || now.value.state.is !== 'done') throw new Error('no answer');
      return now.value.state.result.list;
    };
  const says = `On ${ranOut.closedAt.slice(0, 10)} holding had cost so much that hardly any money was left behind what it held.`,
    list = await endsOf([{ name: 'money_ran_out', state: 'bad', says }]);
  const numbersOfEnd = (all: typeof list, ended: string): number[] => all.filter((one) => one.ended === ended).map((one) => one.n);
  expect([numbersOfEnd(list, 'broke'), numbersOfEnd(list, 'stop')]).toEqual([[ranOut.n], [stopped.n]]);
  expect(numbersOfEnd(await endsOf([]), 'stop')).toEqual([stopped.n, ranOut.n]);
});

// Catches: a test that begins by reading an idea back, or one with a cost nobody has said, which would look better than it is.
it('tests nothing before the yes, and nothing while a cost isn’t known', async () => {
  const { lab, sent } = labOf();
  const read = await lab.read(SAID);
  if (!read.ok) throw new Error(read.words);
  expect(read.value.says).toEqual(draft.readBack);
  expect([...sent('/confirm'), ...sent('/ideas'), ...sent('/tests')]).toEqual([]);
  expect(await lab.confirm(read.value.id)).toMatchObject({ ok: true, value: { test: TEST.testId } });
  expect(sent('/tests').map((one) => one.body)).toEqual([
    { strategyId: TEST.strategyId, money: '1000', costs: { venueFeeBps: '4.5', spreadBps: '0.5', slippageBps: '1', delayMs: 2000 } },
  ]);

  const unset = labOf(({ path }) =>
    path.startsWith('/v1/markets/')
      ? {
          ok: true,
          data: { coin: 'BTC', spreadBps: '0.5', venueFeeBps: '4.5', appFeeBps: null, earliest: [{ interval: '1h', day: '2026-06-01' }] },
        }
      : undefined,
  );
  const known = await unset.lab.read(SAID);
  if (!known.ok) throw new Error(known.words);
  expect(known.value.cannot).toContain('INTAFACED’s fee isn’t set yet');
  expect(await unset.lab.confirm(known.value.id)).toMatchObject({ ok: false });
  expect(unset.sent('/tests')).toEqual([]);
});

// Catches: a second idea on the same coin that is refused for good, one that takes the final check of another without a word, and a result that still
// looks as well proven after its check is gone.
it('names whose final check a test would cost, and takes it only after the yes to exactly that', async () => {
  const one = (ideaId: string, coin: string, from: string, state: string) => ({
      ideaId,
      name: `the idea ${ideaId}`,
      coin,
      interval: '4h',
      test: { from: '2026-01-01T00:00:00Z', to: from, data: TEST.data },
      heldBack: { from, to: '2026-12-29T00:00:00Z', state, openedAt: null },
      tries: { thisIdea: 1, thisMarket: 1, elsewhere: 0 },
    }),
    ideas = [one('used', 'BTC', '2026-08-01T00:00:00Z', 'opened'), one(TEST.ideaId, 'BTC', '2026-10-29T00:00:00Z', 'closed')],
    costsNothing = { from: '2026-06-01', to: '2026-11-20' };
  let isLost = false;
  const { lab, sent } = labOf(({ method, path, body }) => {
    if (path === `/v1/tests/${TEST.testId}` && isLost)
      return { ok: true, data: { ...TEST, trust: { ...TEST.trust, verdict: 'not_known', says: 'judged anew' } } };
    if (path !== '/v1/ideas') return undefined;
    if (method !== 'POST') return { ok: true, data: { ideas } };
    const { givesUp, to } = body as { givesUp?: string[]; to: string };
    if (givesUp) isLost = true;
    return givesUp || to === costsNothing.to
      ? { ok: true, data: one('the-new-one', 'BTC', '2026-10-29T00:00:00Z', 'closed') }
      : ({
          ...refused('lab.held_back_protected'),
          wouldLose: [
            { ideaId: TEST.ideaId, name: 'its name' },
            { ideaId: 'made-meanwhile', name: 'another' },
          ],
          costsNothing,
        } as ApiResult<never>);
  });
  const old = lab.test(TEST.testId),
    stop = old.watch(() => void old.read());
  await vi.waitFor(() => expect(old.read()).toMatchObject({ value: { state: { result: { trust: { verdict: TEST.trust?.verdict } } } } }));

  const read = async (): Promise<string> => {
    const now = await lab.read(SAID);
    if (!now.ok) throw new Error(now.words);
    return now.value.id;
  };
  const no = await lab.confirm(await read());
  expect(no).toMatchObject({
    ok: false,
    loses: [
      { id: TEST.ideaId, name: 'its name', idea: { kept: { state: 'closed' } } },
      { id: 'made-meanwhile', name: 'another', idea: null },
    ],
  });
  expect(sent('/tests')).toEqual([]);

  // On the fewer days nobody is asked to give anything up.
  if (no.ok || !no.costsNothing) throw new Error('no other days');
  expect((await lab.confirm(await read(), { days: no.costsNothing })).ok).toBe(true);
  expect(sent('/v1/ideas').at(-1)?.body).toMatchObject(costsNothing);
  expect(sent('/v1/ideas').at(-1)?.body).not.toHaveProperty('givesUp');

  const givesUp = no.loses!.map(({ id }) => id);
  expect((await lab.confirm(await read(), { givesUp })).ok).toBe(true);
  expect(sent('/v1/ideas').at(-1)?.body).toMatchObject({ givesUp });
  // The same yes on another coin, through the door the page presses.
  await labLater(later(async () => lab)).also(TEST.testId, 'ETH', givesUp);
  expect(sent('/markets').at(-1)?.body).toMatchObject({ coin: 'ETH', givesUp });
  // The page held the old result as one that never changes. What it is worth did.
  await vi.waitFor(() => expect(old.read()).toMatchObject({ value: { state: { result: { trust: { verdict: 'not_known' } } } } }));
  stop();
});

// Catches: a second idea, and so a second try and a second stretch of closed days, because the lab stopped before it could answer the press.
it('goes on from where a lost answer left it', async () => {
  vi.useFakeTimers();
  const lost = { ok: false, reason: 'uncertain', message: 'lost' } as const;
  let made: object | null = null;
  const { lab, sent } = labOf(({ method, path, body }, nth) => {
    if (method === 'POST' && path === '/v1/ideas') {
      made = {
        ...(body as object),
        ideaId: TEST.ideaId,
        test: { from: TEST.from, to: TEST.to },
        heldBack: { from: TEST.to, to: TEST.to, state: 'closed', openedAt: null },
      };
      return lost;
    }
    // It is still away when the list is asked whether the idea was made.
    if (path === '/v1/ideas' && nth === 2) return { ok: false, reason: 'unreachable', message: 'away' };
    if (path === '/v1/ideas') return { ok: true, data: { ideas: made ? [made] : [] } };
    // While it is away, the front door says that it passed nothing on.
    if (method === 'POST' && path.endsWith('/tests') && nth === 2) return { ok: false, reason: 'error', message: 'not sent', status: 503 };
    return method === 'POST' && path.endsWith('/tests') && nth !== 4 ? lost : undefined;
  });
  const read = await lab.read(SAID);
  if (!read.ok) throw new Error(read.words);
  const asked = lab.confirm(read.value.id);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(lab.waits.read()).toMatchObject({ value: { for: 'lab' } });
  await vi.advanceTimersByTimeAsync(5_000);
  expect((await asked).ok).toBe(true);
  expect(sent('/v1/ideas')).toHaveLength(1);
  expect(sent('/confirm')).toHaveLength(1);
  expect(new Set(sent('/tests').map((one) => JSON.stringify(one.body))).size).toBe(1);
  // When it stays away the page says so, and not that nothing was tested: nobody knows that.
  const never = lab.confirm(read.value.id);
  await vi.advanceTimersByTimeAsync(200_000);
  expect(await never).toEqual({ ok: false, words: LOST });
});

// Catches: whoever is first to ask for a coin is turned away, or their one press becomes two tests, while its past is still being fetched.
it('waits for a coin’s past and asks the same again', async () => {
  vi.useFakeTimers();
  const { lab, sent } = labOf(({ method, path }, nth) =>
    method === 'POST' && path.endsWith('/tests') && nth < 3 ? refused('lab.collecting') : undefined,
  );
  const read = await lab.read(SAID);
  if (!read.ok) throw new Error(read.words);
  const asked = lab.confirm(read.value.id);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(lab.waits.read()).toMatchObject({ value: { for: 'past' } });
  await vi.advanceTimersByTimeAsync(5_000);
  expect((await asked).ok).toBe(true);
  expect(lab.waits.read()).toMatchObject({ value: null });
  expect(new Set(sent('/tests').map((one) => JSON.stringify(one.body))).size).toBe(1);

  // They took it back while it waited: a test they no longer want would count as a try all the same.
  const slow = labOf(({ method, path }) => (method === 'POST' && path === '/v1/ideas' ? refused('lab.collecting') : undefined)),
    again = await slow.lab.read(SAID),
    stop = new AbortController();
  if (!again.ok) throw new Error(again.words);
  const taken = slow.lab.confirm(again.value.id, { stop: stop.signal });
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(slow.lab.waits.read()).toMatchObject({ value: { for: 'past' } });
  stop.abort();
  const before = slow.sent('/v1/ideas').length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect((await taken).ok).toBe(false);
  expect(slow.sent('/v1/ideas')).toHaveLength(before);
  expect(slow.lab.waits.read()).toMatchObject({ value: null });
  expect(slow.sent('/tests')).toEqual([]);
});

// Catches: a test that somebody said yes to, gone after a reload although the page said that it goes on (30 Dec 2026), or tested as two ideas.
it('goes on after the page was closed while it waited, as the same one test', async () => {
  vi.useFakeTimers();
  let all: readonly LabGoing[] = [];
  const going = {
    read: () => ({ is: 'known', value: all, at: 1 }) as const,
    watch: () => () => undefined,
    set: (next: typeof all) => void (all = next),
  };
  let isFetching = true,
    made: object | null = null;
  const idea = (body: object) => ({
    ...body,
    ideaId: TEST.ideaId,
    test: { from: TEST.from, to: TEST.to },
    heldBack: { from: TEST.to, to: TEST.to, state: 'closed', openedAt: null },
  });
  const answers = ({ method, path, body }: Call) => {
    if (path !== '/v1/ideas') return undefined;
    if (method === 'GET') return { ok: true as const, data: { ideas: made ? [made] : [] } };
    return isFetching ? refused('lab.collecting') : ((made = idea(body as object)), { ok: true as const, data: made });
  };
  const first = labOf(answers, going),
    read = await first.lab.read(SAID);
  if (!read.ok) throw new Error(read.words);
  void first.lab.confirm(read.value.id);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(all).toHaveLength(1);
  // Another tab leaves it alone for as long as this one is at it.
  const beside = labOf(answers, going);
  await vi.advanceTimersByTimeAsync(1_500);
  expect(beside.calls).toEqual([]);
  // The page is closed there. The next one finds it.
  const kept = all;
  for (const one of [first, beside]) one.become(null);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(all).toEqual(kept);
  isFetching = false;
  const after = labOf(answers, going);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(after.sent('/v1/ideas')).toHaveLength(1);
  expect(after.sent('/tests')).toHaveLength(1);
  expect(after.sent('/tests')[0]!.body).toMatchObject({ strategyId: TEST.strategyId });
  expect(all).toEqual([]);
  // It was made in the moment before the page went, and its answer never came: that one is tested, and no second one is made.
  all = kept;
  const again = labOf(answers, going);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(again.sent('/v1/ideas')).toEqual([]);
  expect(again.sent('/tests')).toHaveLength(1);
  // An old one is no wish of today.
  all = kept.map((one) => ({ ...one, since: Date.now() - 25 * 3_600_000 }));
  const late = labOf(answers, going);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(late.sent('/tests')).toEqual([]);
  expect(all).toEqual([]);
});

// Catches: a yes that waits for its test, offered as "Not tested yet" after a reload until the lab has answered, or in a second tab for all of that time (#20804).
it('says from the first moment after a reload that a kept yes is on its way', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(TEST.from) + 60_000);
  let all: readonly LabGoing[] = [];
  const told = new Set<() => void>(),
    going = {
      read: () => ({ is: 'known', value: all, at: 1 }) as const,
      watch: (tell: () => void) => (told.add(tell), () => void told.delete(tell)),
      set: (next: typeof all) => ((all = next), told.forEach((tell) => tell())),
    };
  /** What they typed is what an idea that was never tested is offered again with. */
  const typed = { ...draft, strategyId: TEST.strategyId, from: 'words', text: SAID.text, confirmedAt: TEST.from };
  let isFetching = true;
  const answers = ({ method, path }: Call) =>
      path === '/v1/strategies'
        ? { ok: true as const, data: { strategies: [typed] } }
        : isFetching && method === 'POST' && path === '/v1/ideas'
          ? refused('lab.collecting')
          : undefined,
    /** Everything the list ever said, as somebody who looks at it all the time sees it. */
    watched = (lab: ReturnType<typeof labOf>['lab']) => {
      const seen: { goes: unknown; unfinished: unknown }[] = [],
        look = (): void => {
          const [goes, unfinished] = [lab.goes.read(), lab.unfinished.read()];
          seen.push({ goes: 'value' in goes && goes.value, unfinished: 'value' in unfinished ? unfinished.value : null });
        };
      look();
      lab.goes.watch(look);
      lab.unfinished.watch(look);
      return seen;
    };
  // A tab that was open before they said yes in the other one.
  const beside = labOf(answers, going),
    there = watched(beside.lab);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(there.at(-1)).toMatchObject({ goes: false, unfinished: { coin: 'BTC' } });
  const first = labOf(answers, going),
    read = await first.lab.read(SAID);
  if (!read.ok) throw new Error(read.words);
  void first.lab.confirm(read.value.id);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(there.at(-1)).toEqual({ goes: true, unfinished: null });
  expect(beside.sent('/v1/ideas')).toEqual([]);

  // The page that was at it is closed: the other tab takes over at once, and one that is opened now stands in line behind it.
  first.become(null);
  const after = labOf(answers, going),
    here = watched(after.lab);
  expect(here).toEqual([{ goes: true, unfinished: null }]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(beside.sent('/v1/ideas').length).toBeGreaterThan(1);
  expect(after.sent('/v1/ideas')).toEqual([]);
  isFetching = false;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(all).toEqual([]);
  expect(beside.sent('/tests')).toHaveLength(1);
  expect(after.sent('/tests')).toEqual([]);
  // Not for one moment was it offered as not tested, in either of them.
  expect(here.filter((one) => one.unfinished)).toEqual([]);
  expect(there.slice(there.findIndex((one) => one.goes)).filter((one) => one.unfinished)).toEqual([]);
  for (const seen of [here, there]) expect(seen.at(-1)).toEqual({ goes: false, unfinished: null });

  // Turned down after the reload, it was never tested: then the list says so, and a press brings the words back.
  all = [{ strategy: TEST.strategyId, name: 'x', coin: 'BTC', interval: '1h', days: {}, costs: {}, had: [], since: Date.now() } as never];
  const no = labOf((call) => (call.method === 'POST' ? refused('lab.hour_full') : answers(call)), going),
    said = watched(no.lab);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(said[0]).toEqual({ goes: true, unfinished: null });
  expect(said.at(-1)).toMatchObject({ goes: false, unfinished: { coin: 'BTC' } });
});

// Catches: a test that waits for its past prices, gone without a word because the sign-in was renewed in one of those minutes (seen on the beta, 30 Dec 2026).
it('goes on when the sign-in runs out while it waits, and loses no yes by it', async () => {
  vi.useFakeTimers();
  const ranOut: ApiResult<never> = { ok: false, reason: 'unauthorized', message: 'expired', status: 401 };
  let all: readonly LabGoing[] = [];
  const going = {
    read: () => ({ is: 'known', value: all, at: 1 }) as const,
    watch: () => () => undefined,
    set: (next: typeof all) => void (all = next),
  };
  // Of the questions for the idea the first and the third meet a sign-in that just ran out, and so does the first one for its test.
  const { lab, sent } = labOf(({ method, path }, nth) => {
    if (method !== 'POST') return undefined;
    if (path === '/v1/ideas') return nth === 1 || nth === 3 ? ranOut : nth < 5 ? refused('lab.collecting') : undefined;
    return path.endsWith('/tests') && nth === 1 ? ranOut : undefined;
  }, going);
  const read = await lab.read(SAID);
  if (!read.ok) throw new Error(read.words);
  const asked = lab.confirm(read.value.id);
  await vi.advanceTimersByTimeAsync(6_500);
  expect(all).toHaveLength(1);
  expect(lab.goes.read()).toMatchObject({ value: true });
  await vi.advanceTimersByTimeAsync(20_000);
  expect((await asked).ok).toBe(true);
  expect(sent('/v1/ideas')).toHaveLength(5);
  expect(all).toEqual([]);

  // It stays run out: they are asked to sign in, and the yes is still there for the page after that.
  const shut = labOf(({ method, path }) => (method === 'POST' && path === '/v1/ideas' ? ranOut : undefined), going),
    again = await shut.lab.read(SAID);
  if (!again.ok) throw new Error(again.words);
  const no = shut.lab.confirm(again.value.id);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await no).toMatchObject({ ok: false, door: true });
  expect(shut.sent('/v1/ideas')).toHaveLength(2);
  expect(all).toHaveLength(1);
});

// Catches: the wait for a coin's past ends with "isn't answering" because the lab was away for one of its questions (#20448).
it('waits on when one question in between is turned away at the door', async () => {
  vi.useFakeTimers();
  const { lab, sent } = labOf(({ path }, nth) =>
    path !== '/v1/drafts' || nth > 2
      ? undefined
      : nth === 1
        ? refused('lab.collecting')
        : { ok: false, reason: 'uncertain', message: 'away', sent: false },
  );
  const read = lab.read(SAID);
  await vi.advanceTimersByTimeAsync(5_000);
  expect((await read).ok).toBe(true);
  expect(sent('/v1/drafts')).toHaveLength(3);
});

// Catches: whoever used up the hour is told to wait for a test that isn't running, and waiting for it never helps.
it('says that the hour is used up, and when it goes on', async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 14, 20, 30) });
  const full = { ...refused('lab.hour_full'), status: 429 };
  const no = async (answer: ApiResult<never>) =>
    labOf(({ method, path }) => (method === 'POST' && path.endsWith('/markets') ? answer : undefined)).lab.also(TEST.testId, 'ETH');
  // 14:32:10, rounded up: at 14:32 it would still be refused.
  expect(await no({ ...full, waitSeconds: 700 } as ApiResult<never>)).toEqual({
    ok: false,
    words: 'Hourly limit reached. Nothing was tested. You can continue at 14:33.',
  });
  expect(await no(full)).toEqual({ ok: false, words: 'Hourly limit reached. Nothing was tested. Try again later.' });
  expect(await no(refused('lab.busy'))).toMatchObject({ words: expect.stringContaining('already running') });
});

// Catches: "There is no answer" standing for good over a test that broke on our side, although the lab tested it again under the same number.
it('shows the answer of a test that broke here and was tested again', async () => {
  let broke = true;
  const { lab, sent } = labOf(({ method, path }) => {
    if (method === 'POST' && path.endsWith('/tests')) {
      broke = false;
      return { ok: true, data: { ...TEST, state: 'running', report: null } };
    }
    if (path.startsWith('/v1/tests/') && broke)
      return { ok: true, data: { ...TEST, state: 'failed', report: null, failure: { code: 'lab.failed', detail: 'its own words' } } };
    const heldBack = { from: TEST.to, to: TEST.to, state: 'closed', openedAt: null },
      idea = { ideaId: TEST.ideaId, coin: 'BTC', interval: '1h', name: 'x', test: TEST, heldBack, tries: {} };
    return method === 'GET' && path === '/v1/ideas' ? { ok: true, data: { ideas: [idea] } } : undefined;
  });
  const test = lab.test(TEST.testId),
    done = test.watch(() => void test.read());
  test.read();
  await vi.waitFor(() => expect(test.read()).toMatchObject({ value: { state: { is: 'failed', ours: true } } }));
  expect((await lab.again(TEST.testId, {})).ok).toBe(true);
  // Read in anew, it would lose the words they typed for it.
  expect(sent('/v1/drafts')).toEqual([]);
  await vi.waitFor(() => expect(test.read()).toMatchObject({ value: { state: { is: 'done' } } }));
  done();
});

// Catches: a changed number that changes only the way in and not the way out, a test of something else than the numbers somebody typed, and the final
// check of a changed idea without its own costs.
it('changes a number everywhere it stands, and tests exactly that', async () => {
  const quick = numbersOf(STRATEGY).find((one) => one.name === 'Quick average')!,
    next = changed(STRATEGY, { [quick.key]: '13', stop: '2' })!;
  expect(quick.value).toBe('8');
  expect(JSON.stringify(next.signal)).not.toContain('"num":"8"');
  expect(JSON.stringify(next.signal).match(/"num":"13"/g)).toHaveLength(2);
  expect(apart(next, STRATEGY)?.map(({ name, value }) => [name, value])).toEqual([
    ['Quick average', '13'],
    ['Stop', '2'],
  ]);
  const other = (strategy: Strategy) =>
    labOf(({ method, path }) =>
      path === '/v1/drafts'
        ? { ok: true, data: { ...draft, hash: hashSchema.parse('ab'.repeat(32)), strategy } }
        : method === 'GET' && path === '/v1/ideas'
          ? {
              ok: true,
              data: {
                ideas: [
                  {
                    ideaId: TEST.ideaId,
                    coin: 'BTC',
                    interval: '1h',
                    name: 'x',
                    test: TEST,
                    heldBack: { from: TEST.to, to: TEST.to, state: 'closed', openedAt: null },
                  },
                ],
              },
            }
          : undefined,
    );
  const same = other(next);
  expect((await same.lab.again(TEST.testId, { [quick.key]: '13', stop: '2' })).ok).toBe(true);
  expect(same.sent('/tests')).toHaveLength(1);
  const wrong = other(STRATEGY);
  expect((await wrong.lab.again(TEST.testId, { [quick.key]: '13', stop: '2' })).ok).toBe(false);
  expect(wrong.sent('/tests')).toEqual([]);
});

// Catches: a test on $1,000 although the person named another amount (#20838): at once, after a reload, and when it is asked for again.
it('tests with the money somebody named, every time', async () => {
  let all: readonly LabGoing[] = [];
  const going = {
      read: () => ({ is: 'known', value: all, at: 1 }) as const,
      watch: () => () => undefined,
      set: (next: typeof all) => void (all = next.length ? next : all),
    },
    named = { ...draft, startMoney: '10000.5' },
    heldBack = { from: TEST.to, to: TEST.to, state: 'closed', openedAt: null },
    idea = { ideaId: TEST.ideaId, coin: 'BTC', interval: '1h', name: 'x', test: TEST, heldBack, tries: {} },
    moneyOf = (one: ReturnType<typeof labOf>, end: string) => one.sent(end).map(({ body }) => (body as { money: string }).money);
  const first = labOf(({ path }) => (path === '/v1/drafts' ? { ok: true, data: named } : undefined), going),
    read = await first.lab.read(SAID);
  if (!read.ok) throw new Error(read.words);
  expect(read.value).toMatchObject({ money: '10000.5', isMoneyNamed: true });
  expect((await first.lab.confirm(read.value.id)).ok).toBe(true);
  expect(moneyOf(first, '/tests')).toEqual(['10000.5']);
  // The page was closed on the way: what was written down goes on with the same amount.
  const after = labOf(undefined, going);
  await vi.waitFor(() => expect(moneyOf(after, '/tests')).toEqual(['10000.5']));

  for (const test of [
    { ...TEST, money: { ...TEST.money!, start: '10000.5' } },
    { ...TEST, state: 'failed', money: null, startMoney: '10000.5', failure: { code: 'lab.failed', detail: '' } },
  ]) {
    const one = labOf(({ method, path }) =>
      path.startsWith('/v1/tests/') || path.endsWith('/tests')
        ? { ok: true, data: test }
        : method === 'GET' && path === '/v1/ideas'
          ? { ok: true, data: { ideas: [idea] } }
          : undefined,
    );
    expect((await one.lab.again(TEST.testId, {})).ok).toBe(true);
    expect((await one.lab.final(TEST.testId)).ok).toBe(true);
    expect([...moneyOf(one, '/tests'), ...moneyOf(one, '/final')]).toEqual(['10000.5', '10000.5']);
  }

  const usual = await labOf().lab.read(SAID);
  expect(usual).toMatchObject({ value: { money: '1000', isMoneyNamed: false, cannot: null } });
  // The lab borrows nothing: with such a size no trade ever happens, and the try is gone.
  const large = labOf(({ path }) =>
    path === '/v1/drafts' ? { ok: true, data: { ...draft, strategy: { ...STRATEGY, size: { usd: '10000' } } } } : undefined,
  );
  expect(await large.lab.read(SAID)).toMatchObject({ value: { cannot: expect.stringContaining('“start with $10,000”') } });
  expect(await large.lab.read({ ...SAID, by: 'pine' })).toMatchObject({ value: { cannot: expect.stringContaining('initial_capital') } });
});

// Catches: 89 days instead of 90 just after midnight UTC, which are neither found again nor taken for the test that was asked for (#23045).
it('asks for all 90 days just after midnight UTC, up to the last day that the lab takes as it is', async () => {
  vi.useFakeTimers();
  const { lab } = labOf(({ path }) => (path === '/v1/ideas' ? { ok: true, data: { ideas: [] } } : undefined));
  for (const [now, until] of [
    ['2027-01-02T00:10:00Z', '2027-01-01T00:00:00Z'],
    ['2027-01-02T00:15:00Z', '2027-01-02T00:00:00Z'],
  ] as const) {
    vi.setSystemTime(new Date(now));
    expect(await lab.read({ ...SAID, current: true })).toMatchObject({ value: { until: Date.parse(until) } });
  }
});

it('uses the latest complete UTC days for a current request and asks before giving up a protected period', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T09:00:00Z'));
  const idea = {
    ideaId: TEST.ideaId,
    coin: STRATEGY.coin,
    interval: STRATEGY.interval,
    name: STRATEGY.name,
    test: { from: '2026-09-29T00:00:00Z' },
    heldBack: { to: '2026-12-28T00:00:00Z', state: 'closed' },
  };
  const { lab, sent } = labOf(({ method, path }) =>
    path === '/v1/ideas' ? (method === 'GET' ? { ok: true, data: { ideas: [idea] } } : refused('lab.held_back_protected')) : undefined,
  );
  expect(await lab.read(SAID)).toMatchObject({ value: { until: Date.parse(idea.heldBack.to) } });
  const read = await lab.read({ ...SAID, current: true });
  if (!read.ok) throw new Error(read.words);
  const until = Date.parse('2026-12-31T00:00:00Z');
  expect(read.value.until).toBe(until);
  const asked = await lab.confirm(read.value.id, { days: { from: until - 90 * 86400000, until } });
  expect(asked.ok).toBe(false);
  expect(sent('/v1/ideas')[0]?.body).toMatchObject({ from: '2026-10-02', to: '2026-12-31' });
  expect(sent('/tests')).toEqual([]);
});

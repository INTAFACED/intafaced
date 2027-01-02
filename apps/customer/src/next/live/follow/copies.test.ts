/** A trader followed with practice money: that one press makes one copy, of just what was shown, and that nothing which may trade is kept quiet. */
import { expect, it, vi } from 'vitest';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import type { SignResult } from '../../../features/protocol/plain';
import type { ApiResult } from '../../../shared/api';
import type { Known } from '../../plug';
import type { CopyAsk } from '../../plug/follow-copy';
import type { RunView } from '../alone/run';
import { alsoRunOf } from '../money/ideas';
import { ideaOf } from '../alone/shape';
import type { Reading } from '../services';
import type { Store } from '../store';
import { copyOf, createCopies, type CopiesDeps, type CopyBegun } from './copies';
import { lookOf } from './shape';

const partial = <T>(one: Partial<T>): T => one as T;
const ID = '7b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d',
  LOOK = '3c9d5b1e-6f2a-4d7c-9e8b-0a1b2c3d4e5f',
  USER = '11111111-1111-4111-8111-111111111111',
  OTHER = '22222222-2222-4222-8222-222222222222',
  OWNER = `0x${'1'.repeat(40)}`,
  ACCOUNT = `0x${'2'.repeat(40)}`,
  WHOM = `0x${'ab'.repeat(20)}`;
const TERMS = { ...EXAMPLES.holder.terms, stop: '0.1' };
const look = { ...lookOf({ ...EXAMPLES.holder, terms: TERMS }), id: LOOK, address: WHOM },
  answer = EXAMPLES.holder.answer!,
  ASK: CopyAsk = { id: ID, look, yes: { verdict: answer.verdict, few: false } },
  FOLLOW = {
    id: ID,
    lookId: LOOK,
    address: WHOM,
    terms: TERMS,
    verdict: answer.verdict,
    madeAt: '2026-12-31T00:00:00.000Z',
    asOf: '2026-12-31T00:10:00.000Z',
    over: null,
    trades: Array.from({ length: 7 }, (_, n) => ({
      id: `follow:${ID}:${7 - n}`,
      market: 'ETH',
      side: 'buy',
      price: '3000',
      size: String(7 - n),
      tradedAt: '2026-12-31T00:09:00.000Z',
      heardAt: '2026-12-31T00:09:01.000Z',
      hold: n ? '0.5' : null,
      why: n ? 'limited' : null,
    })),
  };
const RUN = {
  runId: ID,
  followId: ID,
  source: 'trader',
  traderAddress: WHOM,
  name: 'Follows 0xabab…abab',
  state: 'running',
  account: ACCOUNT,
  trades: true,
  isClosing: false,
  isOnItsWay: false,
  open: [{ symbol: 'ETH-PERP', side: 'long', size: '0.5', stop: { at: '2700', loss: '150' } }],
  ended: null,
  symbol: null,
  intervalMs: null,
  orderValue: null,
  made: { today: '-1', total: '-12.41', worth: '987.59', asOf: '2026-12-31T00:10:00.000Z' },
  startedAt: '2026-12-31T00:01:00.000Z',
  stoppedAt: null,
};
const cell = <T>(first: T) => {
  let now = first;
  const told = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell: () => void) => (told.add(tell), () => void told.delete(tell)),
    set(next: T): void {
      now = next;
      for (const tell of told) tell();
    },
  };
};
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const lost: ApiResult<never> = { ok: false, reason: 'uncertain', message: 'lost' };
const refused = (code: string, status = 409): ApiResult<never> => ({ ok: false, reason: 'error', message: code, code, status });
const step = (name: string, kind: string, more: object = {}) => ({
  step: name,
  actionKey: `key:${name}`,
  digest: `0x${'a'.repeat(64)}`,
  typedData: {
    domain: { name: 'INTAFACED Practice', version: '1', chainId: 1337 },
    types: {
      Action: ['venue', 'owner', 'subAccount', 'signer', 'signerRole', 'kind', 'payload', 'nonce'].map((one) => ({
        name: one,
        type: 'string',
      })),
    },
    primaryType: 'Action',
    message: {
      venue: 'practice',
      owner: OWNER,
      subAccount: '',
      signer: OWNER,
      signerRole: 'owner',
      kind,
      payload: JSON.stringify({ kind, ...more }),
      nonce: '1',
    },
  },
});
const move = (amount: string) =>
  step('move_money', 'sub_account_transfer', { subAccount: ACCOUNT, direction: 'into_sub_account', asset: 'USDC', amount, moveKey: 'k' });
const STEPS = [step('open_account', 'create_sub_account', { name: 'run', subAccountKey: 'k' }), move(TERMS.money)];

function world({ steps = STEPS, asks = [] as readonly CopyBegun[] } = {}) {
  const calls: { path: string; body: unknown }[] = [],
    signs: unknown[] = [],
    moved: string[] = [],
    reads = new Map<string, () => Promise<void>>(),
    say = {
      runs: [] as unknown[],
      runsAre: null as ApiResult<never> | null,
      /** What a path answers instead, by how often it was asked. */
      other: (_path: string, _nth: number): ApiResult<unknown> | undefined => undefined,
      wallet: (): SignResult => ({ status: 'signed', signature: '0xabcd' }),
      stop: { ok: true } as Awaited<ReturnType<CopiesDeps['alone']['stop']>>,
    },
    userId = cell<string | null>(USER),
    address = cell<string | null>(OWNER),
    begun = cell<Known<readonly CopyBegun[]>>(known(asks));
  let at = 0;
  const answer = (path: string, body: unknown): ApiResult<unknown> => {
    calls.push({ path, body });
    const other = say.other(path, calls.filter((one) => one.path === path).length);
    if (other) return other;
    if (path === 'strategyRuns.now') return { ok: true, data: { canFollow: true } };
    if (path === 'strategyRuns.list') return say.runsAre ?? { ok: true, data: { runs: say.runs } };
    if (path === 'strategyRuns.start') {
      const { signed } = body as { signed: { actionKey: string } | null };
      if (signed && signed.actionKey === steps[at]?.actionKey) at += 1;
      return {
        ok: true,
        data: {
          run: at === 0 ? null : { ...RUN, state: steps[at] ? 'waiting' : 'running' },
          sign: steps[at] ?? null,
          follow: null,
        },
      };
    }
    return { ok: true, data: FOLLOW };
  };
  const copies = createCopies({
    api: () =>
      partial<ReturnType<CopiesDeps['api']>>({
        call: (async (record: { path: string }, input: unknown) => answer(record.path, input)) as never,
        scopedRest: (async (_: string, path: string, _out: unknown, how: { body?: unknown }) => answer(path, how.body)) as never,
      }),
    userId,
    address,
    venue: () => ({ id: 'practice', chainId: 1337, fee: null }),
    sign: async (request) => (signs.push(request), say.wallet()),
    read: <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>): Store<Reading<T>> => {
      const it = cell<Reading<unknown>>({ data: null, failure: null, at: 0 });
      const go = async (): Promise<void> => {
        const got = await load(new AbortController().signal);
        it.set({ data: got.ok ? got.data : it.read().data, failure: got.ok ? null : got, at: 1 });
      };
      reads.set(key, go);
      void go();
      return it as Store<Reading<unknown>> as Store<Reading<T>>;
    },
    again: (...keys) => keys.forEach((key) => void reads.get(key)?.()),
    runs: (user) => {
      const it = cell<Reading<never>>({ data: null, failure: null, at: 0 });
      const go = async (): Promise<void> => {
        const got = answer('strategyRuns.list', null) as ApiResult<never>;
        it.set({ data: got.ok ? got.data : it.read().data, failure: got.ok ? null : got, at: 1 });
      };
      if (!listed.has(user)) {
        listed.set(user, it);
        reads.set(`alone:${user}:runs`, go);
        void go();
      }
      return listed.get(user)!;
    },
    alone: { stop: async () => say.stop, bringBack: async () => ({ ok: true, amount: '987.59' }), renew: async () => ({ ok: true }) },
    asks: { ...begun, set: (next) => begun.set(known(next)), look: () => undefined },
    moves: (_, amount) => ({ leaves: () => moved.push(`leaves ${amount}`), ends: (arrived) => moved.push(arrived ? 'arrived' : 'not') }),
    wait: async () => undefined,
  });
  return { copies, calls, signs, moved, say, userId, begun, sent: (path: string) => calls.filter((one) => one.path === path) };
}
const listed = new Map<string, ReturnType<typeof cell<Reading<never>>>>();
const now = <T>(one: Known<T>): T | null => ('value' in one ? one.value : null);
const seen = async (one: ReturnType<typeof world>) => {
  one.copies.all.watch(() => undefined);
  await vi.waitFor(() => expect(one.copies.all.read().is).not.toBe('loading'));
  return one.copies.all.read();
};
const open = (...of: Parameters<typeof world>) => (listed.clear(), world(...of));

// Catches: a copy that begins by other terms than the person saw, or a yes that stands for more than what they read.
it('starts just what they were shown, under the number of the press', async () => {
  const one = open(),
    steps: string[] = [];
  expect(await one.copies.start(ASK, (step) => steps.push(step))).toEqual({ is: 'trades', id: ID });
  expect(one.sent('/v1/follows')).toEqual([{ path: '/v1/follows', body: { id: ID, lookId: LOOK, yes: ASK.yes } }]);
  for (const { body } of one.sent('strategyRuns.start'))
    expect(body).toMatchObject({
      runId: ID,
      followId: ID,
      source: 'trader',
      name: 'Follows 0xabab…abab',
      yes: { followId: ID, verdict: answer.verdict, terms: TERMS },
    });
  expect([steps, one.signs.length, one.moved]).toEqual([['open_account', 'move_money'], 2, [`leaves ${TERMS.money}`, 'arrived']]);
  expect(one.copies.begun(LOOK)).toBeNull();
});

// Catches: money that moves for terms the service wrote down and nobody was shown.
it.each([
  ['another trader', { address: `0x${'cd'.repeat(20)}` }],
  ['another answer', { lookId: OTHER }],
  ['more money', { terms: { ...TERMS, money: '1000000' } }],
  ['no stop', { terms: { ...TERMS, stop: undefined } }],
  ['a larger loss', { terms: { ...TERMS, mostLoss: '1' } }],
  ['their size', { terms: { ...TERMS, mostPerMarket: '50' } }],
  ['a longer wait', { terms: { ...TERMS, delaySeconds: 600 } }],
])('asks the wallet for nothing when what was written down is %s', async (_, more) => {
  const one = open();
  one.say.other = (path) => (path === '/v1/follows' ? { ok: true, data: { ...FOLLOW, ...more } } : undefined);
  expect(await one.copies.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun: false });
  expect([one.sent('strategyRuns.start').length, one.signs.length]).toEqual([0, 0]);
});
it('signs no larger amount than the one they said yes to', async () => {
  const one = open({ steps: [STEPS[0]!, move('1000.01')] });
  expect(await one.copies.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun: true });
  expect(one.signs).toHaveLength(1);
});

// Catches: twice the money behind one trader, from a second tab or another device whose copy this page hasn't heard of.
it('starts none beside another copy of the same trader', async () => {
  const one = open();
  const say = (now: object | null) =>
    (one.say.other = (path) =>
      path === 'strategyRuns.list' ? (now === null ? lost : { ok: true, data: { runs: [{ ...RUN, runId: OTHER, ...now }] } }) : undefined);
  for (const [now, words] of [
    [{ state: 'running' }, 'You follow them already'],
    [{ state: 'waiting' }, 'waits for your wallet there'],
    [{ state: 'over', trades: true, open: [] }, 'still holds something'],
    [{ state: 'over', trades: false, open: [], isClosing: true }, 'still holds something'],
    [{ state: 'over', trades: false, open: [], isOnItsWay: true }, 'still holds something'],
    // Its person stopped it and kept what it held.
    [{ state: 'over', trades: false }, 'still holds something'],
    // It is over, and what it still holds can't be read right now.
    [{ state: 'over', trades: false, open: null }, 'still holds something'],
    [null, 'Nobody can say right now whether you follow them already'],
  ] as const) {
    say(now);
    expect(await one.copies.start(ASK, () => undefined)).toMatchObject({ is: 'no', words: expect.stringContaining(words), begun: false });
  }
  expect([one.sent('/v1/follows').length, one.sent('strategyRuns.start').length, one.signs.length]).toEqual([0, 0, 0]);
  // Our service refuses it too, for a copy this page doesn't know of.
  // One that is over with nothing left to close, and one of somebody whose address only begins and ends alike, stand in nobody's way.
  say({ state: 'over', trades: false, open: [] });
  const free = open();
  free.say.other = one.say.other;
  expect(await free.copies.start(ASK, () => undefined)).toEqual({ is: 'trades', id: ID });
  say({ state: 'running', traderAddress: `${WHOM.slice(0, 20)}${'0'.repeat(18)}${WHOM.slice(-4)}` });
  expect(await one.copies.start(ASK, () => undefined)).toEqual({ is: 'trades', id: ID });
});

// Catches: another device that was a moment earlier, and the page that then says "begun" or asks for a signature.
it('our service has the last word on whom they follow already', async () => {
  const one = open();
  one.say.other = (path) =>
    path === 'strategyRuns.start'
      ? { ok: true, data: { run: { ...RUN, runId: OTHER }, sign: null, follow: null, alreadyFollowed: true } }
      : undefined;
  expect(await one.copies.start(ASK, () => undefined)).toMatchObject({
    is: 'no',
    words: expect.stringContaining('You follow them already'),
  });
  expect([one.signs.length, one.copies.begun(LOOK)]).toEqual([0, null]);
});

// Catches: a second copy with money of its own because an answer got lost, the wallet said no, or the page was opened again.
it('a lost answer and a turned down signature go on with the same one', async () => {
  const one = open();
  one.say.other = (path, nth) => (nth === 1 && (path === '/v1/follows' || path === 'strategyRuns.start') ? lost : undefined);
  one.say.wallet = () => (one.signs.length === 2 ? { status: 'rejected' } : { status: 'signed', signature: '0xabcd' });
  expect(await one.copies.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun: true });
  expect(one.copies.begun(LOOK)).toBe(ID);
  // It stands already, so it is read, and not written down again: the answer it rests on may be gone by now.
  expect(await one.copies.start(ASK, () => undefined)).toEqual({ is: 'trades', id: ID });
  expect([one.sent('/v1/follows').length, one.sent(`/v1/follows/${ID}`).length]).toEqual([2, 1]);
  expect(new Set(one.sent('strategyRuns.start').map((call) => (call.body as { runId: string }).runId))).toEqual(new Set([ID]));
});
it('two presses at once are one', async () => {
  const one = open();
  const both = await Promise.all([one.copies.start(ASK, () => undefined), one.copies.start(ASK, () => undefined)]);
  expect(both).toEqual([
    { is: 'trades', id: ID },
    { is: 'trades', id: ID },
  ]);
  expect([one.sent('/v1/follows').length, one.signs.length]).toEqual([1, 2]);
});
it('goes on with one that was begun in another browser', async () => {
  const one = open();
  one.say.runs = [{ ...RUN, state: 'waiting', startedAt: null, open: [] }];
  await seen(one);
  expect(one.copies.begun(LOOK)).toBe(ID);
  one.userId.set(null);
  expect(one.copies.begun(LOOK)).toBeNull();
});

// Catches: a yes to one answer that stands for a later one, because the service's own question was passed over.
it('asks again when the service says that their yes was for something else', async () => {
  const one = open();
  one.say.other = (path) =>
    path === 'strategyRuns.start'
      ? { ok: true, data: { run: null, sign: null, follow: { verdict: 'less', says: 'It lost money.', needsYes: true } } }
      : undefined;
  expect(await one.copies.start(ASK, () => undefined)).toEqual({
    is: 'asks',
    verdict: 'less',
    says: 'It lost money.',
    big: false,
    begun: false,
  });
  expect([one.signs.length, one.copies.begun(LOOK)]).toEqual([0, null]);
});
it('a number that is over is never used again', async () => {
  const one = open();
  one.say.other = (path) => (path === 'strategyRuns.start' ? refused('quant.follow_not_theirs') : undefined);
  expect(await one.copies.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun: false });
  expect(one.copies.begun(LOOK)).toBeNull();
});

// Catches: a copy that trades and that the list leaves out because one of the two services doesn't answer.
it('says that nobody can say when a copy can’t be read whole', async () => {
  for (const break_ of [
    (one: ReturnType<typeof world>) => (one.say.runsAre = lost),
    (one: ReturnType<typeof world>) =>
      (one.say.other = (path) => (path.startsWith('/v1/follows') ? refused('follow.follow_not_found', 404) : undefined)),
  ]) {
    const one = open();
    one.say.runs = [RUN];
    break_(one);
    expect(await seen(one)).toMatchObject({ is: 'unknown', why: expect.stringContaining('nobody can say that nothing trades') });
  }
});
it('shows their copies and none of their ideas, and nothing once they are gone', async () => {
  const one = open();
  const did = [{ id: `follow:${ID}:6`, side: null, size: '0', isOnItsWay: false, words: 'too long after their trade' }],
    sees = { upTo: '2026-12-31T00:10:03.000Z', opens: true };
  one.say.runs = [
    { ...RUN, did, sees },
    { ...RUN, runId: OTHER, followId: null, source: 'strategy' },
  ];
  const list = now(await seen(one))!;
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({
    id: ID,
    look: LOOK,
    address: WHOM,
    state: 'running',
    holds: [{ coin: 'ETH', side: 'long', size: '0.5' }],
    made: { total: '-12.41' },
    left: '987.59',
    // What the copy itself knows of them, never what the service that listens to them knows.
    sees: { upTo: Date.parse(sees.upTo), opens: true },
  });
  // The newest three of what the trader did, as they were told.
  expect(list[0]!.theirs.map(({ size }) => size)).toEqual(['7', '6', '5']);
  expect(list[0]!.theirs.slice(0, 2)).toMatchObject([
    { coin: 'ETH', side: 'buy', price: '3000', at: Date.parse('2026-12-31T00:09:00.000Z'), isPassed: true, why: null },
    { isPassed: false, why: 'limited', did: { size: '0', words: 'too long after their trade' } },
  ]);
  // It was to hold 0.5 after it and the exchange has nothing: nobody reads "yours: long 0.5".
  expect(JSON.stringify(list[0]!.theirs)).not.toContain('0.5');
  expect(list[0]!.theirs[0]!.did).toBeNull();
  one.userId.set(null);
  expect(one.copies.all.read()).toMatchObject({ is: 'unknown' });
});
it('where nothing trades automatically nobody follows, and that is no fault', async () => {
  const one = open();
  one.say.runsAre = refused('quant.signal_runs_off');
  one.say.other = (path) => (path === 'strategyRuns.now' ? refused('quant.signal_runs_off') : undefined);
  expect(now(await seen(one))).toEqual([]);
  one.copies.may.watch(() => undefined);
  await vi.waitFor(() => expect(one.copies.may.read()).toMatchObject({ is: 'known', value: false }));
});

// Catches: money nobody can see taken for none, or the same money shown at two copies.
it('says what is left on the account of one that is over', () => {
  const of = (more: object, later: object[] = [], result: { net: string } | null = null) => {
    const run = { ...RUN, state: 'over', trades: false, open: [], ...more } as never;
    return copyOf(run, [...later, run] as never, FOLLOW as never, result);
  };
  expect(of({}).left).toBe('987.59');
  expect(of({ made: null, worth: '3' }).left).toBe('3');
  expect(of({ made: { ...RUN.made, worth: '0' } }).left).toBeNull();
  expect(of({ made: null }).left).toBe('unread');
  // Its account went to a later one, which speaks for what lies there now.
  expect(of({ made: null, madeInAll: '4.2' }, [{ ...RUN, runId: OTHER }])).toMatchObject({ left: null, made: { total: '4.2' } });
  // The service doesn't say any more what it made, so its own trades do. While one still trades they don't: what is open is not in them.
  expect(of({ made: null }, [{ ...RUN, runId: OTHER }], { net: '-3.2' })).toMatchObject({ made: { total: '-3.2' } });
  expect(of({ state: 'running', made: null }, [{ ...RUN, runId: OTHER }], { net: '-3.2' })).toMatchObject({ made: null });
  // Without its permission it copies no way out either, so whoever looks at it has to learn that.
  const until = '2027-03-30T12:00:00.000Z';
  expect(of({ permission: { until, isOver: true, mayRenew: true } }).permission).toEqual({
    until: Date.parse(until),
    over: true,
    renews: true,
  });
  expect(of({ needsThem: true }).needsThem).toBe(true);
  expect(of({ isOnItsWay: true }).closing).toBe(true);
});

it('ends one that was written down and never came to stand', async () => {
  const one = open({ asks: [{ id: ID, look: LOOK }] });
  one.say.stop = { ok: false, words: 'It isn’t there any more.' };
  expect(await one.copies.stop(ID)).toEqual({ ok: true });
  expect(one.copies.begun(LOOK)).toBeNull();
  // Of one that isn't known here nobody says that it ended.
  expect(await one.copies.stop(OTHER)).toMatchObject({ ok: false });
});

// Catches: the two sides shown while one of them is only half read, or a copy's own trades handed on in another shape than they were told.
it('lays the page beside the copy with the reasons', async () => {
  const one = open(),
    copied = {
      money: '1000',
      orders: [],
      funding: [],
      unsent: [{ id: `follow:${ID}:1`, market: 'ETH', at: 'x', why: 'too small' }],
      smaller: [],
    },
    said = { state: 'ready', words: null, from: FOLLOW.madeAt, until: FOLLOW.asOf, money: '1000', page: '1003.18', copy: '987.59' };
  let reads: object = { ...said, state: 'reading', copy: null, reasons: [] };
  one.say.other = (path) =>
    path === 'strategyRuns.result' ? { ok: true, data: { copied } } : path.endsWith('/beside') ? { ok: true, data: reads } : undefined;
  const live = one.copies.beside(ID);
  live.watch(() => undefined);
  await vi.waitFor(() => expect(now(live.read())).toEqual({ is: 'reading' }));
  expect(one.sent(`/v1/follows/${ID}/beside`)[0]!.body).toEqual({ money: '1000', orders: [], funding: [], unsent: [`follow:${ID}:1`] });
  reads = { ...said, reasons: [{ why: 'price', amount: '-15.59', orders: 3, words: 'Other prices' }] };
  await one.copies.bringBack(ID);
  await vi.waitFor(() =>
    expect(now(live.read())).toEqual({
      is: 'ready',
      from: Date.parse(FOLLOW.madeAt),
      until: Date.parse(FOLLOW.asOf),
      byPage: '1003.18',
      byCopy: '987.59',
      reasons: [{ words: 'Other prices', amount: '-15.59' }],
    }),
  );
});

// Catches: a copy that trades and is in no list of what trades by itself, so that no review, no risk and no "what's open" names it.
it('is told beside the ideas as what it is', () => {
  const limits = { maxOpen: '1000', maxLeverage: '1', dailyLoss: '10', totalLoss: '100' } as RunView['limits'];
  const run = { ...partial<RunView>(RUN as Partial<RunView>), limits };
  expect(ideaOf(run, [run], null)).toBeNull();
  expect(alsoRunOf(run, [run], null)).toEqual({
    id: ID,
    name: 'Follows 0xabab…abab',
    coin: null,
    what: 'copy',
    state: 'running',
    closing: false,
    leaving: false,
    holds: [{ side: 'long', size: '0.5', coin: 'ETH', stop: { at: '2700', loss: '150' } }],
    limits: { open: '1000', times: '1', day: '10', total: '100' },
    made: { today: '-1', at: Date.parse('2026-12-31T00:10:00.000Z') },
    inAll: '-12.41',
    began: Date.parse('2026-12-31T00:01:00.000Z'),
    ended: null,
    byItself: false,
    why: null,
    permission: null,
    needsThem: false,
    unread: false,
    worth: '987.59',
  });
  expect(alsoRunOf({ ...run, source: 'strategy', symbol: 'BTC-PERP' } as RunView, [], null)).toMatchObject({ coin: 'BTC' });
  expect(alsoRunOf({ ...run, source: 'strategy', symbol: 'BTC-PERP' } as RunView, [], null)).not.toHaveProperty('what');
});

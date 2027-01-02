/** An idea that trades by itself: what a wallet signs for it, that one press makes one of it, and that "off" is said only when both services say so. */
import { expect, it, vi } from 'vitest';
import type { SignRequest, SignResult } from '../../../features/protocol/plain';
import type { ApiResult } from '../../../shared/api';
import type { Known } from '../../plug';
import type { AloneAsk, AloneNow } from '../../plug/alone';
import type { Reading } from '../services';
import type { Answer, Store } from '../store';
import { createAlone, type AloneDeps } from '.';

const partial = <T>(one: Partial<T>): T => one as T;
const USER = '11111111-1111-4111-8111-111111111111',
  RUN = '7b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d',
  OWNER = `0x${'1'.repeat(40)}`,
  ACCOUNT = `0x${'2'.repeat(40)}`,
  AGENT = `0x${'3'.repeat(40)}`,
  FEE = `0x${'4'.repeat(40)}`;
const ASK: AloneAsk = {
  id: RUN,
  test: 'test-1',
  name: 'Buy the dip',
  coin: 'BTC',
  candleMs: 3_600_000,
  stop: '4',
  money: '500',
  each: '250',
  named: ['candle', 'size'],
  accepts: null,
  bigger: false,
  limits: { open: '250', times: '0.7', day: '25', total: '100' },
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
const TYPES = {
  Action: ['venue', 'owner', 'subAccount', 'signer', 'signerRole', 'kind', 'payload', 'nonce'].map((name) => ({ name, type: 'string' })),
};
const toSign = (step: string, on: string, intent: { kind: string } & Record<string, unknown>, name = 'INTAFACED Practice') => ({
  step,
  actionKey: `key:${step}`,
  digest: `0x${'a'.repeat(64)}`,
  typedData: {
    domain: { name, version: '1', chainId: 1337 },
    types: TYPES,
    primaryType: 'Action',
    message: {
      venue: 'practice',
      owner: OWNER,
      subAccount: on,
      signer: OWNER,
      signerRole: 'owner',
      kind: intent.kind,
      payload: JSON.stringify(intent),
      nonce: '1',
    },
  },
});
const MOVE = {
  kind: 'sub_account_transfer',
  subAccount: ACCOUNT,
  direction: 'into_sub_account',
  asset: 'USDC',
  amount: '500',
  moveKey: 'k',
};
const LATER = '2099-01-01T00:00:00.000Z';
const inDays = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString();
const STEPS = [
  toSign('open_account', '', { kind: 'create_sub_account', name: 'run 7b1e4c2a', subAccountKey: 'k' }),
  toSign('app_fee', ACCOUNT, { kind: 'approve_builder_fee', builder: FEE, maxFeeBps: '2.5' }),
  toSign('move_money', '', MOVE),
  toSign('let_it_trade', ACCOUNT, {
    kind: 'approve_agent',
    agentAddress: AGENT,
    agentName: 'strategy',
    validUntil: inDays(90),
  }),
];
const OFF = { canStart: true, largestOrder: '5000', isOff: true, tradesNothing: true, runs: [], others: [], unread: [], stillActs: [] };
type Wallet = { wallet: string; known: boolean; runs: { id: string; kind: string }[]; stays: []; elsewhere: string[]; settled: boolean };
const walletWith = (runs: number): { isOff: boolean; wallets: Wallet[] } => ({
  isOff: runs === 0,
  wallets: [
    {
      wallet: OWNER,
      known: true,
      runs: Array.from({ length: runs }, (_, i) => ({ id: `0x${String(i).repeat(64)}`, kind: 'repeat' })),
      stays: [],
      elsewhere: [],
      settled: false,
    },
  ],
});
const lost: ApiResult<never> = { ok: false, reason: 'uncertain', message: 'lost' };

/** `browser`: what all its tabs share. */
function tradesOf(steps: readonly ReturnType<typeof toSign>[] = STEPS, browser: { asks: readonly AloneAsk[] } = { asks: [] }) {
  const calls: { path: string; input: Record<string, unknown> }[] = [],
    signs: string[] = [],
    reads = new Map<string, { cell: ReturnType<typeof cell<Reading<unknown>>>; load: () => Promise<void> }>(),
    world = {
      at: 0,
      ours: OFF as unknown,
      wallets: walletWith(0) as unknown,
      answers: null as null | ((path: string, nth: number) => ApiResult<unknown> | undefined),
    },
    /** What the wallet answers to its nth question, and whether the exchange can be asked. */
    say = { sign: (_nth: number): SignResult | null => null, venue: true },
    userId = cell<string | null>(USER),
    address = cell<string | null>(OWNER),
    rooms = cell<boolean | null>(true),
    acts = cell<Known<boolean>>(known(false)),
    asks = cell<Known<readonly AloneAsk[]>>(known([])),
    /** What the exchange lists for the open wallet. */
    accounts = cell<Answer<readonly string[]>>({ value: [ACCOUNT], at: 1 });
  const view = (runId: unknown, state: string) => ({ runId, state, account: ACCOUNT, ended: null });
  const call = async (record: { path: string }, input: Record<string, unknown>): Promise<ApiResult<unknown>> => {
    calls.push({ path: record.path, input });
    if (record.path === 'strategyRuns.start') {
      const signed = input['signed'] as { actionKey: string } | null;
      if (signed && steps[world.at]?.actionKey === signed.actionKey) world.at += 1;
    }
    const other = world.answers?.(record.path, calls.filter((one) => one.path === record.path).length);
    if (other) return other;
    if (record.path === 'strategyRuns.start') {
      const sign = steps[world.at] ?? null;
      return { ok: true, data: { run: world.at === 0 ? null : view(input['runId'], sign ? 'waiting' : 'running'), sign } };
    }
    if (record.path === 'assistant.decide') return { ok: true, data: { ok: true, job: null } };
    return { ok: true, data: world.ours };
  };
  const alone = createAlone({
    api: () =>
      partial<ReturnType<AloneDeps['api']>>({ call: call as never, scopedRest: async () => ({ ok: true, data: world.wallets as never }) }),
    userId,
    address,
    accounts: (get) => get(accounts),
    venue: () => (say.venue ? { id: 'practice', chainId: 1337, fee: { to: FEE, mostBps: '2.5' } } : null),
    sign: async (request: SignRequest): Promise<SignResult> => {
      signs.push(JSON.stringify(request));
      return say.sign(signs.length) ?? { status: 'signed', signature: '0xabcd' };
    },
    read: <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>): Store<Reading<T>> => {
      // As in the app: whoever asks under a name first brings the reader, and all others share its answer.
      const first = reads.get(key);
      if (first) return first.cell as Store<Reading<unknown>> as Store<Reading<T>>;
      const it = cell<Reading<unknown>>({ data: null, failure: null, at: 0 });
      const go = async (): Promise<void> => {
        const answer = await load(new AbortController().signal),
          was = it.read();
        it.set({ data: answer.ok ? answer.data : was.data, failure: answer.ok ? null : answer, at: 1 });
      };
      reads.set(key, { cell: it, load: go });
      void go();
      return it as Store<Reading<unknown>> as Store<Reading<T>>;
    },
    again: (...keys) => {
      for (const key of keys) void reads.get(key)?.load();
    },
    wallets: rooms,
    walletActs: { ...acts, set: (next: boolean) => acts.set(known(next)) },
    asks: {
      ...asks,
      set: (next: readonly AloneAsk[]) => asks.set(known((browser.asks = next))),
      look: () => asks.set(known(browser.asks)),
    },
    endWallet: async () => {
      world.wallets = walletWith(0);
      return { ok: true };
    },
    wait: async () => undefined,
  });
  /** Another part of the app that asked for the same list before the page of ideas did. */
  const askedBefore = (what: string): void => {
    const it = cell<Reading<unknown>>({ data: null, failure: null, at: 0 });
    const load = async (): Promise<void> => it.set({ data: structuredClone(world.ours), failure: null, at: 1 });
    reads.set(`alone:${USER}:${what}`, { cell: it, load });
    void load();
  };
  return { alone, calls, signs, world, rooms, say, userId, address, accounts, askedBefore };
}
/** What our service was asked to start. Before that it is asked what stands already. */
const startsOf = (one: ReturnType<typeof tradesOf>): readonly Record<string, unknown>[] =>
  one.calls.filter(({ path }) => path === 'strategyRuns.start').map(({ input }) => input);
/** One that is over, with money still on its account. */
const ENDED = {
  runId: RUN,
  name: 'Buy the dip',
  symbol: 'BTC-PERP',
  intervalMs: 3_600_000,
  state: 'over',
  account: ACCOUNT,
  trades: false,
  isClosing: false,
  isCertain: true,
  open: [],
  orderValue: '250',
  stopPercent: '4',
  testId: 'test-1',
  limits: { maxOpen: '250', maxLeverage: '0.7', dailyLoss: '25', totalLoss: '100' },
  made: { today: '0', total: '-87.5', worth: '412.5', asOf: '2026-12-30T10:00:00.000Z' },
  startedAt: '2026-12-29T10:00:00.000Z',
  stoppedAt: '2026-12-30T09:00:00.000Z',
  ended: null,
  signals: [],
  log: [],
};
const HOME = toSign('move_money', '', { ...MOVE, direction: 'out_of_sub_account', amount: '412.5' });
async function withRun(one: ReturnType<typeof tradesOf>): Promise<void> {
  one.world.ours = { runs: [ENDED] };
  one.alone.runs.watch(() => undefined);
  await vi.waitFor(() => expect(one.alone.runs.read()).toMatchObject({ value: [{ id: RUN }] }));
}
const now = (one: ReturnType<typeof tradesOf>): AloneNow | null => {
  const k = one.alone.now.read();
  return 'value' in k ? k.value : null;
};

// Catches: "Everything is off" while the person's own wallet still buys every week, because only one of the two services was asked.
it('says that everything is off only when the wallet has ended its own buys too', async () => {
  const one = tradesOf();
  one.world.wallets = walletWith(1);
  const stop = one.alone.now.watch(() => undefined);
  await vi.waitFor(() => expect(now(one)?.wallets).toEqual([{ wallet: OWNER, here: true, count: 1, elsewhere: 0 }]));
  expect(await one.alone.stopAll(true)).toEqual({ ok: true });
  expect(one.calls).toContainEqual({ path: 'assistant.decide', input: { action: 'stop' } });
  await vi.waitFor(() => expect(one.calls.at(-1)!.path).toBe('strategyRuns.now'));
  expect(now(one)?.off).toBe(false);
  // Its service falls silent: the front door names it no more, and the wallet goes on buying.
  one.rooms.set(false);
  expect(now(one)).toMatchObject({ off: false, unread: ['Orders in your own wallet'] });
  one.rooms.set(true);
  expect(await one.alone.endWallet(false)).toEqual({ ok: true });
  await vi.waitFor(() => expect(now(one)?.off).toBe(true));
  stop();
});

// Catches: "Everything is off" while a payment goes out every week, a strategy still closes what it holds, or our service couldn't ask the wallets.
it('names a payment that repeats and what is still being closed, and says off to neither', async () => {
  const pays = { kind: 'payment', id: 'p', to: 'ada', amount: '25', every: 'week', isStopping: false },
    closing = { runId: RUN, name: 'Buy the dip', trades: false, isOnItsWay: false, isClosing: true, open: [], isCertain: true },
    bought = { kind: 'wallet_orders', wallet: OWNER, orders: ['0x1'], ofOtherApps: [] };
  for (const [ours, says] of [
    [
      { ...OFF, isOff: false, stillActs: [pays] },
      { off: false, tradesNothing: true, pays: [{ to: 'ada', amount: '25' }] },
    ],
    [
      {
        ...OFF,
        isOff: false,
        stillActs: [{ kind: 'signed', id: 's', title: 'A course', to: 'sam', amount: '49', from: '2027-01-31T12:00:00.000Z', more: 2 }],
      },
      { off: false, tradesNothing: true, pays: [{ to: 'sam', every: null, later: { what: 'A course', more: 2 } }] },
    ],
    [
      { ...OFF, isOff: false, unread: ['signed'] },
      { off: false, tradesNothing: true, unread: ['Payments signed for later'] },
    ],
    [
      { ...OFF, isOff: false, unread: ['payment'] },
      { off: false, tradesNothing: true, unread: ['Payments that repeat'] },
    ],
    [
      { ...OFF, runs: [closing] },
      { off: false, tradesNothing: false, acts: [{ state: 'closing' }] },
    ],
    // Stopped without a valid permission, with a trade that nobody can close for them.
    [
      {
        ...OFF,
        runs: [{ ...closing, isClosing: false, needsThem: true, open: [{ symbol: 'BTC-PERP', side: 'long', size: '0.016', stop: null }] }],
      },
      { off: false, tradesNothing: true, acts: [{ state: 'needs' }] },
    ],
    // Taken back before it traded, and nobody could read what still lies there.
    ...(
      [
        { money: null, permission: true },
        { money: '0', permission: null },
      ] as const
    ).map(
      (left) =>
        [
          {
            ...OFF,
            isOff: false,
            tradesNothing: false,
            runs: [{ ...closing, isClosing: false, isCertain: false, left: { arrives: null, ...left } }],
            unread: ['start_left'],
          },
          { off: false, tradesNothing: false, acts: [{ state: 'unread' }], unread: ['What is left of a start you took back'] },
        ] as const,
    ),
    [
      { ...OFF, isOff: false, others: [{ kind: 'order_in_parts', id: 'b', trades: false, isOnItsWay: true }] },
      { off: false, tradesNothing: false, acts: [{ kind: 'order_in_parts', state: 'leaving' }] },
    ],
    [
      { ...OFF, isOff: false, tradesNothing: false, unread: ['wallet_orders'] },
      { off: false, tradesNothing: false, unread: ['Orders in your own wallet'] },
    ],
  ] as const) {
    const one = tradesOf();
    one.world.ours = ours;
    const stop = one.alone.now.watch(() => undefined);
    await vi.waitFor(() => expect(now(one)).toMatchObject(says));
    stop();
  }
  // The app itself can't ask about the wallets, and our service could.
  const heard = tradesOf();
  heard.rooms.set(false);
  heard.world.ours = { ...OFF, isOff: false, tradesNothing: false, stillActs: [bought] };
  const stop = heard.alone.now.watch(() => undefined);
  await vi.waitFor(() => expect(now(heard)).toMatchObject({ off: false, wallets: [{ wallet: OWNER, count: 1 }] }));
  stop();
});

// Catches: a second account and a second strategy, because the answer to one of the signatures got lost and the next press began anew.
it('makes one of it, however often an answer gets lost', async () => {
  const one = tradesOf(),
    steps: string[] = [];
  one.world.answers = (path, nth) => (path === 'strategyRuns.start' && nth % 2 === 0 ? lost : undefined);
  expect(await one.alone.start(ASK, (step) => steps.push(step))).toEqual({ is: 'trades', id: RUN });
  expect(steps).toEqual(['open_account', 'app_fee', 'move_money', 'let_it_trade']);
  expect(one.signs).toHaveLength(4);
  expect(new Set(startsOf(one).map((input) => input['runId']))).toEqual(new Set([RUN]));
  expect(one.alone.begun('test-1')).toBeNull();

  const silent = tradesOf();
  silent.world.answers = (path) => (path === 'strategyRuns.start' ? lost : undefined);
  expect(await silent.alone.start(ASK, () => undefined)).toMatchObject({ is: 'unanswered' });
  // What they said is kept, so the same press goes on with the same one.
  expect(silent.alone.begun('test-1')).toEqual(ASK);
});

// Catches: the same idea begun a second time in another tab, because that one went on showing it as not begun.
it('refuses a Lab resume without the job terms before the first wallet signature, keeping the original for Your AI', async () => {
  const original = { ...ASK, assistant: { until: LATER, ordersPerMinute: 2 }, limits: { ...ASK.limits, open: '300' } };
  const browser = { asks: [original] };
  const tab = tradesOf(STEPS, browser);
  expect(await tab.alone.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun: true, words: expect.stringContaining('Your AI') });
  expect(tab.calls.filter((c) => c.path === 'strategyRuns.start')).toHaveLength(0);
  expect(browser.asks).toEqual([original]);
  expect((await tab.alone.start(original, () => undefined)).is).toBe('trades');
  expect(tab.calls.find((c) => c.path === 'strategyRuns.start')?.input).toMatchObject({
    assistantJob: ASK.id,
    endsAt: original.assistant.until,
    limits: { maxOpen: '300', ordersPerMinute: 2 },
  });
});

it('lets the owner take back an assistant draft with no account and start again when assistants are off', async () => {
  const original = { ...ASK, assistant: { until: LATER, ordersPerMinute: 2 } };
  const browser = { asks: [original] };
  const tab = tradesOf(STEPS, browser);
  tab.world.answers = (path) => {
    if (path === 'assistant.list') return { ok: true, data: { enabled: false, jobs: [] } };
    if (path === 'strategyRuns.stop') return { ok: false, reason: 'error', status: 404, code: 'quant.run_not_found', message: '' };
    return undefined;
  };
  await vi.waitFor(() => expect(tab.alone.runs.read()).toMatchObject({ value: [] }));
  expect(tab.alone.begun(ASK.test)).toEqual(original);
  expect(await tab.alone.start(ASK, () => undefined)).toMatchObject({
    is: 'no',
    begun: true,
    words: expect.stringContaining('“Take it back” beside the test in Lab'),
  });
  expect(tab.signs).toEqual([]);
  expect(await tab.alone.stop(original.id, true)).toEqual({ ok: true });
  expect(tab.alone.begun(ASK.test)).toBeNull();
  const next = { ...ASK, id: '8b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d' };
  expect(await tab.alone.start(next, () => undefined)).toEqual({ is: 'trades', id: next.id });
});

it('keeps a waiting job until the owner has disconnected it', async () => {
  const original = { ...ASK, assistant: { until: LATER, ordersPerMinute: 2 } };
  const browser = { asks: [original] };
  const tab = tradesOf(STEPS, browser);
  const next = { ...ASK, id: '8b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d' };
  let state = 'open';
  tab.world.answers = (path) =>
    path === 'assistant.list'
      ? state === 'unread'
        ? lost
        : { ok: true, data: { enabled: true, jobs: [{ id: original.id, state }] } }
      : undefined;
  for (state of ['open', 'unread']) {
    expect(await tab.alone.start(next, () => undefined)).toMatchObject({ is: 'no', begun: true });
    expect(browser.asks).toEqual([original]);
    expect(tab.signs).toHaveLength(0);
  }
  state = 'ended';
  tab.world.ours = { runs: [] };
  expect(await tab.alone.start(next, () => undefined)).toEqual({ is: 'trades', id: next.id });
  expect(browser.asks).toEqual([]);
});

// Catches: a start that nobody can go on with, and that keeps this browser from ever starting the idea again.
it.each([
  { is: 'ended', job: { state: 'ended' }, until: LATER },
  { is: 'expired', job: { state: 'expired' }, until: LATER },
  { is: 'locked', job: { state: 'locked' }, until: LATER },
  { is: 'stopped', job: { state: 'open', stopped: { at: LATER, reason: 'user_stop' } }, until: LATER },
  { is: 'open past the end they chose', job: { state: 'open' }, until: '2020-01-01T00:00:00.000Z' },
  { is: 'older than the jobs that are listed', job: null, until: LATER },
])('lets the next one begin when the job is $is, and ends what waited for it', async ({ job, until }) => {
  const original = { ...ASK, assistant: { until, ordersPerMinute: 2 } };
  const next = { ...ASK, id: '8b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d' };
  for (const waits of [false, true]) {
    const browser = { asks: [original] };
    const tab = tradesOf(STEPS, browser);
    const stops = () => tab.calls.filter(({ path }) => path === 'strategyRuns.stop').map(({ input }) => input);
    tab.world.ours = { runs: waits ? [{ ...ENDED, runId: original.id, testId: ASK.test, state: 'waiting' }] : [] };
    tab.world.answers = (path) =>
      path === 'assistant.list' ? { ok: true, data: { enabled: true, jobs: job ? [{ id: original.id, ...job }] : [] } } : undefined;
    const answer = await tab.alone.start(next, () => undefined);
    expect(tab.alone.begun(ASK.test)).toBeNull();
    // Of an older one nobody knows here whether it goes on, so it isn't ended for them: "Take it back" stands beside it.
    if (waits && !job) {
      expect(answer).toMatchObject({ is: 'no', begun: false, words: expect.stringContaining('waiting for your wallet') });
      expect(stops()).toEqual([]);
    } else {
      expect(answer).toEqual({ is: 'trades', id: next.id });
      expect(stops()).toEqual(waits ? [{ runId: original.id, positions: 'close' }] : []);
    }
  }
});

it('keeps a funded start across a full inbox and a missing stop answer, and retries the same number', async () => {
  const original = { ...ASK, assistant: { until: LATER, ordersPerMinute: 2 } };
  const browser = { asks: [original] };
  const waiting = { ...ENDED, runId: original.id, testId: original.test, state: 'waiting', startedAt: null, made: null, worth: '200' };
  for (const step of ['older', 'unread', 'failed', 'done']) {
    const tab = tradesOf(STEPS, browser);
    tab.world.ours = { runs: [waiting] };
    const jobs =
      step === 'older' || step === 'done'
        ? Array.from({ length: 20 }, (_, i) => ({ id: String(i), state: 'ended' }))
        : [{ id: original.id, state: 'ended' }];
    tab.world.answers = (path) => {
      if (path === 'assistant.list') return step === 'unread' ? lost : { ok: true, data: { enabled: true, jobs } };
      if (path === 'strategyRuns.stop') {
        if (step === 'failed') return lost;
        tab.world.ours = { runs: [{ ...waiting, state: 'over' }] };
      }
      return undefined;
    };
    await vi.waitFor(() => expect(tab.alone.runs.read()).toMatchObject({ value: [{ id: original.id, worth: '200' }] }));
    const stops = tab.calls.filter((c) => c.path === 'strategyRuns.stop');
    expect(stops.map((c) => c.input)).toEqual(step === 'failed' || step === 'done' ? [{ runId: original.id, positions: 'close' }] : []);
    if (step === 'done') expect(browser.asks).toEqual([]);
    else {
      expect(browser.asks).toMatchObject([original]);
      if (step === 'failed') expect(browser.asks).toMatchObject([{ assistant: { stopping: true } }]);
    }
  }
});

it('ends no start while its job goes on, or while nobody can say', async () => {
  const original = { ...ASK, assistant: { until: LATER, ordersPerMinute: 2 } };
  for (const answer of [{ ok: true as const, data: { enabled: true, jobs: [{ id: original.id, state: 'open' }] } }, lost]) {
    const browser = { asks: [original] };
    const tab = tradesOf(STEPS, browser);
    tab.world.ours = { runs: [{ ...ENDED, runId: original.id, testId: ASK.test, state: 'waiting' }] };
    tab.world.answers = (path) => (path === 'assistant.list' ? answer : undefined);
    await vi.waitFor(() => expect(tab.alone.runs.read()).toHaveProperty('value'));
    expect(browser.asks).toEqual([original]);
    expect(tab.calls.map(({ path }) => path)).not.toContain('strategyRuns.stop');
  }
});

// Catches: a start whose job is over and that waits for ever, because the total on Home had asked for the same list first (#21555).
it.each(['ended', 'expired', 'locked'])('ends a start whose job is %s also where the total asked for the list first', async (state) => {
  const original = { ...ASK, assistant: { until: LATER, ordersPerMinute: 2 } };
  const browser = { asks: [original] };
  const tab = tradesOf(STEPS, browser);
  tab.world.ours = { runs: [{ ...ENDED, runId: original.id, testId: ASK.test, state: 'waiting' }] };
  tab.world.answers = (path) => {
    if (path === 'assistant.list') return { ok: true, data: { enabled: true, jobs: [{ id: original.id, state }] } };
    if (path === 'strategyRuns.stop') tab.world.ours = { runs: [{ ...ENDED, runId: original.id, testId: ASK.test }] };
    return undefined;
  };
  tab.askedBefore('runs');
  await vi.waitFor(() => expect(tab.alone.runs.read()).toMatchObject({ value: [{ id: original.id, state: 'over' }] }));
  expect(tab.calls.filter(({ path }) => path === 'strategyRuns.stop').map(({ input }) => input)).toEqual([
    { runId: original.id, positions: 'close' },
  ]);
  expect(browser.asks).toEqual([]);
  expect(tab.signs).toEqual([]);
});

it('asks about no job while no start of an assistant waits in this browser', async () => {
  const tab = tradesOf(STEPS, { asks: [ASK] });
  tab.world.ours = { runs: [{ ...ENDED, runId: ASK.id, testId: ASK.test, state: 'waiting' }] };
  await vi.waitFor(() => expect(tab.alone.runs.read()).toHaveProperty('value'));
  // One question for the list, and none about a job or once more for the list.
  expect(tab.calls.map(({ path }) => path)).toEqual(['strategyRuns.list']);
});

it('releases a disconnected draft when Lab opens again, before another press', async () => {
  const original = { ...ASK, assistant: { until: LATER, ordersPerMinute: 1 } };
  const browser = { asks: [original] };
  const tab = tradesOf(STEPS, browser);
  tab.world.answers = (path) =>
    path === 'assistant.list' ? { ok: true, data: { enabled: true, jobs: [{ id: original.id, state: 'ended' }] } } : undefined;
  await vi.waitFor(() => expect(tab.alone.runs.read()).toMatchObject({ value: [] }));
  expect(tab.alone.begun(ASK.test)).toBeNull();
  expect(browser.asks).toEqual([]);
  expect(tab.signs).toEqual([]);
});

it('shows in every tab at once what was begun in one of them, and asks what trades now', async () => {
  vi.stubGlobal('window', new EventTarget());
  try {
    const browser = { asks: [] as readonly AloneAsk[] },
      [here, there] = [tradesOf(STEPS, browser), tradesOf(STEPS, browser)],
      heard = (key: string) => window.dispatchEvent(Object.assign(new Event('storage'), { key }));
    const stop = there.alone.runs.watch(() => undefined);
    here.say.sign = (nth) => (nth === 4 ? { status: 'rejected' } : null);
    await here.alone.start(ASK, () => undefined);
    expect(there.alone.begun('test-1')).toBeNull();
    const before = there.calls.length;
    heard(`intafaced.next.${USER}.watchlist`);
    expect(there.calls).toHaveLength(before);
    heard(`intafaced.next.${USER}.alone-asks`);
    expect(there.alone.begun('test-1')).toEqual(ASK);
    expect(there.calls.slice(before).map(({ path }) => path)).toContain('strategyRuns.list');
    // What this tab begins now doesn't put the other one's out of the list, and the other way round.
    here.say.sign = there.say.sign = () => ({ status: 'rejected' });
    await here.alone.start({ ...ASK, id: '8b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d', test: 'test-2' }, () => undefined);
    await there.alone.start(ASK, () => undefined);
    expect(browser.asks.map((one) => one.test)).toEqual(['test-2', 'test-1']);
    stop();
  } finally {
    vi.unstubAllGlobals();
  }
});

// Catches: two ideas with twice the money, because Start was pressed in two tabs, and the number of one of them forgotten with its money on its way.
it('starts one when two tabs press at once, and another one only for somebody who saw the first', async () => {
  const SECOND = '8b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d',
    browser = { asks: [] as readonly AloneAsk[] },
    [here, there] = [tradesOf(STEPS, browser), tradesOf(STEPS, browser)],
    second = { ...ASK, id: SECOND };
  here.say.sign = (nth) => (nth === 4 ? { status: 'rejected' } : null);
  const [first, other] = await Promise.all([here.alone.start(ASK, () => undefined), there.alone.start(second, () => undefined)]);
  expect(first).toMatchObject({ is: 'no', begun: true });
  expect(other).toMatchObject({ is: 'no', begun: true, words: expect.stringContaining('Another tab is starting it') });
  expect([startsOf(there), there.signs]).toEqual([[], []]);
  expect(browser.asks.map(({ id }) => id)).toEqual([RUN]);
  // Pressed once more after the first tab let go of it for a moment: it still has the only number.
  expect(await there.alone.start(second, () => undefined)).toMatchObject({ is: 'no', begun: true });
  expect(browser.asks.map(({ id }) => id)).toEqual([RUN]);
  // It trades now, there or on another device, and this tab's own list is older than that.
  browser.asks = [];
  there.world.ours = { runs: [{ ...ENDED, state: 'running' }] };
  expect(await there.alone.start(second, () => undefined)).toMatchObject({
    is: 'no',
    begun: false,
    words: expect.stringContaining('already'),
  });
  expect([startsOf(there), there.signs, browser.asks]).toEqual([[], [], []]);
  // Nobody can say what stands: it starts none.
  there.world.answers = (path) => (path === 'strategyRuns.list' ? lost : undefined);
  expect(await there.alone.start(second, () => undefined)).toMatchObject({ is: 'no' });
  expect(startsOf(there)).toEqual([]);
  there.world.answers = null;
  expect(await there.alone.start({ ...second, beside: [RUN] }, () => undefined)).toEqual({ is: 'trades', id: SECOND });
  expect(startsOf(there).every(({ beside }) => JSON.stringify(beside) === JSON.stringify([RUN]))).toBe(true);
  // The first one ended on another device, and this browser still keeps what was typed for it. That is no reason to start none again.
  const later = tradesOf(STEPS, { asks: [ASK] });
  later.world.ours = { runs: [ENDED] };
  expect(await later.alone.start(second, () => undefined)).toEqual({ is: 'trades', id: SECOND });
});

// Catches: "it trades" with a page that shows nothing, on the device whose press came second, and a wish for another one that a reload forgot.
it('shows the one that stands when another device was quicker, and keeps the wish for another one through a reload', async () => {
  const OTHER_RUN = '9b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d',
    browser = { asks: [] as readonly AloneAsk[] },
    slower = tradesOf(STEPS, browser);
  slower.world.answers = (path, nth) =>
    path === 'strategyRuns.start' && nth === 2
      ? { ok: true, data: { run: { runId: OTHER_RUN, state: 'running', account: ACCOUNT, ended: null }, sign: null } }
      : undefined;
  expect(await slower.alone.start(ASK, () => undefined)).toMatchObject({
    is: 'no',
    begun: false,
    words: expect.stringContaining('already started this idea in another tab'),
  });
  expect(startsOf(slower).map(({ beside }) => beside)).toEqual([[], []]);
  expect(browser.asks).toEqual([]);
  const before = tradesOf(STEPS, browser);
  before.say.sign = (nth) => (nth === 3 ? { status: 'rejected' } : null);
  expect(await before.alone.start({ ...ASK, beside: [OTHER_RUN] }, () => undefined)).toMatchObject({ is: 'no', begun: true });
  const after = tradesOf(STEPS, browser);
  expect(await after.alone.start(ASK, () => undefined)).toEqual({ is: 'trades', id: RUN });
  expect(startsOf(after).every(({ beside }) => JSON.stringify(beside) === JSON.stringify([OTHER_RUN]))).toBe(true);
});

// Catches: the money moved a second time, because "Go on" couldn't ask anybody for a moment and the press after it began with a number of its own.
it('keeps what was begun until our service says that it is over', async () => {
  const one = tradesOf();
  // The last signature is the one they turn down.
  one.say.sign = (nth) => (nth === 4 ? { status: 'rejected' } : null);
  expect(await one.alone.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun: true });
  const goOn = () => one.alone.start(ASK, () => undefined);
  one.address.set(null);
  expect(await goOn()).toMatchObject({ is: 'no', begun: true });
  one.address.set(OWNER);
  one.say.venue = false;
  expect(await goOn()).toMatchObject({ is: 'no', begun: true });
  one.say.venue = true;
  one.world.answers = () => ({ ok: false, reason: 'error', status: 503, message: '', code: 'quant.strategy_unavailable' });
  expect(await goOn()).toMatchObject({ is: 'no', begun: true });
  expect(one.alone.begun('test-1')).toEqual(ASK);
  one.world.answers = null;
  expect(await goOn()).toEqual({ is: 'trades', id: RUN });
  expect(one.signs).toHaveLength(5);
  expect(new Set(startsOf(one).map((input) => input['runId']))).toEqual(new Set([RUN]));
});

// Catches: an idea that lost money and never starts although they said yes to that, or one that starts on a yes to something else the lab said before.
it('starts what needs a yes only after a yes to just that', async () => {
  const one = tradesOf(),
    test = {
      verdict: 'lost_money',
      says: 'It lost money.',
      needsYes: true,
      isSizeFar: true,
      money: '1000',
      orderValue: '50',
      takeProfitPercent: null,
    },
    yes = { testId: 'test-1', verdict: 'lost_money', size: { money: '500', orderValue: '250' } };
  one.world.answers = (path) => {
    const said = one.calls.at(-1)!.input['yes'];
    return path === 'strategyRuns.start' && JSON.stringify(said) !== JSON.stringify(yes)
      ? { ok: true, data: { run: null, sign: null, test } }
      : undefined;
  };
  for (const said of [{}, { accepts: 'maybe_luck', bigger: true }, { accepts: 'lost_money' }, { bigger: true }])
    expect(await one.alone.start({ ...ASK, ...said }, () => undefined)).toEqual({
      is: 'asks',
      verdict: 'lost_money',
      says: 'It lost money.',
      big: true,
      begun: false,
    });
  expect(startsOf(one).map((input) => input['yes'])).toEqual([
    null,
    { ...yes, verdict: 'maybe_luck' },
    { ...yes, size: null },
    { ...yes, verdict: null },
  ]);
  expect(one.signs).toEqual([]);
  expect(one.alone.begun('test-1')).toBeNull();
  expect(await one.alone.start({ ...ASK, accepts: 'lost_money', bigger: true }, () => undefined)).toEqual({ is: 'trades', id: RUN });
});

// Catches: a page that gives up, or asks for one more signature, because the exchange hasn't said yet what became of the last one.
it('asks again by itself while the exchange has not said yet what became of a signature', async () => {
  const one = tradesOf();
  let silent = 2;
  one.world.answers = (path) => {
    const { signed } = one.calls.at(-1)!.input as { signed: { actionKey: string } | null };
    if (path !== 'strategyRuns.start' || signed === null || one.signs.length < 4 || silent === 0) return undefined;
    silent -= 1;
    return { ok: false, reason: 'error', status: 503, message: 'not yet', code: 'quant.live_plan_unavailable' };
  };
  expect(await one.alone.start(ASK, () => undefined)).toEqual({ is: 'trades', id: RUN });
  expect(silent).toBe(0);
  expect(one.signs).toHaveLength(4);
});

// Catches: the wallet asked for the same money a second time, because the first signature never got through while the exchange was away.
it('brings a signature that never got through again with the next press, and asks the wallet for no second one', async () => {
  const one = tradesOf();
  let away = true;
  one.world.answers = (path) => {
    const { signed } = one.calls.at(-1)!.input as { signed: { actionKey: string } | null };
    if (path !== 'strategyRuns.start' || signed?.actionKey !== 'key:move_money' || !away) return undefined;
    one.world.at = 2;
    return { ok: false, reason: 'error', status: 503, message: 'away', code: 'quant.strategy_unavailable' };
  };
  expect(await one.alone.start(ASK, () => undefined)).toMatchObject({ is: 'unanswered' });
  expect(one.signs).toHaveLength(3);
  away = false;
  expect(await one.alone.start(ASK, () => undefined)).toEqual({ is: 'trades', id: RUN });
  expect(one.signs).toHaveLength(4);
  expect(new Set(startsOf(one).map((input) => input['runId']))).toEqual(new Set([RUN]));
});

// Catches: the money moved a second time under a new number, because the account was frozen for a while after it had moved.
it('goes on with the same start after a refusal that lifts, and lets go of it only once it is over', async () => {
  const one = tradesOf(),
    start = () => one.alone.start(ASK, () => undefined);
  // As a real one arrives: under the name of its cause, and with our service's own long text.
  let [frozen, code, message] = [
    true,
    'quant.account_frozen',
    'you froze this account, so INTAFACED takes no action for you: a live start is refused and the run stays as it is.',
  ];
  one.world.answers = (path) =>
    path === 'strategyRuns.start' && one.world.at === 3 && frozen ? { ok: false, reason: 'error', status: 400, message, code } : undefined;
  expect(await start()).toEqual({
    is: 'no',
    words:
      'Your account is frozen, so automated trading is off. Unfreeze it in your account. Once that is resolved, continue from here or take it back.',
    begun: true,
  });
  [code, message] = ['quant.strategy_refused', 'no market of that name'];
  expect(await start()).toEqual({
    is: 'no',
    words: 'Rejected. The reason given: No market of that name. Once that is resolved, continue from here or take it back.',
    begun: true,
  });
  expect(one.alone.begun('test-1')).toEqual(ASK);
  frozen = false;
  expect(await start()).toEqual({ is: 'trades', id: RUN });
  expect(one.signs).toHaveLength(4);
  expect(new Set(startsOf(one).map((input) => input['runId']))).toEqual(new Set([RUN]));

  const ended = tradesOf();
  ended.world.at = 3;
  const over = { ok: true, data: { run: { runId: RUN, state: 'over', account: ACCOUNT, ended: null }, sign: null, test: null } } as const;
  ended.world.answers = (path) => (path === 'strategyRuns.start' ? over : undefined);
  expect(await ended.alone.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun: false });
  expect(ended.alone.begun('test-1')).toBeNull();
});

// Catches: "Trading status unknown" for good on every device, because a start that was turned down right after its account was opened passed for begun.
it('says that nothing stands once a start is turned down with only its account opened, unless a run is there or nobody can say', async () => {
  const words = 'Your open trades can spare up to 2239.85 USDC.',
    // The list is asked once before the start, and again after the refusal.
    after: readonly (readonly [boolean, ApiResult<unknown>])[] = [
      [false, { ok: true, data: OFF }],
      [true, { ok: true, data: { runs: [{ ...ENDED, state: 'waiting' }] } }],
      [true, lost],
    ];
  for (const [begun, listed] of after) {
    const one = tradesOf();
    one.world.answers = (path, nth) => {
      if (path === 'strategyRuns.list' && nth > 1) return listed;
      const signed = one.calls.at(-1)!.input['signed'];
      return path === 'strategyRuns.start' && signed ? { ok: false, reason: 'error', status: 400, message: words } : undefined;
    };
    expect(await one.alone.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun, words: expect.stringContaining(words) as string });
    expect(one.signs).toHaveLength(1);
    expect(one.alone.begun('test-1')).toEqual(begun ? ASK : null);
    // The same form again: its signature is still here, so the wallet isn't asked, and the answer is the same.
    one.world.at = 0;
    expect(await one.alone.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun });
    expect(one.signs).toHaveLength(1);
  }
});

// Catches: one person's signature sent in the name of whoever signed in while the wallet was still open, for a start and for money on its way back.
it('sends nothing of one person once another one is signed in', async () => {
  for (const what of ['start', 'bring back'] as const) {
    const one = tradesOf();
    await withRun(one);
    one.world.answers = (path) => (path === 'strategyRuns.bringBack' ? { ok: true, data: { amount: '412.5', sign: HOME } } : undefined);
    one.say.sign = () => {
      one.userId.set('22222222-2222-4222-8222-222222222222');
      return null;
    };
    const end = await (what === 'start' ? one.alone.start(ASK, () => undefined) : one.alone.bringBack(RUN));
    expect(end).toMatchObject({ words: 'Another account or wallet is open now. Nothing more was signed.' });
    expect(one.signs).toHaveLength(1);
    expect(one.calls.filter(({ input }) => input['signed'])).toEqual([]);
  }
});

// Catches: the wallet asked a second time for the same step, because an answer that only meant "not now" was taken for the end of it.
it('asks the wallet once for each step, whatever kept the service from answering, until it says that the start is over', async () => {
  const away503 = (code: string, reason: 'uncertain' | 'error'): ApiResult<never> => ({
    ok: false,
    reason,
    status: 503,
    message: 'away',
    code,
  });
  const notNow: readonly ApiResult<never>[] = [
    ...['trade.venue_unavailable', 'quant.test_unread', 'quant.strategy_unavailable', 'nobody.knows_this_one'].flatMap((code) => [
      away503(code, 'uncertain'),
      away503(code, 'error'),
    ]),
    { ok: false, reason: 'error', status: 400, message: 'you froze this account', code: 'quant.account_frozen' },
    { ok: false, reason: 'error', status: 409, message: 'wait', code: 'quant.signal_account_in_use' },
    { ok: false, reason: 'error', status: 429, message: 'slower' },
  ];
  for (const answer of notNow) {
    const one = tradesOf();
    let away = true;
    one.world.answers = (path) => {
      const { signed } = one.calls.at(-1)!.input as { signed: { actionKey: string } | null };
      if (path !== 'strategyRuns.start' || signed?.actionKey !== 'key:move_money' || !away) return undefined;
      one.world.at = 2;
      return answer;
    };
    expect(await one.alone.start(ASK, () => undefined)).toMatchObject({ is: expect.stringMatching(/^(no|unanswered)$/) as string });
    expect(one.alone.begun('test-1')).toEqual(ASK);
    expect(one.signs).toHaveLength(3);
    away = false;
    expect(await one.alone.start(ASK, () => undefined)).toEqual({ is: 'trades', id: RUN });
    expect(one.signs).toHaveLength(4);
  }
});

// Catches: the money on its way back signed for twice, because the exchange was away when the first signature reached our service.
it('brings the money back with one signature, also with a second press after an answer that never came', async () => {
  const one = tradesOf();
  await withRun(one);
  let [away, home] = [true, false];
  one.world.answers = (path) => {
    if (path !== 'strategyRuns.bringBack') return undefined;
    const signed = one.calls.at(-1)!.input['signed'];
    if (signed && away) return { ok: false, reason: 'uncertain', status: 503, message: 'away', code: 'trade.venue_unavailable' };
    home ||= signed !== null;
    return { ok: true, data: home ? { amount: null, sign: null } : { amount: '412.5', sign: HOME } };
  };
  expect(await one.alone.bringBack(RUN)).toMatchObject({ ok: false });
  away = false;
  expect(await one.alone.bringBack(RUN)).toEqual({ ok: true, amount: '412.5' });
  expect(one.signs).toHaveLength(1);
});

// Catches: "Nothing is there any more" over a permission that still stands at the exchange, and a wallet that signs away another one than that.
it('takes back the permission of a start that never traded, after its money', async () => {
  const back = (agentAddress: string, on = ACCOUNT) => toSign('let_it_trade', on, { kind: 'revoke_agent', agentAddress });
  const sayOf = async (sign: ReturnType<typeof back>, last: object = {}) => {
    const one = tradesOf();
    await withRun(one);
    let step = 0;
    one.world.answers = (path) => {
      if (path !== 'strategyRuns.bringBack') return undefined;
      if (one.calls.at(-1)!.input['signed']) step += 1;
      const data = [
        { amount: '412.5', sign: HOME },
        { amount: null, sign, takesBack: { agent: AGENT } },
        { amount: null, sign: null, ...last },
      ][step];
      return { ok: true, data };
    };
    return { answer: await one.alone.bringBack(RUN), signs: one.signs.length };
  };
  expect(await sayOf(back(AGENT))).toEqual({ answer: { ok: true, amount: '412.5', permission: 'gone' }, signs: 2 });
  for (const wrong of [back(OWNER), back(AGENT, ''), toSign('let_it_trade', ACCOUNT, { kind: 'approve_agent', agentAddress: AGENT })])
    expect(await sayOf(wrong)).toMatchObject({ answer: { ok: false }, signs: 1 });

  const arrives = tradesOf();
  await withRun(arrives);
  arrives.world.answers = (path) =>
    path === 'strategyRuns.bringBack' ? { ok: true, data: { amount: null, sign: null, permission: 'arrives' } } : undefined;
  expect(await arrives.alone.bringBack(RUN)).toEqual({ ok: true, amount: null, permission: 'arrives' });
});

const LEFT = { symbol: 'BTC-PERP', side: 'long', size: '0.004', stop: null };
/** As the exchange writes it for a wallet: with our usual fee and until when it takes it. */
const CLOSE = {
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'sell',
  type: 'market',
  amount: '0.004',
  price: '60000',
  timeInForce: 'IOC',
  reduceOnly: true,
  clientOrderKey: 'k',
  builderFee: { builder: FEE, feeBps: '2.5' },
  expiresAfter: '1798652509869',
};
/** One whose permission is gone, with a trade that only its person can close. */
async function stuck(order: Record<string, unknown> = CLOSE, on = ACCOUNT) {
  const one = tradesOf();
  one.world.ours = { runs: [{ ...ENDED, open: [LEFT], needsThem: true }] };
  one.alone.runs.watch(() => undefined);
  await vi.waitFor(() => expect(one.alone.runs.read()).toMatchObject({ value: [{ needsThem: true }] }));
  const first = { ...toSign('close', on, { kind: 'place_order', ...order }), actionKey: 'key:close' },
    brought = new Set<string>();
  one.world.answers = (path) => {
    if (path !== 'strategyRuns.bringBack') return undefined;
    const signed = one.calls.at(-1)!.input['signed'] as { actionKey: string } | null;
    if (signed) brought.add(signed.actionKey);
    const data = !brought.has('key:close')
      ? { amount: null, sign: first, closing: LEFT }
      : brought.has(HOME.actionKey)
        ? { amount: null, sign: null }
        : { amount: '412.5', sign: HOME };
    return { ok: true, data };
  };
  return one;
}
// Catches: a trade that nobody can close, with its money behind it, once the permission of its idea is gone.
it('has their own wallet close what an idea can’t close any more, and then brings the money back', async () => {
  const one = await stuck();
  expect(await one.alone.bringBack(RUN)).toEqual({ ok: true, amount: '412.5' });
  expect(one.signs).toHaveLength(2);
  expect(one.calls.filter(({ path }) => path === 'strategyRuns.bringBack').every(({ input }) => input['closes'] === true)).toBe(true);
  // One press stops it and closes, and right after a stop our list doesn't say yet what is open there.
  const early = await stuck(),
    knows = early.world.ours,
    answers = early.world.answers!;
  let lists = 0;
  early.world.answers = (path, nth) =>
    path === 'strategyRuns.list' && lists++ < 2
      ? { ok: true, data: { runs: [{ ...ENDED, open: null, needsThem: false }] } }
      : answers(path, nth);
  expect(await early.alone.bringBack(RUN, true)).toEqual({ ok: true, amount: '412.5' });
  expect([early.signs.length, lists > 2, early.world.ours === knows]).toEqual([2, true, true]);
  // The service still settles what the idea had sent, and says for a moment that the account is in use.
  const busy = await stuck(),
    then = busy.world.answers!;
  let asked = 0;
  busy.world.answers = (path, nth) =>
    path === 'strategyRuns.bringBack' && asked++ < 2
      ? { ok: false, reason: 'error', status: 409, message: 'still used', code: 'quant.signal_account_in_use' }
      : then(path, nth);
  expect(await busy.alone.bringBack(RUN, true)).toEqual({ ok: true, amount: '412.5' });
  expect(busy.signs).toHaveLength(2);
  // A button that says nothing of a trade has the wallet close none.
  const quiet = await stuck();
  quiet.world.ours = { runs: [{ ...ENDED, open: null }] };
  await quiet.alone.bringBack(RUN);
  expect(quiet.calls.filter(({ path }) => path === 'strategyRuns.bringBack').some(({ input }) => input['closes'] === true)).toBe(false);
  expect(quiet.signs).toEqual([]);
  // Turned down at the second question: its trade is closed all the same, and that is said.
  const half = await stuck();
  half.say.sign = (nth) => (nth === 2 ? { status: 'rejected' } : null);
  expect(await half.alone.bringBack(RUN)).toMatchObject({ ok: false, words: expect.stringContaining('its trade is closed') });
});
// Catches: a close during a freeze that worked, answered with "nothing was sent" because the money behind it has to wait (#22768).
it('says in a freeze that its trade is closed, and only once the list shows nothing open', async () => {
  const frozen = async (open: unknown) => {
    const one = await stuck(),
      answers = one.world.answers!;
    one.world.answers = (path, nth) => {
      if (path === 'strategyRuns.list' && one.signs.length > 0) return { ok: true, data: { runs: [{ ...ENDED, open }] } };
      const answer = answers(path, nth);
      const isMove = (answer as { data?: { amount?: unknown } } | undefined)?.data?.amount === '412.5';
      return isMove ? { ok: false, reason: 'error', status: 403, message: 'Nothing was sent.', code: 'trade.account_frozen_self' } : answer;
    };
    const end = await one.alone.bringBack(RUN, true);
    expect(one.signs).toHaveLength(1);
    return end;
  };
  expect(await frozen([])).toMatchObject({ ok: false, words: expect.stringMatching(/^Everything it held is closed\./) });
  for (const open of [[LEFT], null]) expect(await frozen(open)).toMatchObject({ ok: false, words: expect.not.stringContaining('closed') });
});
// Catches: an order for their own wallet that opens something, is larger than what they were shown, or is for another market or account.
it.each([
  ['could open something', { reduceOnly: false }],
  ['adds to the trade', { side: 'buy' }],
  ['is larger', { amount: '0.0041' }],
  ['is for another market', { symbol: 'ETH-PERP' }],
  ['waits at a price', { type: 'limit' }],
  ['pays somebody else', { builderFee: { builder: AGENT, feeBps: '2.5' } }],
  ['costs more than our fee', { builderFee: { builder: FEE, feeBps: '2.6' } }],
  ['has more in it than they were shown', { trigger: null }],
])('signs no closing order that %s', async (_, other) => {
  const one = await stuck({ ...CLOSE, ...other });
  expect(await one.alone.bringBack(RUN)).toMatchObject({ ok: false });
  expect(one.signs).toEqual([]);
});
it('signs no closing order for another account', async () => {
  const one = await stuck(CLOSE, '');
  expect(await one.alone.bringBack(RUN)).toMatchObject({ ok: false });
  expect(one.signs).toEqual([]);
});

// Catches: the end that its owner agreed to, lost on the way from our service, so that a page shows the later date of the exchange (#21576).
it('knows when a run ends by itself, and of one without such an end that it has none', async () => {
  const one = tradesOf(),
    ends = '2027-01-02T06:00:00.000Z';
  one.world.ours = {
    runs: [
      { ...ENDED, endsAt: ends },
      { ...ENDED, runId: 'open' },
    ],
  };
  one.alone.runs.watch(() => undefined);
  await vi.waitFor(() =>
    expect(one.alone.runs.read()).toMatchObject({
      value: [
        { id: RUN, ends: Date.parse(ends) },
        { id: 'open', ends: null },
      ],
    }),
  );
});

// Catches: an idea that stops for good after 90 days, a second signature after a lost answer, or a permission for longer or for another account.
it('lets one go on with one signature, also after an answer that never came', async () => {
  const agent = { kind: 'approve_agent', agentAddress: AGENT, agentName: 'strategy', validUntil: inDays(90) },
    world = async (sign: ReturnType<typeof toSign>) => {
      const one = tradesOf();
      await withRun(one);
      let isLost = true;
      one.world.answers = (path) => {
        if (path !== 'strategyRuns.renew') return undefined;
        if (!one.calls.at(-1)!.input['signed']) return { ok: true, data: { run: ENDED, sign } };
        if (isLost) return ((isLost = false), lost);
        return { ok: true, data: { run: ENDED, sign: null } };
      };
      return one;
    };
  const one = await world(toSign('let_it_trade', ACCOUNT, agent));
  expect(await one.alone.renew(RUN)).toEqual({ ok: true });
  expect(one.signs).toHaveLength(1);
  for (const wrong of [
    toSign('let_it_trade', ACCOUNT, { ...agent, validUntil: inDays(93) }),
    toSign('let_it_trade', '', agent),
    toSign('move_money', '', MOVE),
  ]) {
    const bad = await world(wrong);
    expect(await bad.alone.renew(RUN)).toMatchObject({ ok: false });
    expect(bad.signs).toEqual([]);
  }
});

// Catches: money in an idea's account that no line names, because two of its runs say that somebody else knows.
it('lets one run of an account say that its money can’t be read', async () => {
  const one = tradesOf();
  one.world.ours = {
    runs: [
      { ...ENDED, runId: 'new', made: null },
      { ...ENDED, runId: 'old', made: null, startedAt: '2026-12-01T10:00:00.000Z' },
    ],
  };
  one.alone.runs.watch(() => undefined);
  await vi.waitFor(() =>
    expect(one.alone.runs.read()).toMatchObject({
      value: [
        { id: 'new', unread: true },
        { id: 'old', unread: false },
      ],
    }),
  );
});

// Catches: "See what it made" in the list, "It lost $3.20" on its page and nothing of it in the answer about a day limit: one figure is made here for all.
it('says what an older one made by its trades, once its account went to a newer one', async () => {
  const one = tradesOf(),
    old = { ...ENDED, runId: 'old', made: null, madeInAll: null, worth: null, startedAt: '2026-12-01T10:00:00.000Z' },
    dark = { ...old, runId: 'dark', account: AGENT };
  one.world.ours = {
    runs: [{ ...ENDED, runId: 'new' }, { ...old, state: 'running', runId: 'on' }, old, { ...old, runId: 'said', madeInAll: '-3.35' }, dark],
  };
  one.world.answers = (path) => (path === 'strategyRuns.result' ? { ok: true, data: { net: '-3.2' } as never } : undefined);
  one.alone.runs.watch(() => undefined);
  const made = () => {
    const now = one.alone.runs.read();
    return 'value' in now ? Object.fromEntries(now.value.map((run) => [run.id, run.inAll])) : null;
  };
  // Nobody can read the account of the last one, so what stands there may differ from its trades. One that trades has no last figure.
  await vi.waitFor(() => expect(made()).toEqual({ new: '-87.5', on: null, old: '-3.2', said: '-3.35', dark: null }));
});

// Catches: a signature that moves more than they typed, another account's permission, or anything that a real exchange would take.
it('signs nothing but what was read, and only for play money', async () => {
  const [open, fee, , trade] = STEPS as [(typeof STEPS)[0], (typeof STEPS)[0], (typeof STEPS)[0], (typeof STEPS)[0]];
  const agent = { kind: 'approve_agent', agentAddress: AGENT, agentName: 'strategy', validUntil: inDays(90) };
  const wrong = [
    toSign('move_money', '', { ...MOVE, asset: 'BTC' }),
    toSign('let_it_trade', ACCOUNT, { ...agent, validUntil: inDays(93) }),
    toSign('let_it_trade', ACCOUNT, { ...agent, validUntil: '2099-12-31T00:00:00.000Z' }),
    toSign('move_money', '', { ...MOVE, amount: '500.01' }),
    toSign('move_money', '', { ...MOVE, subAccount: AGENT }),
    toSign('move_money', '', { ...MOVE, direction: 'out_of_sub_account' }),
    toSign('move_money', '', { kind: 'usd_send', destination: AGENT, asset: 'USDC', amount: '1', sendKey: 'k' }),
    toSign('let_it_trade', '', agent),
    toSign('let_it_trade', ACCOUNT, { ...agent, agentName: 'main' }),
    toSign('move_money', '', MOVE, 'HyperliquidSignTransaction'),
  ];
  for (const bad of wrong) {
    const one = tradesOf([open, fee, bad, trade]);
    expect(await one.alone.start(ASK, () => undefined)).toMatchObject({ is: 'no', begun: true });
    expect(one.signs).toHaveLength(2);
  }
  // Another coin on its way home is refused too.
  const home = tradesOf();
  await withRun(home);
  const other = toSign('move_money', '', { ...MOVE, direction: 'out_of_sub_account', amount: '412.5', asset: 'BTC' });
  home.world.answers = (path) => (path === 'strategyRuns.bringBack' ? { ok: true, data: { amount: '412.5', sign: other } } : undefined);
  expect(await home.alone.bringBack(RUN)).toMatchObject({ ok: false });
  expect(home.signs).toEqual([]);
  const dear = tradesOf([open, toSign('app_fee', ACCOUNT, { kind: 'approve_builder_fee', builder: FEE, maxFeeBps: '9' })]);
  expect(await dear.alone.start(ASK, () => undefined)).toMatchObject({ is: 'no' });
  expect(dear.signs).toHaveLength(1);
});

it('asks trading to stop even when the assistant cannot confirm disconnection', async () => {
  const one = tradesOf();
  one.world.answers = (path) => (path === 'assistant.decide' ? { ok: true, data: { ok: false, reason: 'unavailable' } } : undefined);
  expect(await one.alone.stopAll(false)).toMatchObject({ ok: false, words: expect.stringContaining('Keys') });
  expect(one.calls).toContainEqual({ path: 'strategyRuns.stopEverything', input: { positions: 'keep' } });
});

// Catches: "$500.00 goes into that account" beside a wallet that is asked for $1.60, because the rest lay there already (test machine, 31 Dec 2026).
it('says how much the wallet is really asked to move, with that very question', async () => {
  const told: unknown[] = [],
    steps = STEPS.map((one) => (one.step === 'move_money' ? toSign('move_money', '', { ...MOVE, amount: '1.6' }) : one)),
    { alone } = tradesOf(steps);
  expect(await alone.start(ASK, (now, goesIn) => void told.push([now, goesIn]))).toEqual({ is: 'trades', id: RUN });
  expect(told).toEqual([
    ['open_account', undefined],
    ['app_fee', undefined],
    ['move_money', '1.6'],
    ['let_it_trade', undefined],
  ]);
});
// Catches: an amount that is said to lie there already, from an account that the next idea can't get or that nobody could read.
it('knows what lies in the accounts that the next idea can take over, and says so only of those', async () => {
  const other = `0x${'5'.repeat(40)}`,
    older = { ...ENDED, runId: 'older', made: null, worth: null },
    freeWith = async (runs: readonly unknown[], accounts?: Answer<readonly string[]>): Promise<unknown> => {
      const one = tradesOf();
      one.world.ours = { runs };
      if (accounts) one.accounts.set(accounts);
      one.alone.free.watch(() => undefined);
      await vi.waitFor(() => expect(one.alone.free.read().is).not.toBe('loading'));
      const free = one.alone.free.read();
      return free.is === 'known' ? free.value : free.is;
    };
  // An account that went from one to the next counts once, and the newest says what lies there.
  expect(await freeWith([ENDED, older])).toEqual(['412.5']);
  expect(await freeWith([{ ...ENDED, account: ACCOUNT.toUpperCase().replace('0X', '0x') }])).toEqual(['412.5']);
  for (const used of [
    { ...ENDED, state: 'running' },
    { ...ENDED, state: 'waiting' },
    { ...ENDED, isClosing: true },
    { ...ENDED, isOnItsWay: true },
    { ...ENDED, open: [{ symbol: 'BTC-PERP', side: 'long', size: '1', stop: null }] },
    // Another wallet of theirs has it, and this one can't give it away.
    { ...ENDED, account: other },
  ])
    expect(await freeWith([used])).toEqual([]);
  expect(await freeWith([{ ...ENDED, runId: 'newer', state: 'running' }, ENDED])).toEqual([]);
  expect(await freeWith([{ ...ENDED, made: null, worth: null }])).toEqual([null]);
  expect(await freeWith([{ ...ENDED, open: null }])).toEqual([null]);
  // Without one that is over there is nothing to take over. With one, nobody can say it before the exchange answered.
  const unread = { missing: 'unread', why: 'x' } as const;
  expect(await freeWith([], unread)).toEqual([]);
  expect(await freeWith([ENDED], unread)).toBe('unknown');
});

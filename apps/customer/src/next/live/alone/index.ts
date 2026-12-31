/**
 * Lets a tested idea trade by itself, watches it, and stops everything that trades for somebody without them. Only a press starts or stops anything.
 *
 * A start is several signatures. Its number is made with its form and kept in this browser before the first call, and our service answers the same call
 * again with what stands. So a lost answer, a wallet that said no or a reload never leave a second one behind: the same press goes on.
 */
import { IDENTITY_ASSISTANT_DECIDE, IDENTITY_ASSISTANT_LIST } from '@intafaced/contracts/identity-assistant-procedures';
import {
  STRATEGY_RUNS_BRING_BACK,
  STRATEGY_RUNS_LIST,
  STRATEGY_RUNS_NOW,
  STRATEGY_RUNS_RENEW,
  STRATEGY_RUNS_RESULT,
  STRATEGY_RUNS_START,
  STRATEGY_RUNS_STOP,
  STRATEGY_RUNS_STOP_ALL,
  type strategyRunSignedSchema,
} from '@intafaced/contracts/trade-strategy-runs-procedures';
import type { z } from 'zod';
import { sleep } from '@intafaced/contracts/sleep';
import { ACTING_READ, type ActingView } from '@intafaced/onchain-desk-contract';
import type { SignRequest, SignResult } from '../../../features/protocol/plain';
import { walletTypedData } from '../../../features/trade/venue-api';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Dec, Known, Refused } from '../../plug';
import type { AloneAnswer, AloneAsk, AlonePart, AloneStarted, AloneTell, PermissionNow } from '../../plug/alone';
import type { Reading } from '../services';
import { has, live, LOADING, map, perKey, type Answer, type Get, type Store } from '../store';
import { movesInto, wrongWith, type Allowed } from './may-sign';
import { AWAY, isLost, isSaid, OFF_HERE, OTHER, OVER, SILENT, wordsAtStart, wordsOf, type Failure } from './said';
import { freeOf, moneyOf, nowOf, resultOf, runOf } from './shape';

type Signature = z.input<typeof strategyRunSignedSchema>;
/** The exchange behind the app, as it says itself. */
export interface Venue {
  readonly id: string;
  readonly chainId: number;
  /** Whom our fee goes to, and the most it may be. Null: there is none. */
  readonly fee: { readonly to: string; readonly mostBps: Dec } | null;
}
export interface AloneDeps {
  readonly api: () => Pick<ApiClient, 'call' | 'scopedRest'>;
  readonly userId: Store<string | null>;
  /** The wallet that is open in this tab. */
  readonly address: Store<string | null>;
  /** The accounts beside their own that the exchange lists for the open wallet. */
  readonly accounts: (get: Get) => Answer<readonly string[]>;
  readonly venue: () => Venue | null;
  readonly sign: (request: SignRequest, chainId: number) => Promise<SignResult>;
  readonly read: <T>(
    key: string,
    load: (signal: AbortSignal) => Promise<ApiResult<T>>,
    everyMs: number,
    retryMs: number,
  ) => Store<Reading<T>>;
  readonly again: (...keys: string[]) => void;
  /** Whether the service for a person's own wallet runs beside the app. Null: nobody can say. */
  readonly wallets: Store<boolean | null>;
  /** The last that was read there: a wallet of theirs still did something by itself. It goes on doing that while our service for it is away. */
  readonly walletActs: Store<Known<boolean>> & { set(next: boolean): void };
  /** What was begun here and isn't done yet. */
  readonly asks: Store<Known<readonly AloneAsk[]>> & {
    set(next: readonly AloneAsk[]): void;
    /** Takes what another tab wrote a moment ago. */
    look(): void;
  };
  /** Has the open wallet end what only it can end. */
  readonly endWallet: (elsewhere: boolean) => Promise<{ readonly ok: true } | Refused>;
  readonly wait?: (ms: number) => Promise<void>;
}
type Typed = NonNullable<z.output<(typeof STRATEGY_RUNS_START)['output']>['sign']>['typedData'];
type Listed = z.output<(typeof STRATEGY_RUNS_LIST)['output']>['runs'][number];

const LOOK_MS = 10_000;
const RETRY_MS = 3_000;
/** What it makes, while somebody looks at it. A trade closes at the exchange, so a page that is slower than this shows an amount that is over. */
const RUNS_MS = 4_000;
/** As often, or the page counts a trade as open whose money it already shows. */
const RESULT_MS = RUNS_MS;
/** A line beside a total, on pages that are open all day. A press here asks at once. */
const MONEY_MS = 60_000;
/** Between a signature and the next one the exchange has to answer. */
const AGAIN_MS = [600, 1_500, 3_000] as const;
/** So long our service gets to settle what an idea sent before it was stopped. */
const SETTLES_MS = [600, 1_500, 3_000, 5_000] as const;
/** Four signatures, and a lost answer after each of them. */
const MOST_ROUNDS = 16;
/** In a thin market one order can close a part only. So often the wallet is asked in one press. */
const MOST_CLOSES = 3;
const PACE = 6;
const SIGNED_OUT = { missing: 'unread', why: 'Sign in first.', over: true } as const;

export function createAlone(deps: AloneDeps): AlonePart {
  const { api, userId, address } = deps,
    wait = deps.wait ?? sleep;
  const key = (user: string, what: string): string => `alone:${user}:${what}`;
  // An answer that is older than a failure of the same question says nothing about now: whoever may still trade isn't called off by it.
  const fresh = <T>(one: Reading<T>): Answer<T> =>
    one.failure ? { missing: 'unread', why: AWAY } : one.data ? { value: one.data, at: one.at } : LOADING;
  const kept = <T>(one: Reading<T>): Answer<T> =>
    one.data
      ? { value: one.data, at: one.at, ...(one.failure ? { late: true } : {}) }
      : one.failure
        ? { missing: 'unread', why: AWAY }
        : LOADING;

  const nowRead = perKey((user) =>
    deps.read(key(user, 'now'), (signal) => api().call(STRATEGY_RUNS_NOW, {}, { signal }), RUNS_MS, RETRY_MS),
  );
  const listRead = perKey((user) =>
    deps.read(key(user, 'runs'), (signal) => api().call(STRATEGY_RUNS_LIST, {}, { signal }), RUNS_MS, RETRY_MS),
  );
  /**
   * Whether a start that waits here still can go on. It has a name of its own: the total on every page asks for the same list, whoever asks for one
   * first brings its reader, and then nothing would look after these.
   */
  const waitingRead = perKey((user) =>
    deps.read(
      key(user, 'waiting'),
      async (signal): Promise<ApiResult<{ readonly ended: number }>> => {
        // Read the tab's snapshot before the network request. A later write in a
        // different tab is delivered by its own storage event.
        deps.asks.look();
        if (!asks().some((one) => one.assistant)) return { ok: true, data: { ended: 0 } };
        const runs = await api().call(STRATEGY_RUNS_LIST, {}, { signal });
        if (!runs.ok) return runs;
        const ended = userId.read() === user ? (await clearEnded(runs.data.runs)).size : 0;
        if (ended > 0) refresh();
        return { ok: true, data: { ended } };
      },
      LOOK_MS,
      RETRY_MS,
    ),
  );
  const moneyRead = perKey((user) =>
    deps.read(key(user, 'money'), (signal) => api().call(STRATEGY_RUNS_LIST, {}, { signal }), MONEY_MS, LOOK_MS),
  );
  const actingRead = perKey((user) =>
    deps.read(
      key(user, 'wallets'),
      async (signal) => {
        const answer = await api().scopedRest('onchain', ACTING_READ.path, ACTING_READ.output, { method: 'GET', signal });
        if (answer.ok && userId.read() === user) {
          const does = answer.data.wallets.some((w) => !w.known || w.runs.length + w.elsewhere.length > 0),
            did = deps.walletActs.read();
          if (!('value' in did) || did.value !== does) deps.walletActs.set(does);
        }
        return answer;
      },
      LOOK_MS,
      RETRY_MS,
    ),
  );
  const resultRead = perKey((of) => {
    const [user = '', id = ''] = of.split(' ');
    return deps.read(
      key(user, `result:${id}`),
      (signal) => api().call(STRATEGY_RUNS_RESULT, { runId: id }, { signal }),
      RESULT_MS,
      RETRY_MS,
    );
  });
  const refresh = (id?: string): void => {
    const user = userId.read();
    if (user !== null) deps.again(...['now', 'runs', 'money', 'wallets', ...(id ? [`result:${id}`] : [])].map((what) => key(user, what)));
  };
  const mine = <T>(of: (get: Get, user: string) => Answer<T>) =>
    live(
      (get) => `${get(userId) ?? ''} ${get(address) ?? ''}`,
      (get): Answer<T> => {
        const user = get(userId);
        return user === null ? SIGNED_OUT : of(get, user);
      },
    );

  // ---- what was begun here
  const asks = (): readonly AloneAsk[] => {
    const now = deps.asks.read();
    return 'value' in now ? now.value : [];
  };
  // All tabs write the same list, so each looks before it writes.
  const keep = (ask: AloneAsk): void => {
    deps.asks.look();
    deps.asks.set([...asks().filter((one) => one.test !== ask.test), ask]);
  };
  const drop = (id: string): void => {
    deps.asks.look();
    if (asks().some((one) => one.id === id)) deps.asks.set(asks().filter((one) => one.id !== id));
  };

  // Before an account opens the browser can have a draft with no run. A missing run alone proves nothing.
  // Ask about the job too, both on a fresh visit to Lab and on the next Start.
  // One that nobody can go on with ends here, or it would stand in the way of the next one for ever. The answer: the runs that ended with it.
  async function clearEnded(runs: readonly Listed[]): Promise<ReadonlySet<string>> {
    const ended = new Set<string>(),
      owner = userId.read(),
      stateOf = (ask: AloneAsk) => runs.find((run) => run.runId === ask.id)?.state;
    // A prior stop may have succeeded despite its missing reply.
    for (const ask of asks()) if (ask.assistant?.stopping && stateOf(ask) === 'over') drop(ask.id);
    const pending = asks().filter((one) => one.assistant && (stateOf(one) ?? 'waiting') === 'waiting');
    if (!owner || !pending.length) return ended;
    const inbox = await api()
      .call(IDENTITY_ASSISTANT_LIST, undefined)
      .catch(() => null);
    if (userId.read() !== owner || !inbox?.ok) return ended;
    for (const ask of pending) {
      const job = inbox.data.jobs.find((one) => one.id === ask.id);
      const stopping = ask.assistant?.stopping;
      if (!stopping) {
        // Absence from the recent page is not a decision about an older job.
        if (!inbox.data.enabled || (!job && inbox.data.jobs.length >= 20)) continue;
        if (job?.state === 'open' && !job.stopped && Date.parse(ask.assistant!.until) > Date.now()) continue;
      }
      if (stateOf(ask) && (job || stopping)) {
        // Remember the decision across a reload, even if the job later falls
        // off the first page or the reply never reaches this browser.
        deps.asks.look();
        if (!asks().some((one) => one.id === ask.id)) continue;
        if (!stopping) keep({ ...ask, assistant: { ...ask.assistant!, stopping: true } });
        const answer = await api()
          .call(STRATEGY_RUNS_STOP, { runId: ask.id, positions: 'close' })
          .catch(() => null);
        if (userId.read() !== owner) return ended;
        if (!answer?.ok) continue;
        ended.add(ask.id);
      } else if (stopping) continue;
      drop(ask.id);
    }
    return ended;
  }

  // Another tab of this browser began or finished one: this one shows it too, before somebody begins it a second time here.
  if (typeof window !== 'undefined')
    window.addEventListener('storage', ({ key: of }) => {
      if (of !== null && !of.endsWith('.alone-asks')) return;
      deps.asks.look();
      refresh();
    });

  const no = (words: string, begun = false): AloneStarted => ({ is: 'no', words, begun });
  /** One of this idea stands that they didn't see here. */
  const stands = (state: Listed['state']): AloneStarted =>
    no(
      `This idea ${state === 'running' ? 'trades by itself already' : 'was begun already and waits for your wallet'}: you started it in another tab or on another device. Nothing more was started.`,
    );
  /** One signature, after everything in it was held against what the person read. */
  async function signed(
    typed: Typed,
    allowed: Allowed,
    by: { owner: string; venue: Venue; /** What that leaves as it is. */ so: string },
  ): Promise<{ signature: string } | { words: string }> {
    const wrong = wrongWith(typed as Parameters<typeof wrongWith>[0], allowed, { owner: by.owner, venue: by.venue.id });
    if (wrong) return { words: wrong };
    const a = await deps.sign(
      { kind: 'typedData', typedData: walletTypedData(typed as Parameters<typeof walletTypedData>[0]) },
      by.venue.chainId,
    );
    if (a.status === 'signed') return { signature: a.signature };
    if (a.status === 'rejected') return { words: `You turned it down in your wallet, so ${by.so}.` };
    return { words: a.status === 'failed' ? a.message : `Your wallet didn’t sign it, so ${by.so}.` };
  }

  /**
   * What a wallet signed here, by wallet and exact message. Whatever the answer to it was, the same message is never put before the wallet a second time:
   * the service asks for it again as long as it hasn't done its work, and then gets this one. Another person starts with none.
   */
  let signatures: { readonly user: string; readonly by: Map<string, Signature> } | null = null;
  const signedBy = (user: string): Map<string, Signature> => {
    if (signatures?.user !== user) signatures = { user, by: new Map() };
    return signatures.by;
  };
  const messageOf = (owner: string, sign: { readonly actionKey: string; readonly digest: string }): string =>
    [owner, sign.actionKey, sign.digest].join(' ');
  async function begin(ask: AloneAsk, tell: AloneTell): Promise<AloneStarted> {
    const [user, owner, venue] = [userId.read(), address.read(), deps.venue()];
    // Something of it can stand from an earlier press, its money too. It goes on under the same number until our service says that it is over.
    const existing = asks().find((one) => one.id === ask.id);
    if (existing?.assistant?.stopping) return no('Waiting for confirmation that this idea stopped.', true);
    let begun = !!existing;
    if (user === null) return no('Sign in first.', begun);
    if (owner === null) return no('Open your wallet first.', begun);
    if (venue === null) return no('The exchange couldn’t be asked right now. Try again in a moment.', begun);
    const changed = (): boolean => userId.read() !== user || address.read() !== owner;
    // Another tab may have begun one for this test since this form was opened. Its number stays the only one, or its money would have no way on.
    deps.asks.look();
    if (!ask.assistant && (ask.id[14] === '8' || asks().some((one) => one.id === ask.id && one.assistant)))
      return no(
        'You chose the limits and end time in Your AI. If you can’t continue there, choose “Take it back” beside the test in Lab.',
        true,
      );
    const other = asks().find((one) => one.test === ask.test && one.id !== ask.id);
    // That they want another one beside those that stand was said with the first press, and it goes for the whole start.
    const beside = ask.beside ?? asks().find((one) => one.id === ask.id)?.beside ?? [],
      whole: AloneAsk = beside.length > 0 ? { ...ask, beside } : ask;
    if (!other) keep(whole);
    if (!begun) {
      // One that finished in another tab, or was begun on another device, is asked for now. The list on this page can be older than that.
      const listed = await api().call(STRATEGY_RUNS_LIST, {});
      if (changed()) return no(OTHER);
      if (!listed.ok)
        return no(isSaid(listed) ? wordsOf(listed) : 'Nobody can say right now whether this idea trades already, so nothing was started.');
      const ended = other?.assistant ? await clearEnded(listed.data.runs) : new Set<string>();
      if (changed()) return no(OTHER);
      if (other) {
        const state = listed.data.runs.find((one) => one.runId === other.id)?.state;
        deps.asks.look();
        if ((!state || state === 'waiting') && asks().some((one) => one.test === ask.test && one.id !== ask.id))
          return no(
            'You began this in another tab already, so nothing more was started. It stands here now with the amounts from there. Go on with that one.',
            true,
          );
        // Another device finished that one, and this browser never heard of it.
        keep(whole);
      }
      const first = listed.data.runs.find(
        (one) =>
          one.testId === ask.test && one.state !== 'over' && one.runId !== ask.id && !beside.includes(one.runId) && !ended.has(one.runId),
      );
      if (first) return stands(first.state);
    }
    const call = (with_: Signature | null) =>
      api().call(STRATEGY_RUNS_START, {
        runId: ask.id,
        ...(ask.assistant && { assistantJob: ask.id, endsAt: ask.assistant.until }),
        owner,
        name: ask.name,
        symbol: `${ask.coin}-PERP`,
        intervalMs: ask.candleMs,
        money: ask.money,
        orderValue: ask.each,
        stopPercent: ask.stop,
        source: 'strategy',
        testId: ask.test,
        beside: [...beside],
        named: ask.named.map((one) => (one === 'candle' ? 'interval' : 'size')),
        yes:
          (ask.accepts ?? null) === null && !ask.bigger
            ? null
            : { testId: ask.test, verdict: ask.accepts, size: ask.bigger ? { money: ask.money, orderValue: ask.each } : null },
        limits: {
          maxOrder: ask.each,
          maxOpen: ask.limits.open,
          maxLeverage: ask.limits.times,
          dailyLoss: ask.limits.day,
          totalLoss: ask.limits.total,
          ordersPerMinute: ask.assistant?.ordersPerMinute ?? PACE,
          markets: [`${ask.coin}-PERP`],
        },
        signed: with_,
      });
    const done = signedBy(user);
    let signature: Signature | null = null,
      misses = 0;
    for (let round = 0; round < MOST_ROUNDS; round += 1) {
      const answer: Awaited<ReturnType<typeof call>> = await call(signature);
      if (changed()) return no(OTHER, begun);
      if (!answer.ok) {
        // The same call with the same signature is the question "did that work?".
        if (isLost(answer)) {
          const ms = AGAIN_MS[misses++];
          if (ms === undefined)
            return signature === null && isSaid(answer) ? no(wordsOf(answer), begun) : { is: 'unanswered', words: SILENT };
          await wait(ms);
          if (changed()) return no(OTHER, begun);
          continue;
        }
        if (OVER.has(answer.code ?? '')) {
          drop(ask.id);
          return no(wordsOf(answer));
        }
        return no(wordsAtStart(answer, begun), begun);
      }
      const { run, sign, test } = answer.data;
      // Pressed on two devices at once: our service stored the other one, so this start stands nowhere and moved no money.
      if (run && run.runId !== ask.id) {
        drop(ask.id);
        return stands(run.state);
      }
      begun ||= run !== null || (sign !== null && sign.step !== 'open_account');
      if (test?.needsYes) return { is: 'asks', verdict: test.verdict, says: test.says, big: test.isSizeFar, begun };
      if (run?.state === 'over') {
        drop(ask.id);
        return no(run.ended ? `It is over already. ${run.ended.words}` : 'It is over already. Begin it again from its test.');
      }
      if (!sign) {
        if (run?.state === 'running') {
          drop(ask.id);
          return { is: 'trades', id: ask.id };
        }
        // Everything is signed, and the exchange hasn't said yes yet.
        await wait(AGAIN_MS[1]);
        if (changed()) return no(OTHER, begun);
        signature = null;
        continue;
      }
      const before = done.get(messageOf(owner, sign));
      if (before) {
        // It hasn't done its work yet. Right after it was brought, that takes a moment.
        if (signature === before) {
          const ms = AGAIN_MS[misses++];
          if (ms === undefined) return { is: 'unanswered', words: SILENT };
          await wait(ms);
          if (changed()) return no(OTHER, begun);
        }
        signature = before;
        continue;
      }
      misses = 0;
      const account = run?.account ?? '';
      const allowed: Allowed | null =
        sign.step === 'open_account'
          ? { step: 'open_account' }
          : sign.step === 'app_fee'
            ? venue.fee && { step: 'app_fee', account, builder: venue.fee.to, mostBps: venue.fee.mostBps }
            : sign.step === 'move_money'
              ? { step: 'move_money', account, most: ask.money }
              : { step: 'let_it_trade', account };
      if (!allowed) return no('What your wallet would sign isn’t what you were shown. Nothing was signed.', begun);
      tell(sign.step, sign.step === 'move_money' ? (movesInto(sign.typedData as Parameters<typeof movesInto>[0]) ?? undefined) : undefined);
      const by = await signed(sign.typedData, allowed, { owner, venue, so: 'it doesn’t trade' });
      if ('words' in by) return no(by.words, begun);
      if (changed()) return no(OTHER, begun);
      begun = true;
      signature = { actionKey: sign.actionKey, signature: { digest: sign.digest, signature: by.signature, signedBy: owner } };
      done.set(messageOf(owner, sign), signature);
    }
    return { is: 'unanswered', words: SILENT };
  }
  /** One press at a time: a second one on the same form is the first one. */
  const going = new Map<string, Promise<AloneStarted>>();
  /** All tabs of a browser share this, so a test is being started in one of them at a time, however quick somebody is. */
  const inOneTab = async (ask: AloneAsk, work: () => Promise<AloneStarted>): Promise<AloneStarted> => {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!locks) return work();
    return locks.request(`alone-start:${userId.read() ?? ''}:${ask.test}`, { ifAvailable: true }, (held) =>
      held
        ? work()
        : no('It is being started in another tab right now, so nothing was started here. Go on there, or close that tab first.', true),
    );
  };
  const start = (ask: AloneAsk, tell: AloneTell): Promise<AloneStarted> => {
    const now =
      going.get(ask.id) ??
      inOneTab(ask, () => begin(ask, tell))
        .then((end) => {
          // Nothing of it stands anywhere, so it is no longer something to go on with.
          if ((end.is === 'no' || end.is === 'asks') && !end.begun) drop(ask.id);
          return end;
        })
        .finally(() => {
          going.delete(ask.id);
          refresh(ask.id);
        });
    going.set(ask.id, now);
    return now;
  };

  /** Something that only turns things off, so a lost answer is asked for again. */
  async function off(ask: () => Promise<ApiResult<unknown>>, id?: string): Promise<AloneAnswer> {
    const user = userId.read();
    try {
      for (const ms of [...AGAIN_MS, null]) {
        const answer = await ask();
        if (userId.read() !== user) return { ok: false, words: OTHER };
        if (answer.ok) return { ok: true };
        // It was begun here and never came to stand there, so there is nothing to end but the form.
        if (answer.code === 'quant.run_not_found' && asks().some((one) => one.id === id)) return { ok: true };
        if (!isLost(answer)) return { ok: false, words: wordsOf(answer) };
        if (ms !== null) await wait(ms);
      }
      return { ok: false, words: 'No answer came, so nobody can say that it stopped. Press again.' };
    } finally {
      refresh(id);
    }
  }

  type Asked = Pick<NonNullable<z.output<(typeof STRATEGY_RUNS_START)['output']>['sign']>, 'actionKey' | 'digest' | 'typedData'>;
  /** What our service asks the wallet for next about one that stands already. `so`: what stays as it is if the wallet doesn't sign. */
  type Next = { readonly sign: Asked; readonly allowed: Allowed; readonly so: string } | { readonly end: AloneAnswer } | null;
  /** One signature after the other until nothing is left to sign (`next` says null). Each is asked for once, whatever became of the answer to it. */
  async function settle<T>(
    id: string,
    call: (run: Listed, with_: Signature | null) => Promise<ApiResult<T>>,
    {
      next,
      no: said,
    }: { next: (run: Listed, data: T) => Next | Promise<Next>; no?: (answer: Failure, isSigned: boolean) => string | null },
  ): Promise<AloneAnswer> {
    const [user, owner, venue] = [userId.read(), address.read(), deps.venue()];
    if (user === null || owner === null) return { ok: false, words: 'Open your wallet first.' };
    if (venue === null) return { ok: false, words: 'The exchange couldn’t be asked right now. Try again in a moment.' };
    const changed = (): boolean => userId.read() !== user || address.read() !== owner,
      done = signedBy(user);
    // What the wallet signs is held against this, so it is asked for now: a press right before it may have ended the idea.
    const list = await api().call(STRATEGY_RUNS_LIST, {});
    if (changed()) return { ok: false, words: OTHER };
    const run = (list.ok ? list.data : listRead(user).read().data)?.runs.find((one) => one.runId === id);
    if (!run) return { ok: false, words: list.ok ? 'It isn’t there any more.' : wordsOf(list) };
    let signature: Signature | null = null,
      misses = 0;
    try {
      for (let round = 0; round < MOST_ROUNDS; round += 1) {
        if (changed()) return { ok: false, words: OTHER };
        const answer: ApiResult<T> = await call(run, signature);
        if (changed()) return { ok: false, words: OTHER };
        if (!answer.ok) {
          const ms = isLost(answer) ? AGAIN_MS[misses++] : undefined;
          if (ms === undefined)
            return {
              ok: false,
              words:
                isLost(answer) && !(signature === null && isSaid(answer))
                  ? SILENT
                  : (said?.(answer, signature !== null) ?? wordsOf(answer)),
            };
          await wait(ms);
          continue;
        }
        const then = await next(run, answer.data);
        if (changed()) return { ok: false, words: OTHER };
        if (then === null) return { ok: true };
        if ('end' in then) return then.end;
        const { sign, allowed, so } = then,
          before = done.get(messageOf(owner, sign));
        // The same question again means that its answer hasn't arrived: it isn't signed twice.
        if (before) {
          const ms = signature === before ? AGAIN_MS[misses++] : 0;
          if (ms === undefined) return { ok: false, words: SILENT };
          if (ms > 0) await wait(ms);
          signature = before;
          continue;
        }
        misses = 0;
        const by = await signed(sign.typedData, allowed, { owner, venue, so });
        if ('words' in by) return { ok: false, words: by.words };
        signature = { actionKey: sign.actionKey, signature: { digest: sign.digest, signature: by.signature, signedBy: owner } };
        done.set(messageOf(owner, sign), signature);
      }
      return { ok: false, words: SILENT };
    } finally {
      refresh(id);
    }
  }
  async function bringBack(id: string, closes = false): ReturnType<AlonePart['bringBack']> {
    let moved: Dec | null = null;
    let permission: PermissionNow | undefined;
    const closed = new Set<string>();
    /** What it holds there, as our list says it: what the wallet signs is held against that. Right after a stop the list can lack it for a moment. */
    const heldBy = async (run: Listed, symbol: string) => {
      const of = (one: Listed | undefined) => one?.open?.find((held) => held.symbol === symbol);
      let held = of(run);
      for (const ms of AGAIN_MS) {
        if (held) break;
        await wait(ms);
        const list = await api().call(STRATEGY_RUNS_LIST, {});
        if (list.ok) held = of(list.data.runs.find((one) => one.runId === id));
      }
      return held;
    };
    const user = userId.read();
    /** Right after a stop our service still settles what the idea had sent, and says so for a few seconds. */
    const isSettling = (answer: ApiResult<unknown>): boolean => !answer.ok && closes && answer.code === 'quant.signal_account_in_use';
    const done = await settle(
      id,
      async (run, with_) => {
        const ask = () => api().call(STRATEGY_RUNS_BRING_BACK, { runId: id, signed: with_, closes: closes || run.needsThem === true });
        let answer = await ask();
        for (const ms of SETTLES_MS) {
          if (!isSettling(answer)) break;
          await wait(ms);
          // Whoever is there now gets nothing of the one before. The loop around this says so.
          if (userId.read() !== user) break;
          answer = await ask();
        }
        return answer;
      },
      {
        no: (answer) =>
          isSettling(answer) ? 'What it sent last is still being settled, so nothing was signed. Press again in a moment.' : null,
        next: async (run, { amount, sign, closing, takesBack, permission: stands }) => {
          if (sign && takesBack) {
            permission = 'gone';
            return {
              sign,
              allowed: { step: 'take_back', account: run.account, agent: takesBack.agent },
              so: `${moved === null ? '' : 'its money is back, and '}the permission stays at the exchange, where nothing uses it`,
            };
          }
          if (stands) permission = stands;
          if (sign && closing) {
            const held = await heldBy(run, closing.symbol);
            closed.add(sign.actionKey);
            if (!held || closed.size > MOST_CLOSES)
              return { end: { ok: false, words: 'Something of its trade is still open. Press again.' } };
            return {
              sign,
              allowed: { step: 'close', account: run.account, held, fee: deps.venue()?.fee ?? null },
              so: 'its trade stays open',
            };
          }
          if (!sign || amount === null) return null;
          moved = amount;
          return {
            sign,
            allowed: { step: 'bring_back', account: run.account, amount },
            so: `${closed.size ? 'its trade is closed, and ' : ''}its money stays where it is`,
          };
        },
      },
    );
    return done.ok ? { ok: true, amount: moved, ...(permission && { permission }) } : done;
  }
  const renew = (id: string): Promise<AloneAnswer> =>
    settle(id, (_, with_) => api().call(STRATEGY_RUNS_RENEW, { runId: id, signed: with_ }), {
      next: (run, { sign }) =>
        sign && { sign, allowed: { step: 'let_it_trade', account: run.account }, so: 'it may trade no longer than before' },
      no: ({ code }, isSigned) =>
        isSigned && code === 'quant.live_request_invalid'
          ? 'The exchange didn’t take that signature, so nothing changed. Press again for a new one.'
          : null,
    });

  const wallets = (get: Get, user: string): Answer<ActingView | 'none'> => {
    const [runs, did] = [get(deps.wallets), get(deps.walletActs)];
    if (runs) return fresh(get(actingRead(user)));
    return runs === null || !('value' in did) || did.value ? { missing: 'unread', why: AWAY } : { value: 'none', at: Date.now() };
  };
  return {
    may: mine((get, user) => map(kept(get(nowRead(user))), (now) => ({ start: now.canStart, mostEach: now.largestOrder }))),
    now: mine((get, user) => {
      const [ours, theirs] = [fresh(get(nowRead(user))), wallets(get, user)];
      // While one of them is still on its way for the first time, nothing is said yet. One that can't be read is said beside the other.
      if (ours === LOADING || theirs === LOADING) return LOADING;
      return {
        value: nowOf(has(ours) ? ours.value : null, has(theirs) ? theirs.value : null, get(address)),
        at: Math.min(has(ours) ? ours.at : Date.now(), has(theirs) ? theirs.at : Date.now()),
      };
    }),
    runs: mine((get, user) => {
      get(waitingRead(user));
      return map(kept(get(listRead(user))), ({ runs }) =>
        runs.map((one) => runOf(one, runs)).sort((a, b) => (b.began ?? Infinity) - (a.began ?? Infinity)),
      );
    }),
    money: live(
      (get) => get(userId) ?? '',
      (get) => {
        const user = get(userId),
          one = user === null ? null : get(moneyRead(user));
        // Nobody is signed in, or no idea can trade by itself here at all: that is nothing, and not something nobody could read.
        if (one === null || (!one.data && OFF_HERE.has(one.failure?.code ?? ''))) return { value: null, at: Date.now() };
        return map(kept(one), ({ runs }) => moneyOf(runs));
      },
    ),
    free: mine((get, user) => {
      const runs = fresh(get(listRead(user)));
      // Without one that is over there is no account to take over, whatever the exchange lists.
      if (!has(runs) || !runs.value.runs.some((one) => one.state === 'over')) return map(runs, () => []);
      return map(deps.accounts(get), (accounts) => freeOf(runs.value.runs, accounts));
    }),
    result: perKey((id) => mine((get, user) => map(kept(get(resultRead(`${user} ${id}`))), resultOf))),
    begun: (test) => (userId.read() === null ? null : (asks().find((one) => one.test === test) ?? null)),
    start,
    stop: async (id, closes) => {
      const done = await off(() => api().call(STRATEGY_RUNS_STOP, { runId: id, positions: closes ? 'close' : 'keep' }), id);
      if (done.ok) drop(id);
      return done;
    },
    async stopAll(closes) {
      // A slow inbox must never delay asking the exchange to stop.
      const owner = userId.read();
      const trading = off(() => api().call(STRATEGY_RUNS_STOP_ALL, { positions: closes ? 'close' : 'keep' }));
      const drafts = api()
        .call(IDENTITY_ASSISTANT_DECIDE, { action: 'stop' })
        .then((answer) => answer.ok && answer.data.ok)
        .catch(() => false);
      const [stopped, cleared] = await Promise.all([trading, drafts]);
      if (owner !== userId.read()) return { ok: false, words: OTHER };
      if (cleared) return stopped;
      return {
        ok: false,
        words: (stopped.ok ? '' : stopped.words + ' ') + 'Couldn’t confirm that your AI disconnected. Check Keys in your account.',
      };
    },
    async endWallet(elsewhere) {
      const done = await deps.endWallet(elsewhere).catch((): Refused => ({ refused: 'next.failed', words: SILENT }));
      refresh();
      return 'ok' in done ? { ok: true } : { ok: false, words: done.words };
    },
    renew,
    bringBack,
  };
}

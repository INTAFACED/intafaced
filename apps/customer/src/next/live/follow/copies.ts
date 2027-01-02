/**
 * Following a trader with practice money. Two services know a part each: ours for traders writes down whom, by which answer and with which yes
 * (`FOLLOW_MAKE`), and one of the runs that trade ideas trades it, on an account of the person's own. Both carry the number the press was given, so the
 * same press again finds what the first one did. Only a press starts or stops anything.
 */
import { FOLLOW_BESIDE, FOLLOW_GET, FOLLOW_MAKE, type Follow } from '@intafaced/follow-contract';
import {
  STRATEGY_RUNS_LIST,
  STRATEGY_RUNS_NOW,
  STRATEGY_RUNS_RESULT,
  STRATEGY_RUNS_START,
} from '@intafaced/contracts/trade-strategy-runs-procedures';
import { sleep } from '@intafaced/contracts/sleep';
import type { ZodType } from 'zod';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { cmp } from '../../base/dec.ts';
import { someRead, type SomeRead } from '../../base/known.ts';
import type { Dec, Known } from '../../plug';
import type { AlonePart, AloneStarted, AloneStep } from '../../plug/alone';
import type { CopyAsk, CopyBeside, FollowCopies, FollowCopy } from '../../plug/follow-copy';
import { GONE, isLost, SILENT, wordsAtStart, wordsOf, type Failure } from '../alone/said';
import { holdsOf, permissionOf, type RunView } from '../alone/run';
import { AGAIN_MS, createSigning, hasRun, inOneTab, no, type SigningDeps } from '../alone/signing';
import { asksItsTrades, isUnread, madeInAll, OFF_HERE, worthOf, type Result } from '../money/ideas';
import { madeKey, OVER_MS } from '../money/ideas-reads';
import type { Reading } from '../services';
import { has, live, LOADING, map, perKey, type Answer, type Get, type Store } from '../store';
import { AWAY, noOf } from './said';
import { termsOf } from './shape';

/** What was begun here and doesn't trade yet: its number, and the answer it rests on. */
export interface CopyBegun {
  readonly id: string;
  readonly look: string;
}
export interface CopiesDeps extends Omit<SigningDeps, 'userId' | 'wait'> {
  readonly api: () => Pick<ApiClient, 'call' | 'scopedRest'>;
  readonly userId: Store<string | null>;
  readonly read: <T>(
    key: string,
    load: (signal: AbortSignal) => Promise<ApiResult<T>>,
    everyMs: number,
    retryMs: number,
  ) => Store<Reading<T>>;
  readonly again: (...keys: string[]) => void;
  /** Every run of theirs, by the same read as the page of an idea, so that both show one figure. */
  readonly runs: (user: string) => Store<Reading<{ readonly runs: readonly RunView[] }>>;
  /** Ends a run, lets it go on and brings its money back: that is one thing, whoever says what it trades. */
  readonly alone: Pick<AlonePart, 'stop' | 'bringBack' | 'renew'>;
  readonly asks: Store<Known<readonly CopyBegun[]>> & { set(next: readonly CopyBegun[]): void; look(): void };
  /** Tells whoever counts all their money that this amount leaves for the copy, and whether it arrived. */
  readonly moves: (id: string, amount: Dec) => { leaves(): void; ends(arrived: boolean): void };
  readonly wait?: (ms: number) => Promise<void>;
}

const MAY_MS = 4_000;
const RETRY_MS = 3_000;
/** How far their trades are read. A copy says so once that is minutes old. */
const FOLLOW_MS = 10_000;
/** One that is over changes no more. */
const STILL_MS = 10 * 60_000;
const BESIDE_MS = 10_000;
/** So many that are over are shown. One with money in it always is. */
const MOST_OVER = 20;
const SIGNED_OUT = { missing: 'unread', why: 'Sign in first.', over: true } as const;
const RUNS_AWAY = 'What copies for you can’t be read right now, so nobody can say that nothing trades.';
const UNREAD_BESIDE = 'What your copy did can’t be laid beside the page right now.';
const NOT_SHOWN = 'What would be followed isn’t what you were shown. Nothing was started. Read them again first.';
/** The last copy of the same trader still sells what it held, or an order of it has no answer yet: a second one now would hold twice of what they said yes to. */
const STILL_CLOSING =
  'Your last copy of them still holds something, or waits to hear what became of an order. Nothing more was started. Close what it holds, then begin again.';
const SAID: Readonly<Record<string, string>> = {
  'follow.look_not_found': 'The answer about them isn’t there any more. Read them again first.',
  'follow.look_not_ready': 'Wait for the answer about them first.',
  'follow.yes_differs': 'The answer about them has changed. Look at it again before you follow them.',
  'follow.follow_differs': 'That one stands for another trader already. Press again to begin a new one.',
  'follow.too_many_traders':
    'So many traders are followed here right now that a copy of one more would come too late. Nothing was started. Try again later.',
  'follow.too_many_follows': 'You began many of these today. Try again tomorrow.',
  'follow.follow_not_found': 'It isn’t there any more.',
  'quant.copy_still_closing': STILL_CLOSING,
  'quant.live_run_reused': 'This was begun with other numbers already. Nothing more was started. Press again to begin a new one.',
};

const sameText = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
export const nameOf = (address: string): string => `Follows ${address.slice(0, 6)}…${address.slice(-4)}`;

/** What a copy still has on its account once it is over. Null: nothing. `unread`: there can be some, and nobody can say how much right now. */
function leftOf(r: RunView, all: readonly RunView[]): Dec | 'unread' | null {
  const worth = worthOf(r);
  // Less than a cent isn't something to bring home.
  if (worth !== null) return cmp(worth, '0.01') >= 0 ? worth : null;
  return isUnread(r, all) ? 'unread' : null;
}
/** So many of their last trades stand beside a copy. */
const THEIRS_TOLD = 3;
/** `result`: what its trades made, where the list needs it (`asksItsTrades`). */
export function copyOf(r: RunView, all: readonly RunView[], follow: Follow, result: Pick<Result, 'net'> | null): FollowCopy {
  const total = madeInAll(r, all, result),
    when = (iso: string | null): number | null => (iso === null ? null : Date.parse(iso));
  return {
    id: r.runId,
    look: follow.lookId,
    address: follow.address,
    terms: termsOf(follow.terms),
    state: r.state,
    closing: r.state === 'over' && (r.isClosing || r.isOnItsWay),
    holds: holdsOf(r),
    made: total === null ? null : { total },
    left: leftOf(r, all),
    permission: permissionOf(r),
    needsThem: r.needsThem === true,
    began: when(r.startedAt),
    ended: when(r.stoppedAt),
    why: r.ended?.words ?? follow.over?.words ?? null,
    sees: r.sees ? { upTo: Date.parse(r.sees.upTo), opens: r.sees.opens } : null,
    theirs: follow.trades.slice(0, THEIRS_TOLD).map(({ id, market: coin, side, size, price, tradedAt, hold, why }) => ({
      id,
      coin,
      side,
      size,
      price,
      at: Date.parse(tradedAt),
      isPassed: hold === null,
      why,
      did: r.did?.find((one) => one.id === id) ?? null,
    })),
  };
}

/** One of them stands that they didn't see here. */
const standsWords = (state: string): string =>
  state === 'running'
    ? 'You follow them already: you began it in another tab or on another device. Nothing more was started.'
    : 'You began to follow them in another tab or on another device, and it waits for your wallet there. Nothing more was started.';

export function createCopies(deps: CopiesDeps): FollowCopies {
  const { api, userId, address, read, asks } = deps,
    wait = deps.wait ?? sleep,
    signing = createSigning({ userId, address, venue: deps.venue, sign: deps.sign, wait });
  type Call = { readonly method: 'GET' | 'POST'; readonly path: string; readonly output: ZodType };
  type Out<R extends Call> = R['output'] extends ZodType<infer T> ? T : never;
  const rest = <R extends Call>(record: R, how: { readonly id?: string; readonly body?: unknown; readonly signal?: AbortSignal }) =>
    api().scopedRest('follow', record.path.replace(':id', encodeURIComponent(how.id ?? '')), record.output as ZodType<Out<R>>, {
      method: record.method,
      ...(how.body === undefined ? {} : { body: how.body }),
      ...(how.signal ? { signal: how.signal } : {}),
    }) as Promise<ApiResult<Out<R>>>;

  // The same key as the page of an idea asks by.
  const mayRead = perKey((user) => read(`alone:${user}:now`, (signal) => api().call(STRATEGY_RUNS_NOW, {}, { signal }), MAY_MS, RETRY_MS));
  const followRead = perKey((of) => {
    const [user = '', id = '', is = ''] = of.split(' ');
    return read(
      `follow:${user}:copy:${id}:${is}`,
      (signal) => rest(FOLLOW_GET, { id, signal }),
      is === 'over' ? STILL_MS : FOLLOW_MS,
      RETRY_MS,
    );
  });
  /** What an older one made, by its trades. Activity asks for it under this name too, so it is one read and one figure. */
  const overRead = perKey((of) => {
    const [user = '', id = ''] = of.split(' ');
    const name = madeKey(user, { runId: id, state: 'over' });
    return read(name, (signal) => api().call(STRATEGY_RUNS_RESULT, { runId: id }, { signal }), OVER_MS, RETRY_MS);
  });
  const answerOf = <T>(one: Reading<T>, why: string): Answer<T> =>
    one.data ? { value: one.data, at: one.at, ...(one.failure ? { late: true } : {}) } : one.failure ? { missing: 'unread', why } : LOADING;
  const theirs = (runs: readonly RunView[]): readonly RunView[] => {
    let over = 0;
    return runs.filter((r) => {
      if (r.source !== 'trader') return false;
      if (r.state !== 'over' || r.isClosing || r.isOnItsWay || r.open?.length || leftOf(r, runs) !== null) return true;
      return (over += 1) <= MOST_OVER;
    });
  };
  const all = (get: Get, user: string): Answer<readonly FollowCopy[]> => {
    const one = get(deps.runs(user));
    // Where no idea can trade by itself nobody can follow either: that is nothing, and not something nobody could read.
    if (!one.data && OFF_HERE.has(one.failure?.code ?? '')) return { value: [], at: Date.now() };
    const list = answerOf(one, RUNS_AWAY);
    if (!has(list)) return list;
    const out: FollowCopy[] = [];
    let isLoading = false,
      isLate = list.late === true;
    for (const r of theirs(list.value.runs)) {
      const follow = get(followRead(`${user} ${r.followId ?? r.runId} ${r.state === 'over' ? 'over' : 'on'}`));
      if (follow.data) {
        isLate ||= follow.failure !== null;
        const { runs } = list.value;
        out.push(copyOf(r, runs, follow.data, asksItsTrades(r, runs) ? get(overRead(`${user} ${r.runId}`)).data : null));
      } else if (!follow.failure) isLoading = true;
      // It never traded and nothing is left of it, so nothing is hidden by leaving it out.
      else if (follow.failure.code === 'follow.follow_not_found' && r.state === 'over' && leftOf(r, list.value.runs) === null) continue;
      // A copy that may trade is never left out of the list in silence.
      else return { missing: 'unread', why: RUNS_AWAY };
    }
    if (isLoading) return LOADING;
    return {
      value: out.sort((a, b) => (b.began ?? Infinity) - (a.began ?? Infinity)),
      at: list.at,
      ...(isLate ? { late: true } : {}),
    };
  };
  const mine = <T>(work: (get: Get, user: string) => Answer<T>) =>
    live(
      (get) => get(userId) ?? '',
      (get): Answer<T> => {
        const user = get(userId);
        return user === null ? SIGNED_OUT : work(get, user);
      },
    );
  const every = mine(all);

  // ---- what was begun here
  const begunHere = (): SomeRead<CopyBegun> => someRead(asks.read());
  // All tabs write the same list, so each looks before it writes.
  const keep = (one: CopyBegun): void => {
    asks.look();
    asks.set([...begunHere().filter((each) => each.look !== one.look), one]);
  };
  const drop = (id: string): void => {
    asks.look();
    if (begunHere().some((one) => one.id === id)) asks.set([...begunHere().filter((one) => one.id !== id)]);
  };
  const refresh = (id: string): void => {
    const user = userId.read();
    if (user !== null)
      deps.again(
        ...['now', 'runs', 'money'].map((what) => `alone:${user}:${what}`),
        `follow:${user}:copy:${id}:on`,
        `follow:${user}:beside:${id}`,
      );
  };
  const begun = (look: string): string | null => {
    if (userId.read() === null) return null;
    const here = begunHere().find((one) => one.look === look),
      now = every.read();
    // Begun in another browser, it waits all the same, and its money can lie there already.
    return here?.id ?? ('value' in now ? (now.value.find((one) => one.look === look && one.state === 'waiting')?.id ?? null) : null);
  };

  const wordsFor = (no: Failure, stands: boolean): string =>
    SAID[no.code ?? ''] ??
    (no.code?.startsWith('follow.') ? (no.code === 'follow.cannot_follow' ? no.message : noOf(no).words) : wordsAtStart(no, stands));

  /** Whom, by which answer, with which yes: what is written down has to be what they were shown. */
  async function writtenDown(ask: CopyAsk, isBegun: boolean): Promise<Follow | AloneStarted> {
    const user = userId.read();
    // One that was begun is read first: it stands even after the answer it rests on was deleted.
    let makes = !isBegun;
    for (let misses = 0; ;) {
      const answer = makes
        ? await rest(FOLLOW_MAKE, { body: { id: ask.id, lookId: ask.look.id, yes: ask.yes } })
        : await rest(FOLLOW_GET, { id: ask.id });
      if (userId.read() !== user) return { is: 'no', words: 'Another account is open now. Nothing was started.', begun: isBegun };
      if (answer.ok) {
        const { id, lookId, address: whom, terms, verdict } = answer.data,
          [now, shown] = [termsOf(terms), ask.look.terms],
          { state } = ask.look;
        const isSame =
          id === ask.id &&
          lookId === ask.look.id &&
          sameText(whom, ask.look.address) &&
          verdict === ask.yes.verdict &&
          cmp(now.money, shown.money) === 0 &&
          now.delaySeconds === shown.delaySeconds &&
          now.atStart === shown.atStart &&
          now.size === shown.size &&
          (now.stop === null || shown.stop === null ? now.stop === shown.stop : cmp(now.stop, shown.stop) === 0) &&
          state.is === 'ready' &&
          cmp(terms.mostLoss, state.answer.mostLoss) === 0;
        return isSame ? answer.data : { is: 'no', words: NOT_SHOWN, begun: isBegun };
      }
      if (!makes && answer.code === 'follow.follow_not_found') {
        makes = true;
        continue;
      }
      if (!isLost(answer)) {
        if (answer.code === 'follow.follow_differs') drop(ask.id);
        return { is: 'no', words: wordsFor(answer, isBegun), begun: isBegun && answer.code !== 'follow.follow_differs' };
      }
      const ms = AGAIN_MS[misses++];
      // Writing it down moves no money, so what may stand there is only the number.
      if (ms === undefined) return { is: 'unanswered', words: SILENT };
      await wait(ms);
    }
  }
  /** Two copies of one trader would lose twice what the page says. Null: none stands or waits, here or on another device. The list on this page can be older. */
  async function isOnlyOne(ask: CopyAsk): Promise<AloneStarted | null> {
    const user = userId.read();
    const list = await api().call(STRATEGY_RUNS_LIST, {});
    if (userId.read() !== user) return no('Another account is open now. Nothing was started.');
    if (!list.ok) return no('Nobody can say right now whether you follow them already, so nothing was started. Try again in a moment.');
    const one = list.data.runs.find(
      // The whole address: two traders can begin and end alike.
      (r) =>
        r.source === 'trader' &&
        // One that is over stands in the way until nothing of it can still trade and nothing that it opened is left. Null: nobody can say that right now.
        (r.state !== 'over' || r.trades || r.isClosing || r.isOnItsWay || r.open === null || r.open.length > 0) &&
        r.runId !== ask.id &&
        sameText(r.traderAddress ?? '', ask.look.address),
    );
    if (!one) return null;
    return no(one.state === 'over' ? STILL_CLOSING : standsWords(one.state));
  }
  async function begin(ask: CopyAsk, tell: (now: AloneStep) => void): Promise<AloneStarted> {
    const isBegun = begun(ask.look.id) === ask.id,
      here = { id: ask.id, look: ask.look.id };
    if (userId.read() === null) return { is: 'no', words: 'Sign in first.', begun: isBegun };
    if (address.read() === null) return { is: 'no', words: 'Open your wallet first.', begun: isBegun };
    const inItsWay = isBegun ? null : await isOnlyOne(ask);
    if (inItsWay) return inItsWay;
    keep(here);
    const follow = await writtenDown(ask, isBegun);
    if ('is' in follow) return follow;
    const money = deps.moves(`idea-in:${ask.id}`, follow.terms.money);
    const end = await signing.start(
      {
        id: ask.id,
        begun: isBegun,
        money: follow.terms.money,
        again: 'Press again to begin a new one.',
        first: async () => {
          keep(here);
          return null;
        },
        drop: () => drop(ask.id),
        stands: standsWords,
        isThere: () => hasRun(api().call(STRATEGY_RUNS_LIST, {}), ask.id),
        call: (owner, signed) =>
          api().call(STRATEGY_RUNS_START, {
            runId: ask.id,
            owner,
            name: nameOf(follow.address.toLowerCase()),
            source: 'trader',
            followId: ask.id,
            yes: { followId: ask.id, verdict: follow.verdict, terms: follow.terms },
            signed,
          }),
        asks: ({ follow: of }) => (of?.needsYes ? { verdict: of.verdict, says: of.says, big: false } : null),
        saysNo: (no, stands) => SAID[no.code ?? ''] ?? (stands === null ? wordsOf(no) : wordsFor(no, stands)),
      },
      (step) => {
        if (step === 'move_money') money.leaves();
        tell(step);
      },
    );
    money.ends(end.is === 'trades');
    return end;
  }
  /** One press at a time: a second one on the same form is the first one. */
  const going = new Map<string, Promise<AloneStarted>>();

  const besideOf = perKey((of) => {
    const [user = '', id = ''] = of.split(' ');
    return read(
      `follow:${user}:beside:${id}`,
      async (signal): Promise<ApiResult<CopyBeside>> => {
        const did = await api().call(STRATEGY_RUNS_RESULT, { runId: id }, { signal });
        if (!did.ok) return did;
        const { copied } = did.data;
        if (!copied) return { ok: true, data: { is: 'cannot', why: UNREAD_BESIDE } };
        const { money, orders, funding, unsent } = copied;
        const answer = await rest(FOLLOW_BESIDE, { id, body: { money, orders, funding, unsent: unsent.map((one) => one.id) }, signal });
        if (!answer.ok) return answer;
        const { state, words, from, until, page, copy, reasons } = answer.data;
        if (state === 'cannot') return { ok: true, data: { is: 'cannot', why: words ?? UNREAD_BESIDE } };
        if (state === 'reading' || until === null || page === null || copy === null) return { ok: true, data: { is: 'reading' } };
        return {
          ok: true,
          data: {
            is: 'ready',
            from: Date.parse(from),
            until: Date.parse(until),
            byPage: page,
            byCopy: copy,
            reasons: reasons.map((one) => ({ words: one.words, amount: one.amount })),
          },
        };
      },
      BESIDE_MS,
      RETRY_MS,
    );
  });

  return {
    may: mine((get, user) => {
      const one = get(mayRead(user));
      if (!one.data && OFF_HERE.has(one.failure?.code ?? '')) return { value: false, at: Date.now() };
      return map(answerOf(one, AWAY), (now) => now.canFollow === true);
    }),
    all: every,
    beside: perKey((id) => mine((get, user) => answerOf(get(besideOf(`${user} ${id}`)), UNREAD_BESIDE))),
    begun,
    start(ask, tell) {
      const now =
        going.get(ask.id) ??
        inOneTab(`follow-start:${userId.read() ?? ''}:${ask.look.address.toLowerCase()}`, () => begin(ask, tell))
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
    },
    async stop(id) {
      const isHere = begunHere().some((one) => one.id === id),
        end = await deps.alone.stop(id, true);
      // It was written down and never came to stand there, so there is nothing to end but the form.
      const isOver = end.ok || (isHere && end.words === GONE);
      if (isOver) drop(id);
      refresh(id);
      return isOver ? { ok: true } : end;
    },
    async renew(id) {
      const end = await deps.alone.renew(id);
      refresh(id);
      return end;
    },
    async bringBack(id, closes) {
      const end = await deps.alone.bringBack(id, closes);
      refresh(id);
      return end;
    },
  };
}

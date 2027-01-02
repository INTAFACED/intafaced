/**
 * Test an idea, as our own lab answers it (`/api/lab`). Reading an idea back, saying yes to it and testing it are calls of their own, and only a press
 * makes one of them: nothing here begins by itself. What a press began goes on after a reload, as the same test. What is read belongs to one person and leaves with them.
 */
import {
  LAB_CONFIRM,
  LAB_CREATE_IDEA,
  LAB_DELETE_IDEA,
  LAB_DRAFT,
  LAB_ELSEWHERE,
  LAB_FINAL,
  LAB_IDEAS,
  LAB_MARKET,
  LAB_MARKETS,
  LAB_STRATEGIES,
  LAB_TEST,
  LAB_TESTS,
  LAB_TRY,
  SETTLED_MS,
  type DraftReply,
  type IdeaReply,
  type RefusalCode,
  type Strategy,
  type StrategyReply,
  type TestReply,
} from '@intafaced/strategy-lab-contract';
import { sleep } from '@intafaced/contracts/sleep';
import type { ZodType } from 'zod';
import { wentNowhere, type ApiClient, type ApiResult } from '../../../shared/api';
import type { Known, Live } from '../../plug';
import type { LabAnswer, LabNo, LabPart, LabRates, LabStarted, LabTest, LabUnfinished, LabWait } from '../../plug/lab';
import { pageGoes } from '../page-goes';
import type { Reading } from '../services';
import { has, live, LOADING, map, perKey, type Answer, type Get, type Store } from '../store';
import { AWAY, DOOR, nameOf, noOf, OTHER, PERHAPS_GONE, readable, wordsOf } from './said';
import {
  costsOf,
  daysFor,
  daysOf,
  draftOf,
  elsewhereOf,
  ideaOf,
  losersOf,
  ratesOf,
  rowsOf,
  settingsOf,
  spanOf,
  START,
  startOf,
  testOf,
  textOf,
  twinsOf,
  unsetIn,
  type Days,
} from './shape';
import { changed, isSame } from './numbers';

export interface LabDeps {
  readonly api: () => Pick<ApiClient, 'scopedRest'>;
  readonly userId: Store<string | null>;
  readonly read: <T>(
    key: string,
    load: (signal: AbortSignal) => Promise<ApiResult<T>>,
    everyMs: number,
    retryMs: number,
  ) => Store<Reading<T>>;
  readonly answered: <T>(one: Reading<{ value: T }>, why?: string) => Answer<T>;
  /** Reads these keys again, now. */
  readonly again: (...keys: string[]) => void;
  /** What was said yes to and waits for its past prices, kept in this browser until it is tested or refused. */
  readonly going?: {
    read(): Known<readonly LabGoing[]>;
    watch(tell: () => void): () => void;
    set(next: readonly LabGoing[]): void;
    look?(): void;
  };
}
/** A yes on its way to its test: all that is needed to go on with it after the page was closed. */
export interface LabGoing {
  readonly strategy: string;
  readonly name: string;
  readonly coin: string;
  readonly interval: Strategy['interval'];
  readonly days: Days;
  readonly costs: NonNullable<ReturnType<typeof costsOf>>;
  /** What the test begins with. One kept by an older page has none, and began with the usual amount. */
  readonly money?: string;
  readonly nothingKept?: true;
  /** The ideas they gave the final check of away for it. Would it cost another one too, then the lab refuses it. */
  readonly givesUp?: readonly string[];
  /** The idea it is one more try of. Left out: it gets one of its own. */
  readonly idea?: string;
  /** Their ideas from before. One that isn't among them and says the same is the one that was made for it, though its answer got lost. */
  readonly had: readonly string[];
  readonly since: number;
}

type Call = { readonly method: 'GET' | 'POST'; readonly path: string; readonly output: ZodType };
type Out<R extends Call> = R['output'] extends ZodType<infer T> ? T : never;

const LIST_MS = 60_000;
/** A lab that stopped is back within seconds, and somebody may be waiting for their answer on exactly this list. */
const RETRY_MS = 3_000;
/** While a test runs, somebody is waiting for it. */
const RUNS_MS = 900;
/** Reading an idea and testing it both take the lab longer than a price does. */
const WAITS_MS = 60_000;
const COLLECTING: RefusalCode = 'lab.collecting';
const AGAIN_MS = 2_000;
/**
 * The first past of a coin takes minutes, and each answer to this question some seconds. It is counted in questions and not by the clock, because a
 * phone in a pocket asks nothing: whoever takes it out again finds the wait going on, not over. A lab that stopped is back sooner, or not at all.
 */
const MOST_ASKED: Readonly<Record<LabWait['for'], number>> = { past: 200, lab: 60 };
/** The lab writes such a thing down before it works on it, and finds it again when it is asked for the same: so it can be asked for until it answers. */
const ONE_ROW: ReadonlySet<Call> = new Set<Call>([LAB_CONFIRM, LAB_TRY, LAB_FINAL, LAB_ELSEWHERE]);
/** What stops the fetch for a moment. The lab goes on where it was, as soon as somebody asks again. */
const STUMBLES: ReadonlySet<string | undefined> = new Set<RefusalCode>(['lab.source_down', 'lab.database_down']);
const MOST_STUMBLES = 30;
const MOST_LOST = 5;
/** An idea whose test never began is offered again for this long. */
const UNFINISHED_MS = 24 * 3_600_000;
const SIGN_IN = { missing: 'unread', why: DOOR } as const;
const STOPPED: LabNo = { ok: false, words: 'Stopped. Nothing was tested.' };

interface Kept {
  readonly user: string;
  readonly draft: DraftReply;
  readonly days: Days | null;
  readonly rates: LabRates | null;
  readonly mine: readonly IdeaReply[];
  /** What was already done for it when an answer was lost on the way, so that a second press goes on from there. */
  strategy?: StrategyReply;
  idea?: IdeaReply;
}

export function createLab({ api, userId, read, answered, again, going }: LabDeps): LabPart {
  const once = <R extends Call>(record: R, ids: Readonly<Record<string, string>>, body?: unknown, signal?: AbortSignal) =>
    api().scopedRest(
      'lab',
      record.path.replace(/:(\w+)/g, (_, k: string) => encodeURIComponent(ids[k]!)),
      record.output as ZodType<Out<R>>,
      {
        method: record.method,
        ...(body === undefined ? {} : { body }),
        ...(signal ? { signal } : { timeoutMs: WAITS_MS }),
      },
    ) as Promise<ApiResult<Out<R>>>;
  /**
   * Whoever pressed waits while a coin's past is being fetched for the first time, or while the lab is away after it was asked for a test. Asking the
   * same again is the same question both times: it starts no second test.
   */
  const waiting = { all: [] as readonly LabWait[], tell: new Set<() => void>() };
  const setWaiting = (all: readonly LabWait[]): void => {
    waiting.all = all;
    for (const tell of waiting.tell) tell();
  };
  const waits: Store<LabWait | null> = {
    read: () => waiting.all[0] ?? null,
    watch: (tell) => (waiting.tell.add(tell), () => void waiting.tell.delete(tell)),
  };
  const ranOut = (answer: ApiResult<unknown>): boolean => !answer.ok && answer.reason === 'unauthorized';
  const waitsFor = (isPatient: boolean, answer: ApiResult<unknown>): LabWait['for'] | null => {
    if (answer.ok) return null;
    if (answer.code === COLLECTING) return 'past';
    const isLost = answer.reason === 'uncertain' || (answer.reason === 'unreachable' && !wentNowhere(answer));
    return isPatient && isLost ? 'lab' : null;
  };
  async function ask<R extends Call>(
    record: R,
    ids: Readonly<Record<string, string>>,
    body?: unknown,
    stop?: AbortSignal,
    /** Asked until somebody answers, and not once. */ isPatient = ONE_ROW.has(record),
  ): Promise<ApiResult<Out<R>>> {
    const user = userId.read(),
      since = Date.now();
    let answer = await once(record, ids, body);
    // The sign-in ran out: the door let nothing through, and the app gets the next one by itself. Asked once more, and only then they are sent to sign in.
    if (ranOut(answer)) {
      await sleep(AGAIN_MS);
      if (userId.read() === user && !stop?.aborted) answer = await once(record, ids, body);
    }
    let why = waitsFor(isPatient, answer),
      mine: LabWait | null = null;
    const show = (wanted: LabWait | null): void => {
      // Somebody else is in: what the one before them waited for is none of theirs.
      const next = userId.read() === user ? wanted : null;
      setWaiting([...waiting.all.filter((one) => one !== mine), ...(next ? [next] : [])]);
      mine = next;
    };
    /** The first one stays. A newer one is shorter only because time went by, and it would count down to an answer nobody promised. */
    let guess: number | null = null;
    // Taken back is over at once for whoever looks, also while the last question is still on its way.
    const takenBack = (): void => show(null);
    stop?.addEventListener('abort', takenBack, { once: true });
    try {
      for (let asked = 0, stumbled = 0; why && !stop?.aborted && asked < MOST_ASKED[why]; asked++) {
        guess ??= (!answer.ok && why === 'past' && answer.waitSeconds) || null;
        show({ since, for: why, guess });
        await sleep(AGAIN_MS);
        if (userId.read() !== user || stop?.aborted) break;
        const now = await once(record, ids, body);
        // A connection that was away sent nothing, a front door that finds the lab gone or the sign-in just run out passed nothing on, and one that
        // stumbled lost nothing: none of them ends a wait.
        const isNothing =
          !now.ok &&
          (now.sent === false ||
            ranOut(now) ||
            wentNowhere(now) ||
            STUMBLES.has(now.code) ||
            (now.reason === 'error' && (now.status ?? 0) >= 500));
        if (isNothing && ++stumbled <= MOST_STUMBLES) continue;
        [answer, why, stumbled] = [now, waitsFor(isPatient, now), 0];
      }
      return answer;
    } finally {
      stop?.removeEventListener('abort', takenBack);
      if (mine) show(null);
    }
  }

  // ---- what is read, by whose it is
  const keyOf = (user: string, what: string, id = ''): string => `lab:${user}:${what}:${id}`;
  const own = <R extends Call>(what: string, record: R, param: string | null, every = LIST_MS) => {
    const of = perKey((key) => {
      const id = key.slice(key.indexOf(' ') + 1);
      return read(
        keyOf(key.slice(0, key.indexOf(' ')), what, id),
        async (signal) => readable(await once(record, param ? { [param]: id } : {}, undefined, signal)),
        every,
        RETRY_MS,
      );
    });
    return (get: Get, id = ''): Answer<Out<R>> => {
      const user = get(userId);
      return user === null ? SIGN_IN : answered(get(of(`${user} ${id}`)));
    };
  };
  const ideas = own('ideas', LAB_IDEAS, null);
  const strategies = own('strategies', LAB_STRATEGIES, null);
  const testsOf = own('tests', LAB_TESTS, 'ideaId');
  const marketsOf = own('markets', LAB_MARKETS, 'testId');
  const whose = (get: Get): string => get(userId) ?? '';

  /** Tests that are over. They never change again, so they are asked for once. Only one that broke on our side runs again, under its own number. */
  const over = new Map<string, TestReply>();
  /** How many ran again. Whoever looks at a test rests on it, because nothing else tells them. */
  const ranAgain = { times: 0, tell: new Set<() => void>() };
  const runsAgain: Store<number> = {
    read: () => ranAgain.times,
    watch: (tell) => (ranAgain.tell.add(tell), () => void ranAgain.tell.delete(tell)),
  };
  const MOST_OVER = 60;
  const came = (user: string, t: TestReply): void => {
    if (t.state === 'running') return;
    const key = `${user} ${t.testId}`;
    over.delete(key);
    over.set(key, t);
    if (over.size > MOST_OVER) over.delete(over.keys().next().value!);
  };
  /** Tests on other coins that still run, by the test they came from: whoever looks at that list waits for them. */
  const pending = new Map<string, { readonly user: string; readonly root: string }>();
  const running = perKey((key) => {
    const [user = '', id = ''] = key.split(' ');
    return read(
      keyOf(user, 'test', id),
      async (signal) => {
        const answer = await once(LAB_TEST, { testId: id }, undefined, signal);
        if (answer.ok) {
          came(user, answer.data);
          if (answer.data.state !== 'running') {
            const root = pending.get(id)?.root;
            pending.delete(id);
            again(keyOf(user, 'ideas'), keyOf(user, 'tests', answer.data.ideaId), ...(root ? [keyOf(user, 'markets', root)] : []));
          }
        }
        return readable(answer);
      },
      RUNS_MS,
      RETRY_MS,
    );
  });
  const testNow = (get: Get, id: string): Answer<TestReply> => {
    const user = get(userId);
    if (user === null) return SIGN_IN;
    get(runsAgain);
    const done = over.get(`${user} ${id}`);
    return done ? { value: done, at: Date.now() } : answered(get(running(`${user} ${id}`)));
  };

  /** The idea as it was first said in these words: whatever has the same name since came from it by changing a number. */
  const firstOf = (all: readonly StrategyReply[], { name, interval }: Strategy): StrategyReply | null =>
    all
      .filter((one) => one.strategy.name === name && one.strategy.interval === interval)
      .reduce<StrategyReply | null>((a, b) => (a && a.confirmedAt <= b.confirmedAt ? a : b), null);
  /** The coin a test ran on. One on another market has that market's name nowhere but in the list of its idea's markets. */
  const elsewhereCoin = new Map<string, string>();
  const coinOf = (get: Get, t: TestReply, strategy: Strategy): string => {
    const said = elsewhereCoin.get(t.testId);
    if (said) return said;
    const list = ideas(get);
    return (has(list) && list.value.ideas.find((one) => one.ideaId === t.ideaId)?.coin) || strategy.coin;
  };

  const test = perKey((id): Live<LabTest> =>
    live(
      (get) => `${whose(get)} ${id}`,
      (get): Answer<LabTest> => {
        const now = testNow(get, id),
          list = strategies(get);
        if (!has(now)) return now;
        if (!has(list)) return list;
        const t = now.value,
          of = list.value.strategies.find((s) => s.strategyId === t.strategyId);
        // A test of just now: the list with what it tested is being read again. Did the lab stop meanwhile, then the page says that and not that it runs.
        if (!of) return list.late ? { missing: 'unread', why: AWAY } : LOADING;
        const coin = coinOf(get, t, of.strategy);
        return {
          value: testOf(t, of, coin, firstOf(list.value.strategies, of.strategy)),
          at: now.at,
          ...(now.late ? { late: true } : {}),
        };
      },
    ),
  );

  /** Whose yes this page goes on with, or stands in line for while another tab does: by its strategy, the person. */
  const atIt = { all: new Map() as ReadonlyMap<string, string>, tell: new Set<() => void>() };
  const setAtIt = (all: Iterable<readonly [string, string]>): void => {
    atIt.all = new Map(all);
    for (const tell of atIt.tell) tell();
  };
  const goingOn: Store<ReadonlyMap<string, string>> = {
    read: () => atIt.all,
    watch: (tell) => (atIt.tell.add(tell), () => void atIt.tell.delete(tell)),
  };
  /** Those that this page was at already. One that got no answer waits for the next page, and isn't begun again by whatever another tab writes down. */
  const met = new Set<string>();
  /** Those that came to their test. The list of ideas is read a moment later, and until then it doesn't know them. */
  const tested = new Set<string>();

  // ---- what is done, each by a press
  const drafts = new Map<string, Kept>();
  let carried = '';
  /** Whoever was in has left: signed out, their sign-in ran out, or somebody else came in. What the page knew of them goes at that moment. */
  const turns = { now: 0, tell: new Set<() => void>() };
  let last = userId.read();
  userId.watch(() => {
    const now = userId.read();
    if (now === last) return;
    const hasLeft = last !== null;
    last = now;
    if (!hasLeft) return;
    for (const all of [drafts, over, pending, elsewhereCoin, met, tested]) all.clear();
    carried = '';
    setWaiting([]);
    turns.now++;
    for (const tell of turns.tell) tell();
  });
  const turn: Store<number> = {
    read: () => turns.now,
    watch: (tell) => (turns.tell.add(tell), () => void turns.tell.delete(tell)),
  };
  /** Somebody else is signed in than when it was asked: what came back isn't theirs. */
  const isOther = (user: string): boolean => userId.read() !== user;
  const door: LabNo = { ok: false, words: DOOR, door: true };

  async function readIn(
    user: string,
    body: unknown,
    { stop, current }: { stop?: AbortSignal | undefined; current?: boolean | undefined } = {},
  ): Promise<LabAnswer<Kept>> {
    const draft = await ask(LAB_DRAFT, {}, body, stop);
    if (isOther(user)) return OTHER;
    // Reading tests nothing, so an answer that got lost is nothing to go after.
    if (!draft.ok) return draft.reason === 'uncertain' && !wordsOf(draft.code) ? { ok: false, words: AWAY, away: true } : noOf(draft);
    const { coin, interval } = draft.data.strategy;
    const [market, mine] = await Promise.all([ask(LAB_MARKET, { coin }), ask(LAB_IDEAS, {})]);
    if (isOther(user)) return OTHER;
    if (!market.ok) return noOf(market);
    if (!mine.ok) return noOf(mine);
    const kept: Kept = {
      user,
      draft: draft.data,
      rates: ratesOf(market.data),
      mine: mine.data.ideas,
      // The last whole days that the lab takes as they are. Any newer one it would leave out, and the test would be a day short.
      days: daysFor(current ? [] : mine.data.ideas, market.data, coin, interval, Date.now() - (current ? SETTLED_MS : 0)),
    };
    drafts.set(draft.data.draftId, kept);
    return { ok: true, value: kept };
  }
  const cannot = ({ rates, days }: Kept): string | null =>
    rates ? (unsetIn(rates) ?? (days ? null : 'No price history for this coin on that timeframe.')) : null;

  /** What a new test changes in what is already on the page. */
  function began(user: string, t: TestReply, coin: string): LabAnswer<LabStarted> {
    const hadBroken = over.get(`${user} ${t.testId}`)?.state === 'failed' && t.state !== 'failed';
    if (hadBroken) over.delete(`${user} ${t.testId}`);
    came(user, t);
    if (hadBroken) {
      ranAgain.times++;
      for (const tell of ranAgain.tell) tell();
    }
    elsewhereCoin.set(t.testId, coin);
    again(keyOf(user, 'test', t.testId), keyOf(user, 'ideas'), keyOf(user, 'tests', t.ideaId), keyOf(user, 'strategies'));
    return { ok: true, value: { test: t.testId, idea: t.ideaId, repeated: t.repeated } };
  }
  /** The tests of these ideas are judged otherwise from now on, because their final check is gone. Whatever the page still holds of them is read anew. */
  function judgedAnew(user: string, all: readonly string[]): void {
    const gone = new Set(all),
      old = [...over.values()].filter((one) => gone.has(one.ideaId));
    if (!gone.size) return;
    for (const one of old) over.delete(`${user} ${one.testId}`);
    again(keyOf(user, 'ideas'), ...[...gone].map((id) => keyOf(user, 'tests', id)), ...old.map((one) => keyOf(user, 'test', one.testId)));
    ranAgain.times++;
    for (const tell of ranAgain.tell) tell();
  }
  /** A refusal that names what would be lost, with those ideas as the page shows them. */
  const losing = (no: Extract<ApiResult<unknown>, { ok: false }>, mine: readonly IdeaReply[]): LabNo => ({
    ...noOf(no),
    ...(no.wouldLose ? { loses: losersOf(no.wouldLose, mine) } : {}),
    ...(no.costsNothing ? { costsNothing: spanOf(no.costsNothing) } : {}),
  });
  async function say(user: string, kept: Kept): Promise<LabAnswer<StrategyReply>> {
    if (kept.strategy) return { ok: true, value: kept.strategy };
    const yes = await ask(LAB_CONFIRM, { draftId: kept.draft.draftId }, { hash: kept.draft.hash });
    if (isOther(user)) return OTHER;
    if (!yes.ok) return noOf(yes);
    kept.strategy = yes.data;
    return { ok: true, value: yes.data };
  }
  async function send(
    user: string,
    record: typeof LAB_TRY | typeof LAB_FINAL,
    ideaId: string,
    strategyId: string,
    /** What it begins with, and what it is charged. */ asked: { money: string; costs: NonNullable<ReturnType<typeof costsOf>> },
    coin: string,
  ): Promise<LabAnswer<LabStarted>> {
    // The same test asked for twice is one try: the lab finds the first one again (`repeated`), so a lost answer costs nothing.
    const made = await ask(record, { ideaId }, { strategyId, ...asked });
    if (isOther(user)) return OTHER;
    return made.ok ? began(user, made.data, coin) : noOf(made);
  }
  // ---- a yes that waits for its test, also after the page was closed
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  const allGoing = (): readonly LabGoing[] => {
    going?.look?.();
    const is = going?.read();
    return is && 'value' in is ? is.value : [];
  };
  const keepGoing = (one: LabGoing, isOn: boolean): void =>
    going?.set([...allGoing().filter((x) => x.strategy !== one.strategy), ...(isOn ? [one] : [])]);
  /** One tab at a time goes on with it, or two of them would make two ideas of one yes. Null: another one is at it. `inLine`: then this one waits for its turn. */
  async function alone<T>(user: string, one: LabGoing, work: () => Promise<T>, inLine = false): Promise<T | null> {
    if (atIt.all.has(one.strategy)) return null;
    met.add(one.strategy);
    setAtIt([...atIt.all, [one.strategy, user]]);
    try {
      return await (locks
        ? (locks.request(`intafaced.lab.${one.strategy}`, { ifAvailable: !inLine }, (lock) => (lock ? work() : null)) as Promise<T | null>)
        : work());
    } finally {
      setAtIt([...atIt.all].filter(([strategy]) => strategy !== one.strategy));
    }
  }
  /** The idea is made, which can take the minutes of a first past, and then tested. `isBack`: the page was closed on the way, so nobody knows how far it came. */
  async function goOn(
    user: string,
    one: LabGoing,
    isBack: boolean,
    stop: AbortSignal | undefined,
    says: { made(idea: IdeaReply): void; no(answer: Extract<ApiResult<unknown>, { ok: false }>): LabNo },
  ): Promise<LabAnswer<LabStarted>> {
    const { name, coin, interval, days, costs, money = START } = one,
      before = new Set(one.had);
    const over = (out: LabAnswer<LabStarted>): LabAnswer<LabStarted> => {
      // What the browser breaks off because the page goes is no answer, and neither is "sign in first": the next page goes on with it.
      if (!isOther(user) && !pageGoes() && (out.ok || !out.door)) keepGoing(one, false);
      return out;
    };
    keepGoing(one, true);
    let idea = one.idea ?? null;
    for (let lost = 0, looks = isBack; idea === null;) {
      if (looks) {
        // Whether the idea was made stands in their list, so no second one is.
        const now = await ask(LAB_IDEAS, {}, undefined, stop, true);
        if (isOther(user)) return OTHER;
        if (stop?.aborted) return over(STOPPED);
        // Still kept: whoever opens the page the next time finds it going on.
        if (!now.ok) return noOf(now);
        const its = now.data.ideas.find((x) => !before.has(x.ideaId) && x.name === name && x.coin === coin && x.interval === interval);
        if (its) {
          says.made(its);
          idea = its.ideaId;
          break;
        }
      }
      const made = await ask(
        LAB_CREATE_IDEA,
        {},
        {
          name,
          coin,
          interval,
          ...days,
          ...(one.nothingKept ? { withoutHeldBack: true } : {}),
          ...(one.givesUp ? { givesUp: one.givesUp } : {}),
        },
        stop,
      );
      if (isOther(user)) return OTHER;
      if (made.ok) {
        says.made(made.data);
        idea = made.data.ideaId;
      } else if (stop?.aborted) return over(STOPPED);
      // Still fetching is an answer, though it comes as one that may have done something: no idea was made.
      else if (made.reason !== 'uncertain' || made.code === COLLECTING || lost++ === MOST_LOST) return over(says.no(made));
      else {
        // The answer got lost, after minutes of waiting perhaps.
        await sleep(AGAIN_MS);
        looks = true;
      }
    }
    // From here on their checks are gone, also when the test itself is refused now.
    judgedAnew(user, one.givesUp ?? []);
    if (stop?.aborted) return over(STOPPED);
    const began = await send(user, LAB_TRY, idea, one.strategy, { money, costs }, coin);
    if (began.ok) tested.add(one.strategy);
    return over(began);
  }
  /** Its turn has come. Did the other tab bring it to its end meanwhile, then only the lists are read again. */
  async function takesOver(user: string, one: LabGoing): Promise<void> {
    if (isOther(user)) return;
    if (allGoing().some((x) => x.strategy === one.strategy)) {
      await goOn(user, one, true, undefined, { made: () => undefined, no: noOf });
      return;
    }
    tested.add(one.strategy);
    again(keyOf(user, 'ideas'), keyOf(user, 'strategies'));
  }
  function goesOnAfterReload(isNew: (one: LabGoing) => boolean = () => true): void {
    const user = userId.read();
    if (user === null) return;
    for (const one of allGoing().filter(isNew))
      if (Date.now() - one.since < UNFINISHED_MS) void alone(user, one, () => takesOver(user, one), true).catch(() => undefined);
      else keepGoing(one, false);
  }
  goesOnAfterReload();
  userId.watch(() => goesOnAfterReload());
  // Said yes to in another tab, while this one was open.
  going?.watch(() => goesOnAfterReload((one) => !met.has(one.strategy)));
  if (typeof window !== 'undefined')
    window.addEventListener('storage', ({ key: of }) => {
      if (of === null || of.endsWith('.lab-going')) going?.look?.();
    });

  /** What a test tested, read anew: its idea, its strategy and what it was charged. */
  async function behind(
    user: string,
    id: string,
  ): Promise<LabAnswer<{ t: TestReply; of: StrategyReply; idea: IdeaReply; mine: readonly IdeaReply[]; all: readonly StrategyReply[] }>> {
    const done = over.get(`${user} ${id}`);
    const [t, list, mine] = await Promise.all([
      done ? ({ ok: true, data: done } as const) : ask(LAB_TEST, { testId: id }),
      ask(LAB_STRATEGIES, {}),
      ask(LAB_IDEAS, {}),
    ]);
    if (isOther(user)) return OTHER;
    if (!t.ok) return noOf(t);
    if (!list.ok) return noOf(list);
    if (!mine.ok) return noOf(mine);
    const of = list.data.strategies.find((one) => one.strategyId === t.data.strategyId),
      idea = mine.data.ideas.find((one) => one.ideaId === t.data.ideaId);
    return of && idea
      ? { ok: true, value: { t: t.data, of, idea, mine: mine.data.ideas, all: list.data.strategies } }
      : { ok: false, words: wordsOf('lab.not_found')! };
  }
  /** The same money and the same costs once more. */
  const askedAs = (t: TestReply) => ({
    money: startOf(t),
    costs: {
      venueFeeBps: t.costs.venueFeeBps,
      spreadBps: t.costs.spreadBps,
      slippageBps: t.costs.slippageBps,
      delayMs: t.costs.delayMs,
    },
  });

  return {
    turn: live(
      () => '',
      (get) => ({ value: get(turn), at: Date.now() }),
    ),
    carry: (words) => void (carried = words),
    carried: () => carried,
    waits: live(
      () => '',
      (get) => ({ value: get(waits), at: Date.now() }),
    ),
    goes: live(whose, (get) => ({ value: [...get(goingOn).values()].includes(whose(get)), at: Date.now() })),
    ideas: live(whose, (get) => map(ideas(get), (list) => list.ideas.map(ideaOf))),
    unfinished: live(whose, (get) => {
      const mine = ideas(get),
        onItsWay = get(goingOn);
      return map(strategies(get), ({ strategies: said }): LabUnfinished | null => {
        const newest = said.reduce<StrategyReply | null>((a, b) => (a && a.confirmedAt >= b.confirmedAt ? a : b), null),
          words = newest && textOf(newest);
        // With an idea on the same coin and candles its prices were here, so nothing had to wait and nothing was left behind.
        const isLeft =
          has(mine) &&
          !!newest &&
          !onItsWay.has(newest.strategyId) &&
          !tested.has(newest.strategyId) &&
          Date.now() - Date.parse(newest.confirmedAt) < UNFINISHED_MS &&
          !mine.value.ideas.some((one) => one.coin === newest.strategy.coin && one.interval === newest.strategy.interval);
        return isLeft && words ? { words, coin: newest.strategy.coin } : null;
      });
    }),
    tests: perKey((id) =>
      live(
        (get) => `${whose(get)} ${id}`,
        (get) => {
          const list = strategies(get);
          // Without the strategies the tries stand there all the same, only not what set them apart.
          return map(testsOf(get, id), (now) => rowsOf(now, has(list) ? list.value.strategies : []));
        },
      ),
    ),
    test,
    elsewhere: perKey((id) =>
      live(
        (get) => `${whose(get)} ${id}`,
        (get) => {
          const now = marketsOf(get, id),
            user = get(userId);
          for (const [other, of] of pending) if (of.root === id && of.user === user) testNow(get, other);
          if (has(now)) for (const m of now.value.markets) elsewhereCoin.set(m.testId, m.coin);
          return map(now, elsewhereOf);
        },
      ),
    ),
    async read({ text, by, settings, stop, current }) {
      const user = userId.read();
      if (user === null) return door;
      const said = settingsOf(settings),
        // Pine brings a name of its own.
        name = by === 'words' ? nameOf(text) : undefined;
      const kept = await readIn(
        user,
        { from: by, text, ...(name ? { name } : {}), ...(said ? { settings: said } : {}) },
        { stop, current },
      );
      return kept.ok
        ? { ok: true, value: draftOf(kept.value.draft, kept.value.rates, kept.value.days, cannot(kept.value), by === 'pine') }
        : kept;
    },
    async confirm(id, how = {}) {
      const user = userId.read(),
        kept = drafts.get(id);
      if (user === null) return door;
      if (!kept || kept.user !== user) return { ok: false, words: wordsOf('lab.hash_wrong')! };
      const costs = kept.rates && costsOf(kept.rates),
        { days } = kept;
      if (!costs || !days) return { ok: false, words: cannot(kept) ?? wordsOf('lab.cost_unset')! };
      const yes = await say(user, kept);
      if (!yes.ok) return yes;
      const { coin, interval, name } = yes.value.strategy;
      // The same words again, or other words for an idea they were changing, are one more try of it. On another coin or candle it is another idea:
      // its days are others.
      const requested = how.days && daysOf(how.days);
      const idea =
        kept.idea ??
        (how.nothingKept
          ? undefined
          : kept.mine.find(
              (one) =>
                (how.idea
                  ? one.ideaId === how.idea
                  : one.name === name &&
                    (!requested || (one.test.from.slice(0, 10) === requested.from && one.heldBack.to.slice(0, 10) === requested.to))) &&
                one.coin === coin &&
                one.interval === interval,
            ));
      const now: LabGoing = {
        strategy: yes.value.strategyId,
        name,
        coin,
        interval,
        days: requested ?? days,
        costs,
        ...(kept.draft.startMoney ? { money: kept.draft.startMoney } : {}),
        ...(how.nothingKept ? { nothingKept: true } : {}),
        ...(how.givesUp?.length ? { givesUp: how.givesUp } : {}),
        ...(idea ? { idea: idea.ideaId } : {}),
        had: kept.mine.map((one) => one.ideaId),
        since: Date.now(),
      };
      const out = await alone(user, now, () =>
        goOn(user, now, false, how.stop, {
          made: (its) => (kept.idea = its),
          no: (made) => losing(made, kept.mine),
        }),
      );
      return out ?? { ok: false, words: 'This backtest is already running. The result appears in your ideas.' };
    },
    async again(id, numbers) {
      const user = userId.read();
      if (user === null) return door;
      const was = await behind(user, id);
      if (!was.ok) return was;
      const { t, of, idea, all } = was.value,
        next = changed(of.strategy, numbers);
      if (!next) return { ok: false, words: wordsOf('lab.format_invalid')! };
      // Said yes to before: a number changed back, or a test that broke. Sent anew as rules, the lab would forget the words somebody typed for it.
      const known = all.find((one) => isSame(one.strategy, next));
      if (known) return send(user, LAB_TRY, idea.ideaId, known.strategyId, askedAs(t), idea.coin);
      const kept = await readIn(user, { from: 'format', text: JSON.stringify(next) });
      if (!kept.ok) return kept;
      // They said yes to these numbers by typing them. Anything else that came back is another idea, and would have to be read first.
      if (!isSame(kept.value.draft.strategy, next)) return { ok: false, words: wordsOf('lab.hash_wrong')! };
      const yes = await say(user, kept.value);
      return yes.ok ? send(user, LAB_TRY, idea.ideaId, yes.value.strategyId, askedAs(t), idea.coin) : yes;
    },
    async final(id) {
      const user = userId.read();
      if (user === null) return door;
      const was = await behind(user, id);
      if (!was.ok) return was;
      const { t, of, idea, mine } = was.value,
        opened = await send(user, LAB_FINAL, idea.ideaId, of.strategyId, askedAs(t), idea.coin);
      if (opened.ok)
        judgedAnew(
          user,
          twinsOf(idea, mine).map((one) => one.ideaId),
        );
      return opened;
    },
    async also(id, coin, givesUp = []) {
      const user = userId.read();
      if (user === null) return door;
      const market = await ask(LAB_MARKET, { coin });
      if (isOther(user)) return OTHER;
      if (!market.ok) return noOf(market);
      const rates = ratesOf(market.data),
        costs = costsOf(rates);
      if (!costs) return { ok: false, words: unsetIn(rates)! };
      const made = await ask(LAB_ELSEWHERE, { testId: id }, { coin, costs, ...(givesUp.length ? { givesUp } : {}) });
      if (isOther(user)) return OTHER;
      if (!made.ok) {
        const mine = made.wouldLose ? await ask(LAB_IDEAS, {}) : null;
        return isOther(user) ? OTHER : losing(made, mine?.ok ? mine.data.ideas : []);
      }
      judgedAnew(user, givesUp);
      if (made.data.state === 'running') pending.set(made.data.testId, { user, root: id });
      again(keyOf(user, 'markets', id));
      return began(user, made.data, coin);
    },
    async forget(id) {
      const user = userId.read();
      if (user === null) return door;
      const gone = await ask(LAB_DELETE_IDEA, { ideaId: id }, {});
      if (isOther(user)) return OTHER;
      again(keyOf(user, 'ideas'), keyOf(user, 'strategies'));
      if (!gone.ok) return gone.reason === 'uncertain' ? { ok: false, words: PERHAPS_GONE } : noOf(gone);
      for (const [key, one] of over) if (one.ideaId === id) over.delete(key);
      return { ok: true, value: { says: gone.data.says } };
    },
  };
}

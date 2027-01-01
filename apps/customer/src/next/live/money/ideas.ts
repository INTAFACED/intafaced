/**
 * What lies in the accounts of the ideas that trade by themselves, and what they made, for a person's total and for the list of what moved. It is theirs:
 * money that goes to an idea only changes its place. An account goes to the next idea once it is empty, so each of them counts once.
 */
import type { STRATEGY_RUNS_LIST, STRATEGY_RUNS_RESULT } from '@intafaced/contracts/trade-strategy-runs-procedures';
import type { z } from 'zod';
import { dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec, Live } from '../../plug';
import type { AlsoRun } from '../../plug/also';
import { atOf, coinOf, holdsOf, isByItself, isLeaving, limitsOf, madeOf, permissionOf } from '../alone/run';
import { userId, type Reading } from '../services';
import { derive, has, live, LOADING, map, type Answer, type Get, type Store } from '../store';
import type { Way } from './once';
import { createPlaceMemory, HAD_NONE, isPast } from './place-memory';

export type Run = z.output<(typeof STRATEGY_RUNS_LIST)['output']>['runs'][number];
export type Result = z.output<(typeof STRATEGY_RUNS_RESULT)['output']>;

const low = (one: string): string => one.toLowerCase();

// ---------------------------------------------------------------- what one of them has, and what it made: asked here by every page

/** What lies in its account. That is known also while what it made today isn't. */
export const worthOf = (run: Pick<Run, 'made' | 'worth'>): Dec | null => run.made?.worth ?? run.worth ?? null;
/** The runs of each account, the newest first. An account goes to the next run once it is empty. */
export function byAccount(runs: readonly Run[]): readonly (readonly Run[])[] {
  const by = new Map<string, Run[]>();
  for (const one of runs) by.set(low(one.account), [...(by.get(low(one.account)) ?? []), one]);
  return [...by.values()];
}
/** What lies in the account of these runs: the newest that knows says it for all. Null: nobody can say it right now. */
export const liesIn = (here: readonly Run[]): Dec | null => here.map(worthOf).find((one) => one !== null) ?? null;
/** Of those that share an account one says that it can't be read: the newest that ever began, or else the newest. `all`: the newest first. */
export function isUnread(run: Run, all: readonly Run[]): boolean {
  const here = all.filter((one) => low(one.account) === low(run.account));
  return liesIn(here) === null && (here.find((one) => one.startedAt !== null) ?? here[0]) === run;
}
/** Its account went to a newer one and the service doesn't say any more what it made, so only its own trades do. */
export const asksItsTrades = (run: Run, all: readonly Run[]): boolean =>
  run.startedAt !== null && run.state === 'over' && !run.made && (run.madeInAll ?? null) === null && !isUnread(run, all);
/** What it made in all, with what is open at the price of now. Null: not known, or it never began. `result`: needed only where `asksItsTrades`. */
export const madeInAll = (run: Run, all: readonly Run[], result: Pick<Result, 'net'> | null): Dec | null =>
  run.made?.total ?? run.madeInAll ?? (asksItsTrades(run, all) ? (result?.net ?? null) : null);

export interface IdeaReads {
  /** Every run of theirs, the newest first. `often`: as often as the page of an idea asks, and by the same read, so that both show one figure. */
  readonly list: (user: string, often: boolean) => Store<Reading<{ readonly runs: readonly Run[] }>>;
  /** What one of them really did. */
  readonly result: (user: string, run: Pick<Run, 'runId' | 'state'>) => Store<Reading<Result>>;
  /** Asks now whether somebody who had none has one, and not at the next turn. */
  readonly again?: (user: string) => void;
}
let reads: IdeaReads | null = null;
/** Said once, where the page is put together (`live/index.ts`). */
export const asksIdeas = (one: IdeaReads | null): void => void (reads = one);

/** One of theirs, as it was read last. */
export const ideaRun = (user: string, id: string): Run | undefined =>
  reads
    ?.list(user, true)
    .read()
    .data?.runs.find((one) => one.runId === id);

/**
 * Money left the trading account, or came there, and no list says why: it can have gone to an idea that was started on their phone. That is asked once a
 * minute here, and until then the money would be in no sum and "what's open" would say nothing.
 */
export const asksIdeasNow = (): void => {
  const user = userId.read();
  if (user !== null) reads?.again?.(user);
};

/** The accounts this browser last knew of. */
const memory = createPlaceMemory('ideas-at');
const AWAY = { missing: 'unread', why: 'What your ideas and copies trade with can’t be read right now.' } as const;
/** The part isn't there at all, so there is nothing of it to read. */
export const OFF_HERE: ReadonlySet<string> = new Set(['quant.signal_runs_off', 'quant.live_disabled']);
const NONE: readonly Run[] = [];

/** As the service says it, for every sentence about what they have. "None" is only what an answer of now says, and nothing this browser remembers. */
const runsNow: Store<Answer<readonly Run[]>> = derive((get) => {
  const user = get(userId);
  if (user === null || !reads) return { value: NONE, at: 0 };
  const known = memory.last(user);
  const asked = known?.length ? get(reads.list(user, true)) : null;
  const one: Reading<{ readonly runs: readonly Run[] }> = asked?.data ? asked : get(reads.list(user, false));
  if (one.data) {
    memory.keep(user, [...new Set(one.data.runs.map((run) => low(run.account)))]);
    if (one.data.runs.length === 0 && isPast({ at: one.at, late: !!one.failure })) return AWAY;
    return { value: one.data.runs, at: one.at, ...(one.failure || one.unsure ? { late: true } : {}) };
  }
  return OFF_HERE.has(one.failure?.code ?? '') ? { value: NONE, at: 0 } : one.failure ? AWAY : LOADING;
});
/** By what this browser last knew they had none. That is no answer about now. */
export const hadNoIdea = (user: string): boolean => memory.last(user)?.length === 0;

export interface InIdeas {
  /** What all of them hold together, in dollars, with what is open at the price of now. */
  readonly worth: Dec;
}
/** The last answer stands for as long as the page is open. After this long it is one of before, and the total has to say so (`stands.ts`). */
const OLD_MS = 45_000;
/** Null: there is no such account, by an answer of now. */
export function inIdeas(get: Get): Answer<InIdeas> | null {
  const [user, now] = [get(userId), get(runsNow)];
  if (!has(now)) return now.missing === 'unread' && user !== null && hadNoIdea(user) ? { ...now, why: HAD_NONE } : now;
  if (now.value.length === 0) return null;
  if (now.late && Date.now() - now.at > OLD_MS) return AWAY;
  const worths = byAccount(now.value).map((here) => dec(liesIn(here)));
  if (worths.some((one) => one === null)) return AWAY;
  return { ...now, value: { worth: str(sumOf(worths as Scaled[])) } };
}

// ---------------------------------------------------------------- what they made

/** One trade of an idea that is over, or what it made besides those. */
export interface IdeaMade {
  readonly id: string;
  readonly at: number;
  readonly name: string;
  /** Null: it is of several markets. */
  readonly market: string | null;
  /** It follows a trader, so it is no idea of theirs. */
  readonly copies?: true;
  /** After its fee. */
  readonly net: Dec;
  readonly fee: Dec;
  /** What is open now, and the funding so far: a sum of this moment, and nothing that happened. */
  readonly open?: true;
}
const DAY_MS = 86_400_000;
/**
 * What one run made, in rows that come to exactly what its account made. `made`: what the list says of it now, which counts more than an older list of
 * its trades. Without that list there are two rows: what it made today, and before. Without that figure only the trades that ended are here.
 */
export function madeBy(run: Run, all: readonly Run[], result: Result | null): IdeaMade[] {
  const { runId, name, symbol, startedAt } = run;
  if (startedAt === null) return [];
  const row = (id: string, at: number, net: Scaled, fee: Dec, open?: true, market = symbol): IdeaMade[] =>
    net === ZERO
      ? []
      : [
          {
            id: `idea:${runId}:${id}`,
            at,
            name,
            market,
            ...(run.source === 'trader' ? { copies: true as const } : {}),
            net: str(net),
            fee,
            ...(open ? { open } : {}),
          },
        ];
  const total = dec(madeInAll(run, all, result));
  if (!result) {
    if (total === null) return [];
    const today = dec(run.made?.today) ?? ZERO;
    const began = Date.parse(startedAt);
    const midnight = Math.max(began, Math.floor(Date.now() / DAY_MS) * DAY_MS);
    return [...row('before', began, sub(total, today), '0', true), ...row('today', midnight, today, '0', true)];
  }
  const over = result.trades.flatMap((one) =>
    one.net === null || one.closedAt === null ? [] : [{ ...one, net: one.net, closedAt: one.closedAt }],
  );
  const left = total === null ? ZERO : sub(total, sumOf(over.map((one) => dec(one.net) ?? ZERO)));
  const open = result.trades.findLast((one) => one.closedAt === null)?.openedAt ?? over.at(-1)?.closedAt ?? startedAt;
  return [
    ...over.flatMap((one) => row(String(one.n), Date.parse(one.closedAt), dec(one.net) ?? ZERO, one.fees, undefined, one.symbol ?? symbol)),
    ...row('open', Date.parse(open), left, '0', true),
  ];
}
/** What a run is beside the trades of the account, an idea or a copy. `result`: what its trades made, where the list needs it. */
export const alsoRunOf = (r: Run, all: readonly Run[], result: Pick<Result, 'net'> | null): AlsoRun => ({
  id: r.runId,
  name: r.name,
  ...(r.source === 'trader' || r.symbol === null ? { coin: null, what: 'copy' as const } : { coin: coinOf(r.symbol) }),
  state: r.state,
  closing: r.isClosing,
  leaving: isLeaving(r),
  holds: holdsOf(r),
  limits: limitsOf(r),
  made: madeOf(r),
  inAll: madeInAll(r, all, result),
  began: atOf(r.startedAt),
  ended: atOf(r.stoppedAt),
  why: r.ended?.words ?? null,
  worth: worthOf(r),
  unread: isUnread(r, all),
  byItself: isByItself(r),
  permission: permissionOf(r),
  needsThem: r.needsThem === true,
});
/** Everything that trades by itself for them: their ideas, and each trader they copy. Somebody without one isn't asked every few seconds. */
export const tradesAlone: Live<readonly AlsoRun[]> = live(
  (get) => get(userId) ?? '',
  (get) => {
    const user = get(userId);
    return map(get(runsNow), (all) =>
      all.map((one) => alsoRunOf(one, all, user !== null && asksItsTrades(one, all) ? get(reads!.result(user, one)).data : null)),
    );
  },
);
/** The accounts beside their own that their ideas trade in, in small letters. What lies there is counted and judged as theirs, by its name. */
export const ideaAccounts: Store<Answer<readonly string[]>> = derive((get) => {
  const now = get(runsNow);
  return has(now) ? { ...now, value: now.value.map((run) => low(run.account)) } : now;
});
export interface IdeaMoves {
  /** The accounts of their ideas, in small letters. */
  readonly at: readonly string[];
  readonly made: readonly IdeaMade[];
}
const NO_MOVES: IdeaMoves = { at: [], made: [] };
let last: { readonly said: string; readonly moves: IdeaMoves } | null = null;
/** The same object while nothing in it changed: the list of every move is made anew from it. */
const steady = (moves: IdeaMoves): IdeaMoves => {
  const said = JSON.stringify(moves);
  if (last?.said !== said) last = { said, moves };
  return last.moves;
};
/** For the list of what moved. While the ideas don't answer, what their accounts were last is enough to know that money went to one of them. */
export const ideaMoves: Store<IdeaMoves> = derive((get) => {
  const [user, now] = [get(userId), get(runsNow)];
  if (user === null) return NO_MOVES;
  const at = memory.last(user) ?? [];
  if (!has(now) || now.value.length === 0) return steady({ at: has(now) ? [] : at, made: [] });
  return steady({
    at,
    made: now.value.flatMap((one) => (one.startedAt === null ? [] : madeBy(one, now.value, get(reads!.result(user, one)).data))),
  });
});
const madeNow = (get: Get, user: string, one: Run, all: readonly Run[]): Dec | null =>
  madeInAll(one, all, get(reads!.result(user, one)).data);
const readsOne = (get: Get, user: string, one: Run): boolean => {
  const said = get(reads!.result(user, one));
  return !said.data && !said.failure;
};
/** What the list of every move lacks while their ideas can't be read. Null: nothing. */
export const ideasUnlisted = (get: Get): string | null => {
  const [user, now] = [get(userId), get(runsNow)];
  const isMissing = has(now)
    ? now.value.some(
        (one) => one.startedAt !== null && user !== null && !readsOne(get, user, one) && madeNow(get, user, one, now.value) === null,
      )
    : now.missing === 'unread';
  return isMissing ? 'What your ideas and copies made couldn’t be read' : null;
};
/** Whether it is still read which accounts their ideas trade in, or what those made. */
export const readsIdeas = (get: Get): boolean => {
  const [user, now] = [get(userId), get(runsNow)];
  if (user === null) return false;
  if (!has(now)) return now.missing === 'loading';
  return now.value.some((one) => one.startedAt !== null && readsOne(get, user, one));
};

// ---------------------------------------------------------------- on its way there and back

export type Going = Way & { readonly user: string };
let going: readonly Going[] = [];
const told = new Set<() => void>();
const ways: Store<readonly Going[]> = { read: () => going, watch: (tell) => (told.add(tell), () => void told.delete(tell)) };
/** Null: both places show it by now. What tells of it comes with the file of the part that moves it (`ideas-moves.ts`). */
export const nowMoves = (id: string, one: Going | null): void => {
  going = [...going.filter((each) => each.id !== id), ...(one ? [one] : [])];
  for (const tell of told) tell();
};
export const isMoving = (id: string): boolean => going.some((one) => one.id === id);
/** What goes to an idea or comes back from one, from the press in this tab until both places surely show it. */
export const waysOfIdeas = (get: Get): readonly Way[] => {
  const user = get(userId);
  return get(ways).flatMap(({ user: whose, ...way }) => (whose === user ? [way] : []));
};

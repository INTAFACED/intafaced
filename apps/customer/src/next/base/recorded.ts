/**
 * The recorded trade somebody can take over without an account: ten real minutes of the market, with the next ten hidden until they decide.
 * Here is what every room of it needs and no screen of its own: the switch, the session once it is loaded, and whether somebody has done it.
 */
import type { Dec, Known, Live, Side } from '../plug.ts';
import type { ReplayCallResult, ReplayDecision, ReplayPart, ReplayRunResult, ReplayScenarioPublic } from '../plug/replay.ts';

/** On for everybody. `?ten-minutes=0` turns it off for this tab, also after the address has moved on, and here it goes off for all. */
const SWITCH = 'ten-minutes',
  ON = true,
  /** The same on the phone, which has a design of its own: `?ten-minutes-phone=0` turns off only that one. */
  PHONE = 'ten-minutes-phone',
  ON_PHONE = true;
const store = (kind: 'local' | 'session'): Storage | null => {
  try {
    return kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage;
  } catch {
    return null;
  }
};
const said = (word: string | null | undefined): boolean | null =>
  word == null ? null : /^(?:|1|true|on)$/i.test(word.trim()) ? true : /^(?:0|false|off)$/i.test(word.trim()) ? false : null;
/** Read once for each page: nothing on it may come or go while somebody looks at it. */
const read = new Map<string, boolean>();
function turned(name: string, first: boolean): boolean {
  const had = read.get(name);
  if (had !== undefined) return had;
  const key = `intafaced:switch:${name}`,
    tab = store('session'),
    asked = said(typeof location === 'undefined' ? null : new URLSearchParams(location.search).get(name));
  let on = asked ?? first;
  try {
    if (asked !== null) tab?.setItem(key, asked ? '1' : '0');
    on = asked ?? said(tab?.getItem(key)) ?? said(store('local')?.getItem(key)) ?? first;
  } catch {
    // Without storage the address alone says it.
  }
  read.set(name, on);
  return on;
}
export const recordedOn = (): boolean => turned(SWITCH, ON);
export const recordedOnPhone = (): boolean => recordedOn() && turned(PHONE, ON_PHONE);
/** For a test: the next question reads the address again. */
export const askAgain = (): void => read.clear();

// ---------------------------------------------------------------- the session

/** The one that opens. Another one that is there stands in for it, so a session that leaves the service never leaves an empty box. */
export const FIRST = 'btc-dec24-1815';
/** After a failure it is asked for again, each time a little later, and then no more until the page opens anew. */
const AGAIN_MS = [1_500, 5_000, 15_000, 45_000];
const LOADING: Known<never> = { is: 'loading' };
interface Session extends Live<ReplayScenarioPublic> {
  /** Asks at once, also after the last try has failed. */
  again(): void;
}
const sessions = new WeakMap<ReplayPart, Map<string, Session>>();
/** The part that `recordedOnly` was made from. An hour that is loaded stays the same one, whoever's account the desk shows. */
const whole = new WeakMap<ReplayPart, ReplayPart>(),
  only = new WeakMap<ReplayPart, ReplayPart>();
/**
 * The recorded hours and nothing that knows the person's own account: what the desk of an account somebody only looks at may have. About the account
 * on that desk it knows the ten minutes that cost it most, which anybody can work out from what is public.
 */
export function recordedOnly(replay: ReplayPart): ReplayPart {
  const had = only.get(replay);
  if (had) return had;
  const it: ReplayPart = {
    scenarios: () => replay.scenarios(),
    scenario: (id) => replay.scenario(id),
    run: (args) => replay.run(args),
    fromAddress: (from, opts) => replay.fromAddress(from, opts),
    ...(replay.ahead ? { ahead: (from) => replay.ahead!(from) } : {}),
  };
  only.set(replay, it);
  whole.set(it, replay);
  return it;
}
const KEPT = 'intafaced:recorded:';
/** A reload in the middle finds the same recorded hour at once. These are published prices and an example position, so nothing of a person's is in it. */
function kept(id: string): Known<ReplayScenarioPublic> {
  try {
    const was = JSON.parse(store('session')?.getItem(KEPT + id) ?? 'null') as ReplayScenarioPublic | null;
    if (was?.id === id && was.positions.length > 0 && was.leadCandles.length > 0) return { is: 'known', value: was, at: Date.now() };
  } catch {
    // Unreadable: it is asked for as on the first visit.
  }
  return LOADING;
}
function keep(session: ReplayScenarioPublic): void {
  try {
    store('session')?.setItem(KEPT + session.id, JSON.stringify(session));
  } catch {
    // Without storage a reload loads it again.
  }
}

const sessionsOf = (part: ReplayPart): Map<string, Session> => {
  const replay = whole.get(part) ?? part,
    all = sessions.get(replay) ?? new Map<string, Session>();
  sessions.set(replay, all);
  return all;
};
/** The hour of the account that stands on the desk. Its address says only that, never which account. */
export const THEIRS = 'account';
const GONE: Session = { read: () => NOT_HERE, watch: () => () => undefined, again: () => undefined },
  NOT_HERE: Known<never> = { is: 'unknown', why: 'This account isn’t open any more.' };
/** Which reading the hour is of, for as long as it stands here. */
const whose = new WeakMap<ReplayPart, string>();
export const theirsAre = (part: ReplayPart): string | null => whose.get(whole.get(part) ?? part) ?? null;
/** One word for each reading of an account, the same in every room. */
export const readingAs = (at: number, who: string | null | undefined): string => `${at}|${who ?? ''}`;
/** What a decision came to. */
export interface Came {
  readonly decision: ReplayDecision;
  readonly difference: Dec;
  /** The account held more than one trade. */ readonly many: boolean;
  /** The side of the trade it was decided about. */ readonly side?: Side | undefined;
}
/** Somebody has decided. `missed`: they went back before the end, so nobody has told them yet what it came to. */
export interface Lived {
  readonly missed: Came | null;
}
/** What somebody did with the recorded trade. At a real account they are told what the same comes to there, and nobody asks them twice. */
export type Did = 'closed' | 'nothing';
let did: Did | null = null,
  begins: Did | null = null;
export const didBefore = (): Did | null => did;
export const didWith = (d: ReplayDecision): void => {
  did = d === null ? 'nothing' : d.kind === 'close_all' || (d.kind === 'close' && d.orderType === 'market') ? 'closed' : null;
};
/** The hour that opens next runs with that at once. Asked for only once. */
export const beginWith = (as: Did | null): void => void (begins = as);
export const beginsWith = (): Did | null => {
  const as = begins;
  begins = null;
  return as;
};
/** Whose ten minutes somebody has decided on this page. Like the names below it stays in the page's memory. */
const livedHere = new Map<string, Lived>();
export const livedTheirs = (who: string | null): Lived | null => (who === null ? null : (livedHere.get(who) ?? null));
export const liveTheirs = (part: ReplayPart, missed: Came | null): void => {
  const of = theirsAre(part);
  if (of !== null) livedHere.set(of.slice(of.indexOf('|') + 1), { missed });
};
/** The desk can turn to it from now on. It stays on this page only: nothing of it is kept, and a reload leads back to now. Null: the account was left. */
export function bringTheirs(part: ReplayPart, hour: ReplayScenarioPublic | null, of?: string): void {
  whose.delete(whole.get(part) ?? part);
  if (!hour) return void sessionsOf(part).delete(THEIRS);
  if (of) whose.set(whole.get(part) ?? part, of);
  const now: Known<ReplayScenarioPublic> = { is: 'known', value: hour, at: Date.now() };
  sessionsOf(part).set(THEIRS, { read: () => now, watch: () => () => undefined, again: () => undefined });
}
export function recordedSession(part: ReplayPart, id: string = FIRST): Session {
  const replay = whole.get(part) ?? part,
    all = sessionsOf(part);
  const had = all.get(id);
  if (had) return had;
  if (id === THEIRS) return GONE;
  let now: Known<ReplayScenarioPublic> = kept(id),
    asking = false,
    tries = 0,
    timer: ReturnType<typeof setTimeout> | undefined;
  const heard = new Set<() => void>(),
    put = (next: Known<ReplayScenarioPublic>): void => {
      now = next;
      for (const f of heard) f();
    };
  const load = async (): Promise<Known<ReplayScenarioPublic>> => {
    const list = await replay.scenarios();
    if (!list.ok) return { is: 'unknown', why: list.words };
    const one = list.value.find((s) => s.id === id) ?? list.value.find((s) => s.source === 'recorded');
    if (!one) return { is: 'unknown', why: 'No recorded trade is here right now.' };
    const got = await replay.scenario(one.id);
    if (!got.ok) return { is: 'unknown', why: got.words };
    keep(got.value);
    return { is: 'known', value: got.value, at: Date.now() };
  };
  const ask = (): void => {
    if (asking || now.is === 'known') return;
    clearTimeout(timer);
    asking = true;
    void load()
      .catch((): Known<ReplayScenarioPublic> => ({ is: 'unknown', why: 'The recorded trade did not load.' }))
      .then((next) => {
        asking = false;
        put(next);
        const wait = next.is === 'known' ? undefined : AGAIN_MS[tries++];
        if (wait !== undefined) timer = setTimeout(() => heard.size && ask(), wait);
      });
  };
  const session: Session = {
    read: () => now,
    watch(f) {
      heard.add(f);
      ask();
      return () => void heard.delete(f);
    },
    again() {
      tries = 0;
      ask();
    },
  };
  all.set(id, session);
  return session;
}

// ---------------------------------------------------------------- where it stands: on the desk, and in the desk's address

const ASKED = 'recorded',
  DESK = '/trade/futures';
const moved = new Set<() => void>();
const tell = (): void => {
  for (const f of moved) f();
};
/** The recorded trade this address stands on, or null: the desk is at now. Away from the desk it stays what it was, for whoever comes back. */
let stood: string | null = null;
export function recordedAt(): string | null {
  if (typeof location === 'undefined') return null;
  if (location.pathname.replace(/(.)\/+$/, '$1') === DESK) stood = recordedOn() ? new URLSearchParams(location.search).get(ASKED) : null;
  return stood;
}
export function watchRecordedAt(f: () => void): () => void {
  moved.add(f);
  window.addEventListener('popstate', f);
  return () => {
    moved.delete(f);
    window.removeEventListener('popstate', f);
  };
}
interface Step {
  /** The desk of now is one step of the browser's back behind this one. */
  readonly fromNow?: true;
}
const step = (): Step => {
  const said: unknown = typeof history === 'undefined' ? null : history.state;
  return typeof said === 'object' && said !== null ? (said as Step) : {};
};
/** A press takes it over: one step of the browser's history, so Back leads to now. */
export function takeOver(id: string): void {
  const url = new URL(location.href);
  url.searchParams.set(ASKED, id);
  history.pushState({ fromNow: true } satisfies Step, '', url);
  seenRecorded();
  tell();
}
/** The desk turned by itself. Nobody pressed anything, so Back leads to where they came from and not to a desk they never left. */
export function turnTo(id: string): void {
  const url = new URL(location.href);
  url.searchParams.set(ASKED, id);
  url.searchParams.delete(AS_NEW);
  history.replaceState(null, '', url);
  seenRecorded();
  tell();
}
/** The browser goes back a moment after it was asked. Asked again until then it goes back twice, and out of the app. */
const GOES_MS = 1_000;
let went = Number.NEGATIVE_INFINITY;
/** Back to now, without another step for the browser's back to walk through. */
export function backToNow(): void {
  if (step().fromNow) {
    if (Date.now() - went < GOES_MS) return;
    went = Date.now();
    return history.back();
  }
  const url = new URL(location.href);
  url.searchParams.delete(ASKED);
  history.replaceState(null, '', url);
  tell();
}

// ---------------------------------------------------------------- decided

/** What somebody decided on the desk, and what came of it. Home shows it. */
export interface Outcome {
  readonly scenario: ReplayScenarioPublic;
  readonly decision: ReplayDecision;
  readonly result: ReplayRunResult;
  /** The desk has shown them the ten minutes already: Home begins with where every dollar went. */
  readonly seen?: true;
  /** The desk behind it asks once more. Whoever goes back without it finds what they left. */
  readonly again?: () => void;
}
let handed: Outcome | null = null;
export const handOver = (outcome: Outcome): void => void (handed = outcome);
/** Something was decided on the desk, and Home hasn't shown it yet. */
export const outcomeWaits = (): boolean => handed !== null;
export function handedOver(): Outcome | null {
  const it = handed;
  handed = null;
  return it;
}
const LAST = KEPT + 'outcome';
interface Stood {
  readonly id: string;
  readonly decision: ReplayDecision;
}
/** The page of an outcome knows which one it is, also after a reload: the decision, never the figures. Home writes its own steps into the history, so it is kept here. Calling what comes back forgets it, for whoever walks on. */
export function standOn(id: string, decision: ReplayDecision): () => void {
  try {
    store('session')?.setItem(LAST, JSON.stringify({ id, decision } satisfies Stood));
  } catch {
    // Without storage a reload asks which hour it should be.
  }
  return () => {
    try {
      store('session')?.removeItem(LAST);
    } catch {
      // Nothing was kept.
    }
  };
}
export function outcomeHere(): Stood | null {
  try {
    const was = JSON.parse(store('session')?.getItem(LAST) ?? 'null') as Stood | null;
    return typeof was?.id === 'string' && typeof was.decision === 'object' ? was : null;
  } catch {
    return null;
  }
}

/** Whoever decides nothing sees what closing would have been: one line alone compares with nothing. */
export const against = (decision: ReplayDecision, market: string, trades = 1): ReplayDecision =>
  decision ?? (trades > 1 ? { kind: 'close_all' } : { kind: 'close', symbol: market, share: '1', orderType: 'market', price: null });

/** Which parts have said that they can run what this page holds. An hour that was kept over a reload comes before anybody asked. */
const ready = new WeakSet<ReplayPart>();
const FAILED = { ok: false as const, words: 'The ten minutes did not run. Try again.' };
/** Runs what somebody decided beside what the same hour does without it. */
export async function runRecorded(
  replay: ReplayPart,
  scenario: ReplayScenarioPublic,
  decision: ReplayDecision,
): Promise<ReplayCallResult<ReplayRunResult>> {
  try {
    if (!ready.has(replay)) {
      const list = await replay.scenarios();
      if (!list.ok) return list;
      ready.add(replay);
    }
    const decisionB = against(decision, scenario.primaryMarket, scenario.positions.length);
    return await replay.run({ scenarioId: scenario.id, decisionB, decisionA: null });
  } catch {
    return FAILED;
  }
}

/** `?first-minute`: the desk does once more what it does for somebody who comes for the first time, whoever asks for it. */
const AS_NEW = 'first-minute';
/** What an address may say beside where the desk stands. With anything else in it somebody came for that, and nothing turns under them. */
const BESIDE = /^(?:first-minute|try|ten-minutes(?:-phone)?|ref|from|place|layout|exit|utm_[a-z]+)$/;
const SEEN = 'intafaced.next.recorded.seen';
/** Why the desk may turn to the recorded hour by itself: somebody asked for it, or they come for the first time and ask for nothing. Null: it may not. */
export function mayTurn({ search, hash }: Pick<Location, 'search' | 'hash'>): 'asked' | 'first' | null {
  const said = [...new URLSearchParams(search).keys()];
  if (!recordedOn() || said.includes(ASKED)) return null;
  if (said.includes(AS_NEW)) return 'asked';
  return !hash && said.every((k) => BESIDE.test(k)) && !recordedSeen() && !recordedDone() ? 'first' : null;
}
/** Once the desk has turned to it, by itself or by a press, it never comes uninvited again. */
export const recordedSeen = (): boolean => {
  try {
    return store('local')?.getItem(SEEN) != null;
  } catch {
    // A browser that keeps nothing would turn at every visit.
    return true;
  }
};
export const seenRecorded = (): void => {
  try {
    store('local')?.setItem(SEEN, '1');
  } catch {
    // Nothing can be kept here, and `recordedSeen` knows that.
  }
};

const ACCOUNT = 'intafaced.next.account.asked';
/** Whose desk has asked on this page. It stays in the page's memory: whoever leaves an account and reads it again isn't asked again. */
const askedHere = new Set<string>();
/** Whether the desk of the account that was read at this moment has asked already. Only the moment is kept, so nothing says whose account it is. */
export const accountAsked = (at: number, who: string | null): boolean => {
  if (who !== null && askedHere.has(who)) return true;
  try {
    return store('session')?.getItem(ACCOUNT) === String(at);
  } catch {
    return false;
  }
};
/** Somebody pressed in another room to try a stop on this account: its desk asks for one, whatever it was asked before. */
let wished: number | null = null;
export const askAccount = (at: number): void => void (wished = at);
export function accountWished(at: number): boolean {
  if (wished !== at) return false;
  wished = null;
  return true;
}
export const seenAccount = (at: number, who: string | null): void => {
  if (who !== null) askedHere.add(who);
  try {
    store('session')?.setItem(ACCOUNT, String(at));
  } catch {
    // Without storage a reload asks once more.
  }
};

const DONE = 'intafaced.next.recorded.done';
/** Once somebody saw how it ended, nobody offers it to them again. They still find it. */
export const recordedDone = (): boolean => {
  try {
    return store('local')?.getItem(DONE) != null;
  } catch {
    return false;
  }
};
export const doneRecorded = (): void => {
  try {
    store('local')?.setItem(DONE, '1');
  } catch {
    // Without storage it is offered again on the next visit.
  }
};

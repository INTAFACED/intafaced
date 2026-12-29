/**
 * The recorded trade somebody can take over without an account: ten real minutes of the market, with the next ten hidden until they decide.
 * Here is what every room of it needs and no screen of its own: the switch, the session once it is loaded, and whether somebody has done it.
 */
import { DESK_PATHS } from '../../app/desk-paths';
import type { Known, Live } from '../plug.ts';
import type { ReplayCallResult, ReplayDecision, ReplayPart, ReplayRunResult, ReplayScenarioPublic } from '../plug/replay.ts';

/** On for everybody. `?ten-minutes=0` turns it off for this tab, also after the address has moved on, and here it goes off for all. */
const SWITCH = 'ten-minutes',
  ON = true,
  /** The same on the phone, which has a design of its own: `?ten-minutes-phone=0` turns off only that one. */
  PHONE = 'ten-minutes-phone',
  ON_PHONE = true,
  /** Whether it is put in front of whoever has no account yet. Off: it waits in the search. `?ten-minutes-offer=1` offers it in this tab. */
  OFFER = 'ten-minutes-offer',
  OFFERED = false;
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
export const recordedOffered = (): boolean => recordedOn() && turned(OFFER, OFFERED);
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

export function recordedSession(replay: ReplayPart, id: string = FIRST): Session {
  const all = sessions.get(replay) ?? new Map<string, Session>();
  sessions.set(replay, all);
  const had = all.get(id);
  if (had) return had;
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

const ASKED = 'recorded';
const moved = new Set<() => void>();
const tell = (): void => {
  for (const f of moved) f();
};
/** The recorded trade this address stands on, or null: the desk is at now. Away from the desk it stays what it was, for whoever comes back. */
let stood: string | null = null;
export function recordedAt(): string | null {
  if (typeof location === 'undefined') return null;
  if (DESK_PATHS.has(location.pathname.replace(/(.)\/+$/, '$1')))
    stood = recordedOn() ? new URLSearchParams(location.search).get(ASKED) : null;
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
  tell();
}
/** Back to now, without another step for the browser's back to walk through. */
export function backToNow(): void {
  if (step().fromNow) return history.back();
  const url = new URL(location.href);
  url.searchParams.delete(ASKED);
  history.replaceState(null, '', url);
  tell();
}

/** What every search calls it, and other words somebody may look for it with. */
export const RECORDED_TITLE = 'Take over a recorded trade';
export const RECORDED_ALSO = 'both futures replay ten minutes 25 december example try without an account losing trade hidden prices';

// ---------------------------------------------------------------- decided

/** What somebody decided on the desk, and what came of it. Home shows it. */
export interface Outcome {
  readonly scenario: ReplayScenarioPublic;
  readonly decision: ReplayDecision;
  readonly result: ReplayRunResult;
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
export const against = (decision: ReplayDecision, market: string): ReplayDecision =>
  decision ?? { kind: 'close', symbol: market, share: '1', orderType: 'market', price: null };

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
    return await replay.run({ scenarioId: scenario.id, decisionB: against(decision, scenario.primaryMarket), decisionA: null });
  } catch {
    return FAILED;
  }
}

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

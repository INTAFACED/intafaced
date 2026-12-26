/**
 * The recorded trade somebody can take over without an account: ten real minutes of the market, with the next ten hidden until they decide.
 * Here is what every room of it needs and no screen of its own: the switch, the session once it is loaded, and whether somebody has done it.
 */
import type { Known, Live } from '../plug.ts';
import type { ReplayPart, ReplayScenarioPublic } from '../plug/replay.ts';

/** Off for everybody until it is turned on here. `?ten-minutes=1` turns it on for this tab, also after the address has moved on. */
const SWITCH = 'ten-minutes',
  ON = false;
const store = (kind: 'local' | 'session'): Storage | null => {
  try {
    return kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage;
  } catch {
    return null;
  }
};
const said = (word: string | null | undefined): boolean | null =>
  word == null ? null : /^(?:|1|true|on)$/i.test(word.trim()) ? true : /^(?:0|false|off)$/i.test(word.trim()) ? false : null;
const KEY = `intafaced:switch:${SWITCH}`;
/** Read once for each page: nothing on it may come or go while somebody looks at it. */
let on: boolean | null = null;
export function recordedOn(): boolean {
  if (on !== null) return on;
  const tab = store('session'),
    asked = said(typeof location === 'undefined' ? null : new URLSearchParams(location.search).get(SWITCH));
  try {
    if (asked !== null) tab?.setItem(KEY, asked ? '1' : '0');
    on = asked ?? said(tab?.getItem(KEY)) ?? said(store('local')?.getItem(KEY)) ?? ON;
  } catch {
    on = asked ?? ON;
  }
  return on;
}
/** For a test: the next question reads the address again. */
export const askAgain = (): void => void (on = null);

// ---------------------------------------------------------------- the session

/** The one that opens. Another one that is there stands in for it, so a session that leaves the service never leaves an empty box. */
const FIRST = 'btc-dec24-1815';
/** After a failure it is asked for again, each time a little later, and then no more until the page opens anew. */
const AGAIN_MS = [1_500, 5_000, 15_000, 45_000];
const LOADING: Known<never> = { is: 'loading' };
interface Session extends Live<ReplayScenarioPublic> {
  /** Asks at once, also after the last try has failed. */
  again(): void;
}
const sessions = new WeakMap<ReplayPart, Session>();

export function recordedSession(replay: ReplayPart): Session {
  const had = sessions.get(replay);
  if (had) return had;
  let now: Known<ReplayScenarioPublic> = LOADING,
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
    const one = list.value.find((s) => s.id === FIRST) ?? list.value.find((s) => s.source === 'recorded');
    if (!one) return { is: 'unknown', why: 'No recorded trade is here right now.' };
    const got = await replay.scenario(one.id);
    return got.ok ? { is: 'known', value: got.value, at: Date.now() } : { is: 'unknown', why: got.words };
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
  sessions.set(replay, session);
  return session;
}

// ---------------------------------------------------------------- asked for, and done

let wanted: string | null = null;
/** A press on "Take over this trade": the replay room opens this session at once, and only the next time it opens. */
export const takeOver = (id: string): void => void (wanted = id);
export function takenOver(): string | null {
  const id = wanted;
  wanted = null;
  return id;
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

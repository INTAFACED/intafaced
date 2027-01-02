/**
 * A person's setup, kept with their account. The browser holds all of it, and every screen reads it there at once, also without a connection; this carries what
 * changed to the account and brings what changed elsewhere. Each piece has the time of its last change, and the newest change of a piece stands.
 *
 * `intafaced.next.<person>.setup` holds those times. A piece without one was arranged before there was an account to keep it: it goes along, and gives way to
 * whatever is there already.
 */
import { isRecord } from '@intafaced/contracts/guards';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';
import {
  mergeSetup,
  SETUP_NAMESPACES,
  SETUP_PART_NAME_MAX,
  setupPreferenceSchema,
  setupRequestId,
  setupTooLarge,
  setupValueSchema,
  type SetupNamespace,
  type SetupValue,
} from '@intafaced/contracts/setup-preferences';
import { CONFLICT } from '../../../features/watchlists/rebase';
import { callAs, type ApiClient } from '../../../shared/api';
import type { Follow } from '../kept';
import type { Store } from '../store';
import { pieceName, pieceOf, same, TICKET, wayOf, type Pieces, type Way } from './parts';

/** A hand that drags an edge writes many times. */
const WAIT_MS = 1_500;
const EVERY_MS = 60_000;
/** Somebody who comes back to this window finds what they changed on another one. */
const BACK_MS = 2_000;
/** So long after the last press nobody works on this window, and what changed elsewhere may show. */
const HAND_MS = 30_000;
/** Nobody has a machine that was away for longer. */
const GONE_MS = 180 * 86_400_000;
/** What the browser still sends for a page that is closed. */
const LAST_BYTES = 60_000;
/** The time of a piece that was here before anybody wrote times. */
const BEFORE = 1;

interface Times {
  /** The account has answered once in this browser. */
  met: boolean;
  at: Record<string, number>;
  gone: Record<string, number>;
}
const NAME = 'setup';
const keyOf = (user: string, name: string): string => `intafaced.next.${user}.${name}`;
function readKey(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}
function timesOf(user: string): Times {
  const read = readKey(keyOf(user, NAME)),
    was = isRecord(read) ? read : {},
    times = (all: unknown): Record<string, number> =>
      Object.fromEntries(
        Object.entries(isRecord(all) ? all : {}).filter(
          (one): one is [string, number] => Number.isSafeInteger(one[1]) && Number(one[1]) > 0,
        ),
      );
  return { met: was['met'] === true, at: times(was['at']), gone: times(was['gone']) };
}
function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** What changed from `was` to `next`, one piece at a time. */
function changes(way: Way, was: unknown, next: unknown): { readonly now: Pieces; readonly put: string[]; readonly gone: string[] } {
  const [before, now] = [way.apart(was), way.apart(next)];
  return {
    now,
    put: [...now.keys()].filter((piece) => !before.has(piece) || !same(before.get(piece), now.get(piece))),
    gone: [...before.keys()].filter((piece) => !now.has(piece)),
  };
}

/** `ask`: also when nothing changed here. `still`: somebody works on this window. `last`: the page is closing. */
interface How {
  readonly ask: boolean;
  readonly still: boolean;
  readonly last?: boolean;
}

export interface SetupDeps {
  readonly api: () => Pick<ApiClient, 'call'>;
  readonly userId: Store<string | null>;
  readonly now?: () => number;
}

export function createSetup({ api, userId, now = Date.now }: SetupDeps) {
  const looks = new Map<string, Set<() => void>>();
  /** The account's records as this page saw them last, of the person who is signed in. */
  let seen: { readonly user: string; readonly records: Map<SetupNamespace, { version: number; value: SetupValue }> } | null = null;
  let queue: Promise<void> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Somebody has pressed something on this page since they came. */
  let touched = false;
  const waits = new Set<SetupNamespace>();
  /** Something here may not be in the account yet. */
  const owed = new Set<SetupNamespace>(SETUP_NAMESPACES);

  const follow: Follow = {
    opened(name, look) {
      if (!wayOf(name)) return;
      const all = looks.get(name) ?? new Set();
      looks.set(name, all.add(look));
    },
    onto(name, was, next, there) {
      const way = wayOf(name);
      if (!way) return next;
      const { now: mine, put, gone } = changes(way, was, next),
        all = way.apart(there);
      for (const piece of put) all.set(piece, mine.get(piece));
      for (const piece of gone) all.delete(piece);
      return way.together(all, next);
    },
    wrote(name, was, next) {
      const user = userId.read(),
        way = wayOf(name);
      if (user === null || !way) return;
      const { put, gone } = changes(way, was, next);
      if (!put.length && !gone.length) return;
      const times = timesOf(user),
        old = way.apart(was);
      const after = (part: string): number => Math.max(now(), (times.at[part] ?? 0) + 1, (times.gone[part] ?? 0) + 1);
      const stamp = (piece: string): void => {
        const part = pieceName(name, piece);
        // Before the account has answered, what appears in an empty browser is what everybody begins with. It never stands above what they arranged elsewhere.
        const at = times.met || old.has(piece) ? after(part) : BEFORE;
        delete times.gone[part];
        times.at[part] = at;
      };
      for (const piece of put) {
        stamp(piece);
        // A desk that is changed here stands, though it was deleted elsewhere in the meantime.
        const id = name === 'desk:boxes' ? /^at\/[^/]+\/(.*)$/s.exec(piece)?.[1] : undefined;
        if (id !== undefined) stamp(`desk/${id}`);
      }
      for (const piece of gone) {
        const part = pieceName(name, piece);
        times.gone[part] = after(part);
        delete times.at[part];
      }
      write(keyOf(user, NAME), times);
      owed.add(way.in);
      soon(way.in);
    },
  };

  /** All that this browser holds of one record, with its times. */
  function mineOf(user: string, ns: SetupNamespace): SetupValue {
    const times = timesOf(user),
      out: SetupValue = {},
      start = keyOf(user, '');
    for (const key of Object.keys(localStorage)) {
      const name = key.startsWith(start) ? key.slice(start.length) : '',
        way = wayOf(name);
      if (way?.in !== ns) continue;
      for (const [piece, value] of way.apart(readKey(key))) {
        const part = pieceName(name, piece),
          is = setupValueSchema.safeParse({ [part]: { at: times.at[part] ?? BEFORE, is: value } });
        if (part.length <= SETUP_PART_NAME_MAX && !(part in times.gone) && is.success) Object.assign(out, is.data);
      }
    }
    for (const [part, at] of Object.entries(times.gone)) if (wayOf(pieceOf(part)?.name ?? '')?.in === ns) out[part] = { at, gone: true };
    return out;
  }

  /**
   * What they arranged here before they had an account comes along with them, once, and stands under nobody's name any more. Only where neither the account nor
   * they have anything of their own, and never what a visitor typed.
   */
  function bring(user: string, ns: SetupNamespace): void {
    const { at } = timesOf(user),
      start = keyOf('visitor', '');
    for (const key of Object.keys(localStorage)) {
      const name = key.startsWith(start) ? key.slice(start.length) : '',
        way = wayOf(name);
      if (way?.in !== ns || name === 'command') continue;
      // A desk writes down by itself what everybody begins with, and `wrote` knows that from what somebody arranged.
      const theirs = [...way.apart(readKey(keyOf(user, name))).keys()];
      if (theirs.some((piece) => at[pieceName(name, piece)] !== BEFORE)) continue;
      if (write(keyOf(user, name), readKey(key))) localStorage.removeItem(key);
    }
  }

  /** Puts what is newer in the account into this browser. `still`: somebody is working here, and no desk moves under their hand. */
  function take(user: string, ns: SetupNamespace, value: SetupValue, still: boolean): void {
    const times = timesOf(user),
      names = new Map<string, Map<string, SetupValue[string]>>();
    for (const [part, one] of Object.entries(value)) {
      const of = pieceOf(part);
      if (!of || wayOf(of.name)?.in !== ns) continue;
      names.set(of.name, (names.get(of.name) ?? new Map()).set(of.piece, one));
    }
    for (const [name, theirs] of names) {
      const way = wayOf(name)!,
        key = keyOf(user, name),
        here = readKey(key),
        pieces = way.apart(here),
        lost: Pieces = new Map();
      let turned = false;
      for (const [piece, one] of theirs) {
        const part = pieceName(name, piece),
          had = pieces.has(piece),
          mine = Math.max(times.at[part] ?? 0, times.gone[part] ?? 0) || (had ? BEFORE : 0);
        if (one.at < mine) continue;
        if ('gone' in one) {
          times.gone[part] = one.at;
          delete times.at[part];
          turned = pieces.delete(piece) || turned;
          continue;
        }
        times.at[part] = one.at;
        delete times.gone[part];
        if (had && (way.place?.(piece) || same(pieces.get(piece), one.is))) continue;
        if (had && mine === BEFORE) lost.set(piece, pieces.get(piece));
        pieces.set(piece, one.is);
        turned = true;
      }
      if (turned) write(key, way.together(pieces, here, lost));
    }
    times.met = true;
    for (const [part, at] of Object.entries(times.gone)) if (now() - at > GONE_MS) delete times.gone[part];
    write(keyOf(user, NAME), times);
    showAll(ns, still);
  }
  function showAll(ns: SetupNamespace, still: boolean): void {
    for (const [name, all] of looks)
      if (wayOf(name)?.in === ns && !(still && name === 'desk:boxes') && !(touched && TICKET.has(name))) for (const look of all) look();
  }

  /** One record: what the account has comes here, and what is newer here goes there. */
  async function carry(user: string, ns: SetupNamespace, { ask, still, first, last = false }: How & { first: boolean }) {
    for (let turn = 0; turn < 4; turn += 1) {
      if (userId.read() !== user) return;
      const client = api();
      if (seen?.user !== user) seen = { user, records: new Map() };
      const { records } = seen;
      let there = records.get(ns);
      if (ask || turn > 0 || !there) {
        const read = await callAs(client, IDENTITY_PREFERENCES_GET, { namespace: ns }, setupPreferenceSchema);
        if (!read.ok || userId.read() !== user) return;
        const isNew = there?.version !== read.data.version;
        there = { version: read.data.version, value: read.data.value ?? {} };
        records.set(ns, there);
        if (first && read.data.value === null) bring(user, ns);
        if (isNew) take(user, ns, there.value, still);
        else showAll(ns, still);
        if (isNew) owed.add(ns);
      }
      if (!owed.has(ns)) return;
      owed.delete(ns);
      const oldest = now() - GONE_MS,
        both = Object.fromEntries(
          Object.entries(mergeSetup(there.value, mineOf(user, ns))).filter(([, one]) => !('gone' in one && one.at < oldest)),
        );
      // The record is full: this browser goes on keeping all of it, and nothing in the account is lost.
      if (same(both, there.value) || setupTooLarge(both)) return;
      const asked = { namespace: ns, value: both, ifVersion: there.version },
        said = await client.call(
          IDENTITY_PREFERENCES_SET,
          { ...asked, clientRequestId: setupRequestId({ userId: user, ...asked }) },
          last && JSON.stringify(both).length < LAST_BYTES ? { keepalive: true } : {},
        );
      if (said.ok) {
        if (seen?.user === user) records.set(ns, { version: said.data.version, value: both });
        return;
      }
      owed.add(ns);
      if (!said.message.includes(CONFLICT)) {
        // Nobody knows whether it was kept. The next look says so.
        records.delete(ns);
        return;
      }
    }
  }
  function run(all: readonly SetupNamespace[], how: How): Promise<void> {
    const user = userId.read();
    if (user === null) return Promise.resolve();
    queue = queue.then(async () => {
      const first = !timesOf(user).met;
      await Promise.all(all.map((ns) => carry(user, ns, { ...how, first }).catch(() => undefined)));
    });
    return queue;
  }
  function flush(last = false): void {
    clearTimeout(timer);
    timer = undefined;
    const all = [...waits];
    waits.clear();
    if (all.length) void run(all, { ask: false, still: true, last });
  }
  function soon(ns: SetupNamespace): void {
    waits.add(ns);
    clearTimeout(timer);
    timer = setTimeout(flush, WAIT_MS);
  }

  /** Begins to look, now and whenever somebody comes back to this window. */
  function start(): () => void {
    let looked = 0,
      pressed = 0;
    const hand = (): void => {
      pressed = now();
      touched = true;
    };
    const look = (still: boolean): void => {
      looked = now();
      void run(SETUP_NAMESPACES, { ask: true, still });
    };
    const seenAgain = (): void => {
      if (document.visibilityState === 'hidden') flush(true);
      else if (now() - looked > BACK_MS) look(false);
      else for (const ns of SETUP_NAMESPACES) showAll(ns, false);
    };
    const leaves = (): void => flush(true);
    const stop = userId.watch(() => {
      clearTimeout(timer);
      waits.clear();
      seen = null;
      touched = false;
      for (const ns of SETUP_NAMESPACES) owed.add(ns);
      look(false);
    });
    const every = setInterval(() => {
      if (document.visibilityState !== 'hidden') look(now() - pressed < HAND_MS);
    }, EVERY_MS);
    document.addEventListener('visibilitychange', seenAgain);
    window.addEventListener('pointerdown', hand, true);
    window.addEventListener('keydown', hand, true);
    window.addEventListener('focus', seenAgain);
    window.addEventListener('online', seenAgain);
    window.addEventListener('pagehide', leaves);
    look(false);
    return () => {
      stop();
      clearInterval(every);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', seenAgain);
      window.removeEventListener('pointerdown', hand, true);
      window.removeEventListener('keydown', hand, true);
      window.removeEventListener('focus', seenAgain);
      window.removeEventListener('online', seenAgain);
      window.removeEventListener('pagehide', leaves);
    };
  }
  return { follow, start, settled: () => queue };
}

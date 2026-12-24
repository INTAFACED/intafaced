/**
 * What a person saw last, kept on this device, so that their page stands at once and says from when it is, while the newest answers are on their way.
 * It is only for drawing (`plug.seen`). An order, a close or a payment is never made from it: those read `account` and `holdings`, which
 * don't know about it.
 */
import { onForgetDeviceSessionKeys } from '../../shared/device-session-key';
import { keptHere } from '../../shared/kept-here';
import type { Known, Live, Time } from '../plug';
import { derive, type Get, type Store } from './store';

interface Kept {
  /** The wallet and the exchange it was about. Of another one it says nothing. */
  readonly wallet: string;
  readonly venue: string;
  /** Which account stood behind that wallet, where an exchange says it: a copy may have taken its place since. */
  readonly account?: string | null;
  readonly all: Readonly<Record<string, { readonly value: unknown; readonly at: Time }>>;
}
export interface Whose {
  readonly userId: Store<string | null>;
  /** Null while it isn't known yet, and empty when there is none. */
  readonly wallet: (get: Get) => string | null;
  readonly venue: (get: Get) => string | null;
  /** Null while no answer has said it, and where the exchange has no such thing. */
  readonly account: (get: Get) => string | null;
}

interface How<T> {
  /** The newest answer is there and still lacks a part. What may stand until then, or null when the answer may stand by itself. */
  readonly fill?: (get: Get, now: T, last: T) => T | null;
  /** What of an answer is worth keeping. Null: nothing yet. */
  readonly keep?: (now: T) => T | null;
  /** It also stands while the newest answer can't be read. The screen then says why beside it, from the newest answer itself. */
  readonly stays?: true;
}

const NAME = /^intafaced\.next\..+\.last-seen$/;
const nameOf = (user: string) => `intafaced.next.${user}.last-seen`;
const forget = (but?: string) => {
  for (const name of keptHere.names()) if (NAME.test(name) && name !== but) keptHere.drop(name);
};
/** A page that is left open writes this often. It also writes when it is left. */
const EVERY_MS = 30_000;
/** After this long it says too little about today. */
const TOO_OLD_MS = 7 * 24 * 3_600_000;

export function createRemembered(whose: Whose) {
  const sources = new Map<string, () => { value: unknown; at: Time } | null>();
  let read: { user: string; kept: Kept | null } | null = null;
  const keptOf = (user: string): Kept | null => {
    if (read?.user === user) return read.kept;
    let kept: Kept | null = null;
    try {
      const text = keptHere.get(nameOf(user));
      const was = text === null ? null : (JSON.parse(text) as Kept);
      if (was && typeof was.wallet === 'string' && typeof was.venue === 'string' && was.all) kept = was;
    } catch {
      // unreadable: then nothing is remembered
    }
    read = { user, kept };
    return kept;
  };

  function remembered<T>(name: string, now: Live<T>, { fill, keep = (one) => one, stays }: How<T> = {}): Live<T> {
    sources.set(name, () => {
      const one = now.read();
      const value = one.is === 'known' ? keep(one.value) : null;
      return one.is === 'known' && value !== null ? { value, at: one.at } : null;
    });
    return derive<Known<T>>((get) => {
      const one = get(now);
      const there = one.is === 'known' || one.is === 'old';
      if (there ? !fill : one.is === 'unknown' && !stays) return one;
      const user = get(whose.userId);
      const kept = user === null ? null : keptOf(user);
      const last = kept?.all[name] as { value: T; at: Time } | undefined;
      if (!kept || !last || Date.now() - last.at > TOO_OLD_MS) return one;
      const [wallet, venue, account] = [whose.wallet(get), whose.venue(get), whose.account(get)];
      if (account !== null && account !== kept.account) return one;
      if ((wallet !== null && wallet !== kept.wallet) || (venue !== null && venue !== kept.venue)) return one;
      // an answer that comes late can lack a part just as well
      if (there) {
        const filled = fill!(get, one.value, last.value);
        return filled === null ? one : { is: 'old', value: filled, at: last.at };
      }
      return { is: 'old', value: last.value, at: last.at };
    });
  }

  /** Whose wallet it was at the last visit and what stood there, only to ask for the newest of it early. Null: nothing kept. */
  function last(user: string): { readonly wallet: string; readonly value: (name: string) => unknown } | null {
    const kept = keptOf(user);
    return kept && { wallet: kept.wallet, value: (name) => kept.all[name]?.value };
  }

  const get: Get = (one) => one.read();
  function write(): void {
    const user = whose.userId.read();
    const [wallet, venue, account] = [whose.wallet(get), whose.venue(get), whose.account(get)];
    if (user === null || !wallet || venue === null) return;
    const was = keptOf(user);
    const same = was?.wallet === wallet && was.venue === venue && (account === null || account === was.account);
    const all: Record<string, { value: unknown; at: Time }> = same ? { ...was.all } : {};
    for (const [name, source] of sources) {
      const now = source();
      if (now) all[name] = now;
    }
    if (Object.keys(all).length === 0) return;
    const kept: Kept = { wallet, venue, account: account ?? (same ? (was.account ?? null) : null), all };
    read = { user, kept };
    keptHere.set(nameOf(user), JSON.stringify(kept));
  }
  /** Begins to keep. Whoever signs out, in any tab, takes all of it away, and nobody leaves theirs for the next one. */
  function start(): () => void {
    const mine = () => {
      const user = whose.userId.read();
      if (user !== null) forget(nameOf(user));
    };
    mine();
    const hidden = () => {
      if (document.visibilityState === 'hidden') write();
    };
    const stops = [
      whose.userId.watch(mine),
      onForgetDeviceSessionKeys(() => {
        read = null;
        forget();
      }),
    ];
    const timer = setInterval(write, EVERY_MS);
    window.addEventListener('pagehide', write);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      for (const stop of stops) stop();
      clearInterval(timer);
      window.removeEventListener('pagehide', write);
      document.removeEventListener('visibilitychange', hidden);
      write();
    };
  }
  return { remembered, last, start };
}

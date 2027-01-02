/**
 * What the desk remembers while nobody looks. One memory for each plug, so that
 * the line, the receipt and the history mean the same thing.
 */
import type { Dec, Known, Live, MarketId, Plug, Time, Who } from '../../../plug';

/** When this page was opened: the desk asks for this file at once. */
export const opened = Date.now();
const never: Known<null> = { is: 'known', value: null, at: 0 };
/** Stands in for a part of the plug that this engine doesn't have. */
export const nothing: Live<null> = { read: () => never, watch: () => () => {} };

/** Nobody looked, or nothing arrived, from `from` until `to`. `to` is null until the account has caught up. */
export interface Gap {
  from: Time;
  to: Time | null;
}
/** The prices of a return arrive one after the other; from here on the result of the absence stands still. */
export const SETTLED = 20_000;
/** A position whose stop was asked for and isn't there. */
export interface Bare {
  market: MarketId;
  stop: Dec;
}
export interface Memory {
  /** Stays, over a reload too, until the stop stands, the position is gone or the person says to leave it so. */
  bare: Live<Bare | null> & { set(next: Bare | null): unknown };
  gap: Live<Gap | null>;
  /** What the account made in the gap that ended at `to`: it follows until the return has settled, and then it is the past. */
  made(to: Time, since: Known<Dec | null>, who?: Known<Who>): Dec | null;
  /** The person has read it. */
  forget(): void;
  /** Listens to the page and the line. Returns how to stop. */
  listen(): () => void;
}
/** Shorter than this and a glance at the screen tells the story: then nothing is said at all. */
const SHORT = 10 * 60_000;
const BEAT = 5_000;

function cell<T>(value: T) {
  let now: Known<T> = { is: 'known', value, at: Date.now() };
  const watchers = new Set<() => void>();
  return {
    value: () => (now as { value: T }).value,
    set(next: T) {
      if (next === (now as { value: T }).value) return;
      now = { is: 'known', value: next, at: Date.now() };
      watchers.forEach((run) => run());
    },
    live: {
      read: () => now,
      watch(run: () => void) {
        watchers.add(run);
        return () => {
          watchers.delete(run);
        };
      },
    } as Live<T>,
  };
}
function remember(p: Plug): Memory {
  const gap = cell<Gap | null>(null);
  let last: { to: Time; made: Dec } | null = null;
  const here = p.kept?.('desk:here', 0),
    read = p.kept?.('desk:gap-read', 0);
  const kept = (live: Live<number> | undefined) => {
    const k = live?.read();
    return k && 'value' in k ? k.value : 0;
  };
  const caught = () => p.positions.read().is === 'known' && p.quotes.read().is === 'known';
  /** Two absences without a look between them are one. */
  const missed = (from: Time) => {
    if (from <= kept(read)) return;
    gap.set({ from: Math.min(from, gap.value()?.from ?? Infinity), to: null });
  };
  let listeners = 0,
    stop = () => {};
  function start() {
    let beat = Date.now(),
      left: Time | null = document.hidden ? beat : null,
      lost: Time | null = null;
    const before = kept(here);
    if (before && beat - before >= SHORT) missed(before);
    // Somebody whose last visit only the market half knows of.
    else if (!before) {
      const daily = p.daily?.away;
      const once = () => {
        const a = daily?.read();
        if (a && 'value' in a && a.value) {
          missed(a.value.since);
          off?.();
        }
      };
      const off = daily?.watch(once);
      once();
    }
    const settle = () => {
      const open = gap.value();
      if (open && open.to === null && !document.hidden && caught()) gap.set({ from: open.from, to: Date.now() + 1_500 });
    };
    const turn = () => {
      if (document.hidden) {
        left ??= Date.now();
        here?.set(Date.now());
        return;
      }
      if (left !== null && Date.now() - left >= SHORT) missed(left);
      left = null;
      settle();
    };
    const line = () => {
      const q = p.quotes.read();
      if (q.is === 'known') {
        if (lost !== null && Date.now() - lost >= SHORT && left === null) missed(lost);
        lost = null;
      } else if (q.is === 'old' && Date.now() - q.at < 2 * SHORT) lost ??= q.at;
      settle();
    };
    const timer = window.setInterval(() => {
      const now = Date.now();
      // The machine slept with the page in front: timers stand still, and nothing turns.
      if (left === null && now - beat >= SHORT) missed(beat);
      beat = now;
      if (left === null && lost === null) here?.set(now);
      line();
    }, BEAT);
    const offs = [p.quotes.watch(line), p.positions.watch(settle)];
    const leaving = () => here?.set(left ?? Date.now());
    document.addEventListener('visibilitychange', turn);
    window.addEventListener('pagehide', leaving);
    stop = () => {
      clearInterval(timer);
      offs.forEach((off) => off());
      document.removeEventListener('visibilitychange', turn);
      window.removeEventListener('pagehide', leaving);
    };
    settle();
  }
  return {
    bare: p.kept?.<Bare | null>('desk:bare', null) ?? { ...nothing, set() {} },
    gap: gap.live,
    made(to, since, who = p.who?.read()) {
      // An unanswered refresh can still belong to this account. Signing out or starting a new reading ends it.
      if (since.is === 'loading' || (who && (!('value' in who) || who.value.as !== 'person'))) {
        last = null;
        return null;
      }
      const now = 'value' in since ? since.value : null;
      if (now !== null && (last?.to !== to || Date.now() < to + SETTLED)) last = { to, made: now };
      return last?.to === to ? last.made : null;
    },
    forget() {
      const g = gap.value();
      if (g) read?.set(g.to ?? Date.now());
      gap.set(null);
    },
    listen() {
      if (!listeners++) start();
      return () => {
        if (!--listeners) stop();
      };
    },
  };
}
const all = new WeakMap<Plug, Memory>();
export function memory(p: Plug): Memory {
  let m = all.get(p);
  if (!m) all.set(p, (m = remember(p)));
  return m;
}

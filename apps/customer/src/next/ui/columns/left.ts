/** Advice a person has read and doesn't want to follow. It leaves Home and the coin's page, until it is about something new. */
import { useSyncExternalStore } from 'react';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Danger, Hold, Known, Plug, Told } from '../../plug.ts';
import { useOn } from './kept.ts';

type Advice = Pick<Danger, 'kind' | 'market'>;
type Answer = Pick<Told, 'market' | 'at' | 'review'>;
type Context = Pick<Plug, 'noticeScope'> & Partial<Pick<Plug, 'mode' | 'replayAt'>>;
const DAYS = 3 * 86_400_000;
const TOLD_FOR = 86_400_000;
/** As long as a win offers to be paid with. */
const WIN_FOR = 8 * 86_400_000;
/** Longer than another wallet waits to be paid, also where its day began late. */
const INTO_FOR = 30 * 86_400_000;
const nameOf = (d: Advice): string => `${d.kind}:${d.market ?? ''}`;
// Keep the quote reference without copying the account's address into a row id or a preference.
function pressSuffix(review: string | undefined): string {
  return review ? `:${review.replace(/^convert:[^:]+:/, 'convert:')}` : '';
}
/** Pending presses can share a market and a timestamp too. */
export function nameHeld(x: Hold): string {
  return `held:${x.market}:${x.since}${pressSuffix(x.review)}`;
}
/** Two answers can come for one market at the same moment: whoever read the first has not read the second. */
export function nameTold(x: Answer): string {
  return `told:${x.market}:${x.at}${pressSuffix(x.review)}`;
}
/** Only advice can be left. A trade without a stop, or one close to its end, stays in sight. */
export const mayLeave = (d: Pick<Danger, 'kind'>): boolean =>
  d.kind === 'weekend' || d.kind === 'funding' || d.kind === 'crash' || d.kind === 'closed market' || d.kind === 'away';

function read(key: string): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (saved && typeof saved === 'object')
      return Object.fromEntries(Object.entries(saved).filter(([, t]) => typeof t === 'number' && t > Date.now()));
  } catch {
    // No usable record.
  }
  return {};
}

/** Callbacks stay with the account that showed the advice, even when an order answers after a switch. */
function notices(key: string | null) {
  let kept: Record<string, number> = key ? read(key) : {};
  const heard = new Set<() => void>();
  function update(next: Record<string, number>): void {
    kept = next;
    for (const f of heard) f();
  }
  function keep(names: readonly string[], lasts = DAYS): void {
    if (!key || !names.length) return;
    const until = Date.now() + lasts;
    // Another tab may have kept something since, which must not be lost here.
    const next = {
      ...Object.fromEntries(Object.entries(kept).filter(([, t]) => t > Date.now())),
      ...read(key),
      ...Object.fromEntries(names.map((x) => [x, until])),
    };
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Private window: still remember it on this page.
    }
    update(next);
  }
  const isHeard = (x: Answer): boolean => (kept[nameTold(x)] ?? 0) > Date.now();
  return {
    isLeft: (d: Advice): boolean => mayLeave(d) && (kept[nameOf(d)] ?? 0) > Date.now(),
    leave(d: Advice) {
      if (mayLeave(d)) keep([nameOf(d)]);
    },
    /** The line that offers to pay with a closed win, by when that trade closed. */
    isWinLeft: (closedAt: number): boolean => (kept[`win:${closedAt}`] ?? 0) > Date.now(),
    leaveWin: (closedAt: number) => keep([`win:${closedAt}`], WIN_FOR),
    /** Another wallet for what they sell, by the change that waits. Kept on this device alone: whoever asked for it on another one can't hide it here. */
    isIntoSeen: (change: string): boolean => (kept[`into:${change}`] ?? 0) > Date.now(),
    seeInto: (change: string) => keep([`into:${change}`], INTO_FOR),
    isHeard,
    hear: (all: readonly Answer[]) => keep(all.filter((x) => !isHeard(x)).map(nameTold)),
    unheard: (all: readonly Told[], whole: boolean) =>
      all.filter((x) => !!x.whole === whole && x.at > Date.now() - TOLD_FOR && !isHeard(x)),
    snapshot: () => kept,
    watch(f: () => void) {
      heard.add(f);
      return () => {
        heard.delete(f);
      };
    },
    refresh: () => update(key ? { ...kept, ...read(key) } : {}),
    clear: () => update({}),
  };
}

const byKey = new Map<string, ReturnType<typeof notices>>();
const unknown = notices(null);
const scope = (plug: Context) => (plug.mode === 'watching' || plug.replayAt !== undefined ? NOT_YET : (plug.noticeScope ?? NOT_YET));
function forScope(now: Known<string | null>) {
  if (now.is !== 'known' || !now.value) return unknown;
  const key = `glass:left:${now.value}`;
  let one = byKey.get(key);
  if (!one) {
    one = notices(key);
    byKey.set(key, one);
  }
  return one;
}
export const leftFor = (plug: Context) => forScope(scope(plug).read());

if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.storageArea && e.storageArea !== window.localStorage) return;
    if (e.key === null) {
      for (const one of byKey.values()) one.clear();
    } else {
      const one = byKey.get(e.key);
      if (one) one.refresh();
    }
  });

export const useNoticeAccount = (plug: Context) => forScope(useLive(scope(plug)));

/** The page draws again when the account changes or something is read here or in another tab. */
export function useLeft(plug: Context) {
  const one = useNoticeAccount(plug);
  useSyncExternalStore(one.watch, one.snapshot);
  return one;
}

/** What stands on this screen counts as read, so no other page says it again. */
export function useHeard(plug: Context, all: readonly Answer[]): void {
  const one = leftFor(plug);
  useOn([all.map(nameTold).join()], () => one.hear(all));
}

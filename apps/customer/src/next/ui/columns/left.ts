/** Advice a person has read and doesn't want to follow. It leaves Home and the coin's page, until it is about something new. */
import { useSyncExternalStore } from 'react';
import type { Danger, Told } from '../../plug.ts';
import { useOn } from './kept.ts';

const KEY = 'glass:left',
  DAYS = 3 * 86_400_000;
const read = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
};
let kept = read(),
  turn = 0;
const heard = new Set<() => void>();
const nameOf = (d: Pick<Danger, 'kind' | 'market'>): string => `${d.kind}:${d.market ?? ''}`;
/** Only advice can be left. A trade without a stop, or one close to its end, stays in sight. */
export const mayLeave = (d: Pick<Danger, 'kind'>): boolean =>
  d.kind === 'weekend' || d.kind === 'funding' || d.kind === 'crash' || d.kind === 'closed market' || d.kind === 'away';
export const isLeft = (d: Pick<Danger, 'kind' | 'market'>): boolean => mayLeave(d) && (kept[nameOf(d)] ?? 0) > Date.now();
export const leave = (d: Pick<Danger, 'kind' | 'market'>): void => keep([nameOf(d)]);
/** What became of an order that gave no answer: once somebody read it, Home has nothing more to say about it. */
const nameTold = (x: Pick<Told, 'market' | 'at'>): string => `told:${x.market}:${x.at}`;
export const isHeard = (x: Pick<Told, 'market' | 'at'>): boolean => (kept[nameTold(x)] ?? 0) > Date.now();
export function hear(all: readonly Pick<Told, 'market' | 'at'>[]): void {
  const fresh = all.filter((x) => !isHeard(x));
  if (fresh.length) keep(fresh.map(nameTold));
}
/** For this long a page says what became of an order, unless somebody read it before. */
const TOLD_FOR = 86_400_000;
/** The late answers nobody has read yet, on Home and on the desk alike. `whole`: the order arrived with all that belongs to it, and nobody has to do anything. */
export const unheard = (all: readonly Told[], whole: boolean): readonly Told[] =>
  all.filter((x) => !!x.whole === whole && x.at > Date.now() - TOLD_FOR && !isHeard(x));
/** What stands on this screen counts as read, so no other page says it again. */
export function useHeard(all: readonly Pick<Told, 'market' | 'at'>[]): void {
  useOn([all.map(nameTold).join()], () => hear(all));
}
function keep(names: readonly string[]): void {
  const until = Date.now() + DAYS;
  // Another tab may have kept something since, which must not be lost here.
  kept = {
    ...Object.fromEntries(Object.entries({ ...kept, ...read() }).filter(([, t]) => t > Date.now())),
    ...Object.fromEntries(names.map((x) => [x, until])),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* private window */
  }
  tell();
}
function tell(): void {
  turn++;
  for (const f of heard) f();
}
// What was read or left in another tab is read here too: Home and the desk often stand side by side.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    kept = { ...kept, ...read() };
    tell();
  });
/** The page draws again when something was left. */
export const useLeft = (): number =>
  useSyncExternalStore(
    (f) => {
      heard.add(f);
      return () => {
        heard.delete(f);
      };
    },
    () => turn,
  );

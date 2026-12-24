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
/** What stands on this screen counts as read, so Home doesn't say it again. */
export function useHeard(all: readonly Pick<Told, 'market' | 'at'>[]): void {
  useOn([all.map(nameTold).join()], () => hear(all));
}
function keep(names: readonly string[]): void {
  const until = Date.now() + DAYS;
  kept = {
    ...Object.fromEntries(Object.entries(kept).filter(([, t]) => t > Date.now())),
    ...Object.fromEntries(names.map((x) => [x, until])),
  };
  turn++;
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* private window */
  }
  for (const f of heard) f();
}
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

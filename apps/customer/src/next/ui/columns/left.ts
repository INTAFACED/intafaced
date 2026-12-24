/** Advice a person has read and doesn't want to follow. It leaves Home and the coin's page, until it is about something new. */
import { useSyncExternalStore } from 'react';
import type { Danger } from '../../plug.ts';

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
export function leave(d: Pick<Danger, 'kind' | 'market'>): void {
  kept = { ...Object.fromEntries(Object.entries(kept).filter(([, t]) => t > Date.now())), [nameOf(d)]: Date.now() + DAYS };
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

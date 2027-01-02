/**
 * Pro on the phone: the order page of somebody who trades all day, with the book beside the form. One switch, remembered. Its files come only once it
 * is on, so that a page for everybody else stays as small as it was.
 */
import { keptOnce, type Stored } from '../../base/kept.ts';
import { useLive } from '../../base/use-live.ts';
import type { Known, Plug } from '../../plug.ts';
import { later } from '../columns/later.tsx';
import { known, type Page } from '../columns/trail.ts';

export interface ProChoice {
  on: boolean;
  /** The book stands on the other side, for who holds the phone in the left hand. */
  left: boolean;
}
const FIRST: ProChoice = { on: false, left: false };
const choiceOf = (raw: unknown): ProChoice => {
  const x = (raw ?? {}) as Partial<ProChoice>;
  return { on: x.on === true, left: x.left === true };
};
function inPage(): Stored<ProChoice> {
  let now: Known<ProChoice> = { is: 'known', value: FIRST, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f) => {
      all.add(f);
      return () => all.delete(f);
    },
    set: (value) => {
      now = { is: 'known', value, at: Date.now() };
      for (const f of all) f();
    },
  };
}
/** Before the app is there, a sheet can already stand. */
const NOWHERE = inPage();
const store = (plug: Plug | undefined): Stored<ProChoice> =>
  !plug ? NOWHERE : keptOnce(plug, 'phone:pro', () => plug.kept?.<ProChoice>('phone:pro', FIRST) ?? inPage());
/** Whoever only looks on writes no order, so there is nothing to switch. */
const offered = (plug: Plug | undefined): boolean => !!plug && plug.mode !== 'watching';
export function usePro(plug: Plug | undefined): ProChoice & { set(next: Partial<ProChoice>): void } {
  const of = store(plug),
    now = choiceOf(known(useLive(of)));
  // A past moment has only this one: the calm page tells of the account of now.
  const past = plug?.mode === 'practice' && plug.replayAt !== undefined;
  return { on: past || (now.on && offered(plug)), left: now.left, set: (next) => of.set({ ...choiceOf(known(of.read())), ...next }) };
}
export interface ProProps {
  page: Extract<Page, { k: 'trade' }>;
  at: number;
}
export const ProForm = later<ProProps>(() => import('./pro.tsx').then((m) => m.Pro));

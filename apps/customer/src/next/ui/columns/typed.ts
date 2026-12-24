/** What somebody typed for an order, in their own words, so that its trade can say it later. It is kept with what they set up, and of an order that isn't in it nothing is said. */
import type { Outcome, Plug } from '../../plug.ts';
import { useKnown, usePlug } from './kit.tsx';
import { known } from './trail.ts';

type Kept = readonly (readonly [order: string, words: string])[];
/** The newest ones. Older trades say what was asked for without the words. */
const MOST = 200;
const LONG = 160;
const shelf = (plug: Plug): ReturnType<NonNullable<Plug['kept']>> | undefined => plug.kept?.<Kept>('typed', []) as never;

/** Only of an order that was taken: whatever never left has no trade. */
export function keepTyped(plug: Plug, said: string | undefined, out: Outcome): void {
  const at = shelf(plug),
    words = said?.trim().slice(0, LONG),
    order = out.result === 'accepted' ? out.orders[0] : undefined;
  if (!at || !words || !order) return;
  const was = (known(at.read()) ?? []) as Kept;
  at.set([[order.toLowerCase(), words] as const, ...was.filter(([id]) => id !== order.toLowerCase())].slice(0, MOST));
}
export function useTyped(): (order: string) => string | null {
  const plug = usePlug(),
    all = (useKnown(shelf(plug)) ?? []) as Kept;
  return (order) => all.find(([id]) => id === order.toLowerCase())?.[1] ?? null;
}

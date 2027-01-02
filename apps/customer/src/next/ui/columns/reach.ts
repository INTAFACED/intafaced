/** What a trade that is over risked, and how far the price went while it was open: a few lines on its own page. */
import { cmp, div } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { stopNoun } from '../../base/stop-words.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Plug } from '../../plug.ts';
import type { Deal } from '../../plug/deal.ts';
import { cash, pct } from './figure.ts';

export interface Reached {
  readonly name: string;
  readonly says: string;
  /** What it colours like. Null: it stays plain. */
  readonly value: Dec | null;
}
/** Empty while it is open, and where nobody can tell. */
export function useReach(plug: Pick<Plug, 'measured'>, deal: Pick<Deal, 'is' | 'fills' | 'net' | 'side'> | null): readonly Reached[] {
  const over = deal?.is === 'closed' ? deal : null,
    now = useLive((over && plug.measured) || NOT_YET),
    last = over?.fills.findLast((one) => !one.adds)?.id,
    one = 'value' in now && last !== undefined ? now.value.get(last) : undefined;
  if (!one) return [];
  const { risk, against, favour } = one,
    each = risk && over!.net !== null && cmp(risk, '0') > 0 ? div(over!.net, risk, 'half-up') : null;
  return [
    risk ? { name: `It could lose at its first ${stopNoun(over!.side)}`, says: cash(risk), value: null } : null,
    each ? { name: 'It made, for each $1 of that', says: cash(each, true), value: each } : null,
    against ? { name: 'The price went against it', says: pct(against, 2, false), value: null } : null,
    favour ? { name: 'And in its favour', says: pct(favour, 2, false), value: null } : null,
  ].filter((x) => x !== null);
}
/** What stands over those lines: without a stop there is nothing to say of a risk. */
export const reachTitle = (all: readonly Reached[]): string => (all.some((one) => one.value) ? 'What it risked' : 'While it was open');

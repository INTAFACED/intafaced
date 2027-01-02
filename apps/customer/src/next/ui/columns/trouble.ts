/** What stands in the way of an order, the same on the phone and on a laptop. */
import { FROZEN_HERE, FROZEN_NEW, useFreeze } from '../../base/frozen.ts';
import type { Problem } from '../../plug.ts';
import { useKnown, usePlug } from './kit.tsx';

/**
 * `opens`: the order is something new. Before anything about its size a freeze stops that, and no press here changes it, so the button that would allow
 * trading isn't offered then.
 */
export function useTrouble(problems: readonly Problem[] | undefined, opens: boolean): Problem | undefined {
  const plug = usePlug(),
    frozen = useFreeze(plug),
    allows = useKnown(plug.who)?.next?.allows,
    trouble = problems?.find((p) => p.weight === 'stops') ?? problems?.[0],
    words = !frozen ? null : opens ? FROZEN_NEW : allows && trouble?.next ? FROZEN_HERE : null;
  return words ? { field: 'account', weight: 'stops', words } : trouble;
}

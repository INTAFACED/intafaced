/** The finished trades of a public address, while their file is still on the way (`real-trades.ts`). Whoever opens the window brings it. */
import type { RealTrades } from '../../plug/real-trades.ts';
import { later } from '../later';
import type { RealDeps } from './real-trades';

export function realLater(deps: RealDeps): RealTrades {
  const part = later<RealTrades>(() => import('./real-trades').then(({ createRealTrades }) => createRealTrades(deps)));
  return {
    now: part.live((one) => one.now),
    last: deps.last,
    read: (address) =>
      void part.get().then(
        (one) => one.read(address),
        () => undefined,
      ),
    forget: () =>
      void part.get().then(
        (one) => one.forget(),
        () => undefined,
      ),
    desk(plug, address) {
      const here = part.here();
      // Never the person's own engine in its place: this window may not show or send anything of theirs.
      if (!here) throw new Error('The trades of a public address were asked for before their file came');
      return here.desk(plug, address);
    },
  };
}

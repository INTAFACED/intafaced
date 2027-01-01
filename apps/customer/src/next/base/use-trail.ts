import { useState } from 'react';
import type { Dec, Draft, Exit, Side, Trail } from '../plug.ts';
import { FIRST_TRAIL, sameTrail, trailIn, trailStart, trailTo } from './trail.ts';

interface Of {
  /** The exchange lets a stop follow the price, and this is the stop of a trade that is open. */ offered: boolean;
  side: Side | null | undefined;
  stop: Pick<Exit, 'trail' | 'trigger'> | null | undefined;
  /** The stop that stands closes only a part: what is asked for here is a new one for all of it. */ part?: boolean | undefined;
  mark: Dec | null | undefined;
  step(price: Dec): Dec;
  /** It was pulled here before the form opened. */ pulled?: Dec | undefined;
}
/** What a form for the stop of an open trade holds while somebody chooses between a price and a distance behind the price. */
export function useTrail({ offered, side, stop, part, mark, step, pulled }: Of) {
  const [picked, pick] = useState<Trail | null | undefined>(() =>
    pulled && stop?.trail && side && mark ? (trailTo(stop.trail, side, mark, pulled) ?? null) : undefined,
  );
  const may = offered && !!side,
    stands = (may && stop?.trail) || null,
    trail = may ? (picked === undefined ? stands : picked) : null,
    /** Another distance than the one that stands, or a price instead of one. */
    changed = !sameTrail(trail, stands) || (!!trail && !!part),
    /** Where a new one would begin, as of now. */
    begins = trail && side ? trailStart(trail, side, mark, step) : null,
    /** Where it stands while nothing is changed, and otherwise where the new one begins. */
    at = trail && !changed ? (stop?.trigger ?? null) : begins;
  return {
    offered: may,
    trail,
    at,
    changed,
    follow: (on: boolean) => pick(on ? (stands ?? FIRST_TRAIL) : null),
    away: (away: Dec, by: Trail['by'] = trail?.by ?? 'percent') => pick({ by, away }),
    countIn: (by: Trail['by']) => trail && side && pick(trailIn(by, trail, side, mark, begins)),
    /** Pulled on a chart. Where a stop can't follow from there, nothing moves. */
    pull: (to: Dec) => {
      const next = trail && side && mark ? trailTo(trail, side, mark, to) : null;
      if (next) pick(next);
    },
    /** What the form asks the engine about. While nothing is changed that is the stop that stands: it began at a better price than the one of now. */
    draft: (market: string): Draft | null =>
      !trail || !at
        ? null
        : changed
          ? { do: 'protect', market, stop: at, target: 'keep', trail }
          : { do: 'protect', market, stop: 'keep', target: 'keep' },
  };
}

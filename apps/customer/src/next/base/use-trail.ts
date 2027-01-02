import { useState } from 'react';
import type { Dec, Draft, Exit, Side, Trail } from '../plug.ts';
import { asItStands } from './held.ts';
import { FIRST_TRAIL, trailIn, trailStart, trailTo } from './trail.ts';
import { sameTrail } from './trail-same.ts';

interface Of {
  /** The exchange lets a stop follow the price, and this is the stop of a trade that is open. */ offered: boolean;
  side: Side | null | undefined;
  stop: Pick<Exit, 'trail'> | null | undefined;
  /** Where that stop stands now. Left out where it guards only a part: a new one then takes its place. */ stands: Dec | null | undefined;
  mark: Dec | null | undefined;
  step(price: Dec): Dec;
  /** It was pulled here before the form opened. */ pulled?: Dec | undefined;
}
/** What a form for the stop of an open trade holds while somebody chooses between a price and a distance behind the price. */
export function useTrail({ offered, side, stop, stands: standing, mark, step, pulled }: Of) {
  const [picked, pick] = useState<Trail | null | undefined>(() =>
    pulled && stop?.trail && side && mark ? (trailTo(stop.trail, side, mark, pulled) ?? null) : undefined,
  );
  const may = offered && !!side,
    stands = (may && stop?.trail) || null,
    trail = may ? (picked === undefined ? stands : picked) : null,
    changed = !sameTrail(trail, stands),
    /** Where a new one would begin, as of now. */ starts = trail && side ? trailStart(trail, side, mark, step) : null,
    /** Nothing is changed, and a stop for all of the trade stands. */ stays = !!trail && !changed && !!standing,
    at = stays ? standing : starts;
  return {
    offered: may,
    trail,
    /** Where it stands. With another distance: where it would begin, as of now. */ at,
    /** Another distance than the one that stands, or a price instead of one. */ changed,
    follow: (on: boolean) => pick(on ? (stands ?? FIRST_TRAIL) : null),
    away: (away: Dec, by: Trail['by'] = trail?.by ?? 'percent') => pick({ by, away }),
    countIn: (by: Trail['by']) => trail && side && pick(trailIn(by, trail, side, mark, starts)),
    /** Pulled on a chart. Where a stop can't follow from there, nothing moves. */
    pull: (to: Dec) => {
      const next = trail && side && mark ? trailTo(trail, side, mark, to) : null;
      if (next) pick(next);
    },
    /** What the form asks the engine about. One that stays is asked for as it stands: after an addition it is several, and the same distance for all of it would be a new one. */
    draft: (market: string): Draft | null =>
      stays ? asItStands(market) : trail && at ? { do: 'protect', market, stop: at, target: 'keep', trail } : null,
  };
}

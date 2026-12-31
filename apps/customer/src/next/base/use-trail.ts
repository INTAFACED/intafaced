import { useState } from 'react';
import type { Dec, Draft, Exit, Side, Trail } from '../plug.ts';
import { FIRST_TRAIL, sameTrail, trailIn, trailStart, trailTo } from './trail.ts';

interface Of {
  /** The exchange lets a stop follow the price, and this is the stop of a trade that is open. */ offered: boolean;
  side: Side | null | undefined;
  stop: Pick<Exit, 'trail'> | null | undefined;
  mark: Dec | null | undefined;
  step(price: Dec): Dec;
  /** It was pulled here before the form opened. */ pulled?: Dec | undefined;
}
/** What a form for the stop of an open trade holds while somebody chooses between a price and a distance behind the price. */
export function useTrail({ offered, side, stop, mark, step, pulled }: Of) {
  const [picked, pick] = useState<Trail | null | undefined>(() =>
    pulled && stop?.trail && side && mark ? (trailTo(stop.trail, side, mark, pulled) ?? null) : undefined,
  );
  const may = offered && !!side,
    stands = (may && stop?.trail) || null,
    trail = may ? (picked === undefined ? stands : picked) : null,
    /** Where it begins, as of now. */ at = trail && side ? trailStart(trail, side, mark, step) : null;
  return {
    offered: may,
    trail,
    at,
    /** Another distance than the one that stands, or a price instead of one. */ changed: !sameTrail(trail, stands),
    follow: (on: boolean) => pick(on ? (stands ?? FIRST_TRAIL) : null),
    away: (away: Dec, by: Trail['by'] = trail?.by ?? 'percent') => pick({ by, away }),
    countIn: (by: Trail['by']) => trail && side && pick(trailIn(by, trail, side, mark, at)),
    /** Pulled on a chart. Where a stop can't follow from there, nothing moves. */
    pull: (to: Dec) => {
      const next = trail && side && mark ? trailTo(trail, side, mark, to) : null;
      if (next) pick(next);
    },
    draft: (market: string): Draft | null => (trail && at ? { do: 'protect', market, stop: at, target: 'keep', trail } : null),
  };
}

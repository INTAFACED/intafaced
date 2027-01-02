import { stopCap } from '../../../base/stop-words.ts';
import { TRAILS, trailBehind } from '../../../base/trail.ts';
import type { Dec, Market, Side, Trail } from '../../../plug';
import { price } from '../core';
import { Field } from '../look';
import { UnitPick } from './UnitPick';

/** How far a stop follows behind the price, where otherwise its price stands. */
export function TrailField({
  m,
  side,
  trail,
  at,
  away,
  countIn,
  startHere,
}: {
  m: Market | undefined;
  side: Side;
  trail: Trail;
  /** Where it begins. */ at: Dec | null;
  away: (away: Dec) => void;
  countIn: (by: Trail['by']) => void;
  startHere?: boolean;
}) {
  return (
    <Field
      label={`${stopCap(side)} distance`}
      step={trail.by === 'percent' ? '0.1' : (m?.priceStep(at ?? '1') ?? '1')}
      value={trail.away}
      change={away}
      hint={`${trailBehind(trail, side, (x) => price(x, m))}. The exchange moves it.`}
      {...(startHere ? { startHere } : {})}
    >
      <UnitPick
        label="Distance in"
        value={trail.by}
        choices={[
          { unit: 'percent', words: '%' },
          { unit: 'price', words: m?.quote ?? 'USD' },
        ]}
        change={countIn}
      />
    </Field>
  );
}
/** The distances somebody takes most, for a place that has room for them. */
export const TrailPicks = ({ name, take }: { name: string; take: (percent: Dec) => void }) => (
  <div className="chips" role="group" aria-label={name + ' distance'}>
    {TRAILS.map((n) => (
      <button type="button" key={n} onMouseDown={(e) => e.preventDefault()} onClick={() => take(n)}>
        {n}%
      </button>
    ))}
  </div>
);

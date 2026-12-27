/**
 * A stop that somebody tries on their phone on an account that they only look at. The sentence above it answers with it at once, by the sums of that
 * account's own desk. Nothing is sent, nothing is kept, and the rows below go on saying what was read.
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import { add, cmp, mul, sub } from '../../base/dec.ts';
import { aStop, stopNoun } from '../../base/stop-words.ts';
import type { Dec, Market, Position } from '../../plug.ts';
import { priced } from '../columns/kit.tsx';
import { firstStop, liveRoom, roundUp } from '../desk/recorded/steps.ts';

/** Behind the price of now, and before the one that ends the trade. */
export const mayStand = ({ side, mark, liquidation }: Pick<Position, 'side' | 'mark' | 'liquidation'>, at: Dec): boolean => {
  const way = side === 'long' ? 1 : -1;
  return cmp(at, '0') > 0 && cmp(mark, at) === way && (liquidation === null || cmp(at, liquidation) === way);
};

export function TryStop({
  trade,
  m,
  stop,
  set,
}: {
  trade: Position;
  m: Market;
  /** The one that they try. */ stop: Dec | null;
  set(next: Dec | null): void;
}): JSX.Element | null {
  const finest = m.priceStep(trade.mark),
    guard = stopNoun(trade.side),
    // The price goes on meanwhile. What the button offers stays what it offered.
    [first] = useState(() => firstStop(trade, finest, liveRoom(trade))),
    row = useRef<HTMLDivElement>(null),
    tries = stop !== null;
  // The button they pressed is gone, so the hand goes on where it stood.
  const pressed = useRef(false);
  useEffect(() => {
    if (tries && pressed.current) row.current?.focus({ preventScroll: true });
    pressed.current = false;
  }, [tries]);
  if (stop === null)
    return first !== null && mayStand(trade, first) ? (
      <button
        type="button"
        className="press"
        onClick={() => {
          pressed.current = true;
          set(first);
        }}
      >
        Try {aStop(trade.side)} at {priced(m, first)}
      </button>
    ) : null;
  const step = roundUp(mul(liveRoom(trade), '0.05', 'ceil'), finest),
    [lower, higher] = [sub(stop, step), add(stop, step)];
  return (
    <div className="ft-try" role="group" aria-label={`The ${guard} that you try`} tabIndex={-1} ref={row}>
      <button type="button" aria-label={`Lower the ${guard}`} disabled={!mayStand(trade, lower)} onClick={() => set(lower)}>
        −
      </button>
      <output>{priced(m, stop)}</output>
      <button type="button" aria-label={`Raise the ${guard}`} disabled={!mayStand(trade, higher)} onClick={() => set(higher)}>
        +
      </button>
      <button type="button" className="ft-link" onClick={() => set(null)}>
        Take it off
      </button>
    </div>
  );
}

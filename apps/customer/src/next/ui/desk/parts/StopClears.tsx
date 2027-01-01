/** Under a trade whose stop the liquidation comes before, or nearly: what is wrong, and the press that repairs it. */
import type { Draft, Market, Position } from '../../../plug';
import { clearOfEnd, comesLate } from '../../../base/cover.ts';
import { stopNoun } from '../../../base/stop-words.ts';
import { price, useFeed, usePlug, useShell, val } from '../core';

/** The price Home offers for a stop that comes too late, from the same reading of the engine. One that is only close moves no further than it has to. */
function repairOf(p: Position, m: Market | null | undefined, fix: Draft | null | undefined): Extract<Draft, { do: 'protect' }> | null {
  if (fix?.do === 'protect' && fix.market === p.market) return fix;
  // One that follows the price would stop following.
  const stop = m && !p.stop?.trail ? clearOfEnd(p, (near) => m.priceStep(near)) : null;
  return stop === null ? null : { do: 'protect', market: p.market, stop, target: 'keep' };
}

export function StopClears({ of: p, says, m }: { of: Position; says: string; m: Market | undefined }) {
  const plug = usePlug(),
    { review, popup } = useShell(),
    dangers = val(useFeed(plug.dangers)),
    late = comesLate(p, p.stop?.trigger),
    repair = repairOf(p, m, late ? dangers?.find((one) => !one.draft && one.market === p.market && one.kind === 'late stop')?.fix : null),
    noun = stopNoun(p.side);
  return (
    <span className="offer">
      <span className="warn">Stop {says.toLowerCase()}.</span>{' '}
      <button type="button" onClick={() => (repair ? review(repair) : popup({ edit: p }))}>
        {repair ? `Move ${noun} to ${price(repair.stop, m)}` : `Move ${noun}`}
      </button>
      {p.marginMode === 'isolated' && (
        <button type="button" onClick={() => popup({ margin: p })}>
          Add margin
        </button>
      )}
    </span>
  );
}

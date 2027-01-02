/** Under a trade whose stop the liquidation comes before, or nearly: what is wrong, and the press that repairs it. */
import type { Market, Position } from '../../../plug';
import { clearOfEnd } from '../../../base/cover.ts';
import { stopNoun } from '../../../base/stop-words.ts';
import { price, useShell } from '../core';

export function StopClears({ of: p, says, m }: { of: Position; says: string; m: Market | undefined }) {
  const { review, popup } = useShell(),
    // The same price as Home offers. One that follows the price would stop following, so there the person says where.
    stop = m && !p.stop?.trail ? clearOfEnd(p, (near) => m.priceStep(near)) : null,
    noun = stopNoun(p.side);
  return (
    <span className="offer">
      <span className="warn">Stop {says.toLowerCase()}.</span>{' '}
      <button
        type="button"
        className="repair"
        onClick={() => (stop ? review({ do: 'protect', market: p.market, stop, target: 'keep' }) : popup({ edit: p }))}
      >
        {stop ? `Move ${noun} to ${price(stop, m)}` : `Move ${noun}`}
      </button>
      {p.marginMode === 'isolated' && (
        <button type="button" className="repair" onClick={() => popup({ margin: p })}>
          Add margin
        </button>
      )}
    </span>
  );
}

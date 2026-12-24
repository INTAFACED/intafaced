/**
 * The way to the desk, alone at the bottom left. It is the one thing here that isn't glass: a small piece of the desk itself, in the desk's own
 * black. Under the hand it says what waits there. What it looks like is one component, `DoorFace`; what a press does is shell.ts.
 */
import { useState, type JSX } from 'react';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Plug } from '../../plug.ts';
import { Price, Moved, cash, tone } from '../columns/kit.tsx';
import { useWhy } from '../columns/state.tsx';
import { known } from '../columns/trail.ts';
import { DoorFace } from './door-face.tsx';

export function Door({
  plug,
  go,
  near,
}: {
  plug: Plug;
  go(): void;
  /** The hand is on its way: the desk may get ready. */ near(): void;
}): JSX.Element {
  const [on, set] = useState(false);
  const come = (): void => {
    set(true);
    near();
  };
  return (
    <>
      <button
        type="button"
        className="door"
        aria-label="Open the desk"
        onClick={go}
        onPointerEnter={come}
        onPointerLeave={() => set(false)}
        onFocus={come}
        onBlur={() => set(false)}
      >
        <DoorFace on={on} />
      </button>
      {on ? <Say plug={plug} /> : null}
    </>
  );
}
/** What waits there. */
function Say({ plug }: { plug: Plug }): JSX.Element {
  const read = useLive(plug.positions),
    all = known(read),
    why = useWhy('Your open trades', plug.positions),
    a = known(useLive(plug.account)),
    made: Dec | null = a?.openProfit ?? null;
  return (
    <div className="door-say" role="status">
      <b>Your trading desk</b>
      <span>
        BTC <Price id="BTC-PERP" /> <Moved id="BTC-PERP" />
      </span>
      {all?.length ? (
        <span>
          {all.length} open {all.length === 1 ? 'trade' : 'trades'} {made ? <i className={tone(made)}>{cash(made, true)}</i> : null}
        </span>
      ) : (
        // Only an answer of now that is empty says that there are none.
        <span>{read.is === 'known' ? 'No open trades' : (why ?? 'Your open trades can’t be read right now.')}</span>
      )}
    </div>
  );
}

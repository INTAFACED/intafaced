/** Why less may leave the trading account than lies free there, in the exchange's own sentences: each opens the trade or the orders it is about. */
import { useState, type JSX } from 'react';
import type { Because } from '../../plug/money.ts';
import { Face, Sign, useOpen, usePlug } from './kit.tsx';
import { baseOf, coinOf } from './trail.ts';
import './because.css';

/** `few`: how many stand there at once. The others are one press away, never left out in silence. */
export function BecauseOf({ of, few = 3 }: { of: readonly Because[] | undefined; few?: number }): JSX.Element | null {
  const plug = usePlug(),
    open = useOpen(),
    [all, setAll] = useState(false);
  if (!of?.length) return null;
  const shown = all || of.length <= few ? of : of.slice(0, few);
  return (
    <ul className="because" aria-label="Why less can leave">
      {shown.map((x) => {
        const { market } = x,
          inside = (
            <>
              {market ? <Face of={baseOf(plug, market)} /> : <Sign of={x.what === 'unread' ? 'warn' : 'line'} />}
              <span>{x.words}</span>
            </>
          );
        return (
          <li key={`${x.what} ${market ?? ''} ${x.words}`}>
            {market ? (
              <button type="button" onClick={() => open('', coinOf(plug, market))}>
                {inside}
              </button>
            ) : (
              <p>{inside}</p>
            )}
          </li>
        );
      })}
      {shown.length < of.length ? (
        <li>
          <button type="button" className="rest" onClick={() => setAll(true)}>
            {of.length - shown.length} more
          </button>
        </li>
      ) : null}
    </ul>
  );
}

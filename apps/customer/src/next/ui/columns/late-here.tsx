/**
 * What became of an order in this coin that gave no answer, on the coin's own page: there somebody is about to send the next one. While nobody knows yet
 * it says so, and afterwards it says how it ended until they have read it, here, on Home or on the desk.
 */
import type { JSX } from 'react';
import type { MarketId } from '../../plug.ts';
import { useOverdue } from '../desk/overdue.ts';
import { Sign, plain, useKnown, usePlug } from './kit.tsx';
import { useLeft } from './left.ts';

export function LateHere({ markets }: { markets: readonly MarketId[] }): JSX.Element | null {
  const plug = usePlug(),
    { hear, unheard } = useLeft(plug),
    // One that left a moment ago is only on its way.
    waits = useOverdue(useKnown(plug.holds)),
    told = unheard(useKnown(plug.became) ?? [], false);
  if (plug.mode === 'watching') return null;
  const here = (x: { readonly market: MarketId }): boolean => markets.includes(x.market);
  return (
    <>
      {waits.filter(here).map((x) => (
        <div key={`${x.market}:${x.since}`} className="risk" role="status">
          <Sign of="warn" />
          <p>{plain(x.words)}</p>
        </div>
      ))}
      {told.filter(here).map((x) => (
        <div key={`${x.market}:${x.at}`} className="risk" role="status">
          <Sign of="warn" />
          <p>{plain(x.words)}</p>
          <button type="button" className="quiet" onClick={() => hear([x])}>
            Got it
          </button>
        </div>
      ))}
    </>
  );
}

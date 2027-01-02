/** Wide-screen side dock beside Home: lazy-loaded so standard viewports (<2600px) do not pull Stage or TradeCard on cold open. */
import type { JSX } from 'react';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { useAsset } from '../columns/pieces.tsx';
import { idOf, largest } from '../columns/trail.ts';
import { useReading } from '../first/reading.tsx';
import { Pane } from './pool.tsx';
import { CoinIs, Dock } from './stage.tsx';
import type { RoomProps } from './stage-keys.ts';
import { TradeCard } from './stage-own.tsx';

// The chart and its trade belong to the account on the left. A public read
// has neither an order ticket nor access to the signed-in trader's holdings.
export function HomeDetail({ way, lead }: { way: RoomProps; lead: string | undefined }): JSX.Element {
  const reading = useReading(),
    plug = usePlug();
  const positions = useKnown(plug.positions);
  const market = reading?.focus?.market ?? positions?.find((p) => p.market === lead)?.market;
  const id = market ? idOf(plug, market) : largest(plug);
  const asset = useAsset(id);
  if (reading?.snapshot)
    return (
      <Pane className="stage dock read-chart" edge={20}>
        <CoinIs id={id} shown={null} free={false} readOnly />
        {market ? <TradeCard market={market} a={asset} quiet borrowed={reading.borrowed} /> : null}
      </Pane>
    );
  return <Dock {...way} trail={way.trail.length ? way.trail : [{ k: 'coin', id }]} />;
}

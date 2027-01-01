/** A leader's invitation on the Mac: what they ask on the left, and beside it, live, the market where the first trade is made. */
import type { JSX } from 'react';
import type { Plug } from '../../plug.ts';
import { Asks, Cannot, Costs, Join, NoInvite, Sees, useInvite } from '../group/index.tsx';
import { Pane } from './pool.tsx';
import type { Page } from '../columns/trail.ts';
import { CoinIs, Dock } from './stage.tsx';
import type { RoomProps } from './stage-keys.ts';

const BITCOIN: readonly Page[] = [{ k: 'coin', id: 'BTC' }];

export function GroupRoom({
  plug,
  code,
  enter,
  start,
  home,
  way,
}: {
  plug: Plug;
  code: string;
  enter(part?: string): void;
  start(): void;
  home(): void;
  way: RoomProps;
}): JSX.Element {
  const at = useInvite(plug, code, () => enter('new'), start);
  return (
    <div className="split gi-mac">
      <div className="gi-column">
        {at.group ? (
          <>
            <Pane className="gi-pane gi-first" label="The invitation">
              <Asks group={at.group} isIn={at.isIn} />
              <Join at={at} />
            </Pane>
            <Pane className="gi-pane" label="What a trade costs">
              <Costs group={at.group} />
            </Pane>
            <Pane className="gi-pane" label="What they see">
              <Sees group={at.group} />
            </Pane>
            <Pane className="gi-pane gi-rest" label="What they can’t do">
              <Cannot group={at.group} />
            </Pane>
          </>
        ) : (
          <Pane className="gi-pane gi-first">
            <NoInvite at={at} home={home} />
          </Pane>
        )}
      </div>
      {/* Once they are in, the chart stays where it is and the ticket opens beside it. */}
      {at.isIn || way.trail.length ? (
        <Dock {...way} trail={way.trail.length ? way.trail : BITCOIN} />
      ) : (
        <Pane className="gi-market" edge={20} label="Bitcoin">
          <CoinIs id="BTC" shown={null} free={false} readOnly />
        </Pane>
      )}
    </div>
  );
}

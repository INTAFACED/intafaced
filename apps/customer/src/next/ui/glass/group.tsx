/** A leader's invitation on the Mac: what they ask on the left, and the market where the first trade is made beside it, live. */
import type { JSX } from 'react';
import type { Plug } from '../../plug.ts';
import { Asks, Cannot, Costs, Join, NoInvite, Sees, useInvite } from '../group/index.tsx';
import { Pane } from './pool.tsx';
import { CoinIs } from './stage.tsx';

export function GroupRoom({
  plug,
  code,
  enter,
  start,
  home,
}: {
  plug: Plug;
  code: string;
  enter(part?: string): void;
  start(): void;
  home(): void;
}): JSX.Element {
  const at = useInvite(plug, code, () => enter('new'), start);
  return (
    <div className="split gi-mac">
      <div className="gi-column">
        {at.group ? (
          <>
            <Pane className="gi-pane gi-first" label="The invitation">
              <Asks group={at.group} />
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
      <Pane className="gi-market" edge={20} label="Bitcoin">
        <CoinIs id="BTC" shown={null} free={false} readOnly />
      </Pane>
    </div>
  );
}

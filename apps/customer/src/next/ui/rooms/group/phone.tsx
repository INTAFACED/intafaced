/** A trading group on the phone: the invitation, or the page of a group somebody is in or leads, read from the top down. */
import { useMemo, type JSX } from 'react';
import type { GroupPart } from '../../../plug/rooms/group.ts';
import { useOpens } from '../../phone/opens.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Inside, type Laid } from './inside.tsx';
import { AroundIs, type Around, type BoxProps } from './page.tsx';
import { Asks, Cannot, Costs, FIRST, Join, NoInvite, Sees, useInvite } from './parts.tsx';

const Box = ({ title, more, children }: BoxProps): JSX.Element => (
  <Pane className="gp-box" label={title ?? 'Trading group'}>
    {title ? (
      <div className="gp-title">
        <h2>{title}</h2>
        {more}
      </div>
    ) : null}
    <div className="gp-in">{children}</div>
  </Pane>
);
const lay = ({ over, first, middle, last, foot }: Laid): JSX.Element => (
  <div className="gp">
    {over}
    {first}
    {middle}
    {last}
    {foot}
  </div>
);
export function GroupPhone(props: ScreenProps<GroupPart>): JSX.Element {
  const open = useOpens(),
    markets = () => open({ k: 'markets' }, -1),
    at = useInvite(props, { start: () => open(FIRST, -1), others: markets }),
    { group } = at,
    around = useMemo<Around>(() => ({ Box, market: (id) => open({ k: 'coin', id }, -1), desk: null }), [open]);
  return (
    <AroundIs.Provider value={around}>
      <Inside
        {...props}
        at={at}
        lay={lay}
        invite={(start) =>
          !group ? (
            <Pane className="gi-pane" label="The invitation">
              <NoInvite at={at} home={markets}>
                {start}
              </NoInvite>
            </Pane>
          ) : (
            <>
              <Pane className="gi-pane" label="The invitation">
                <Asks group={group} isIn={at.isIn} newer={at.newer} />
                <Join at={at} />
              </Pane>
              <Pane className="gi-pane" label="What a trade costs">
                <Costs group={group} newer={at.newer} />
              </Pane>
              <Pane className="gi-pane" label="What they see">
                <Sees group={group} />
              </Pane>
              <Pane className="gi-pane" label="What they can’t do">
                <Cannot group={group} />
              </Pane>
            </>
          )
        }
      />
    </AroundIs.Provider>
  );
}

/** A leader's invitation on the phone: one page, read from the top down, with the one press under the thumb. */
import type { JSX } from 'react';
import type { GroupPart } from '../../../plug/rooms/group.ts';
import { useOpens } from '../../phone/opens.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Asks, Cannot, Costs, FIRST, Join, NoInvite, Sees, useInvite } from './parts.tsx';

export function GroupPhone(props: ScreenProps<GroupPart>): JSX.Element {
  const open = useOpens(),
    markets = () => open({ k: 'markets' }, -1),
    at = useInvite(props, { start: () => open(FIRST, -1), others: markets }),
    { group } = at;
  if (!group)
    return (
      <Pane className="gi-pane" label="The invitation">
        <NoInvite at={at} home={markets} />
      </Pane>
    );
  return (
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
  );
}

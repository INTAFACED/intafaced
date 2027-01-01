/** A leader's invitation on the laptop: who asks and the one press, and beside it what a trade costs, what they see and what they can't do. */
import { useContext, type JSX } from 'react';
import type { GroupPart } from '../../../plug/rooms/group.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Asks, Cannot, Costs, FIRST, Join, NoInvite, Sees, useInvite } from './parts.tsx';

export function Group(props: ScreenProps<GroupPart>): JSX.Element {
  const house = useContext(HouseIs),
    at = useInvite(props, {
      start: () => house.open('home', 0, '', FIRST),
      others: () => house.open('home', 0, '', { k: 'markets' }),
    }),
    { group } = at;
  return (
    <div className={`gi-mac${group ? '' : ' one'}`}>
      <Pane className="gi-pane gi-first" label="The invitation">
        {group ? (
          <>
            <Asks group={group} isIn={at.isIn} newer={at.newer} />
            <Join at={at} />
          </>
        ) : (
          <NoInvite at={at} home={() => house.open('home', 0, '', null)} />
        )}
      </Pane>
      {group ? (
        <div className="gi-column">
          <Pane className="gi-pane" label="What a trade costs">
            <Costs group={group} newer={at.newer} />
          </Pane>
          <Pane className="gi-pane" label="What they see">
            <Sees group={group} />
          </Pane>
          <Pane className="gi-pane" label="What they can’t do">
            <Cannot group={group} />
          </Pane>
        </div>
      ) : null}
    </div>
  );
}

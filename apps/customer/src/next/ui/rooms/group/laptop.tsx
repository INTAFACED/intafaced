/**
 * A trading group on the laptop. Whoever isn't in it reads the invitation: who asks and the one press, and beside it what a trade costs, what they see and
 * what they can't do. Whoever is in it, or leads it, has its page in three columns.
 */
import { useContext, useMemo, type JSX } from 'react';
import type { GroupPart } from '../../../plug/rooms/group.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Inside, type Laid } from './inside.tsx';
import { AroundIs, type Around, type BoxProps } from './page.tsx';
import { Asks, Cannot, Costs, FIRST, Join, NoInvite, Sees, useInvite } from './parts.tsx';

const Box = ({ title, more, is, children }: BoxProps): JSX.Element => (
  <Pane className={`gp-box${title ? '' : ' bare'}${is ? ` gp-of-${is}` : ''}`} label={title ?? 'Trading group'}>
    {title ? <Title more={more}>{title}</Title> : null}
    <div className="gp-in">{children}</div>
  </Pane>
);
const lay = ({ over, first, middle, last, foot }: Laid): JSX.Element => (
  <div className="gp">
    {over}
    <div className="gp-three" data-rolls>
      <div className="gp-col" data-rolls>
        {first}
        {foot}
      </div>
      <div className="gp-col" data-rolls>
        {middle}
      </div>
      <div className="gp-col" data-rolls>
        {last}
      </div>
    </div>
  </div>
);
export function Group(props: ScreenProps<GroupPart>): JSX.Element {
  const house = useContext(HouseIs),
    at = useInvite(props, {
      start: () => house.open('home', 0, '', FIRST),
      others: () => house.open('home', 0, '', { k: 'markets' }),
    }),
    { group } = at,
    around = useMemo<Around>(() => ({ Box, market: (id) => house.desk(id), desk: () => house.desk() }), [house]);
  return (
    <AroundIs.Provider value={around}>
      <Inside
        {...props}
        at={at}
        lay={lay}
        invite={(start) => (
          <div className={`gi-mac${group ? '' : ' one'}`}>
            <Pane className="gi-pane gi-first" label="The invitation">
              {group ? (
                <>
                  <Asks group={group} isIn={at.isIn} newer={at.newer} />
                  <Join at={at} />
                </>
              ) : (
                <NoInvite at={at} home={() => house.open('home', 0, '', null)}>
                  {start}
                </NoInvite>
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
        )}
      />
    </AroundIs.Provider>
  );
}

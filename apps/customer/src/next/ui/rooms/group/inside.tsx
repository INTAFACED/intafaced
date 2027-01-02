/** Which page of a group somebody reads: the invitation, the page of the group they trade in, or the one they lead. */
import { useContext, type JSX, type ReactNode } from 'react';
import { hour } from '../../../base/locale.ts';
import type { GroupPage, GroupPages } from '../../../plug/rooms/group.ts';
import type { GroupPart } from '../../../plug/rooms/group.ts';
import { known } from '../../columns/trail.ts';
import { Chips } from '../family.tsx';
import type { ScreenProps } from '../screen.ts';
import { EditDesk, EditMarkets, EditResults, EditScans, EditSessions, Leads, Start } from './edit.tsx';
import { AroundIs, leaderIs, MemberMiddle, Sessions, TheirResults, useEditing, usePage, type PageNow } from './page.tsx';
import { Asks, Cannot, Costs, Join, Sees, type AtInvite } from './parts.tsx';

/** The three columns of a laptop. A phone reads them one after the other. */
export interface Laid {
  readonly over: ReactNode;
  readonly first: ReactNode;
  readonly middle: ReactNode;
  readonly last: ReactNode;
  /** What is read once: under the first column, or at the end on a phone. */
  readonly foot: ReactNode;
}
type Lay = (laid: Laid) => JSX.Element;
interface InsideProps extends Pick<ScreenProps<GroupPart>, 'engine' | 'to' | 'door'> {
  readonly at: AtInvite;
  readonly lay: Lay;
  /** What stands there for whoever isn't in this group. It gets the form to start one. */
  readonly invite: (start: JSX.Element) => JSX.Element;
}
export function Inside({ engine: part, to, door, at, lay, invite }: InsideProps): JSX.Element {
  const inside = at.leads || at.isIn,
    now = usePage(part, inside ? at.code : null),
    page = known(now.page),
    mine = known(at.mine),
    all = [...(mine ? [mine] : []), ...(at.led?.filter((one) => one.code !== mine?.code) ?? [])],
    start = (named: boolean): JSX.Element => (
      <Start named={named} part={part} visitor={at.who?.as === 'visitor'} door={door} opens={(led) => to(led.code)} />
    );
  // It was closed, or they left it elsewhere.
  if (!inside || (now.page.is === 'known' && page === null)) return invite(start(false));
  const over = (
    <>
      {all.length > 1 ? (
        <div className="gp-which">
          <Chips label="Your groups" of={all.map((one) => [one.code, one.name] as const)} on={at.code} set={to} />
        </div>
      ) : null}
      {now.page.is === 'old' ? (
        <p className="gp-old" role="status">
          This page can’t be read right now. It stands as of {hour(now.page.at)}.
        </p>
      ) : null}
    </>
  );
  if (at.leads)
    return page && now.pages ? (
      <Led key={page.code} {...{ page, pages: now.pages, now, at, lay, over, start: start(true) }} />
    ) : (
      lay({ over, first: <Reads now={now} title="Your group" />, middle: null, last: null, foot: null })
    );
  return <Member {...{ now, page, at, lay, over, start: start(true) }} />;
}
function Reads({ now, title }: { now: PageNow; title: string }): JSX.Element {
  const { Box } = useContext(AroundIs);
  return (
    <Box title={title}>
      {now.page.is === 'unknown' ? (
        <>
          <p className="gp-none" role="status">
            {now.page.why}
          </p>
          <button type="button" className="m-copy" onClick={now.again}>
            Try again
          </button>
        </>
      ) : (
        <p className="gp-none" role="status">
          Loading…
        </p>
      )}
    </Box>
  );
}
interface Here {
  readonly now: PageNow;
  readonly at: AtInvite;
  readonly lay: Lay;
  readonly over: ReactNode;
  readonly start: JSX.Element;
}
function Member({ now, page, at, lay, over, start }: Here & { page: GroupPage | null }): JSX.Element {
  const { Box } = useContext(AroundIs),
    { group } = at;
  return lay({
    over,
    first: (
      <>
        {group ? (
          <Box>
            <Asks group={group} isIn newer={at.newer} />
            <Join at={at} />
          </Box>
        ) : null}
        {page?.sessions.length ? (
          <Box title="Live sessions and lessons">
            <Sessions page={page} />
          </Box>
        ) : null}
      </>
    ),
    middle: page ? <MemberMiddle page={page} /> : <Reads now={now} title="Markets, scans and sessions" />,
    last: page ? (
      <Box title={`How ${leaderIs(page)} trades`} is="results">
        <TheirResults page={page} how={now.how} />
      </Box>
    ) : null,
    foot: group ? (
      <Box>
        <details className="gp-more" open={at.newer}>
          <summary>What a trade costs, and what {leaderIs(group)} sees</summary>
          <Costs group={group} newer={at.newer} />
          <Sees group={group} />
          <Cannot group={group} />
        </details>
        <details className="gp-more">
          <summary>Lead a group of your own</summary>
          {start}
        </details>
      </Box>
    ) : null,
  });
}
function Led({ page, pages, now, lay, over, at, start }: Here & { page: GroupPage; pages: GroupPages }): JSX.Element {
  const { Box } = useContext(AroundIs),
    edit = useEditing(pages, page),
    edits = { page, edit };
  return lay({
    over,
    first: (
      <>
        <Box>
          <Leads page={page} />
        </Box>
        <EditSessions {...edits} />
      </>
    ),
    middle: (
      <>
        <EditMarkets {...edits} />
        <div className="gp-side">
          <EditScans {...edits} />
          <EditDesk {...edits} />
        </div>
      </>
    ),
    last: <EditResults {...edits} how={now.how} />,
    foot: (
      <Box>
        {at.isIn && at.group ? (
          <details className="gp-more" open={at.newer}>
            <summary>You also trade in it</summary>
            <Join at={at} />
          </details>
        ) : null}
        <details className="gp-more">
          <summary>Start another group</summary>
          {start}
        </details>
      </Box>
    ),
  });
}

/** A leader's invitation on the phone: one page, read from the top down, with the one press under the thumb. */
import type { JSX } from 'react';
import type { Plug } from '../../plug.ts';
import { NAME } from '../../base/card/mark.ts';
import { Asks, Cannot, Costs, Join, NoInvite, Sees, useInvite } from '../group/index.tsx';
import { Mark } from '../columns/mark.tsx';
import { Pane } from './pool.tsx';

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
    <div className="gi-phone">
      <div className="gi-top">
        <button type="button" className="gi-brand" onClick={home} aria-label="INTAFACED, to Home">
          <Mark />
          <svg className="gi-name" viewBox="0 0 2730 200" aria-hidden>
            <path d={NAME} fill="currentColor" />
          </svg>
        </button>
        {at.who?.as === 'visitor' ? (
          <button type="button" className="gi-quiet" onClick={() => enter()}>
            Sign in
          </button>
        ) : (
          <button type="button" className="gi-quiet" onClick={home}>
            Home
          </button>
        )}
      </div>
      {at.group ? (
        <>
          <Asks group={at.group} isIn={at.isIn} />
          <Pane className="gi-pane" label="What a trade costs">
            <Costs group={at.group} />
          </Pane>
          <Pane className="gi-pane" label="What they see">
            <Sees group={at.group} />
          </Pane>
          <Pane className="gi-pane" label="What they can’t do">
            <Cannot group={at.group} />
          </Pane>
          <div className="gi-dock float">
            <Join at={at} />
          </div>
        </>
      ) : (
        <Pane className="gi-pane">
          <NoInvite at={at} home={home} />
        </Pane>
      )}
    </div>
  );
}

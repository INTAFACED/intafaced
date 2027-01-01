/** Where the money of the place "Ideas and copies" comes back: the page of the ideas, the room of the copied traders, or both, by what lies in it. */
import type { JSX } from 'react';
import { followRuns } from '../../base/follow-of.ts';
import { isZero } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { toIdeaPage } from '../../base/lab-of.ts';
import { useLive } from '../../base/use-live.ts';
import { COPY_PART } from '../../places.ts';
import type { Plug } from '../../plug.ts';
import type { House } from './kit.tsx';
import { known } from './trail.ts';

export interface AlonePage {
  readonly id: 'ideas' | 'copies';
  readonly name: string;
  readonly sign: string;
  readonly go: () => void;
}
/** Drawn only where that place lies open, so nobody else asks for the lists. While one of them can't be read, its page is offered too. */
export function AlonePages({
  plug,
  leave,
  row,
}: {
  plug: Plug;
  leave: NonNullable<House['leave']>;
  row: (page: AlonePage) => JSX.Element;
}): JSX.Element {
  const ideas = known(useLive(plug.alone?.runs ?? NOT_YET))?.filter((one) => one.unread || (one.worth !== null && !isZero(one.worth))),
    copies = known(useLive(plug.follow?.copies?.all ?? NOT_YET))?.filter((one) => one.state !== 'over' || one.left !== null),
    toCopies = copies ? copies.length > 0 : followRuns(plug) === true,
    only = copies?.length === 1 ? copies[0]! : null;
  return (
    <>
      {ideas?.length === 0 && toCopies ? null : row({ id: 'ideas', name: 'Open your ideas', sign: 'find', go: () => toIdeaPage(leave) })}
      {toCopies
        ? row({
            id: 'copies',
            name: only ? 'Open your copy' : 'Open your copies',
            sign: 'person',
            go: () => leave({ room: 'follow', ...(only ? { part: COPY_PART + only.id } : {}) }),
          })
        : null}
    </>
  );
}

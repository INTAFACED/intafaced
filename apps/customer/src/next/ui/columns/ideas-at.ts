/** What the ideas of somebody do with one coin, for its page on the computer and on the phone. */
import { useContext } from 'react';
import { ideasAt, type IdeaHere } from '../../base/also.ts';
import { NOT_YET } from '../../base/known.ts';
import { toRunPage } from '../../base/lab-of.ts';
import { usePart } from '../../base/use-live.ts';
import type { MarketId } from '../../plug.ts';
import type { Also } from '../../plug/also.ts';
import type { Live } from '../../plug.ts';
import { HouseIs, usePlug } from './kit.tsx';
import { known } from './trail.ts';

export interface IdeasAt {
  readonly all: readonly IdeaHere[];
  /** Null: their ideas were read. */
  readonly unread: string | null;
  /** Opens the page of one of them. Null: this product has no such page. */
  readonly open: ((id: string) => void) | null;
}
export function useIdeasAt(markets: readonly MarketId[]): IdeasAt {
  const plug = usePlug(),
    { leave } = useContext(HouseIs),
    source: Live<Also> = plug.also ?? NOT_YET;
  usePart(source, (now) => JSON.stringify([ideasAt(now, markets), now.ideasUnread]));
  const now = known(source.read());
  return {
    all: now ? ideasAt(now, markets) : [],
    unread: now?.ideasUnread ? 'Whether an idea of yours trades it can’t be read right now.' : null,
    open: leave ? (id) => toRunPage(leave, id) : null,
  };
}

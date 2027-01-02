/** The way into the replay on the phone. Its files come with the press that asks which candle it starts from. */
import type { Plug } from '../../../plug.ts';
import { later } from '../../columns/later.tsx';

export interface PastRoomProps {
  /** The account of now. */ plug: Plug;
  /** The sheets over this room are about that moment too. Null: nothing of it stands any more. */ lend(past: Plug | null): void;
  back(): void;
}
export const PastRoom = later<PastRoomProps>(() => import('./room.tsx').then((m) => m.PastRoom));

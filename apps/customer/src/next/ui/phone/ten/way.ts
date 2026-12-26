/** The way into the recorded trade on the phone. Its files come while somebody reads the offer, so the press finds everything here. */
import type { Plug } from '../../../plug.ts';
import { later } from '../../columns/later.tsx';

/** What stands in that room: the question, the stop on its way, or what came of it. Each is one step of the browser's back. */
export type TenPart = '' | 'stop' | 'result';
export interface TenProps {
  plug: Plug;
  /** Which recorded hour. Null: the first one. */ id: string | null;
  part: TenPart;
  turn(part: TenPart): void;
  back(): void;
}
export const TenRoom = later<TenProps>(() => import('./room.tsx').then((m) => m.TenRoom));

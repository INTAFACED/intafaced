/** What the ideas do to a sum over everything. Apart from the sentences about them (`also.ts`), because the first picture of the desk and Home needs only this. */
import type { Dec, Known } from '../plug.ts';
import type { Also } from '../plug/also.ts';
import { add, cmp, mul, sign, sub } from './dec.ts';

const NONE: Also = { ideas: [], ended: [], ideasUnread: false, ideasRead: 'all', orders: [], pays: [], unread: [], coming: false };
export const ALL_OF_IT = 'What goes on by itself';
/**
 * The one place where "none", "still being read" and "not known" are told apart, for every sentence about what is open, what can be lost and whether they can go.
 * `coming` and `unread` say the last two, so a sentence that says "none" asks for both (`isNone`). Not there at all: this reader knows the account alone.
 */
export function alsoNow(read: Known<Also> | undefined): Also {
  if (!read) return NONE;
  if (read.is === 'loading') return { ...NONE, ideasRead: 'reading', coming: true };
  if (read.is === 'unknown') return { ...NONE, unread: [ALL_OF_IT], ideasUnread: true, ideasRead: 'unread' };
  return read.is === 'old' ? { ...read.value, ideasRead: 'unread', unread: [...new Set([...read.value.unread, ALL_OF_IT])] } : read.value;
}
/** What an idea holds, closed at its stop on the way of a move. `loss`: about what that costs from here. */
export interface IdeaStopped {
  readonly coin: string;
  readonly side: 'long' | 'short';
  readonly at: Dec;
  readonly loss: Dec;
}
/**
 * What everything their ideas hold makes or loses once these prices moved by the same share: "-0.1" is 10 % down. It lies in accounts of its own, so
 * no sum over the account's trades has it. `moves`: whether the price of that market moves. `change` null: nobody can say it.
 */
export function ideasMoved(
  also: Pick<Also, 'ideas' | 'ideasRead'>,
  move: Dec,
  markOf: (market: string) => Dec | null | undefined,
  moves: (market: string) => boolean = () => true,
): { readonly change: Dec | null; readonly stopped: readonly IdeaStopped[] } {
  let change: Dec | null = also.ideasRead === 'all' ? '0' : null;
  const stopped: IdeaStopped[] = [];
  for (const { coin, side, size, stop } of also.ideas.flatMap(({ run }) => run.holds ?? [])) {
    const market = `${coin}-PERP`;
    if (change === null || !moves(market)) continue;
    const mark = markOf(market);
    if (!mark) {
      change = null;
      continue;
    }
    const by = mul(mark, move, 'half-up'),
      ahead = side === 'long' ? by : sub('0', by),
      there = add(mark, by);
    if (stop && sign(ahead) < 0 && (side === 'long' ? cmp(there, stop.at) <= 0 : cmp(there, stop.at) >= 0)) {
      stopped.push({ coin, side, at: stop.at, loss: stop.loss });
      change = sub(change, stop.loss);
    } else change = add(change, mul(size, ahead, 'half-up'));
  }
  return { change, stopped: change === null ? [] : stopped };
}

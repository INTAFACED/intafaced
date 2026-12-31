/** What the ideas do to a sum over everything, for the screens that count with a move. Apart from `also.ts`, which every page starts with. */
import type { Dec } from '../plug.ts';
import type { Also } from '../plug/also.ts';
import { add, cmp, mul, sign, sub } from './dec.ts';

/** What an idea holds, closed at its stop on the way of a move. `loss`: about what that costs from here. */
export interface IdeaStopped {
  /** Of a trader they copy, and not of an idea. */ readonly what?: 'copy' | undefined;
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
  for (const { what, coin, side, size, stop } of also.ideas.flatMap(({ run }) =>
    (run.holds ?? []).map((one) => ({ ...one, what: run.what })),
  )) {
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
      stopped.push({ ...(what ? { what } : {}), coin, side, at: stop.at, loss: stop.loss });
      change = sub(change, stop.loss);
    } else change = add(change, mul(size, ahead, 'half-up'));
  }
  return { change, stopped: change === null ? [] : stopped };
}

/**
 * What a move does to what somebody owns and trades together: of one coin, or of everything at once. This is the one sum behind the search line
 * ("what if btc falls 10%"), Home's line, the move that can be changed by hand, and what the reading says about it.
 */
import type { Dec, Holding, Plug, Position, WhatIf } from '../plug.ts';
import { add, mul } from './dec.ts';

export interface IfMoved {
  /** Both together. Null, like `trades`: what it does to the open trades can't be worked out now. */
  readonly change: Dec | null;
  readonly trades: Dec | null;
  /** What the coins themselves make or lose. One without a price now isn't counted. */
  readonly coins: Dec;
  /** Each open trade there: at its stop, at its target, closed by force, or still open. */
  readonly ends: WhatIf['positions'];
}
/** `move`: "-0.1" is 10 % down. `trades` and `coins` are those that move with it. */
export function ifMoved(
  whatIf: Plug['whatIf'],
  trades: readonly Pick<Position, 'market' | 'mark'>[],
  coins: readonly Pick<Holding, 'asset' | 'value'>[],
  move: Dec,
): IfMoved {
  const at = add('1', move);
  const there = trades.length ? whatIf(Object.fromEntries(trades.map((one) => [one.market, mul(one.mark, at, 'half-up')]))) : null;
  const own = coins.filter((one) => one.asset !== 'USDC' && one.value !== null).map((one) => mul(one.value!, move, 'half-up'));
  const made = there ? (there.change ?? null) : '0';
  const held = add('0', ...own);
  return { change: made === null ? null : add(made, held), trades: made, coins: held, ends: there?.positions ?? [] };
}

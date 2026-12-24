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
  /** It can't be ruled out that some of them are closed by force on the way. */
  readonly unsure: boolean;
  /** Only where some are closed by force: `change` when the exchange keeps what was left behind them too. Null: not known. */
  readonly worst?: Dec | null;
  /** Each open trade there: at its stop, at its target, closed by force, or still open. */
  readonly ends: WhatIf['positions'];
}
/**
 * `move`: "-0.1" is 10 % down. `trades` and `coins` are those that move with it, and `opening` the markets where an order waits that would open
 * a trade: that one needs margin too.
 */
export function ifMoved(
  whatIf: Plug['whatIf'],
  trades: readonly Pick<Position, 'market' | 'mark'>[],
  coins: readonly Pick<Holding, 'asset' | 'value'>[],
  move: Dec,
  opening: readonly Pick<Position, 'market' | 'mark'>[] = [],
): IfMoved {
  const at = add('1', move);
  const there = trades.length
    ? whatIf(Object.fromEntries([...opening, ...trades].map((one) => [one.market, mul(one.mark, at, 'half-up')])))
    : null;
  const own = coins.filter((one) => one.asset !== 'USDC' && one.value !== null).map((one) => mul(one.value!, move, 'half-up'));
  const made = there ? (there.change ?? null) : '0';
  const held = add('0', ...own);
  return {
    change: made === null ? null : add(made, held),
    trades: made,
    coins: held,
    ends: there?.positions ?? [],
    unsure: there?.unsure === true,
    ...(there?.worst === undefined ? {} : { worst: there.worst === null ? null : add(there.worst, held) }),
  };
}

/** Who is closed by force, in a few words. Empty: nobody, and that is sure. */
export const forced = (names: readonly string[], unsure: boolean): string =>
  names.length ? `${names.join(', ')}${unsure ? ', and more can’t be ruled out' : ''}` : unsure ? 'can’t be ruled out' : '';

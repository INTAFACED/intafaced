import type { Dec, Plug, Position, WhatIf } from '../plug.ts';
import { cmp, mul } from './dec.ts';
import { ifMoved } from './if-moved.ts';

export const DEFAULT_MOVE = 5;
export const against = (p: Pick<Position, 'side'>, percent: number) => (p.side === 'long' ? -percent : percent);

/** How far the price goes in what is asked: `move` in percent with its sign, or 5 % against the trade while nobody moved anything. */
export const distanceAsked = (move: number | null, trade: Pick<Position, 'side'> | null | undefined): number =>
  move ?? (trade ? against(trade, DEFAULT_MOVE) : -DEFAULT_MOVE);
/** The same without its direction, for a list in which each trade is moved against itself. */
export const percentAsked = (move: number | null): number => Math.abs(move || DEFAULT_MOVE);

/** Orders of one's own that fill on the way there, so that a trade loses more than it holds now. Its stop and target aren't meant. */
export const joining = (end: Pick<WhatIf['positions'][number], 'met'> | null | undefined): number =>
  end?.met?.filter((one) => one.what === 'buy' || one.what === 'sell').length ?? 0;

/** One trade whose own price goes `distance` percent, up above zero. Every room that shows one trade's answer asks here. */
export function moveOf(whatIf: Plug['whatIf'] | null, trade: Pick<Position, 'market' | 'mark'>, distance: number) {
  const result = whatIf && ifMoved(whatIf, [trade], [], mul(String(distance), '0.01', 'half-up'));
  const end = result?.ends.find((p) => p.market === trade.market);
  const change: Dec | null = end ? result!.trades : null;
  return {
    change,
    ends: end?.ends ?? null,
    joins: joining(end),
    fees: result?.fees,
    unsure: !result || result.unsure,
    liquidated: (result?.ends ?? []).filter((p) => p.ends === 'liquidation').map((p) => p.market),
  };
}

/** Move one market at a time. The exchange model sees the *whole* account, including
 * any other trades liquidated with this one and orders filled along the way.
 * Compare changes from now (`feesSay`), never today's P&L or a hypothetical gap. */
export function byLoss<T extends Pick<Position, 'market' | 'mark' | 'side' | 'guardsRead'>>(
  whatIf: Plug['whatIf'] | null,
  trades: readonly T[],
  percent = DEFAULT_MOVE,
) {
  return trades
    .map((trade) => {
      const { change, joins, fees, unsure, liquidated } = moveOf(whatIf, trade, against(trade, percent));
      const { guardsRead } = trade;
      return { trade, change, joins, fees, unsure: unsure || guardsRead === 'unknown' || guardsRead === 'old', liquidated };
    })
    .sort((a, b) => {
      if (a.change === null) return b.change === null ? 0 : 1;
      if (b.change === null) return -1;
      return cmp(a.change, b.change);
    });
}

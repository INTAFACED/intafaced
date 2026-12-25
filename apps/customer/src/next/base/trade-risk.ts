import type { Dec, Plug, Position, WhatIf } from '../plug.ts';
import { cmp, mul, neg } from './dec.ts';
import { ifMoved } from './if-moved.ts';

export const DEFAULT_MOVE = 5;
export const against = (p: Pick<Position, 'side'>, percent: number) => (p.side === 'long' ? -percent : percent);

/** Orders of one's own that fill on the way there, so that a trade loses more than it holds now. Its stop and target aren't meant. */
export const joining = (end: Pick<WhatIf['positions'][number], 'met'> | null | undefined): number =>
  end?.met?.filter((one) => one.what === 'buy' || one.what === 'sell').length ?? 0;

/** Move one market at a time. The exchange model sees the *whole* account, including
 * any other trades liquidated with this one and orders filled along the way.
 * Compare changes from now, before fees, never today's P&L or a hypothetical gap. */
export function byLoss<T extends Pick<Position, 'market' | 'mark' | 'side' | 'guardsRead'>>(
  whatIf: Plug['whatIf'] | null,
  trades: readonly T[],
  percent = DEFAULT_MOVE,
) {
  const move = mul(String(percent), '0.01', 'half-up');
  return trades
    .map((trade) => {
      const { market, side, guardsRead } = trade;
      const result = whatIf && ifMoved(whatIf, [trade], [], side === 'long' ? neg(move) : move);
      const end = result?.ends.find((p) => p.market === market);
      const change: Dec | null = end ? result!.trades : null;
      return {
        trade,
        change,
        joins: joining(end),
        unsure: !result || result.unsure || guardsRead === 'unknown' || guardsRead === 'old',
        liquidated: (result?.ends ?? []).filter((p) => p.ends === 'liquidation').map((p) => p.market),
      };
    })
    .sort((a, b) => {
      if (a.change === null) return b.change === null ? 0 : 1;
      if (b.change === null) return -1;
      return cmp(a.change, b.change);
    });
}

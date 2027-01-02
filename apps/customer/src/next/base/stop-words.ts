import type { Draft, Side } from '../plug.ts';

export type ExitSide = Side | 'coin';

/** Side of the position a draft governs, for its exits. */
export function draftExitSide(draft: Draft, openSide?: Side | null, isSpot = false): ExitSide | undefined {
  if (isSpot) return 'coin';
  if (draft.do === 'open' || draft.do === 'ladder') return draft.side;
  if (draft.do === 'flip') return openSide === 'long' ? 'short' : openSide === 'short' ? 'long' : undefined;
  return openSide ?? undefined;
}

export const isShortSide = (side: ExitSide | null | undefined): boolean => side === 'short';

// The direction still matters when describing a fill. The order has one name.
export const stopDe = 'Stop-Loss';
export const stopsDe = 'Stop-Loss-Orders';
export const stopNoun = (_side?: ExitSide | null): string => 'stop loss';
/** What a what-if answer calls whatever fills or ends something on the way, in the words of every other screen and never in the code's own. */
export const metNoun = (what: 'buy' | 'sell' | 'stop' | 'target' | 'liquidation', side?: ExitSide | null): string =>
  what === 'stop' ? stopNoun(side) : what === 'target' ? 'take profit' : what;
export const stopNouns = (sides: readonly Side[]): string => (sides.length ? stopNoun() : '');
export const marginAtStops = (stop: string): string => `Est. remaining margin covers each position to its ${stop}`;
export const stopCap = (_side?: ExitSide | null): string => 'Stop loss';
export const stopFormLabel = stopCap;
export const stopAction = (hasStop: boolean, side?: ExitSide | null): string => `${hasStop ? 'Move' : 'Set'} ${stopNoun(side)}`;
export const noStopStatus = (side?: ExitSide | null): string => `No ${stopNoun(side)}`;

export const askNoStopReason = (coin: string, side: Side | null | undefined, de: boolean): string => {
  if (de) {
    return isShortSide(side)
      ? `Dein ${coin}-Trade hat keinen ${stopDe} bei Kursanstieg. Möchtest du einen?`
      : `Dein ${coin}-Kauf hat keinen ${stopDe} bei Kursfall. Möchtest du einen?`;
  }
  return isShortSide(side)
    ? `Your ${coin} trade has no stop loss if ${coin} rises. Want one?`
    : `Your ${coin} trade has no stop loss on drops. Want one?`;
};

/** ⌘K button label matching `askNoStopReason`. */
export const askNoStopButton = (side: Side | null | undefined, de: boolean, late = false): string => {
  if (de) return late ? `${stopDe} ändern` : `${stopDe} setzen`;
  return stopAction(late, side);
};

/**
 * Side-aware beginner words for protective stop orders (`project-state#5690`):
 * - Long trades & owned coins: "auto-sell" (100-reader blind test: 96/100 PASS on `ask_safe_no`).
 * - Short trades: "auto-close" (bought back when price rises — NEVER "auto-sell"; 100-reader blind test: 84/100, 96/100 button, 0/0/0).
 * - Inside stop forms: reads "Auto-sell (stop loss)" / "Auto-close (stop loss)" once so experienced traders also find "stop loss".
 * - Typing or speaking "stop" continues to work unchanged everywhere.
 */
import type { Draft, Side } from '../plug.ts';

export type ExitSide = Side | 'coin';

/** Side of the position a draft governs, for side-aware auto-sell/auto-close labels. */
export function draftExitSide(draft: Draft, openSide?: Side | null, isSpot = false): ExitSide | undefined {
  if (isSpot) return 'coin';
  if (draft.do === 'open' || draft.do === 'ladder') return draft.side;
  if (draft.do === 'flip') return openSide === 'long' ? 'short' : openSide === 'short' ? 'long' : undefined;
  return openSide ?? undefined;
}

export const isShortSide = (side: ExitSide | null | undefined): boolean => side === 'short';

export type StopWord = 'auto-sell' | 'auto-close';
/** Lowercase noun: "auto-sell" for longs/coins, "auto-close" for shorts. */
export const stopNoun = (side?: ExitSide | null): StopWord => (isShortSide(side) ? 'auto-close' : 'auto-sell');

/** Capitalized noun: "Auto-sell" for longs/coins, "Auto-close" for shorts. */
export const stopCap = (side?: ExitSide | null): 'Auto-sell' | 'Auto-close' => (isShortSide(side) ? 'Auto-close' : 'Auto-sell');

/** With its article, for the middle of a sentence. */
export const withA = (word: string): string => `${/^[aeio]/i.test(word) ? 'an' : 'a'} ${word}`;
/** The same at the start of one. */
export const startA = (word: string): string => `${/^[aeio]/i.test(word) ? 'An' : 'A'} ${word}`;
export const aStop = (side?: ExitSide | null): string => withA(stopNoun(side));

/** One word for several trades together. Where long and short ones have a word each, both of them. */
export const stopFor = (sides: readonly (ExitSide | null | undefined)[]): string =>
  [
    ...new Set([
      ...(sides.length && sides.every(isShortSide) ? [] : [stopNoun('long')]),
      ...(sides.some(isShortSide) ? [stopNoun('short')] : []),
    ]),
  ].join(' or ');

/** The same, more than one: "auto-sells and auto-closes". */
export const stopsFor = (sides: readonly (ExitSide | null | undefined)[]): string =>
  stopFor(sides)
    .split(' or ')
    .map((x) => `${x}s`)
    .join(' and ');
/** For either side, where nobody has said which one: "auto-sell or auto-close". */
export const ANY_STOP: string = stopFor(['long', 'short']);
/** One that belongs to some of several trades, long and short together. */
export const MIXED_STOP = 'auto-exit';
export const MIXED_STOP_CAP = 'Auto-exit';
/** The thing itself, as a question or a heading names it: "How do auto-sell and auto-close work?" */
export const STOPS = 'auto-sell and auto-close';

/** The same in German, one and several. Both words are masculine: "der", "einen", "keinen". */
export const stopDe = (side?: ExitSide | null): string => (isShortSide(side) ? 'Auto-Ausstieg' : 'Auto-Verkauf');
export const stopsDe = (side?: ExitSide | null): string => (isShortSide(side) ? 'Auto-Ausstiege' : 'Auto-Verkäufe');
export const ANY_STOP_DE = 'Auto-Verkauf oder Auto-Ausstieg';

/** Form label shown once inside stop forms so beginners understand it and traders still find "stop loss". */
export const stopFormLabel = (side?: ExitSide | null): 'Auto-sell (stop loss)' | 'Auto-close (stop loss)' =>
  isShortSide(side) ? 'Auto-close (stop loss)' : 'Auto-sell (stop loss)';

/** Action button label: "Set auto-sell" / "Move auto-sell" (long/coin), "Set auto-close" / "Move auto-close" (short). */
export const stopAction = (hasStop: boolean, side?: ExitSide | null): string => `${hasStop ? 'Move' : 'Set'} ${stopNoun(side)}`;

/** Short status on trade rows/cards when missing: "No auto-sell" (long/coin), "No auto-close" (short). */
export const noStopStatus = (side?: ExitSide | null): 'No auto-sell' | 'No auto-close' =>
  isShortSide(side) ? 'No auto-close' : 'No auto-sell';

/** Standalone ⌘K "Am I safe?" reason for a bare trade without a stop, verified with 100 isolated beginners. */
export const askNoStopReason = (coin: string, side: Side | null | undefined, de: boolean): string => {
  if (de) {
    return isShortSide(side)
      ? `Dein ${coin}-Trade hat keinen ${stopDe(side)} bei Kursanstieg. Möchtest du einen?`
      : `Dein ${coin}-Kauf hat keinen ${stopDe(side)} bei Kursfall. Möchtest du einen?`;
  }
  return isShortSide(side)
    ? `Your ${coin} trade has no auto-close if ${coin} rises. Want one?`
    : `Your ${coin} trade has no auto-sell on drops. Want one?`;
};

/** ⌘K button label matching `askNoStopReason`. */
export const askNoStopButton = (side: Side | null | undefined, de: boolean, late = false): string => {
  if (de) return `${stopDe(side)} ${late ? 'ändern' : 'setzen'}`;
  return stopAction(late, side);
};

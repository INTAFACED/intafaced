/**
 * What the order is called that ends a trade by itself when the price goes against it: "stop", for a long, a short and a coin alike, and on every
 * screen. Each sentence in `next/` takes the word from here, so that another one is a change in this file alone. That is why the side comes along.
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

export type StopWord = 'stop';
export const stopNoun = (_side?: ExitSide | null): StopWord => 'stop';
export const stopCap = (_side?: ExitSide | null): string => 'Stop';

/** With its article, for the middle of a sentence. */
export const withA = (word: string): string => `${/^[aeio]/i.test(word) ? 'an' : 'a'} ${word}`;
/** The same at the start of one. */
export const startA = (word: string): string => `${/^[aeio]/i.test(word) ? 'An' : 'A'} ${word}`;
export const aStop = (side?: ExitSide | null): string => withA(stopNoun(side));

/** One word for several trades together. */
export const stopFor = (_sides: readonly (ExitSide | null | undefined)[]): string => stopNoun();
/** The same, more than one. */
export const stopsFor = (sides: readonly (ExitSide | null | undefined)[]): string => `${stopFor(sides)}s`;
/** For either side, where nobody has said which one. */
export const ANY_STOP: string = stopNoun();
/** One that belongs to some of several trades, long and short together. */
export const MIXED_STOP: string = stopNoun();
export const MIXED_STOP_CAP = stopCap();
/** The thing itself, as a question or a heading names it: "How do stops work?" */
export const STOPS = 'stops';

/** The same in German, one and several. */
export const stopDe = (_side?: ExitSide | null): string => 'Stopp';
export const stopsDe = (_side?: ExitSide | null): string => 'Stopps';
export const ANY_STOP_DE = stopDe();

/** Over its field in a form: the whole name, so that whoever knows it only as a stop loss finds it. */
export const stopFormLabel = (_side?: ExitSide | null): string => 'Stop loss';

/** "Set stop", and "Move stop" where one stands. */
export const stopAction = (hasStop: boolean, side?: ExitSide | null): string => `${hasStop ? 'Move' : 'Set'} ${stopNoun(side)}`;

/** On a trade that has none. */
export const noStopStatus = (side?: ExitSide | null): string => `No ${stopNoun(side)}`;

/** Why the answer to "Am I safe?" is no, for one trade. */
export const askNoStopReason = (coin: string, side: Side | null | undefined, de: boolean): string =>
  de ? `Dein ${coin}-Trade hat keinen ${stopDe(side)}. Möchtest du einen?` : `Your ${coin} trade has no ${stopNoun(side)}. Want one?`;

/** The button under it. */
export const askNoStopButton = (side: Side | null | undefined, de: boolean, late = false): string =>
  de ? `${stopDe(side)} ${late ? 'ändern' : 'setzen'}` : stopAction(late, side);

import type { Candle } from '../fx.js';

export type Position = 'long' | 'short' | 'flat';

/** What a strategy says when a candle closes. */
export interface Wish {
  readonly enterLong: boolean;
  readonly exitLong: boolean;
  readonly enterShort: boolean;
  readonly exitShort: boolean;
  /**
   * With an exit and an entry the same way at one close: do both. Only the versions by chance say it (src/engine/chance.ts), because after a
   * stop a strategy too is in again at the very close. No rule and no code of a trader can.
   */
  readonly again?: boolean;
}

/**
 * A strategy at work. It is handed one closed candle at a time and never holds a later one: there is no argument, here or further down,
 * through which one could reach it. The test and the run on test money use this same interface.
 */
export interface Signal {
  next(candle: Candle, position: Position): Wish | Promise<Wish>;
}

export interface Decision {
  /** Close what is open, and why. */
  readonly close: 'signal' | 'target' | 'turned' | null;
  readonly open: 'long' | 'short' | null;
  /** It asked for long and short at once, so nothing was done. */
  readonly both: boolean;
}

/** From a wish to orders. One place, so the test and the run cannot differ. */
export function decide(position: Position, wish: Wish, targetReached: boolean): Decision {
  const both = wish.enterLong && wish.enterShort;
  const long = wish.enterLong && !both;
  const short = wish.enterShort && !both;
  if (position === 'flat') return { close: null, open: long ? 'long' : short ? 'short' : null, both };
  const turned = position === 'long' ? short : long;
  if (turned) return { close: 'turned', open: position === 'long' ? 'short' : 'long', both };
  const exit = position === 'long' ? wish.exitLong : wish.exitShort;
  if (exit && wish.again === true) return { close: 'signal', open: position, both };
  return { close: exit ? 'signal' : targetReached ? 'target' : null, open: null, both };
}

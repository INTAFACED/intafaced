/** A person's own words on a screen that has no command window: the same shelf, the same filling, the same question when one is saved. */
import type { MarketId, Plug } from '../../plug.ts';
import { Mine, shelfOf } from './mine.ts';
import { type Ask, askWord } from './rows.ts';

const minds = new WeakMap<Plug, Mine>();
const mineOf = (plug: Plug): Mine => {
  const have = minds.get(plug) ?? new Mine(shelfOf(plug), Date.now);
  minds.set(plug, have);
  return have;
};
/** What is asked when a line becomes a word. `done` checks it, and `run` of its answer keeps it. */
export const askOwn = (plug: Plug, here: MarketId | null, line: string): Ask =>
  // Rows belong to the command window, and there is none here: a word stands for a trade.
  askWord({ plug, here, mine: mineOf(plug), isRow: () => false }, '', line);

/** A person's own words on a screen that has no command window: the same shelf, the same filling, the same question when one is saved. */
import type { MarketId, Plug, Said } from '../../plug.ts';
import { fill } from './lines.ts';
import { Mine, shelfOf } from './mine.ts';
import { type Ask, askWord } from './rows.ts';

const minds = new WeakMap<Plug, Mine>();
const mineOf = (plug: Plug): Mine => {
  const have = minds.get(plug) ?? new Mine(shelfOf(plug), Date.now);
  minds.set(plug, have);
  return have;
};
export interface OwnLine {
  word: string;
  /** The line it stands for, written out. */
  line: string;
  /** Something in it is still open: what a screen shows instead of reading the line. */
  open: Said | null;
}
/** "scalp eth" as the line it stands for. Null: it doesn't begin with a word of theirs. */
export function ownLine(plug: Plug, text: string): OwnLine | null {
  const [first = '', ...more] = text.trim().split(/\s+/),
    own = first ? mineOf(plug).word(first) : undefined;
  if (!own || !('line' in own)) return null;
  const f = fill(own, more.join(' '));
  return {
    word: own.word,
    line: f.line,
    open: f.missing
      ? {
          draft: null,
          parts: [],
          problems: [{ field: 'size', words: f.missing, weight: 'stops' }],
          next: f.ghost ? [`${text.trim()} ${f.ghost}`] : [],
        }
      : null,
  };
}
/** What is asked when a line becomes a word. `done` checks it, and `run` of its answer keeps it. */
export const askOwn = (plug: Plug, here: MarketId | null, line: string): Ask =>
  // Rows belong to the command window, and there is none here: a word stands for a trade.
  askWord({ plug, here, mine: mineOf(plug), isRow: () => false }, '', line);
export const ownWords = (plug: Plug): readonly string[] => mineOf(plug).kept.words.flatMap((w) => ('line' in w ? [w.word] : []));
export const forgetOwn = (plug: Plug, word: string): void => mineOf(plug).drop(word);

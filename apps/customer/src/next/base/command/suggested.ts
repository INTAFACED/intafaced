/** The question the empty search offers, as a line that can be pressed: who opens the search finds what its field just said. */
import type { Plug } from '../../plug.ts';
import { veil } from '../veil.ts';
import { suggestionFor } from './suggestion.ts';

const WORDS: Readonly<Record<string, string>> = {
  'Set up my morning': 'Coins, risk, alerts and a pause, on one page.',
  'Same morning as last time': 'What you set last time, on one page to change first.',
  'How am I trading?': 'What your closed trades have in common, and what each sentence rests on.',
  'How many orders are waiting?': 'Your open orders.',
};
/** Null: there is none, or their amounts are hidden, and it would tell that something is open. */
export function suggested(plug: Plug): readonly [say: string, words: string] | null {
  const say = veil.on() ? null : suggestionFor(plug, true);
  return say === null ? null : [say, WORDS[say] ?? 'Answered from your own account.'];
}
/** Two of the lines that always stand there ask the same as one of these. */
const SAME: Readonly<Record<string, string>> = { 'Can I sleep?': 'can I walk away?' };
/** It goes first, and nothing stands there twice. */
export function withSuggested<T extends readonly [string, string]>(
  plug: Plug,
  lines: readonly T[],
): (T | readonly [say: string, words: string])[] {
  const first = suggested(plug);
  return first ? [first, ...lines.filter(([say]) => say !== first[0] && say !== SAME[first[0]])] : [...lines];
}

/** A line for a trade that lacks its size or its stop: the rest of it, read beside one that is never shown. */
import type { Draft, Plug } from '../../plug.ts';

export interface Gap {
  readonly draft: Extract<Draft, { do: 'open' }>;
  /** What of the draft was only put there to read the rest. */
  readonly without: { readonly size: boolean; readonly stop: boolean };
}
export function gapOf(plug: Pick<Plug, 'say'>, line: string): Gap | null {
  const read = (words: string): Gap['draft'] | null => {
      const { draft, problems } = plug.say(words, null);
      return draft?.do === 'open' && !problems.some((p) => p.weight === 'stops') ? draft : null;
    },
    sized = line.replace(/^(\S+ \S+)/, '$1 $100');
  if (read(line)) return null;
  for (const [words, size, stop] of [
    [`${line} no stop`, false, true],
    [sized, true, false],
    [`${sized} no stop`, true, true],
  ] as const) {
    const draft = read(words);
    if (draft) return { draft, without: { size, stop } };
  }
  return null;
}

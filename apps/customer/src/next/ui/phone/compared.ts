/** A coin chosen from two that were compared lies over the two of them, so putting it away leads back to them. Only this page remembers the words: a reload or somebody else's account begins without them. */
import { useRef, useState } from 'react';
import { useOnLayout } from '../columns/kept.ts';
import type { Any } from './opens.ts';

/** `place`: the room it was asked in, and the account that asked. */
export interface Asked {
  words: string;
  place: string;
}
/** What the line stands open with again. A new one each time, so that the same words can come back twice. */
export interface Again {
  /** The sheet that was put away. */ sheet: number;
  words: string;
  /** The coin they had chosen. */ coin: string | null;
}
interface Lies {
  id: number;
  page: Any;
  asked?: Asked | undefined;
}
/** What says how something ended. Whoever puts it away together with the coin is done with both. */
const ENDED: ReadonlySet<string> = new Set(['done', 'sold', 'move', 'told', 'lost']);
/** What putting the sheets away leads back to: `before` lay there, and `now` does. */
export function backTo(before: readonly Lies[], now: readonly Lies[], place: string): Again | null {
  const first = before[0];
  if (now.length || !first?.asked || first.asked.place !== place || before.some((x) => ENDED.has(x.page.k))) return null;
  return { sheet: first.id, words: first.asked.words, coin: first.page.k === 'coin' ? first.page.id : null };
}
/** `leaves`: they walk to a room, and whatever lay there leads back to nothing. */
export function useCompared(
  live: readonly Lies[],
  place: string,
  under: boolean,
): { again: Again | null; leaves(): void; asksIn: { readonly current: string } } {
  const [again, say] = useState<Again | null>(null),
    asksIn = useRef(place),
    lay = useRef<readonly Lies[]>([]),
    leaves = useRef(() => {
      lay.current = [];
    }).current;
  asksIn.current = place;
  useOnLayout([live.map((x) => x.id).join(), place, under], () => {
    const before = lay.current;
    lay.current = live;
    // Caught on its way down and put back: it lies over them as before.
    if (again && live.some((x) => x.id === again.sheet)) return say(null);
    const back = under ? null : backTo(before, live, place);
    if (back) say(back);
  });
  return { again, leaves, asksIn };
}

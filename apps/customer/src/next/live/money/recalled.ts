/**
 * What happened, as Activity draws it. A list that had answered and doesn't any more, or is asked again because somebody came back to the page, keeps
 * what it said: without it eight lines said what couldn't be read, and the fees in every sum were only those of the lists that were left (25 Dec 2026).
 * Only for what is drawn. What counts money, or says what is on its way, reads `listed` and hears that a list is missing.
 */
import { ahead, has, type Answer, type Get, type Store } from '../store';
import { listedWith, type Listed, type Recall } from './lists';
import { settled, whichOne } from './settled';

type Said = Extract<Answer<unknown>, { value: unknown }>;
/** Remembers for one account at a time: whichever stands here next begins with nothing. */
export function createRecall(whose: (get: Get) => string, whole: (get: Get) => boolean): (get: Get) => Recall {
  let last: { readonly whose: string; readonly said: Map<string, Said> } | null = null;
  return (get) => {
    const about = whose(get);
    if (last?.whose !== about) last = { whose: about, said: new Map() };
    const { said } = last;
    // while another account takes this one's place its lists still say what was there before
    const sure = whole(get);
    return <T>(one: Answer<T>, words: string): Answer<T> => {
      if (has(one)) {
        if (sure) said.set(words, one);
        return one;
      }
      const was = said.get(words) as Extract<Answer<T>, { value: T }> | undefined;
      return was ? { ...was, late: true } : one;
    };
  };
}

export const recalled: Store<Answer<Listed>> = ahead(listedWith(createRecall(whichOne, (get) => get(settled))));

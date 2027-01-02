/** "long btc 20 stop 3%": what a line means for the account it is typed in. Nothing here sends anything. */
import type { MarketId, Plug, Said } from '../../plug';
import { pricesMeant } from '../../base/command/numbers.ts';
import { shelf } from '../../base/command/markets.ts';
import { say } from './reader';
import { text as written } from './seen';
import { seenNow, type SayDeps } from './seen-now';

export { seenNow, type SayDeps };

export function createSay(deps: SayDeps): Plug['say'] {
  return (text, here, how): Said => {
    const seen = seenNow(deps);
    if (seen) {
      const { calls, said } = shelf(seen.all),
        mark = (id: MarketId | undefined): string | null => {
          const at = id === undefined ? null : seen.look.mark(id);
          return at === null ? null : written(at);
        },
        meant = pricesMeant(text, (word) => mark((calls.get(word) ?? said.get(word))?.[0]?.id), here === null ? null : mark(here));
      return say(seen.mine, seen.look, seen.all, meant, here, how);
    }
    const words = 'The list of markets is still being read.';
    return { draft: null, parts: [], problems: [{ field: 'market', words, weight: 'stops' }], next: [] };
  };
}

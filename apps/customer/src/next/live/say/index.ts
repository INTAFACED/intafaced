/** "long btc 20 stop 3%": what a line means for the account it is typed in. Nothing here sends anything. */
import type { Plug, Said } from '../../plug';
import { say } from './reader';
import { seenNow, type SayDeps } from './seen-now';

export { seenNow, type SayDeps };

export function createSay(deps: SayDeps): Plug['say'] {
  return (text, here, how): Said => {
    const seen = seenNow(deps);
    if (seen) return say(seen.mine, seen.look, seen.all, text, here, how);
    const words = 'The list of markets is still being read.';
    return { draft: null, parts: [], problems: [{ field: 'market', words, weight: 'stops' }], next: [] };
  };
}

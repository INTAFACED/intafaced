/** What anybody may read and Home shows. Whoever is about to go there finds it filled. */
import type { Live, Plug } from '../plug';

const publicOf = ({ quotes, daily }: Plug): readonly Live<unknown>[] =>
  [quotes, daily?.moved(), daily?.board, daily?.assets, daily?.paths?.('1D')].filter((read) => !!read);
/** Asks for all of it, for as long as nobody calls what it returns. */
export const askPublic = (plug: Plug): (() => void) => askAll(publicOf(plug));
function askAll(all: readonly Live<unknown>[], heard: () => void = () => undefined): () => void {
  const stops = all.map((read) => read.watch(heard));
  return () => {
    for (const stop of stops) stop();
  };
}
/** What Home adds up of the person's own, in the words of the contract. */
const ownOf = ({ account, positions, orders, holdings, owned, markets, money, also }: Plug): readonly Live<unknown>[] =>
  [account, positions, orders, holdings, owned, markets, money?.gaps, also].filter((read) => !!read);
/**
 * Until each of them was answered, `ms` at the most, and no longer than `over`. What came stays for a while after that, also with nobody listening. `own`:
 * somebody is signed in, so what is theirs as well. A hidden Home hears of nothing that comes later: built before their account was read it lay there
 * without its sums, and worked all of them out in the middle of the way there.
 */
export const figuresRead = (plug: Plug, ms: number, over: AbortSignal, own: boolean): Promise<void> =>
  new Promise((go) => {
    let stop = (): void => undefined;
    const all = own ? [...publicOf(plug), ...ownOf(plug)] : publicOf(plug),
      read = (): boolean => all.every((one) => one.read().is !== 'loading'),
      end = (): void => {
        clearTimeout(late);
        stop();
        go();
      },
      late = setTimeout(end, ms);
    stop = askAll(all, () => void (read() && end()));
    over.addEventListener('abort', end, { once: true });
    if (over.aborted || read()) end();
  });

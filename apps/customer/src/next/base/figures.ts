/** What anybody may read and Home shows. Whoever is about to go there finds it filled. */
import type { Live, Plug } from '../plug';

const publicOf = ({ quotes, daily }: Plug): readonly Live<unknown>[] =>
  [quotes, daily?.moved(), daily?.board, daily?.assets, daily?.paths?.('1D')].filter((read) => !!read);
/** Asks for all of it, for as long as nobody calls what it returns. */
export function askPublic(plug: Plug, heard: () => void = () => undefined): () => void {
  const stops = publicOf(plug).map((read) => read.watch(heard));
  return () => {
    for (const stop of stops) stop();
  };
}
/** Until each of them was answered, `ms` at the most, and no longer than `over`. What came stays for a while after that, also with nobody listening. */
export const publicRead = (plug: Plug, ms: number, over: AbortSignal): Promise<void> =>
  new Promise((go) => {
    let stop = (): void => undefined;
    const read = (): boolean => publicOf(plug).every((one) => one.read().is !== 'loading'),
      end = (): void => {
        clearTimeout(late);
        stop();
        go();
      },
      late = setTimeout(end, ms);
    stop = askPublic(plug, () => void (read() && end()));
    over.addEventListener('abort', end, { once: true });
    if (over.aborted || read()) end();
  });
export const plantComma = (s: string) => s.replace(/,/g, '');

/**
 * The films come whole, as files, and play from memory: so pressing a step never waits for the line, and it is known in one place whether a film is here, is
 * still coming or never comes.
 */
import type { Film } from './pages';

/** On a line this slow, or where somebody saves data, no film comes unasked. The finished picture and the words say the same. */
function thin(): boolean {
  const line = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return line?.saveData === true || line?.effectiveType?.endsWith('2g') === true;
}
/** Whether films come by themselves here. */
export const comes = (): boolean => !thin() && !matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The first file that this machine plays without effort, else the last one it plays at all. */
async function fits({ files }: Film): Promise<Film['files'][number]> {
  const video = document.createElement('video'),
    can = files.filter(({ type }) => video.canPlayType(type));
  for (const file of can) {
    try {
      const told = await navigator.mediaCapabilities.decodingInfo({
        type: 'file',
        video: { contentType: file.type, width: 2080, height: 1224, bitrate: 1_000_000, framerate: 60 },
      });
      if (told.smooth && told.powerEfficient) return file;
    } catch {
      // Nobody can say: the last one plays everywhere.
      break;
    }
  }
  const last = can.at(-1);
  if (!last) throw new Error('No film plays here');
  return last;
}

const here = new Map<Film, Promise<string>>();
/** The address of the film in this page's memory. A film that didn't come is asked for anew the next time. */
export function film(one: Film): Promise<string> {
  let comes = here.get(one);
  if (!comes) {
    comes = (async () => {
      const { src, type } = await fits(one),
        answer = await fetch(src);
      if (!answer.ok) throw new Error(`The film answered ${answer.status}`);
      return URL.createObjectURL(new Blob([await answer.arrayBuffer()], { type: type.split(';')[0]! }));
    })();
    here.set(one, comes);
    comes.catch(() => here.delete(one));
  }
  return comes;
}
/** Nobody looks at them any more. */
export function forget(): void {
  for (const one of here.values()) one.then(URL.revokeObjectURL, () => undefined);
  here.clear();
}

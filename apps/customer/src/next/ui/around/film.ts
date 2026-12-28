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

/** Those that came and wouldn't play, whatever this browser had said of them. */
const broken = new Set<string>();
const can = ({ files }: Film): Film['files'] => {
  const video = document.createElement('video');
  return files.filter((file) => !broken.has(file.src) && video.canPlayType(file.type));
};
/** Whether this browser plays it at all. */
export const plays = (one: Film): boolean => can(one).length > 0;
/** The first file that this machine plays without effort, else the last one it plays at all. */
async function fits(one: Film): Promise<Film['files'][number]> {
  const files = can(one);
  for (const file of files) {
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
  const last = files.at(-1);
  if (!last) throw new Error('No film plays here');
  return last;
}

const here = new Map<Film, Promise<string>>();
const taken = new Map<Film, string>();
/** It wouldn't play. True: there is another file of the same film. */
export function fails(one: Film): boolean {
  const src = taken.get(one);
  if (src) broken.add(src);
  here.delete(one);
  return !!src && plays(one);
}
/** The address of the film in this page's memory. A film that didn't come is asked for anew the next time. */
export function film(one: Film): Promise<string> {
  let comes = here.get(one);
  if (!comes) {
    comes = (async () => {
      const { src, type } = await fits(one),
        answer = await fetch(src);
      taken.set(one, src);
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
  // Whoever opens it again has a new try at what wouldn't play.
  broken.clear();
}

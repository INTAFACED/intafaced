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

/** Whether these are the very bytes that were looked at before the change went in. Whoever can write where the films lie can't put another one in. */
async function known(bytes: ArrayBuffer, sha256: string): Promise<boolean> {
  const sum = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(sum), (byte) => byte.toString(16).padStart(2, '0')).join('') === sha256;
}
/** Those that came and wouldn't play, whatever this browser had said of them. */
const broken = new Set<string>();
const can = ({ files }: Film): Film['files'] => {
  const video = document.createElement('video');
  return files.filter((file) => !broken.has(file.src) && video.canPlayType(file.type));
};
/** Whether this browser plays it, as far as anybody knows. */
export const plays = (one: Film): boolean => can(one).length > 0;
/** They ask for it once more: what broke before may play now. False: this browser knows none of its files. */
export function again(one: Film): boolean {
  if (plays(one)) return true;
  for (const { src } of one.files) broken.delete(src);
  return plays(one);
}
/** Whether it can be offered, also after it broke. */
export const offered = ({ files }: Film): boolean => {
  const video = document.createElement('video');
  return files.some(({ type }) => video.canPlayType(type));
};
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
/** Those still on their way, and how to stop each. */
const coming = new Map<Film, AbortController>();
/** They went on: what is still on its way for another page would only hold up what they look at now. */
export function only(...wanted: readonly (Film | undefined)[]): void {
  for (const [one, way] of coming)
    if (!wanted.includes(one)) {
      way.abort();
      coming.delete(one);
      here.delete(one);
    }
}
const taken = new Map<Film, string>();
/** It wouldn't play. True: there is another file of the same film. */
export function fails(one: Film): boolean {
  const src = taken.get(one);
  if (src) broken.add(src);
  here.delete(one);
  return !!src && plays(one);
}
const drawn = new Map<string, Promise<void>>();
/** Fulfilled once these pictures are here, or won't come. */
const pictures = (all: readonly Film[]): Promise<unknown> =>
  Promise.all(
    all
      .flatMap(({ first, last }) => [first, last])
      .map((src) => {
        let comes = drawn.get(src);
        if (!comes) {
          const one = new Image();
          one.src = src;
          comes = one.decode().catch(() => void drawn.delete(src));
          drawn.set(src, comes);
        }
        return comes;
      }),
  );
/**
 * The address of the film in this page's memory. A film that didn't come is asked for anew the next time. `first`: whose pictures go before it. They are
 * small, and on a slow line a film would leave the page empty that they go on to.
 */
export function film(one: Film, first: readonly Film[] = []): Promise<string> {
  let comes = here.get(one);
  if (!comes) {
    const way = new AbortController();
    const mine = (comes = (async () => {
      await pictures(first);
      const { src, type, sha256 } = await fits(one),
        answer = await fetch(src, { signal: way.signal });
      taken.set(one, src);
      if (!answer.ok) throw new Error(`The film answered ${answer.status}`);
      const whole = await answer.arrayBuffer();
      if (!(await known(whole, sha256))) throw new Error('These are not the bytes of the film');
      if (way.signal.aborted) throw new Error('Nobody waits for it');
      return URL.createObjectURL(new Blob([whole], { type: type.split(';')[0]! }));
    })());
    here.set(one, comes);
    coming.set(one, way);
    const over = (): void => void (coming.get(one) === way && coming.delete(one));
    comes.then(over, () => {
      over();
      if (here.get(one) === mine) here.delete(one);
    });
  }
  return comes;
}
/** Nobody looks at them any more. */
export function forget(): void {
  only();
  for (const one of here.values()) one.then(URL.revokeObjectURL, () => undefined);
  here.clear();
  drawn.clear();
  // Whoever opens it again has a new try at what wouldn't play.
  broken.clear();
}

/**
 * Where the first files find their later halves (`later.ts` cuts them at the build). The page brings those by itself as soon as it stands. A call that comes
 * before them can't be answered: nothing was sent and nobody could press by then, so the page opens once more, this time with all of it.
 */
type Any = (...given: readonly unknown[]) => unknown;
const table: (Any | undefined)[] = [];
/** The files that are here and whose later half isn't. */
const waiting: (() => Promise<unknown>)[] = [];
let coming: Promise<unknown>[] | null = null;

export const $put = (number: number, fn: Any): void => void (table[number] = fn);
export const $make = $put;
export const $got = (number: number): Any => table[number] ?? missed(number);
export const $made = (number: number, ...given: readonly unknown[]): Any => (table[number] ?? missed(number))(...given) as Any;
export function $half(bring: () => Promise<unknown>): void {
  if (coming) coming.push(bring());
  else waiting.push(bring);
}
/** Brings the later half of all that is here, and from now on of whatever comes. */
export async function bringLater(): Promise<void> {
  coming ??= [];
  coming.push(...waiting.splice(0).map((bring) => bring()));
  while (coming.length) await Promise.all(coming.splice(0));
  (globalThis as { __later?: number }).__later = performance.now();
}
function missed(number: number): never {
  ((globalThis as { __missed?: number[] }).__missed ??= []).push(number);
  throw new Error(`later ${number}`);
}

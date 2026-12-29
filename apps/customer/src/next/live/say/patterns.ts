/**
 * Hundreds of long patterns read a sentence. A browser prepares each one when it is first used, and all of them at once held the page still for seconds
 * under the first sentence. Nearly none of them fits, and that is found out at a quarter of the price in small letters. What has to be prepared is
 * prepared piece by piece as soon as somebody has a hand on a field.
 */

/** Long enough that Chrome prepares a pattern the fast way at once, and nothing in it fits any pattern or keeps one busy. */
const NOTHING = '\n;5?'.repeat(260);
/** Those that no sentence has met yet. */
const ahead = new Set<RegExp>(),
  /** Patterns made while a sentence is read aren't kept here, so there is an end to it. */
  MOST = 2_000;
let over = false;

/** `new RegExp`, prepared ahead where there is time for it. */
export function patterned(body: string | RegExp, flags?: string): RegExp {
  const one = new RegExp(body, flags);
  if (!over && ahead.size < MOST) ahead.add(one);
  return one;
}
function ready(one: RegExp): void {
  if (!ahead.delete(one)) return;
  one.test(NOTHING);
  one.lastIndex = 0;
}

/** The same pattern for a sentence in small letters, or null where it can't be put that way. */
export function small(of: RegExp): RegExp | null {
  // What stands behind a backslash means something else in small letters.
  const body = of.source.replace(/\\[pP]\{\w+\}|\\[^]|[A-Z]/g, (x) => (x.startsWith('\\') ? x : x.toLowerCase()));
  try {
    const one = new RegExp(body, of.flags.replace(/[gi]/g, ''));
    ahead.add(one);
    return one;
  } catch {
    return null;
  }
}
/** Whether a pattern made by `small` fits this sentence, which is in small letters. */
export function fits(quick: RegExp, sentence: string): boolean {
  ready(quick);
  return quick.test(sentence);
}

/** Prepares for so many milliseconds what a sentence will need. True once nothing is left. */
export function prepare(ms: number): boolean {
  const until = performance.now() + ms;
  for (const one of ahead) {
    ready(one);
    if (performance.now() >= until) break;
  }
  over ||= !ahead.size;
  return !ahead.size;
}

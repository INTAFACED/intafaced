/** Does what a person typed fit a name, and how well? No list of markets lives here, only the comparing. */
import { alsoCalled } from './heard.ts';

export const EXACT = 0,
  BEGUN = 1,
  WORDS = 2,
  INSIDE = 3,
  NEAR = 4,
  GAPPED = 5;
export type Tier = 0 | 1 | 2 | 3 | 4 | 5;

/** "S&P 500" and "s p 500" are the same; accents, case and signs don't count. */
export const plain = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/**
 * Who is meant in what somebody typed: the longest name that stands there in whole words, so "anna k" is never Anna. More than one: two
 * people are called that, and nobody may be chosen for them.
 */
export function whoIn<T extends { readonly name: string | null }>(people: readonly T[], typed: string): T[] {
  const said = ` ${plain(typed)} `,
    long = (one: T): number => plain(one.name ?? '').length,
    hits = people.filter((one) => long(one) > 0 && said.includes(` ${plain(one.name!)} `)),
    most = Math.max(0, ...hits.map(long));
  return hits.filter((one) => long(one) === most);
}
const tight = (s: string): string => s.replaceAll(' ', '');

/** Something that can be found. Made once, compared on every key press. */
export interface Names {
  whole: readonly string[];
  words: readonly string[];
}
/** `names`: what it is called. `also`: words that lead to it but are not its name. */
export function namesOf(names: readonly (string | null | undefined)[], also = ''): Names {
  const flat = names.flatMap((n) => (n ? [plain(n)] : [])).filter(Boolean);
  return {
    whole: [...new Set(flat.map(tight))],
    words: [...new Set([...flat.flatMap((n) => n.split(' ')), ...plain(also).split(' ')])].filter(Boolean),
  };
}
/** The same, remembered, for what is asked for on every key press. */
const made = new Map<string, Names>();
export function namedOnce(title: string, also = '', called: readonly string[] = []): Names {
  const k = `${title}|${also}|${called.join('|')}`;
  let n = made.get(k);
  if (!n) {
    if (made.size > 4000) made.clear();
    made.set(k, (n = namesOf([title, ...called], also)));
  }
  return n;
}
/** The same, and what it is called on the screen, where that isn't English. */
export function inBoth(title: string, also = '', called: readonly string[] = []): Names {
  const here = alsoCalled(title);
  return namedOnce(title, also, here === null || here === title ? called : [...called, here]);
}
export interface Typed {
  all: string;
  parts: readonly string[];
}
export const typedOf = (text: string): Typed => {
  const p = plain(text);
  return { all: tight(p), parts: p ? p.split(' ') : [] };
};

export function fits(t: Typed, n: Names): Tier | null {
  const q = t.all;
  if (!q) return null;
  let best: Tier | null = null;
  const take = (x: Tier): void => {
    if (best === null || x < best) best = x;
  };
  for (const w of n.whole) {
    if (w === q) return EXACT;
    if (w.startsWith(q)) take(BEGUN);
    else if (q.length >= 3 && w.includes(q)) take(INSIDE);
  }
  if (best === BEGUN) return best;
  if (t.parts.every((p) => n.words.some((w) => w.startsWith(p)))) return WORDS;
  if (best !== null) return best;
  if (q.length >= 4) for (const w of n.whole) if (w.length >= 4 && near(q, w)) return NEAR;
  // "ethcl" finds Ethereum Classic: the letters in order, from the first one on, and not too thin.
  if (t.parts.length > 1 && t.parts.every((p) => n.words.some((w) => w.startsWith(p) || (p.length >= 4 && w.length >= 4 && near(p, w)))))
    return NEAR;
  // One word only: "add rsi" isn’t "Add futures equity".
  if (q.length >= 3 && t.parts.length === 1)
    for (const w of n.whole) if (w[0] === q[0] && w.length <= q.length * 4 && inOrder(q, w)) return GAPPED;
  return null;
}
/** Whether somebody speaks of one of these: every word of it was typed, whole, as its plural or nearly. Four letters of it can still become another word: "free", "freeze". */
export const speaksOf = (t: Typed, things: readonly string[]): boolean =>
  things.some((thing) =>
    thing.split(' ').every((w) => t.parts.some((p) => p === w || p === `${w}s` || (p.length >= 5 && (w.startsWith(p) || near(p, w))))),
  );
function inOrder(q: string, w: string): boolean {
  let at = 0;
  for (const c of q) {
    at = w.indexOf(c, at) + 1;
    if (!at) return false;
  }
  return true;
}
/** One wrong, missing, extra or swapped letter, also while the name isn't finished: "bitcio", "solona". */
function near(q: string, w: string): boolean {
  const h = w.length > q.length + 1 ? w.slice(0, q.length) : w;
  let i = 0;
  while (i < q.length && q[i] === h[i]) i++;
  if (!i) return false;
  const [a, b] = [q.slice(i), h.slice(i)];
  return a.slice(1) === b.slice(1) || a.slice(1) === b || a === b.slice(1) || (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2));
}

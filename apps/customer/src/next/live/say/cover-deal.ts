/**
 * One amount for several names, before the words are cut into orders: "75 each on Doge, Bitcoin and Sui", "the same on Sui", "200 into Solana and the rest
 * into BNB", "half now, the rest at 65". Each name gets the words that hold for all of them, so every part says itself what it wants. What doesn't fit one of
 * these to the last word stays as it was said.
 */
import type { Sort, Word } from './cover-words';
import { ONE } from './seen';

const word = (sort: Sort, said: string): Word => ({ sort, can: new Set([sort]), said });
const AND = (): Word => word('and', 'and');
const cuts = (w: Word | undefined): boolean => !!w && (w.sort === 'and' || w.sort === 'end');
const OTHER: ReadonlySet<Sort> = new Set<Sort>(['close', 'cancel', 'sell', 'flip', 'alert', 'keep', 'except', 'move', 'fix', 'not', 'order', 'proceeds', 'halve', 'double', 'when', 'out']); // prettier-ignore
const amount = (w: Word, i: number, all: readonly Word[]): boolean => {
  if (!w.fig || !['D', 'N', 'C'].includes(w.fig.is)) return false;
  for (let k = i - 1; k >= 0 && k > i - 4 && !cuts(all[k]) && !all[k]!.fig; k--)
    if (['at', 'stop', 'target', 'lever', 'risk'].includes(all[k]!.sort)) return false;
  return true;
};

/** "Buy Doge, Bitcoin and Sui for 75 each." */
function each(words: readonly Word[]): readonly Word[] {
  const names = words.flatMap((w, i) => (w.sort === 'market' ? [i] : []));
  if (names.length < 2 || !words.some((w) => w.sort === 'each') || words.some((w) => OTHER.has(w.sort))) return words;
  const [from, to] = [names[0]!, names.at(-1)!];
  // Between the names only what joins them.
  if (!words.slice(from, to).every((w) => w.sort === 'market' || cuts(w) || (w.sort === 'fill' && w.said !== 'plus') || w.sort === 'both'))
    return words;
  const rest = words.filter((_w, i) => i < from || i > to);
  if (rest.filter(amount).length !== 1 || rest.some((w) => w.sort === 'unknown')) return words;
  const tidy = (l: readonly Word[]): Word[] => l.filter((w) => w.sort !== 'each' && w.sort !== 'both' && w.sort !== 'end'),
    pre = tidy(words.slice(0, from)),
    post = tidy(words.slice(to + 1));
  return names.flatMap((n, i) => [...(i ? [AND()] : []), ...pre, words[n]!, ...post]);
}
const TOGETHER = /^(?:together|altogether|all together|in total|overall|combined|zusammen|alles zusammen|insgesamt|gesamt|in summe)$/;
/** "Buy Bitcoin and Ether for 100 dollars": nobody said whether that is for each of them. */
export function shared(words: readonly Word[]): boolean {
  const names = words.flatMap((w, i) => (w.sort === 'market' ? [i] : []));
  // "Bitcoin and Ether long, 1% risk together."
  if (
    names.length > 1 &&
    words.some((w) => TOGETHER.test(w.said)) &&
    words.some((w) => ['buy', 'long', 'short'].includes(w.sort)) &&
    !words.some((w) => OTHER.has(w.sort))
  )
    return true;
  if (
    names.length < 2 ||
    words.some((w) => OTHER.has(w.sort) || ['each', 'both', 'rest', 'unknown', 'proceeds'].includes(w.sort) || SAME.test(w.said))
  )
    return false;
  const [from, to] = [names[0]!, names.at(-1)!],
    between = words.slice(from, to);
  return (
    between.some(cuts) &&
    between.every((w) => w.sort === 'market' || cuts(w) || w.sort === 'coin') &&
    words.filter((w, i) => (i < from || i > to) && amount(w, i, words)).length === 1 &&
    words.some((w) => ['buy', 'long', 'short', 'to', 'of'].includes(w.sort))
  );
}
const SAME = /^(?:the |das |den |die )?(?:same|dasselbe|gleiche|gleichen|selbe|ditto)(?: again| nochmal| noch mal)?(?: thing)?$/;
/** "Short Ether for 120, target 6 percent, and the same on Sui." */
function same(words: readonly Word[]): readonly Word[] {
  const at = words.findLastIndex((w) => SAME.test(w.said));
  if (at < 2 || words.some((w) => OTHER.has(w.sort))) return words;
  let cut = at;
  while (cut > 0 && !cuts(words[cut])) cut--;
  const tail = words
      .slice(cut + 1)
      .filter(
        (w) =>
          w.sort !== 'fill' &&
          !cuts(w) &&
          !SAME.test(w.said) &&
          w.sort !== 'to' &&
          w.sort !== 'at' &&
          w.sort !== 'do' &&
          w.sort !== 'of' &&
          w.sort !== 'add',
      ),
    head = words.slice(0, cut),
    name = head.flatMap((w, i) => (w.sort === 'market' ? [i] : []));
  if (cut < 1 || tail.length !== 1 || tail[0]!.sort !== 'market' || name.length !== 1) return words;
  while (cuts(head.at(-1))) head.pop();
  return [...head, AND(), ...head.map((w, i) => (i === name[0] ? tail[0]! : w))];
}
/** "Take 200, put 120 into Cardano and the rest into BNB." */
function rest(words: readonly Word[]): readonly Word[] {
  const r = words.findIndex((w) => w.sort === 'rest'),
    names = words.flatMap((w, i) => (w.sort === 'market' ? [i] : [])),
    figs = words.flatMap((w, i) => (w.fig ? [i] : []));
  if (r < 0 || names.length !== 2 || figs.length !== 2 || words.some((w) => OTHER.has(w.sort))) return words;
  const [t, a] = figs as [number, number],
    [m, n] = names as [number, number],
    [all, some] = [words[t]!.fig!, words[a]!.fig!];
  if (
    !(t < a && a < m && m < r && r < n) ||
    !['D', 'N'].includes(all.is) ||
    !['D', 'N'].includes(some.is) ||
    all.v <= some.v ||
    all.v < 10n * ONE
  )
    return words;
  if (!words.slice(t + 1, a).some(cuts) || !words.slice(m + 1, r).some(cuts)) return words;
  if (words.some((w) => ['stop', 'target', 'lever', 'long', 'short', 'risk', 'margin', 'unknown'].includes(w.sort))) return words;
  const fig = (v: bigint): Word => ({ ...words[t]!, fig: { ...all, is: 'D', v, or: [] } }),
    kind = (i: number): Word[] => (words[i + 1]?.sort === 'coin' ? [words[i + 1]!] : []);
  return [
    word('buy', 'buy'),
    fig(some.v),
    word('of', 'of'),
    words[m]!,
    ...kind(m),
    AND(),
    word('buy', 'buy'),
    fig(all.v - some.v),
    word('of', 'of'),
    words[n]!,
    ...kind(n),
  ];
}
const NOW = /^(?:now|right now|jetzt|jetzt gleich|sofort|at market|straight away|gleich)$/;
/** "Buy 500 dollars of Hype, half now, the rest at 65." */
function halves(words: readonly Word[]): readonly Word[] {
  const now = words.findIndex((w) => NOW.test(w.said)),
    names = words.filter((w) => w.sort === 'market'),
    half = words.findIndex((w) => w.fig?.is === 'S' && w.fig.v * 2n === ONE);
  if (
    now < 0 ||
    names.length !== 1 ||
    half < 1 ||
    now < half ||
    words.some((w) => OTHER.has(w.sort) || w.sort === 'unknown' || w.sort === 'stop' || w.sort === 'target')
  )
    return words;
  const head = words.slice(0, half),
    behind = words.slice(now + 1),
    dollars = head.filter(amount),
    price = behind.filter((w) => w.fig?.is === 'N' || w.fig?.is === 'D');
  while (head.length && (cuts(head.at(-1)) || head.at(-1)!.sort === 'fill')) head.pop();
  if (
    dollars.length !== 1 ||
    dollars[0]!.fig!.is === 'C' ||
    price.length !== 1 ||
    !behind.some((w) => w.sort === 'at') ||
    !behind.some((w) => w.sort === 'rest' || (w.fig?.is === 'S' && w.fig.v * 2n === ONE))
  )
    return words;
  if (!words.slice(half + 1, now).every((w) => w.sort === 'fill') || behind.some((w) => w.fig && w !== price[0] && w.fig.is !== 'S'))
    return words;
  const part = head.map((w) => (w === dollars[0] ? { ...w, fig: { ...w.fig!, v: w.fig!.v / 2n, or: [] } } : w));
  if (!part.some((w) => w.sort === 'market')) return words;
  return [...part, AND(), ...part, word('at', 'at'), price[0]!];
}
/** "Put 1000 into Cardano and Litecoin, 800 of it in Cardano": the other one gets what is left. */
function split(words: readonly Word[]): readonly Word[] {
  const names = words.flatMap((w, i) => (w.sort === 'market' ? [i] : [])),
    figs = words.flatMap((w, i) => (w.fig ? [i] : []));
  if (names.length !== 3 || figs.length !== 2) return words;
  if (
    words.some(
      (w) =>
        OTHER.has(w.sort) || ['unknown', 'stop', 'target', 'lever', 'short', 'long', 'risk', 'margin', 'each', 'rest'].includes(w.sort),
    )
  )
    return words;
  const [a, b, c] = names as [number, number, number],
    [t, p] = figs as [number, number],
    [all, some] = [words[t]!.fig!, words[p]!.fig!],
    id = (i: number): string | undefined => words[i]!.coin?.ms.map((m) => m.id).join();
  if (!(t < a && b < p && p < c) || !words.slice(a, b).some(cuts) || !words.slice(b, p).some(cuts)) return words;
  if (!words.slice(p + 1, c).some((w) => /^(?:of it|of that|davon|of which)$/.test(w.said))) return words;
  if (!['D', 'N'].includes(all.is) || !['D', 'N'].includes(some.is) || all.v <= some.v || all.v < 20n * ONE) return words;
  const mine = [a, b].filter((i) => id(i) !== undefined && id(i) === id(c));
  if (mine.length !== 1) return words;
  const fig = (v: bigint): Word => ({ ...words[t]!, fig: { ...all, is: 'D', v, or: [] } });
  return [a, b].flatMap((i, k) => [
    ...(k ? [AND()] : []),
    word('buy', 'buy'),
    fig(i === mine[0] ? some.v : all.v - some.v),
    word('of', 'of'),
    words[i]!,
  ]);
}
/** The words with every name's own part said out. */
export const dealt = (words: readonly Word[]): readonly Word[] => halves(split(rest(same(each(words)))));

/** "… and Tesla short for the same amount": the amount that was said before, where there is only one. */
const MONEY =
  /\$ ?\d[\d.,]*k?|(?:\d[\d.,]*|(?<!\p{L})(?:(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|a|hundred|thousand|and)[ -]){1,6}|(?<!\p{L})\p{L}*(?:hundert|tausend|zig|zehn|ßig)\p{L}* ?) ?(?:dollars?|bucks|usd|\$)(?!\p{L})/giu;
const AGAIN =
  /(?<!\p{L})(?:for |with |für |mit |um )?(?:the same (?:amount|money|size|sum)(?: again)?|(?:genauso|ebenso|gleich|genau so) viel|(?:dem|den|der|die) (?:gleichen|selben|gleiche|selbe) (?:betrag|summe|geld)|as much(?: again)?)(?!\p{L})(?! (?:as|wie|of (?:that|the|this|my)))/iu;
/** "Twice that", "half as much". */
const MORE =
  /(?<!\p{L})(?:for |with |für |mit |um )?(?:twice (?:that|as much|the amount)|double that|doppelt so ?viel|das doppelte|half (?:that amount|as much)|halb so ?viel)(?!\p{L})(?! (?:as|wie|of))/iu;
export function repeated(sentence: string): string {
  const more = MORE.exec(sentence);
  if (more) {
    const had = [...sentence.slice(0, more.index).matchAll(MONEY)].map((y) => y[0].replace(/[$ ]/g, ''));
    // Only a whole number of dollars, written as one.
    if (had.length !== 1 || !/^[1-9]\d{0,6}(?:dollars?|bucks|usd)?$/i.test(had[0]!)) return sentence;
    const n = BigInt(/^\d+/.exec(had[0]!)![0]),
      to = /hal[fb]/i.test(more[0]) ? `${n / 2n}${n % 2n ? '.5' : ''}` : `${n * 2n}`;
    return `${sentence.slice(0, more.index)}$${to}${sentence.slice(more.index + more[0].length)}`;
  }
  const at = AGAIN.exec(sentence);
  if (!at) return sentence;
  const said = [...sentence.slice(0, at.index).matchAll(MONEY)].map((x) => x[0].trim()),
    german = /für|mit|viel|betrag|summe/i.test(at[0]);
  return said.length === 1
    ? `${sentence.slice(0, at.index)}${german ? 'für' : 'for'} ${said[0]!}${sentence.slice(at.index + at[0].length)}`
    : sentence;
}

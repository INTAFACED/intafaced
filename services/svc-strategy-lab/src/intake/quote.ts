/** How the readers write what somebody may have written in another way. */
const PERCENT = '(?:%|percent|per cent|pct)';
const ALSO: Readonly<Record<string, string>> = {
  percent: PERCENT,
  '%': PERCENT,
  and: '(?:and|&)',
  is: '(?:is|was)',
  buy: '(?:buy|buying|bought)',
  sell: '(?:sell|selling|sold)',
  short: '(?:short|shorting)',
};
const MARKS = `"'’\`“”`;
/** "Its hot" also finds "it's hot": the readers drop every quotation mark. */
const loose = (word: string): string =>
  ALSO[word] ?? [...word].map((letter) => letter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(`[${MARKS}]*`);

/** A stretch of the text. Of a word in quotation marks at either end, both of them. */
function stretch(text: string, from: number, to: number): string {
  const is = text.slice(from, to);
  if ((is.match(/["“”]/g)?.length ?? 0) % 2 === 0) return is;
  const [before, after] = [text[from - 1] ?? '', text[to] ?? ''];
  return /["”]/.test(after) ? `${is}${after}` : /["“]/.test(before) ? `${before}${is}` : is;
}

/** How a reader sees some words: small letters, "60000" for "60k". */
export type Reads = (text: string) => string;
/** Typed words the reader may have made fewer of: "forty four" is one number, and "the first time that" is "when". */
const MOST_MORE = 8;
/** The first stretch of the text that this reader sees as those very words. */
function readAs(words: string, text: string, reads: Reads): string | null {
  const typed = [...text.matchAll(/\S+/g)].flatMap((m) => {
    const [open = ''] = /^[("“”'’‘[]*/.exec(m[0]) ?? [];
    const length = m[0].replace(/[.,;:!?)"“”'’\]]+$/, '').length;
    return length > open.length ? [{ from: m.index + open.length, to: m.index + length }] : [];
  });
  const most = words.split(' ').length + MOST_MORE;
  for (const [i, { from }] of typed.entries()) {
    const ends = typed.slice(i, i + most);
    // One look at a few words, so that only a likely beginning is tried end by end.
    const [first = ''] = words.split(' ');
    const last = ends[4] ?? ends.at(-1);
    if (last === undefined || !reads(text.slice(from, last.to)).startsWith(first)) continue;
    const end = ends.find(({ to }) => reads(text.slice(from, to)) === words);
    if (end !== undefined) return stretch(text, from, end.to);
  }
  return null;
}

/**
 * The words of a reader as they stand in the text of the person: with its capitals and signs. Whoever answers a question about them has them
 * replaced there, so they have to be the very same letters. Where the reader had put them in other words, the stretch it sees so is looked for
 * (`readers`), and only what is not found that way either is written out as people do.
 */
export function asTheyWrote(words: string, text: string, ...readers: readonly Reads[]): string {
  if (words === '') return '';
  const parts = words.replace(/\b(\d+(?:\.\d+)?) usd\b/g, '$$$1').split(' ');
  const found = new RegExp(`(?<![\\w$])${parts.map(loose).join(`[${MARKS}\\s]*`)}(?!\\w)`, 'i').exec(text);
  if (found !== null) return stretch(text, found.index, found.index + found[0].length);
  for (const reads of readers) {
    const typed = readAs(words, text, reads);
    if (typed !== null) return typed;
  }
  return words
    .replace(/ (?:percent\b|%)/g, '%')
    .replace(/ ([.,;:!?)])/g, '$1')
    .replace(/\( /g, '(')
    .replace(/\b(\d+(?:\.\d+)?) usd\b/g, '$$$1');
}

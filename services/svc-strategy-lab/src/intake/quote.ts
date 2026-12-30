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

/**
 * The words of a reader as they stand in the text of the person: with its capitals and signs. Whoever answers a question about them has them
 * replaced there, so they have to be the very same letters. Where the reader had put them in other words, those are written out as people do.
 */
export function asTheyWrote(words: string, text: string): string {
  if (words === '') return '';
  const parts = words.replace(/\b(\d+(?:\.\d+)?) usd\b/g, '$$$1').split(' ');
  const found = new RegExp(`(?<![\\w$])${parts.map(loose).join(`[${MARKS}\\s]*`)}(?!\\w)`, 'i').exec(text);
  if (found !== null) {
    const [is] = found;
    // Of a word in quotation marks at either end, both of them.
    const isHalf = (is.match(/["“”]/g)?.length ?? 0) % 2 === 1;
    const [before, after] = [text[found.index - 1] ?? '', text[found.index + is.length] ?? ''];
    if (!isHalf) return is;
    return /["”]/.test(after) ? `${is}${after}` : /["“]/.test(before) ? `${before}${is}` : is;
  }
  return words
    .replace(/ (?:percent\b|%)/g, '%')
    .replace(/ ([.,;:!?)])/g, '$1')
    .replace(/\( /g, '(')
    .replace(/\b(\d+(?:\.\d+)?) usd\b/g, '$$$1');
}

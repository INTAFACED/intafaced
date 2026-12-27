/** Names that a member would take for INTAFACED or for the exchange, and addresses that nobody holds the key of. */

/** Letters of other alphabets, digits and signs that look like a Latin one. What isn't listed stands for itself. */
const LOOKS_LIKE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries({
    a: 'аαɑ4@',
    b: 'вβ8',
    c: 'сϲƈ',
    d: 'ԁɗđ',
    e: 'еεɛ3€',
    f: 'ғƒϝ',
    h: 'һнħ',
    k: 'кκ',
    // Which of these it is, no eye can tell: a small L, a large I, a one or a stroke.
    l: 'iı1|!іιӏłɩ',
    n: 'пηŋ',
    o: 'оοσ0øө',
    p: 'рρ',
    q: 'gԛɋɡ',
    r: 'гɾ',
    s: 'ѕ5$',
    t: 'тτ7ŧ',
    u: 'vυνцʋ',
    x: 'хχ',
    y: 'уүγу',
  }).flatMap(([is, others]) => [...others].map((other) => [other, is])),
);
/** What the eye reads: without case, accents, spaces and signs, and every look-alike as the letter it looks like. */
const seen = (name: string): string =>
  [...name.normalize('NFKD').toLowerCase()]
    .map((sign) => LOOKS_LIKE[sign] ?? sign)
    .join('')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replaceAll('cl', 'd');
const OURS = ['INTAFACED', 'Hyperliquid'].map(seen);

/** Whether `word` stands anywhere in `text`, with at most one letter wrong, missing or too many. */
function standsIn(text: string, word: string): boolean {
  let row = Array.from({ length: word.length + 1 }, (_, i) => i);
  for (const sign of text) {
    let before = 0;
    row = row.map((above, i) => {
      if (i === 0) return 0;
      const here = Math.min(before + 1, above + 1, (row[i - 1] ?? 0) + (word[i - 1] === sign ? 0 : 1));
      before = here;
      return here;
    });
    if ((row[word.length] ?? word.length) <= 1) return true;
  }
  return false;
}
export const pretendsToBeUs = (name: string): boolean => OURS.some((word) => standsIn(seen(name), word));

/**
 * An address comes out of a key like a throw of dice. Nobody finds the key of one that has the same digit fourteen times in a row, or one
 * short pattern from end to end: the address of nobody, the ones where money is burnt, and the exchange's own numbered ones.
 */
export const isNobodys = (address: string): boolean => {
  const digits = address.toLowerCase().replace(/^0x/, '');
  return /(.)\1{13}/.test(digits) || /^(.{1,8})\1+$/.test(digits);
};

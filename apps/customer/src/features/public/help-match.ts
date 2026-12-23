/** Words most questions hold, which say nothing about the answer. */
const ASKING = new Set(
  (
    'a about after all also am an and any are as at be been but by can cannot could did do does for from get had has have help how i if in is it its ' +
    'may me my need no not of on or our please should so than that the their then there this to us want was we were what when where which who why ' +
    'will with without would you your'
  ).split(' '),
);
const STEM = 6;

export interface HelpText {
  title: string | null | undefined;
  topic?: string | null | undefined;
  body?: string | null | undefined;
}

const wordsOf = (text: string | null | undefined): string[] => text?.toLocaleLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** “withdraw” finds “withdrawals”, “deposits” finds “deposit”, and “liquidated” finds “liquidation”. */
const sameWord = (typed: string, held: string): boolean =>
  held.startsWith(typed) || (held.length > 3 && typed.startsWith(held)) || (held.length >= STEM && typed.startsWith(held.slice(0, STEM)));

const wordsAsked = (query: string): string[] => [...new Set(wordsOf(query))].filter((word) => !ASKING.has(word));

const heldIn = (asked: readonly string[], text: string | null | undefined, same = sameWord): string[] => {
  const held = wordsOf(text);
  return asked.filter((word) => held.some((other) => same(word, other)));
};
/** In a long text a short word has to stand whole, or “sol” finds every article that says “sold”. */
const toldIn = (asked: readonly string[], body: string | null | undefined): string[] =>
  heldIn(asked, body, (typed, held) => (typed.length > 3 ? sameWord(typed, held) : typed === held));

/** The typed words that this article holds. */
export function helpWordsHeld(query: string, { title, topic, body }: HelpText): string[] {
  const asked = wordsAsked(query);
  const held = new Set([...heldIn(asked, `${title ?? ''} ${topic ?? ''}`), ...toldIn(asked, body)]);
  return asked.filter((word) => held.has(word));
}

/**
 * The articles that answer what was typed, best first, matched on the device: nothing typed is sent anywhere.
 * A title or topic answers with one of the words. The text of an article has to hold them all, and “how” or “what” alone only finds titles.
 */
export function matchHelp<T>(articles: readonly T[], query: string, textOf: (article: T) => HelpText): T[] {
  if (!query.trim()) return [...articles];
  const telling = wordsAsked(query);
  const asked = telling.length ? telling : wordsOf(query);
  if (!asked.length) return [];
  const held = articles.map((article, place) => {
    const { title, topic, body } = textOf(article);
    return { article, place, named: heldIn(asked, title), shelved: heldIn(asked, topic), told: toldIn(asked, body) };
  });
  // In “withdraw money”, several titles hold “money” and one holds “withdraw”, so “withdraw” says more about which one answers.
  const rarity = new Map(asked.map((word) => [word, 1 / held.filter((row) => row.named.includes(word)).length]));
  const weigh = (words: readonly string[]) => words.reduce((sum, word) => sum + (rarity.get(word) ?? 0), 0);
  return held
    .filter(({ named, shelved, told }) => named.length || shelved.length || (telling.length && told.length === asked.length))
    .map((row) => ({
      ...row,
      named: weigh(row.named),
      shelved: row.shelved.length,
      told: row.told.length,
      // A question says what somebody wants to do before what with: “withdraw my beta money”.
      first: asked.findIndex((word) => row.named.includes(word)),
    }))
    .sort((a, b) => b.named - a.named || a.first - b.first || b.shelved - a.shelved || b.told - a.told || a.place - b.place)
    .map(({ article }) => article);
}

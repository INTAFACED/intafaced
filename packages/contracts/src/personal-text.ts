/** Longer than any word or price in a question. Keys, addresses, transactions and links are unbroken runs of at least this. */
const UNBROKEN = /[!-~]{20,}/;
const ONLY_WORDS = /^[a-z]{1,19}(?:[-/'.,?!][a-z]{0,19})*$/i;
/** Fewer words than this can't be told from a question. A recovery phrase is 12 or more, but it can be typed word by word. */
const PHRASE_FROM = 6;
/** Words nearly every question holds and no recovery phrase can: none of them is in the BIP-39 list, which svc-support's tests check. */
export const QUESTION_WORDS: ReadonlySet<string> = new Set(
  'the and for how why does did not from with without your are was has get been which cannot'.split(' '),
);

/**
 * True for text that names or opens an account: an address, a key, a recovery phrase, a card or phone number, an email.
 * A search box gets these pasted by mistake. They are never a question for the help pages, so no search sends or keeps them.
 */
export function isPersonalText(text: string): boolean {
  const words = text.trim().split(/\s+/);
  if (words.some((word) => (UNBROKEN.test(word) && !ONLY_WORDS.test(word)) || /0x[0-9a-f]{4}/i.test(word) || /\S@\S/.test(word)))
    return true;
  if (/\d(?:[ -]?\d){8}/.test(text)) return true;
  return words.length >= PHRASE_FROM && words.every((word) => /^[a-z]{3,8}$/i.test(word) && !QUESTION_WORDS.has(word.toLowerCase()));
}

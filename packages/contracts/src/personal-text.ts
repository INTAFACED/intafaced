/** Longer than any word or price in a question. Keys, addresses, transactions and links are unbroken runs of at least this. */
const UNBROKEN = /[!-~]{20,}/;
const ONLY_WORDS = /^[a-z]{1,19}(?:[-/'.,?!][a-z]{0,19})*$/i;
/** A recovery phrase has at least this many words, whatever stands around them: numbers, commas, “my phrase is”. */
const PHRASE = 12;
/** It can also be typed word by word. Fewer words than this can't be told from a question. */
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
  const spoken = text.toLowerCase().match(/[a-z]+/g) ?? [];
  let run = 0;
  let longest = 0;
  for (const word of spoken) {
    run = word.length >= 3 && word.length <= 8 && !QUESTION_WORDS.has(word) ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest >= PHRASE || (longest >= PHRASE_FROM && longest === spoken.length);
}

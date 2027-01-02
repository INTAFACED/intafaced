// The amounts on a page, read from its words alone: no browser and no machine, so that it can be tried on a text.
import { cents } from './adds.mjs';

/** The first amount right behind these words. Null: none stands there. */
export const amount = (words, after) => {
  const m = new RegExp(`${after}\\s*(?:<\\s*)?([−-]?)\\$([\\d,]+(?:\\.\\d+)?)`).exec(words);
  return m ? (m[1] ? -1n : 1n) * cents(m[2].replaceAll(',', '')) : null;
};

/** What lies in Spending, as its place says it. A line of a move "From Spending" has an amount too, and stands there also when the place has gone. */
export const spendingSays = (body) => amount(body, '(?<!(?:From|To) )Spending(?: Money you pay with(?: Can leave now)?)?');

/** Under the name of the trading account: where it lies, and who may take money out of it. */
const HELD = '(?:In your account at [^.$]+\\. )?Only you can take it out';
const DAY = ',?\\s*[−+]\\$[\\d,.]+ in 24h';
/** The balance beside it: never what the day made, and never what may leave, which stands between them while a trade is open. */
export const tradingSays = (body) => amount(body, `Trading ${HELD}(?:${DAY})?(?!${DAY})(?:\\s*Can move now \\$[\\d,.]+)?`);
/** What the head of Money says is held: for each bill, for the card, and what can't leave for another reason. The places under it say it once more. */
export const keptBack = (body) => {
  const from = Math.max(0, body.indexOf('Everything you have')),
    to = body.slice(from).search(new RegExp(`Trading ${HELD}`));
  const head = body.slice(from, from + (to < 0 ? 900 : to));
  return [
    ...head.matchAll(
      /(?:Set aside for [^$]+|Held for card purchases|Dollars in trading(?=\s*\$[\d,.]+\s*<?[\d.]+%, held)|Kept back)\s*(\$[\d,.]+)/g,
    ),
  ].reduce((n, [, x]) => n + amount(x, ''), 0n);
};

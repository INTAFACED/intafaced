/**
 * What people type that has no answer yet. It says what to build next. The words leave this file only without amounts, addresses and names, and only to the
 * page itself: where nobody listens for it (everywhere but the invited beta) nothing is kept and nothing is sent.
 */
import { isOurs } from './close-by.ts';

export const UNANSWERED = 'intafaced:unanswered';
/** Somebody is still typing before that. */
const SETTLED = 2_500,
  LONGEST = 120;
/** After one of these stands somebody, or somewhere: "send 50 to alex", "split dinner with mara", "tell jo". */
const TO = /^(?:to|for|from|with|by|tell|ask|remind|invite|copy|follow|call|called|named|name|an|für|von|mit|heißt)$/;
/** Whoever moves money names people in any order, so of such a line only words that can be no name stay. */
const MONEY =
  /\b(?:send|sends|sent|pay|pays|paying|paid|gave|gives|lent|borrow|borrowed|refund|loan|split|splits|schedule|dinner|lunch|transfer|wire|request|invoice|owe|owes|lend|gift|tip|überweise\w*|schick\w*|zahl\w*|sende)\b/;
const PLAIN = new Set(
  'send sent pay paid transfer wire request invoice owe owes lend gift tip money cash dollars usd usdc eur btc eth sol rent bill bills salary card bank account wallet to for from with my the a an me i you every week month day friday monday now today tomorrow on by in and or all half back please can how do automatically split splits recurring schedule sends pays paying gave gives lent borrow borrowed refund loan dinner lunch about it is are'.split(
    ' ',
  ),
);
/** The words without who, where to and how much. Null: nothing of it is left to learn from. */
export function withoutPrivate(typed: string, names: readonly string[] = []): string | null {
  let text = typed.normalize('NFC').slice(0, 400);
  for (const name of names)
    for (const part of [name, ...name.split(/\s+/)])
      if (part.length > 1)
        text = text.replace(
          new RegExp(`(?<![\\p{L}\\p{N}])${part.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'),
          '(name)',
        );
  text = text
    .replace(/https?:\S+|\S+@\S*|@\S+|\S+\.\S*[a-z]{2,}\S*/giu, '(address)')
    .replace(/\b0x[0-9a-f]+\b/gi, '(address)')
    // A key, a phrase or an account number: long, or with letters and digits in it.
    .replace(/[\p{L}\p{N}]{18,}/gu, '(address)')
    .replace(/[$€£¥]?\d[\d.,:/-]*/g, '#')
    .toLowerCase();
  const money = MONEY.test(text);
  let after = false;
  const words = text
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const bare = w.replace(/[^\p{L}\p{N}#()]/gu, ''),
        hides = (money || after) && bare !== '' && !/^[#(]/.test(bare) && !PLAIN.has(bare) && !isOurs(bare);
      // "Tell the sister of alex": what stands between says nothing yet of who it is.
      after = TO.test(bare) || (after && (hides || /^(?:the|my|a|an|of|and|me)$/.test(bare)));
      return hides ? '(name)' : w;
    });
  // Twelve words in a row without a number or a sign can be the words that open a wallet.
  if (words.length > 11) return null;
  const said = words.join(' ').slice(0, LONGEST).trim();
  return /\p{L}{2}/u.test(said.replace(/\((?:name|address)\)/g, '')) ? said : null;
}

let waits: { timer: ReturnType<typeof setTimeout>; said: string } | null = null;
const seen = new Set<string>();
/** The next letter, or an answer after all. */
export function answered(): void {
  if (waits) clearTimeout(waits.timer);
  waits = null;
}
/** Somebody left with it. */
export function leftUnanswered(): void {
  const one = waits;
  answered();
  if (!one || seen.has(one.said) || seen.size > 200 || typeof window === 'undefined') return;
  seen.add(one.said);
  window.dispatchEvent(new CustomEvent(UNANSWERED, { detail: one.said }));
}
/** When this line first stood without an answer. The box reads the same line anew with every price, and would otherwise wait for ever. */
let since = { said: '', at: 0 };
export function unanswered(typed: string, names: readonly string[]): void {
  answered();
  const said = withoutPrivate(typed, names),
    now = Date.now();
  if (!said) return;
  if (since.said !== said) since = { said, at: now };
  waits = { said, timer: setTimeout(leftUnanswered, Math.max(0, since.at + SETTLED - now)) };
}

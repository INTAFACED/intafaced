import { expect, it } from 'vitest';
import { BIP39_ENGLISH } from './bip39-english.js';
import { isPersonalText, QUESTION_WORDS } from './personal-text.js';

// Catches: an address, a key, a recovery phrase, a card number or an email leaving the browser as a help search.
it.each([
  ['an address', `0x${'1a'.repeat(20)}`],
  ['an address inside a sentence', `what about 0x${'1a'.repeat(20)} now`],
  ['the start of an address, still being typed', '0x1a2b'],
  ['a private key', 'ab'.repeat(32)],
  ['another chain’s address', '7'.repeat(3) + 'TESTonlyNotARealAddressAtAllxxxxxxxx'],
  ['a payment ID', '00000000-0000-4000-8000-000000000001'],
  ['a recovery phrase', 'abandon ability able about above absent absorb abstract absurd abuse access accident'],
  [
    'a recovery phrase with words before it',
    'my phrase is abandon ability able about above absent absorb abstract absurd abuse access accident',
  ],
  ['a numbered recovery phrase', '1. abandon 2. ability 3. able 4. about 5. above 6. absent 7. absorb 8. abstract'],
  ['half a recovery phrase', 'abandon ability able about above absent'],
  ['a card number', '4242 4242 4242 4242'],
  ['an email', 'someone@example.com'],
])('%s is personal', (_, text) => expect(isPersonalText(text)).toBe(true));

// Catches: a guard so wide that ordinary questions stop finding their help page.
it.each([
  '',
  'withdraw',
  'how do I withdraw my money',
  'what is auto-deleveraging',
  'why was my position closed by force last night',
  'how long does it take until my money has arrived on the other side',
  'kb-deposit-withdraw-honest',
  '如何从我的账户中提取资金并且需要多长时间才能到账呢请告诉我',
  'btc 44000',
  'long btc risk 200 stop 44200',
  'wie kann ich mein Geld auszahlen',
  'Auszahlungslimit',
])('“%s” is a question', (text) => expect(isPersonalText(text)).toBe(false));

// Catches: a recovery phrase taken for a question because one of its words is thought to be a question's.
it('takes no word of a recovery phrase for a question', () => {
  expect(BIP39_ENGLISH.filter((word) => QUESTION_WORDS.has(word))).toEqual([]);
  for (let at = 0; at + 12 <= BIP39_ENGLISH.length; at += 12) expect(isPersonalText(BIP39_ENGLISH.slice(at, at + 12).join(' '))).toBe(true);
});

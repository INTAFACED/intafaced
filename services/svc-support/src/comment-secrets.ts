import { BIP39_ENGLISH } from '@intafaced/contracts/bip39-english';

export const SUPPORT_COMMENT_SECRET_REFUSED = 'support.comment_secret_refused' as const;
export type CommentSecret = 'card_number' | 'recovery_phrase';

const WORDS = new Set(BIP39_ENGLISH);
const PHRASE_MIN = 12;
const DIGIT_RUN = /(?<![0-9A-Za-z])\d+(?:[ -]\d+)*(?![0-9A-Za-z])/g;

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const isCard = (digits: string) => digits.length >= 13 && digits.length <= 19 && /^[2-6]/.test(digits) && luhn(digits);

function hasCardNumber(text: string): boolean {
  for (const match of text.matchAll(DIGIT_RUN)) {
    const groups = match[0].split(/[ -]/);
    for (let start = 0; start < groups.length; start += 1) {
      let digits = '';
      for (let end = start; end < groups.length && digits.length < 19; end += 1) {
        digits += groups[end];
        if (isCard(digits)) return true;
      }
    }
  }
  return false;
}

function hasRecoveryPhrase(text: string): boolean {
  let run = 0;
  for (const token of text.toLowerCase().split(/[^a-z]+/)) {
    if (token === '') continue;
    run = WORDS.has(token) ? run + 1 : 0;
    if (run >= PHRASE_MIN) return true;
  }
  return false;
}

export function findCommentSecret(text: string): CommentSecret | null {
  if (hasCardNumber(text)) return 'card_number';
  if (hasRecoveryPhrase(text)) return 'recovery_phrase';
  return null;
}

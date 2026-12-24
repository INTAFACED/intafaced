/** What the door says to a refusal. */
import type { Answer } from '../../plug/person';
import { mayHaveHappened, refused, wordsOf, type Failed } from '../you/parts';

/** The same for a name nobody has, a wrong password and a passkey of somebody else: the door never says whether an address has an account. */
const NO_MATCH = 'That didn’t match. Try again, or take a code by mail.';
const WORDS: Readonly<Record<string, string>> = {
  'auth.invalid_credentials': NO_MATCH,
  'auth.not_found': NO_MATCH,
  'auth.webauthn_not_enrolled': NO_MATCH,
  'auth.webauthn_invalid': NO_MATCH,
  'auth.code_invalid': 'That code didn’t match. Take the newest one.',
  'auth.code_expired': 'That code has run out. Ask for a new one.',
  'auth.mfa_invalid': 'That code didn’t match, or it was used already. Wait for the next one.',
  'auth.codes_unwired': 'Codes are switched off here. Use your password.',
  'vendor.email': 'Mail is switched off here, so no code can come. Use your password.',
  'vendor.sms': 'Texts are switched off here. Use your e-mail address.',
  'identity.resend_too_soon': 'A code went out a moment ago. Wait a little for the next one.',
  'identity.challenge_unconfigured': 'Passwords can’t be checked here right now. Take a code by mail.',
  'auth.challenge_invalid': 'The check before your password didn’t go through. Try again.',
  'auth.challenge_expired': 'The check before your password took too long. Try again.',
  'auth.challenge_used': 'The check before your password was used already. Try again.',
  'auth.device_authorisation_invalid': 'That request doesn’t count any more. Sign in again.',
  'auth.device_authorisation_used': 'That request was used already. Sign in again.',
  'auth.device_authorisation_pending': 'Nobody has said yes yet. Do it on your other device, or type the code.',
  'identity.wallet_challenge_invalid': 'That took too long. Press Wallet again.',
  'identity.wallet_signature_invalid': 'Your wallet’s answer didn’t fit. Nobody was signed in.',
  'identity.wallet_kind_unsupported': 'That kind of wallet can’t sign in here. Use your e-mail address.',
  passkeySecure: 'This browser can’t use a passkey here.',
  passkeySignInStopped: 'Your passkey wasn’t used. Press Passkey again, or take a code.',
  passkeySignInFailed: 'Your passkey didn’t answer. Try again, or take a code.',
  passkeyAssertion: 'Your passkey’s answer couldn’t be read. Take a code by mail.',
};
export const WALLET_NOT_LINKED = 'No account signs in with that wallet. Use your e-mail address, then link it in Your account.';
export const TOOK_TOO_LONG = 'That took too long, so nobody was signed in. Start again.';
export const FROZEN = 'This account is frozen by us. Support can say why, and only they can open it.';
export const CLOSED = 'This account is closed, and a closed account can’t be opened again.';

const minutes = (seconds: number): string => {
  const n = Math.max(1, Math.ceil(seconds / 60));
  return n === 1 ? 'a minute' : `${n} minutes`;
};
type Field = Extract<Answer, { result: 'refused' }>['field'];
export function no(one: Failed, field?: Field): Answer {
  if (mayHaveHappened(one)) return refused('no_answer', 'No answer came. Try again.');
  const wait = one.retryAfterSeconds;
  const words =
    one.code === 'auth.too_many_attempts'
      ? `Too many tries. Try again in ${minutes(wait ?? 60)}.`
      : (WORDS[one.code ?? ''] ?? WORDS[one.messageCopy?.key ?? ''] ?? wordsOf(one));
  return {
    result: 'refused',
    code: one.code ?? `next.${one.reason}`,
    words,
    ...(field ? { field } : {}),
    ...(wait ? { until: Date.now() + wait * 1000 } : {}),
  };
}

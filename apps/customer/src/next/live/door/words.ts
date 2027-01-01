/** What the door says to a refusal. */
import { clockTime, dayIn, monthLong, weekdayLong } from '../../base/shared.ts';
import type { Answer } from '../../plug/person';
import { mayHaveHappened, SIGN_IN_COPY, refused, wordsOf, type Failed } from '../you/parts';

/** The same for a name nobody has, a wrong password and a passkey of somebody else: the door never says whether an address has an account. */
const NO_MATCH = 'That didn’t match. Try again or request an email code.';
export const US_REQUIRED = 'Select Yes or No for US person status.';
const WORDS: Readonly<Record<string, string>> = {
  'auth.invalid_credentials': NO_MATCH,
  'auth.not_found': NO_MATCH,
  'auth.webauthn_not_enrolled': NO_MATCH,
  'auth.webauthn_invalid': NO_MATCH,
  'auth.code_invalid': 'That code didn’t match. Enter the latest code.',
  'auth.code_expired': 'Code expired. Request a new code.',
  'auth.mfa_invalid': 'That code didn’t match, or it was used already. Take another one.',
  'auth.codes_unwired': 'Codes are switched off here. Use your password.',
  'vendor.email': 'Mail is switched off here, so no code can come. Use your password.',
  'vendor.sms': 'Texts are switched off here. Use your e-mail address.',
  'identity.resend_too_soon': 'Code sent. Wait before requesting another.',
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
  'identity.registration_closed': 'Sign-up is closed. No account was created.',
  'identity.registration_open_unset': 'Sign-up isn’t open yet. No account was created.',
  'identity.signup_unwired': 'Sign-up is unavailable. No account was created.',
  'identity.age_rule_unset': 'Age checks are unavailable. No account was created. Try again later.',
  'identity.screening_unset': 'Country checks are unavailable. You couldn’t sign in. Try again later.',
  'identity.date_of_birth_invalid': 'Enter your date of birth as DD MM YYYY.',
  'identity.underage': 'You don’t meet the minimum age to open an account.',
  'identity.country_invalid': 'Choose your country and your nationality from the list.',
  'identity.subdivision_required': 'Choose your province. No account was created.',
  'identity.us_person_blocked': 'You selected Yes. We can’t open accounts for US persons.',
  'identity.us_person_unanswered': US_REQUIRED,
  'identity.signup_expired': 'Sign-up expired. No account was created. Enter your email again.',
  'identity.signup_code_used': 'Code already used. Your account may already exist. Try signing in.',
  'auth.email_taken': 'This address has an account already. Sign in.',
  'auth.password_policy': SIGN_IN_COPY.policy,
  'auth.password_breached': SIGN_IN_COPY.breached,
  'auth.reset_unwired': 'New passwords by mail are switched off here. Nothing was sent.',
  'auth.reset_proof_invalid': 'That code doesn’t count any more, or it isn’t whole. Take the one from the newest mail.',
  'auth.reset_limit': 'You asked for as many mails as we send to one address. Nothing was sent. Try again later.',
  'auth.password_unchanged': 'That is the password you have already. Take another.',
  'identity.mfa_reset_unconfigured': 'This is switched off here: we haven’t set how long the wait is. Write to us instead.',
  'identity.mfa_reset_no_proved_address': 'Your account has no proved address, so no code can be sent. Write to us instead.',
  'identity.mfa_reset_not_enrolled': 'This account has no authenticator. Go back and sign in with your password.',
  'identity.security_locked': 'Every change to signing in is locked on this account. Write to us instead.',
  'identity.appeal_open': 'You asked us already, and somebody still looks at it. We mail you what they decide.',
  'identity.appeal_window_unset': 'We haven’t set how long somebody can ask this, so it can’t be sent. Write to us instead.',
  'identity.appeal_window_closed': 'The time to ask us about this freeze is over.',
  'identity.appeal_no_restriction': 'We didn’t freeze this account. Sign in as always.',
  'identity.appeal_setter_unknown': 'We have no record of who froze it, so this can’t be sent. Write to us instead.',
  'identity.appeal_sign_in': 'This account isn’t frozen. Sign in as always.',
  'identity.appeal_not_allowed': 'This account is closed, and a closed one can’t be opened this way. Write to us instead.',
  'identity.appeal_request_conflict': 'You sent this already in other words. Load the page again to send another.',
  'support.guest_rate_limited': 'Too many letters from this address. Nothing was sent. Try again later.',
  passkeySecure: 'This browser can’t use a passkey here.',
  passkeySignInStopped: 'Passkey sign-in incomplete. Try again or request an email code.',
  passkeySignInFailed: 'Passkey sign-in failed. Try again or request an email code.',
  passkeyAssertion: 'Couldn’t read your passkey. Request an email code.',
};
export const WALLET_NOT_LINKED = 'No account signs in with that wallet. Use your e-mail address, then link it in Your account.';
export const TOOK_TOO_LONG = 'That took too long, so nobody was signed in. Start again.';
export const FROZEN = 'This account is frozen by us. Support can say why, and only they can open it.';
export const CLOSED = 'This account is closed, and a closed account can’t be opened again.';

export const RULE = SIGN_IN_COPY.minimum;
/** "3 days", "an hour", "90 minutes". */
export function long(seconds: number): string {
  for (const [size, one, many] of [
    [86_400, 'a day', 'days'],
    [3_600, 'an hour', 'hours'],
    [60, 'a minute', 'minutes'],
  ] as const)
    if (seconds >= size && seconds % size === 0) return seconds === size ? one : `${seconds / size} ${many}`;
  return `${seconds} seconds`;
}
export const when = (at: number): string =>
  `${weekdayLong(at, 'device')} ${Number(dayIn(at, 'device').slice(8))} ${monthLong(at, 'device')} at ${clockTime(at, 'device')}`;
const minutes = (seconds: number): string => {
  const n = Math.max(1, Math.ceil(seconds / 60));
  return n === 1 ? 'a minute' : `${n} minutes`;
};
type Field = Extract<Answer, { result: 'refused' }>['field'];
/** Which of a new person's answers a refusal is about. */
const ABOUT: Readonly<Record<string, NonNullable<Field>>> = {
  'identity.date_of_birth_invalid': 'born',
  'identity.underage': 'born',
  'identity.country_invalid': 'country',
  'identity.region_blocked': 'country',
  'identity.subdivision_required': 'province',
  'identity.us_person_blocked': 'us person',
  'identity.us_person_unanswered': 'us person',
  'auth.password_policy': 'password',
  'auth.password_breached': 'password',
};
/** Where our service gives its own reason why it can't take somebody from a country, that reason is said. */
const NO_REASON = 'We cannot open accounts for this country right now.';
export function noAccount(one: Failed): Answer {
  const said = no(one, ABOUT[one.code ?? '']);
  if (said.result === 'refused' && said.code === 'identity.screening_unset')
    return { ...said, words: 'Country checks are unavailable. No account was created. Try again later.' };
  if (one.code !== 'identity.region_blocked' || said.result !== 'refused') return said;
  const reason = one.message.trim();
  return {
    ...said,
    words: `We can’t open an account where you live. ${reason && reason !== NO_REASON ? `${reason} ` : ''}No account was created.`,
  };
}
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

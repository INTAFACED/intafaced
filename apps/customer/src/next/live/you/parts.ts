/** What every order about the account needs: something shown once, plain words for a refusal, and the proof that it is really them. */
import { IDENTITY_STEP_UP_BEGIN, IDENTITY_STEP_UP_COMPLETE } from '@intafaced/contracts/identity-step-up-procedures';
import { refusalCopy } from '../../../data/refusals';
import { confirmWithStepUp, type StepUpBegin } from '../../../features/account/plain';
import { wentNowhere, type ApiClient, type ApiResult } from '../../../shared/api';
import { lockWords } from '../../base/sign-in-lock';
import type { Answer, Proof, Secret } from '../../plug/person';
import { noAnswer, said } from '../orders/words';

export type Failed = Extract<ApiResult<unknown>, { ok: false }>;

/** Kept in this closure and nowhere else, so that no log, storage or JSON ever has it. */
export function secret(name: string, lines: readonly string[]): Secret {
  let kept: readonly string[] | null = lines;
  return {
    name,
    show: () => kept,
    async copy() {
      if (!kept) return false;
      try {
        await navigator.clipboard.writeText(kept.join('\n'));
        return true;
      } catch {
        return false;
      }
    },
    forget() {
      kept = null;
    },
  };
}

export const done = (words: string, once?: readonly Secret[]): Answer => ({ result: 'done', words, ...(once ? { once } : {}) });
export const refused = (code: string, words: string, more: Partial<Extract<Answer, { result: 'refused' }>> = {}): Answer => ({
  result: 'refused',
  code: `next.${code}`,
  words,
  ...more,
});
export const UNANSWERED: Answer = {
  result: 'unanswered',
  words: 'No answer came, so it may have happened. The list here is read again and shows how it stands.',
};

export const SIGN_IN_COPY = {
  minimum: 'Use at least 12 characters.',
  policy: 'Use at least 12 characters, up to 72 bytes. Avoid your email, handle or a single repeated character.',
  breached: 'This password appears in a list of stolen passwords. Choose another.',
} as const;
const WRONG_CODE = 'That code didn’t match. Take the newest one and try again.';
/** Said where the service has only a code for it, or words for another page. */
const WORDS: Readonly<Record<string, string>> = {
  'auth.mfa_invalid': WRONG_CODE,
  'auth.mfa_not_enrolled': 'No authenticator is on this account.',
  'auth.mfa_required': 'Sign in yourself to do this. A program or somebody who acts for you can’t.',
  'auth.webauthn_not_enrolled': 'No passkey is on this account.',
  'auth.webauthn_invalid': 'That passkey didn’t fit this account. Try another one.',
  'stepUp.no_passkey': 'No passkey is on this account.',
  'portal.passkey_stopped': 'Your passkey wasn’t used, so nothing changed.',
  'portal.passkey_unavailable': 'This browser can’t use a passkey here.',
  'portal.passkey_failed': 'The browser couldn’t read your passkey. Nothing changed.',
  'portal.passkey_unreadable': 'The browser couldn’t read your passkey. Nothing changed.',
  'auth.invalid_credentials': 'That isn’t your password.',
  'auth.too_many_attempts': 'Too many tries. Wait a little, then try again.',
  'auth.password_policy': SIGN_IN_COPY.policy,
  'auth.password_breached': SIGN_IN_COPY.breached,
  'auth.password_unchanged': 'That is the password you have already.',
  'auth.account_frozen': 'This account is closed or frozen by us. Support can say why.',
  'identity.account_frozen_self': 'Your account is frozen. Open it again first.',
  'identity.security_locked': 'Sign-in changes are locked, so nothing changed.',
  'identity.security_lock_by_support': lockWords('support', null),
  'identity.security_lock_nothing_to_prove': lockWords('no proof', null),
  'identity.security_lock_unlock_wait_unset': 'We haven’t set how long the wait is, so the lock can’t be ended here.',
  'identity.second_factor_required': 'This needs a passkey or an authenticator, and your account has none.',
  'identity.step_up_required': 'First show that it’s you.',
  'identity.step_up_expired': 'That took too long. Start again.',
  'identity.step_up_used': 'That proof was used already. Start again.',
  'identity.self_freeze_lift_wait_unset': 'We haven’t set how long the wait is, so it can’t be opened here. Support can.',
  'identity.self_freeze_lift_not_asked': 'Ask to open it first. Then a wait begins.',
  'identity.self_freeze_lift_new_password': 'Change your password before you unfreeze the account.',
  'identity.close_disabled': 'An account can’t be closed here yet. Support can help.',
  'identity.close_cooling_off_unset': 'An account can’t be closed here yet. Support can help.',
  'identity.close_account_not_active': 'It can’t be closed while it is frozen. Open it again first.',
  'identity.close_founder_forbidden': 'This account can’t be closed.',
  'identity.close_restricted': 'We limited trading on this account. Until that has ended it can’t be closed. Support can say why.',
  'identity.close_delegated': 'Sign in yourself to do this. A program or a sub-account can’t.',
  'identity.close_blocked': 'Something is still open since you last looked. Go back and look again.',
  'identity.close_check_unavailable': 'What is still open can’t be read right now, so nothing was asked for. Try again in a minute.',
  'identity.close_nothing_open': 'Nobody asked to close it any more, so it stays open.',
  'identity.delegated_refused': 'Sign in yourself to do this. A program or somebody who acts for you can’t.',
  'identity.handle_characters': 'A name takes only letters, digits and _.',
  'identity.handle_taken': 'Somebody has that name already. Take another.',
  'identity.handle_unchanged': 'That is your name already.',
  'identity.handle_changed_elsewhere': 'Your name was changed somewhere else a moment ago. Look again.',
  'identity.device_not_found': 'That device isn’t on the list any more.',
  'identity.confirm_from_another_device': 'Say it from a device you used before, not from the new one.',
  'auth.code_expired': 'That took too long. Nothing changed.',
  'auth.email_confirm_code_invalid': 'That code didn’t match. Take the one from the newest mail.',
  'auth.email_confirm_code_locked': 'Too many wrong codes. Open the link in the newest mail, or ask for a new one later.',
  'auth.email_confirm_expired': 'That code is too old. Send a new one.',
  'auth.email_confirm_used': 'That code was used already. Send a new one.',
  'auth.email_confirm_resend_too_soon': 'A mail went out a moment ago. Wait a little, then ask again.',
  'auth.email_confirm_rate_limited': 'You asked for several mails already. Wait a while, then ask again.',
  'auth.email_confirm_unwired': 'We can’t send that mail yet, so your address stays unconfirmed.',
  'vendor.email': 'We can’t send mail right now. Nothing changed.',
  'auth.reset_proof_invalid': 'That code didn’t match, or it is too old. Take the one from the newest mail.',
};
const RAW = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i;
export function wordsOf({ code, message }: Failed): string {
  const known = WORDS[code ?? ''] ?? WORDS[message.trim()];
  if (known) return known;
  const raw = RAW.test(message.trim()) ? message.trim() : code && !message.trim() ? code : null;
  return raw ? refusalCopy(raw).body : said(message, refusalCopy(code ?? '').body);
}

/** Whether a failed answer may hide something that happened: then nobody says that nothing did. */
export const mayHaveHappened = (one: Failed): boolean =>
  !wentNowhere(one) && (noAnswer(one) || one.reason === 'invalid_response' || one.reason === 'aborted');
export const failed = (one: Failed, field?: Extract<Answer, { result: 'refused' }>['field']): Answer =>
  mayHaveHappened(one)
    ? UNANSWERED
    : {
        result: 'refused',
        code: one.code ?? `next.${one.reason}`,
        words: wordsOf(one),
        ...(field ? { field } : {}),
        ...(one.retryAfterSeconds ? { until: Date.now() + one.retryAfterSeconds * 1000 } : {}),
      };

/** The same for a step that comes before the change: whatever became of it, the change itself wasn't sent. */
export const notYet = (one: Failed): Answer =>
  wentNowhere(one) || mayHaveHappened(one) ? refused('no_answer', 'No answer came. Nothing changed, so try again.') : failed(one, 'code');

/** The approval for one change, by a passkey, the authenticator or one of the recovery codes. */
export async function approval(
  api: ApiClient,
  request: StepUpBegin,
  proof: { with: Proof; code?: string },
): Promise<ApiResult<{ stepUpApprovalId: string }>> {
  if (proof.with === 'passkey') return confirmWithStepUp(api, request, { passkey: true });
  const code = (proof.code ?? '').trim();
  if (proof.with === 'authenticator') return confirmWithStepUp(api, request, { totpCode: code.replace(/\s/g, '') });
  const begun = await api.call(IDENTITY_STEP_UP_BEGIN, request);
  if (!begun.ok) return begun;
  return api.call(
    IDENTITY_STEP_UP_COMPLETE,
    { challengeId: begun.data.challengeId, recoveryCode: code },
    { keepSessionFor: ['auth.mfa_invalid'] },
  );
}
/** What is wrong with a code before anybody is asked. */
export function badCode(proof: { with: Proof; code?: string }): string | null {
  const code = (proof.code ?? '').replace(/\s/g, '');
  if (proof.with === 'authenticator' || proof.with === 'new authenticator')
    return /^\d{6}$/.test(code) ? null : 'It is the 6 digits your authenticator shows.';
  if (proof.with === 'recovery code') return code.length >= 6 && code.length <= 64 ? null : 'Type one of the codes you kept.';
  if (proof.with === 'password') return proof.code ? null : 'Type your password.';
  if (proof.with === 'new password') return proof.code ? null : 'Type the new password.';
  if (proof.with === 'mailed code') return code ? null : 'Type the code from the mail.';
  return null;
}

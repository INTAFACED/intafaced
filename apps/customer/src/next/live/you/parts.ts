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
  words: 'No response, so it may have gone through. This list reloads and shows the current state.',
};

export const SIGN_IN_COPY = {
  minimum: 'Use at least 12 characters.',
  policy: 'Use at least 12 characters, up to 72 bytes. Avoid your email, handle or a single repeated character.',
  breached: 'This password has appeared in a data breach. Choose another.',
} as const;
const WRONG_CODE = 'That code didn’t match. Use the newest one.';
/** Said where the service has only a code for it, or words for another page. */
const WORDS: Readonly<Record<string, string>> = {
  'auth.mfa_invalid': WRONG_CODE,
  'auth.mfa_not_enrolled': 'This account has no authenticator.',
  'auth.mfa_required': 'Sign in yourself to do this. Programs and delegates can’t.',
  'auth.webauthn_not_enrolled': 'This account has no passkey.',
  'auth.webauthn_invalid': 'That passkey doesn’t belong to this account. Try another one.',
  'stepUp.no_passkey': 'This account has no passkey.',
  'portal.passkey_stopped': 'Passkey not used. Nothing changed.',
  'portal.passkey_unavailable': 'This browser can’t use a passkey here.',
  'portal.passkey_failed': 'The browser couldn’t read your passkey. Nothing changed.',
  'portal.passkey_unreadable': 'The browser couldn’t read your passkey. Nothing changed.',
  'auth.invalid_credentials': 'Wrong password.',
  'auth.too_many_attempts': 'Too many tries. Wait a little, then try again.',
  'auth.password_policy': SIGN_IN_COPY.policy,
  'auth.password_breached': SIGN_IN_COPY.breached,
  'auth.password_unchanged': 'That is already your password.',
  'auth.account_frozen': 'We closed or froze this account. Ask Support for the reason.',
  'identity.account_frozen_self': 'Your account is frozen. Unfreeze it first.',
  'identity.security_locked': 'Sign-in changes are locked, so nothing changed.',
  'identity.security_lock_by_support': lockWords('support', null),
  'identity.security_lock_nothing_to_prove': lockWords('no proof', null),
  'identity.security_lock_unlock_wait_unset': 'The waiting period isn’t set, so the lock can’t be ended here.',
  'identity.second_factor_required': 'This needs a passkey or an authenticator, and your account has none.',
  'identity.step_up_required': 'Verify your identity first.',
  'identity.step_up_expired': 'That took too long. Start again.',
  'identity.step_up_used': 'That verification was already used. Start again.',
  'identity.self_freeze_lift_wait_unset': 'The waiting period isn’t set, so it can’t be unfrozen here. Support can do it.',
  'identity.self_freeze_lift_not_asked': 'Request to unfreeze first. Then a waiting period starts.',
  'identity.self_freeze_lift_new_password': 'Change your password before you unfreeze the account.',
  'auth.passkey_missing': 'This account has no passkey.',
  'identity.key_name_taken': 'You already have a key with this name. Choose another name.',
  'identity.key_cap_reached': 'Your account holds as many keys as it can. End one first.',
  'identity.key_cap_unset': 'A key can’t be made here yet.',
  'identity.rate_limits_unset': 'A key can’t be made here yet.',
  'identity.close_disabled': 'An account can’t be closed here yet. Support can help.',
  'identity.close_cooling_off_unset': 'An account can’t be closed here yet. Support can help.',
  'identity.close_account_not_active': 'It can’t be closed while it is frozen. Open it again first.',
  'identity.close_founder_forbidden': 'This account can’t be closed.',
  'identity.close_restricted':
    'Trading on this account is restricted by us. It can’t be closed until that ends. Ask Support for the reason.',
  'identity.close_under_review': 'We are still checking your identity. It can be closed once that is done. Support can tell you more.',
  'identity.close_delegated': 'Sign in yourself to do this. A program or a sub-account can’t.',
  'identity.close_blocked': 'Something is still open since you last checked. Go back and check again.',
  'identity.close_check_unavailable': 'We can’t read what is still open. Nothing was requested. Try again in a minute.',
  'identity.close_nothing_open': 'There is no longer a request to close it, so it stays open.',
  'identity.delegated_refused': 'Sign in yourself to do this. Programs and delegates can’t.',
  'identity.handle_characters': 'Use only letters, digits and _.',
  'identity.handle_taken': 'That name is taken. Choose another.',
  'identity.handle_unchanged': 'That is already your name.',
  'identity.handle_changed_elsewhere': 'Your name was just changed elsewhere. Check it again.',
  'identity.device_not_found': 'That device is no longer on the list.',
  'identity.confirm_from_another_device': 'Approve it from a device you used before, not from the new one.',
  'auth.code_expired': 'Timed out. Nothing changed.',
  'auth.code_invalid': 'That code didn’t match. Use the one from the newest email.',
  'auth.email_confirm_code_invalid': 'That code didn’t match. Use the one from the newest email.',
  'auth.email_confirm_code_locked': 'Too many wrong codes. Open the link in the newest email, or request a new one later.',
  'auth.email_confirm_expired': 'Code expired. Send a new one.',
  'auth.email_confirm_used': 'Code already used. Send a new one.',
  'auth.email_confirm_resend_too_soon': 'An email was just sent. Wait a moment before requesting another.',
  'auth.email_confirm_rate_limited': 'Too many emails requested. Try again later.',
  'auth.email_confirm_unwired': 'We can’t send that email yet, so your address stays unconfirmed.',
  'vendor.email': 'We can’t send email right now. Nothing changed.',
  'auth.reset_proof_invalid': 'That code didn’t match or has expired. Use the one from the newest email.',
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
  wentNowhere(one) || mayHaveHappened(one) ? refused('no_answer', 'No response. Nothing changed. Try again.') : failed(one, 'code');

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
    return /^\d{6}$/.test(code) ? null : 'Enter the 6 digits from your authenticator.';
  if (proof.with === 'recovery code') return code.length >= 6 && code.length <= 64 ? null : 'Enter one of your recovery codes.';
  if (proof.with === 'password') return proof.code ? null : 'Enter your password.';
  if (proof.with === 'new password') return proof.code ? null : 'Enter the new password.';
  if (proof.with === 'mailed code') return code ? null : 'Enter the code from the email.';
  return null;
}

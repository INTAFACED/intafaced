/**
 * Getting back in: a new password, a forgotten handle, a lost authenticator, a frozen account, and a person who reads what somebody writes. The same calls
 * and the same waits as the pages it follows. What our service says about an address that has no account is never passed on: it reads like any other.
 */
import {
  IDENTITY_AUTH_COMPLETE_PASSWORD_RESET,
  IDENTITY_AUTH_PASSWORD_RESET_LIMITS,
  IDENTITY_AUTH_REQUEST_HANDLE_RECOVERY,
  IDENTITY_AUTH_REQUEST_PASSWORD_RESET,
} from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_ACCOUNT_APPEAL_SUBMIT_SIGNED_OUT } from '@intafaced/contracts/identity-account-appeal-procedures';
import type { MfaResetView } from '@intafaced/contracts/identity';
import { IDENTITY_MFA_RESET_CONFIRM, IDENTITY_MFA_RESET_START } from '@intafaced/contracts/identity-mfa-reset-procedures';
import { IDENTITY_SUPPORT_RECOVERY_REDEEM } from '@intafaced/contracts/identity-support-recovery-procedures';
import { SUPPORT_GUEST_CREATE } from '@intafaced/contracts/support-guest-create-procedures';
import { validEmail } from '../../../features/public/plain';
import { requestOwnerPasskey, type PasskeyAssertion } from '../../../features/session/plain';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { isAppWithoutPasskeys } from '../../../shared/passkeys-here';
import type { Answer, Door } from '../../plug/person';
import { done, mayHaveHappened, refused, type Failed } from '../you/parts';
import type { FromMail } from './from-mail';
import { long, no, RULE, when } from './words';

export interface BackInDeps {
  api(): ApiClient;
  signal(): AbortSignal;
  /** True until somebody has gone on to another step. */
  watch(): () => boolean;
  stand(at: Door): void;
  toName(said?: string, good?: boolean): void;
  signIn(name: string, password: string): Promise<Answer>;
}

const AGAIN_MS = 30_000;
const NOT_AN_ADDRESS = refused('no_address', 'Enter the full email address of your account.', { field: 'email' });
const GONE = refused('nothing_waits', 'That step has expired. Start again.');
/** These would tell whether an address has an account. */
const TELLS = new Set(['auth.not_found', 'auth.account_frozen', 'auth.email_taken', 'auth.invalid_credentials']);
const quiet = (answer: ApiResult<unknown>): answer is Failed => !answer.ok && !TELLS.has(answer.code ?? '');

export function createBackIn(deps: BackInDeps) {
  let asked: { email: string } | null = null;
  let reset: Extract<MfaResetView, { state: 'code_sent' }> | null = null;
  let link: FromMail | null = null;
  /** One key for the same words, so that a second press after a lost answer isn't a second letter. */
  const keys = new Map<string, string>();
  const keyFor = (kind: string, ...words: string[]): string => {
    const whole = JSON.stringify([kind, ...words]);
    const key = keys.get(whole) ?? `${kind}:${crypto.randomUUID()}`;
    keys.set(whole, key);
    return key;
  };
  const limits = async () => {
    const answer = await deps.api().call(IDENTITY_AUTH_PASSWORD_RESET_LIMITS, undefined, { signal: deps.signal() });
    return answer.ok ? answer.data : null;
  };
  /** A password, or a passkey for whoever has none at hand. */
  async function proof(name: string, password: string | undefined): Promise<{ password: string } | { passkey: PasskeyAssertion } | Failed> {
    if (password !== undefined) return { password };
    const passkey = await requestOwnerPasskey(deps.api(), name);
    return passkey.ok ? { passkey: passkey.data } : passkey;
  }

  async function forgot(typed: string): Promise<Answer> {
    const email = typed.trim(),
      here = deps.watch();
    if (!validEmail(email)) return NOT_AN_ADDRESS;
    const [answer, how] = await Promise.all([
      deps.api().call(IDENTITY_AUTH_REQUEST_PASSWORD_RESET, { email }, { signal: deps.signal() }),
      limits(),
    ]);
    if (!here()) return GONE;
    if (quiet(answer)) return no(answer, 'email');
    asked = { email };
    const now = Date.now();
    deps.stand({ at: 'new password', sentTo: email, againAt: now + AGAIN_MS, until: how ? now + how.codeSeconds * 1000 : null });
    return done('If that address has an account, we’ll email a reset link.');
  }
  async function save(proved: { email?: string; code: string }, password: string): Promise<Answer> {
    if (password.length < 12) return refused('short_password', RULE, { field: 'password' });
    const here = deps.watch();
    const answer = await deps.api().call(IDENTITY_AUTH_COMPLETE_PASSWORD_RESET, { ...proved, newPassword: password });
    if (!here()) return GONE;
    if (answer.ok) {
      asked = null;
      link = null;
      if (!proved.email) {
        deps.toName('Your new password is set, and every other device is signed out. Sign in with it.', true);
        return done('Your new password is set.');
      }
      // With the new password they sign in like everybody else: the second step and a new device still count.
      const said = await deps.signIn(proved.email, password);
      if (said.result !== 'done' && here()) deps.toName('Your new password is set. Sign in with it.', true);
      return said;
    }
    if (mayHaveHappened(answer)) {
      deps.toName('No response, so your new password may already be set. Try signing in with it.');
      return GONE;
    }
    return no(answer, answer.code === 'auth.reset_proof_invalid' ? 'code' : 'password');
  }
  async function newPassword(typed: string, password: string): Promise<Answer> {
    const code = typed.trim();
    if (!asked) return GONE;
    if (!code) return refused('no_code', 'Open the link in the email, or paste its code here.', { field: 'code' });
    return save({ email: asked.email, code }, password);
  }
  async function handle(typed: string): Promise<Answer> {
    const email = typed.trim();
    if (!validEmail(email)) return NOT_AN_ADDRESS;
    const answer = await deps.api().call(IDENTITY_AUTH_REQUEST_HANDLE_RECOVERY, { email }, { signal: deps.signal() });
    return quiet(answer) ? no(answer, 'email') : done(`If ${email} has an account, we’ll email your handle.`);
  }

  async function lostSecond(typed: string, password: string | undefined): Promise<Answer> {
    const identifier = typed.trim(),
      here = deps.watch();
    if (!identifier) return refused('no_name', 'Enter your email address or handle first.', { field: 'name' });
    if (password === '')
      return refused('no_password', isAppWithoutPasskeys() ? 'Enter your password.' : 'Enter your password, or use a passkey.', {
        field: 'password',
      });
    const mine = await proof(identifier, password);
    if (!here()) return GONE;
    if ('ok' in mine) return no(mine);
    const [answer, how] = await Promise.all([deps.api().call(IDENTITY_MFA_RESET_START, { identifier, ...mine }), limits()]);
    if (!here()) return GONE;
    if (!answer.ok) return no(answer, 'password' in mine ? 'password' : undefined);
    return standsAt(answer.data, how?.secondStepWaitSeconds ?? null);
  }
  function standsAt(view: MfaResetView, waits: number | null): Answer {
    if (view.state === 'code_sent') {
      reset = view;
      deps.stand({
        at: 'second step reset',
        sentTo: view.email,
        until: Date.parse(view.codeExpiresAt),
        waits: waits === null ? null : long(waits),
      });
      return done('A code is on its way.');
    }
    reset = null;
    const { email, also, sms } = view.told;
    deps.stand({
      at: 'second step waits',
      until: Date.parse(view.completesAt),
      told: [email, ...also],
      words: `${sms ? 'SMS is off. No text was sent. ' : ''}Before removal, cancel in Your account on any signed-in device. Signing in with your authenticator code also cancels removal.`,
    });
    return done(`Authenticator removal scheduled for ${when(Date.parse(view.completesAt))}.`);
  }
  async function resetCode(typed: string): Promise<Answer> {
    const was = reset,
      here = deps.watch(),
      code = typed.replace(/\s/g, '');
    if (!was) return GONE;
    if (!code) return refused('no_code', 'Enter the 6 digits from the email.', { field: 'code' });
    const answer = await deps.api().call(IDENTITY_MFA_RESET_CONFIRM, { resetId: was.resetId, code });
    if (!here()) return GONE;
    return answer.ok ? standsAt(answer.data, null) : no(answer, 'code');
  }

  async function appeal(typed: string, password: string | undefined, words: string): Promise<Answer> {
    const identifier = typed.trim(),
      text = words.trim();
    if (!identifier) return refused('no_name', 'Enter your email address or handle first.', { field: 'name' });
    if (!text) return refused('no_words', 'Explain why it should be unfrozen.', { field: 'reason' });
    if (password === '')
      return refused(
        'no_password',
        isAppWithoutPasskeys() ? 'Enter your password.' : 'Enter your password, or use a passkey. It doesn’t sign you in.',
        { field: 'password' },
      );
    const mine = await proof(identifier, password);
    if ('ok' in mine) return no(mine);
    const answer = await deps.api().call(IDENTITY_ACCOUNT_APPEAL_SUBMIT_SIGNED_OUT, {
      identifier,
      text,
      ...mine,
      clientRequestId: keyFor('appeal', identifier.toLowerCase(), text),
    });
    if (!answer.ok) return no(answer, answer.code === 'auth.invalid_credentials' ? 'password' : undefined);
    return done('A different reviewer will check the freeze. We’ll email the decision. Your account stays frozen during review.');
  }
  async function write(typed: string, words: string): Promise<Answer> {
    const email = typed.trim(),
      body = words.trim();
    if (!validEmail(email)) return refused('no_address', 'Enter your email address.', { field: 'email' });
    if (!body) return refused('no_words', 'Write what happened.', { field: 'reason' });
    const answer = await deps.api().call(SUPPORT_GUEST_CREATE, {
      email,
      category: 'account',
      subject: 'I cannot sign in',
      body,
      clientRequestId: keyFor('guest', email.toLowerCase(), body),
    });
    if (!answer.ok) return no(answer);
    return done(
      `Open the link we sent to ${email} to read your message and any replies. The link expires ${when(Date.parse(answer.data.linkExpiresAt))}.`,
    );
  }

  const DEAD = 'This link has expired, was already used or was replaced by a newer link.';
  function standAtLink(one: FromMail, dead: string | null = one.token ? null : DEAD): void {
    link = one;
    deps.stand({
      at: 'link',
      for: one.for,
      words:
        one.for === 'new password'
          ? 'Saving your password signs you out on all other devices.'
          : 'This one-time support link signs you out on all devices. After a wait, it removes your second step: authenticator, passkeys, recovery codes and linked sign-ins. It doesn’t open your app wallet.',
      dead,
    });
  }
  async function useLink(password: string | undefined): Promise<Answer> {
    const one = link,
      here = deps.watch();
    if (!one?.token) return GONE;
    if (one.for === 'new password') {
      const said = await save({ code: one.token }, password ?? '');
      if (said.result === 'refused' && said.code === 'auth.reset_proof_invalid' && here()) standAtLink(one, DEAD);
      return said;
    }
    const answer = await deps.api().call(IDENTITY_SUPPORT_RECOVERY_REDEEM, { token: one.token });
    if (!here()) return GONE;
    if (!answer.ok) {
      if (answer.code === 'identity.support_recovery_link_invalid') standAtLink(one, DEAD);
      return no(answer);
    }
    link = null;
    const at = when(Date.parse(answer.data.secondStepEndsAt));
    deps.toName(
      `Signed out on all devices. From ${at}, sign in with your password alone, then set up a new second step in Your account. Signing in with your old second step before then cancels this.`,
      true,
    );
    return done(`Second step removal scheduled for ${at}.`);
  }

  return {
    /** How long the wait is. Undefined: it couldn't be read. */
    async removal(): Promise<string | null | undefined> {
      const how = await limits();
      return how ? (how.secondStepWaitSeconds === null ? null : long(how.secondStepWaitSeconds)) : undefined;
    },
    forgot,
    again: () => (asked ? forgot(asked.email) : Promise.resolve(GONE)),
    newPassword,
    handle,
    lostSecond,
    resetCode,
    appeal,
    write,
    standAtLink,
    useLink,
    /** Everything that was typed or handed over is gone. */
    forget() {
      asked = null;
      reset = null;
      link = null;
    },
  };
}

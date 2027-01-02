/**
 * What a person can do to their own account. Every change goes through the door today's pages use, with the same proof before it. An order that needs one
 * answers `asks`; the proof then belongs to that order alone, is used once and is kept nowhere.
 */
import type { StopsToo } from './every-stop';
import {
  IDENTITY_ACCOUNT_COMPROMISED_MARK_REVIEWED,
  IDENTITY_ACCOUNT_COMPROMISED_REPORT_STOLEN_FUNDS,
  IDENTITY_ACCOUNT_COMPROMISED_START,
} from '@intafaced/contracts/identity-account-procedures';
import {
  IDENTITY_ACCOUNT_CLOSURE_CANCEL,
  IDENTITY_ACCOUNT_CLOSURE_REQUEST,
} from '@intafaced/contracts/identity-account-closure-procedures';
import {
  IDENTITY_AUTH_CHANGE_PASSWORD,
  IDENTITY_AUTH_LOGIN_CODE_REQUEST,
  IDENTITY_AUTH_SELF_FREEZE,
  IDENTITY_AUTH_STEP_UP_OPTIONS,
} from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_AFFILIATES_MAKE_SHARE } from '@intafaced/contracts/identity-affiliates-procedures';
import { COMPROMISE_NOTE_MAX } from '@intafaced/contracts/identity-compromise';
import { IDENTITY_FACTOR_STATUS } from '@intafaced/contracts/identity-factor-status-procedures';
import { IDENTITY_HANDLE_CHANGE, IDENTITY_HANDLE_SET_DISCOVERABLE } from '@intafaced/contracts/identity-handle-procedures';
import { IDENTITY_MFA_RESET_CANCEL } from '@intafaced/contracts/identity-mfa-reset-procedures';
import { IDENTITY_DEVELOPER_KEYS_CREATE } from '@intafaced/contracts/identity-developer-keys-records';
import { IDENTITY_RENAME_PASSKEY } from '@intafaced/contracts/identity-rename-passkey-procedures';
import {
  IDENTITY_AUTH_COMPLETE_PASSWORD_RESET,
  IDENTITY_AUTH_CONFIRM_EMAIL_CODE,
  IDENTITY_AUTH_REQUEST_EMAIL_CONFIRMATION,
  IDENTITY_AUTH_REQUEST_PASSWORD_RESET,
} from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_REVOKE_OTHER_SESSIONS } from '@intafaced/contracts/identity-revoke-other-sessions-procedures';
import { IDENTITY_REVOKE_SESSION_FAMILY } from '@intafaced/contracts/identity-revoke-session-family-procedures';
import {
  IDENTITY_SELF_FREEZE_MANAGE_ASK,
  IDENTITY_SELF_FREEZE_MANAGE_LIFT,
} from '@intafaced/contracts/identity-self-freeze-manage-procedures';
import { IDENTITY_SECURITY_LOCK_REQUEST_UNLOCK } from '@intafaced/contracts/identity-security-lock-procedures';
import { IDENTITY_SET_IDLE_SIGNOUT } from '@intafaced/contracts/identity-set-idle-signout-procedures';
import { IDENTITY_SIGNIN_METHODS } from '@intafaced/contracts/identity-signin-methods-procedures';
import { IDENTITY_SET_PASSKEY_SECOND_STEP } from '@intafaced/contracts/identity-set-passkey-second-step-procedures';
import {
  IDENTITY_TOTP_MANAGE_DISABLE,
  IDENTITY_TOTP_MANAGE_NEW_CODES,
  IDENTITY_TOTP_MANAGE_REPLACE_CONFIRM,
  IDENTITY_TOTP_MANAGE_REPLACE_START,
} from '@intafaced/contracts/identity-totp-manage-procedures';
import {
  IDENTITY_TRUSTED_DEVICES_APPROVE,
  IDENTITY_TRUSTED_DEVICES_CONFIRM_SIGN_IN,
  IDENTITY_TRUSTED_DEVICES_REMOVE,
} from '@intafaced/contracts/identity-trusted-devices-procedures';
import { IDENTITY_WEBAUTHN_REMOVE } from '@intafaced/contracts/identity-webauthn-procedures';
import { totpReplacedSchema } from '@intafaced/contracts/identity-account-room';
import { readDeveloperKeys, revokeDeveloperKey } from '../../../features/account/developer-keys-api';
import { secondStepStepUp } from '../../../features/account/passkey-names';
import {
  approveStepUp,
  cleanName,
  liftRequestId,
  removeStepUp,
  renameStepUp,
  stepUpBeginInput,
  type StepUpBegin,
} from '../../../features/account/plain';
import { requestOwnerPasskey, signAssertion } from '../../../features/session/plain';
import { callAs, type ApiClient, type ApiResult } from '../../../shared/api';
import { passwordIssue } from '../../../shared/password';
import { dayIn, monthLong, weekdayLong } from '../../base/shared';
import { lockEnds, lockWay, lockWords } from '../../base/sign-in-lock';
import { PUSH_NEEDS_CODE } from '../../plug/person';
import type { Answer, Ask, Before, Person, PersonOrder, Proof, Settings, Standing } from '../../plug/person';
import { has, type Answer as Reading } from '../store';
import { endedAt, hiddenMail, lockOf, secondStep, type Facts } from './facts';
import { canUnfreeze, ONLY_SUPPORT } from './standing';
import { CAN } from './can';
import { mailLang } from '../mail-lang';
import { addPasskey, alone, needsProof, settle, startAuthenticator, type Approved, type OrProof } from './lock';
import { approval, badCode, done, failed, mayHaveHappened, notYet, SIGN_IN_COPY, refused, secret, UNANSWERED, wordsOf } from './parts';
import type { Reads } from './reads';
import { leave } from './leave';
import {
  disableOtherDevices,
  disablePushDevice,
  enablePushDevice,
  linkTelegram,
  tellAbout,
  unlinkTelegram,
  verifyPushCode,
} from './telling-sends';

type Of<K extends PersonOrder['do']> = Extract<PersonOrder, { do: K }>;
type Given = { with: Proof; code?: string; also?: string };
interface Open {
  readonly ask: Ask;
  go(proof: Given): Promise<Answer>;
  /** Given up: what was prepared for it is thrown away. */
  over?(): void;
  /** Sends the code once more, where one was sent. */
  send?(): Promise<Answer | null>;
}
/** How long a key made here works, and the one thing it may do. A forgotten one ends by itself. */
const KEY_DAYS = 90;
const KEY_READS = ['trade:read'] as const;
/** Its answer got lost, and a key is shown only in that answer. */
const KEY_UNSEEN = 'No response. If a key with this name is on your list, end it and make another: it can’t be shown any more.';
/** A proof that wasn't given for this long is asked for again. */
const ASK_MS = 5 * 60_000;
/** A mail can take its time, and the service itself says when its code is too old. */
const MAIL_MS = 30 * 60_000;
/** The service took the proof, and the code or the time after it didn't fit. */
const SPENT: ReadonlySet<string> = new Set(['auth.mfa_invalid', 'identity.step_up_used', 'identity.step_up_expired']);
/** A recovery code gets somebody past a lost phone. For any other change the service refuses it, so it isn't offered. */
const RECOVERS: ReadonlySet<string> = new Set(['identity.step_up.totp_replace', 'identity.step_up.totp_disable']);
/** The service knows the person, and refuses the password they chose. */
const NOT_GOOD: ReadonlySet<string> = new Set(['auth.password_policy', 'auth.password_breached', 'auth.password_unchanged']);
const PASSWORD = {
  tooShort: SIGN_IN_COPY.minimum,
  tooLong: 'Password too long. Use up to 72 bytes. Some characters count as several bytes.',
  repeated: 'Use more than one distinct character.',
  mismatch: 'Passwords don’t match.',
} as const;

export interface OrdersDeps {
  readonly api: () => ApiClient;
  readonly userId: () => string | null;
  readonly reads: Reads;
  readonly standing: () => Standing | null;
  /** The name or the mail address is another now: what the rest of the page knows of this person is read again. */
  readonly changed: () => void;
  readonly settings: (change: Partial<Settings>) => Answer;
  /** This tab is where the account is being frozen, so it isn't told so as every other device is. */
  readonly freezesHere: (is: boolean) => void;
  /** What the same press stops on the network, where a freeze of ours doesn't reach. */
  readonly stopsToo?: Pick<StopsToo, 'says' | 'run'>;
}

export function createOrders({ api, userId, reads, standing, changed, settings, freezesHere, stopsToo }: OrdersDeps): Pick<
  Person,
  'before' | 'do' | 'prove' | 'again' | 'over'
> & {
  /** How many days an account stays open once its closing was asked for, as our service just said. */
  waits(days: number | null): void;
} {
  const now = <K extends keyof Reads>(what: K): Facts[K] | null => {
    const one = reads[what].now.read() as Reading<Facts[K]>;
    return has(one) ? one.value : null;
  };
  const again = (...what: (keyof Reads)[]): void => {
    for (const one of what) reads[one].again();
    reads.log.again();
  };
  const owner = (): string => userId() ?? '';
  const id = (): string => crypto.randomUUID();

  // ---------------------------------------------------------------- the proof

  const open = new Map<string, Open>();
  function asks(words: string, good: readonly Proof[], go: Open['go'], more: Partial<Ask> = {}, over?: () => void): Answer {
    const ask: Ask = { id: id(), words, good, until: Date.now() + ASK_MS, ...more };
    open.set(ask.id, { ask, go, ...(over ? { over } : {}) });
    return { result: 'asks', ask };
  }
  /** What this person has to prove it with. Unread counts as nothing: then nobody is sent to a proof they don't have. */
  function factors(): readonly Proof[] {
    const f = now('factors');
    if (!f) return [];
    return [
      ...(f.passkeys.count > 0 ? (['passkey'] as const) : []),
      ...(f.authenticator.on ? (['authenticator'] as const) : []),
      // Replacing or removing an authenticator takes two of them, so the last one is never spent on a proof.
      ...(f.recoveryCodesLeft > 1 ? (['recovery code'] as const) : []),
    ];
  }
  /** One change that needs the person's second factor: the approval is for this change, with these values, and for no other. */
  function confirmed(
    words: string,
    request: StepUpBegin,
    run: (stepUpApprovalId: string) => Promise<Answer>,
    more: Partial<Ask> = {},
    over?: () => void,
  ): Answer {
    const good = factors().filter((one) => one !== 'recovery code' || RECOVERS.has(request.scope));
    if (!good.length) return refused('no_factor', 'This needs a passkey or an authenticator, and your account has none.');
    return asks(
      words,
      good,
      async (proof) => {
        const given = await approval(api(), request, proof);
        return given.ok ? run(given.data.stepUpApprovalId) : notYet(given);
      },
      more,
      over,
    );
  }
  /**
   * A change that is proved and then needs a code. The service takes a proof once, also with a code that doesn't fit. So after such a code the proof
   * is asked for again, and then the same code: nobody has to start over for one wrong digit.
   */
  function thenCode(
    words: string,
    request: (clientRequestId: string) => StepUpBegin,
    code: (held: Approved | null, orAgain: (answer: Answer) => Answer) => Answer,
    over?: () => void,
  ): (held: Approved | null) => Answer {
    const step = (held: Approved | null): Answer =>
      code(held, (answer) => {
        if (!held || answer.result !== 'refused' || !SPENT.has(answer.code)) return answer;
        const clientRequestId = id();
        return confirmed(
          words,
          request(clientRequestId),
          async (stepUpApprovalId) => step({ clientRequestId, stepUpApprovalId }),
          {
            because:
              answer.code === 'auth.mfa_invalid'
                ? 'Wrong code. Confirm it’s you again, then enter the newest code.'
                : 'Timed out. Confirm it’s you again, then enter the newest code.',
          },
          over,
        );
      });
    return step;
  }
  const fresh = async <T>(asking: Promise<ApiResult<T>>): Promise<T | null> => {
    const got = await asking.catch(() => null);
    return got?.ok ? got.data : null;
  };
  /** Where our mail goes, in full. */
  const address = async (): Promise<string | null> =>
    (now('methods') ?? (await fresh(api().call(IDENTITY_SIGNIN_METHODS, {}))))?.emailCode.address ?? null;
  /**
   * What stops everything is proved with the password or a passkey: whoever has no second step must be able to stop it too. Whoever has neither of them
   * proves it with a code we mail them.
   */
  async function owned(
    words: string,
    run: (
      proof:
        | { password: string }
        | { passkey: Extract<Awaited<ReturnType<typeof requestOwnerPasskey>>, { ok: true }>['data'] }
        | { flowId: string; code: string },
    ) => Promise<Answer>,
  ): Promise<Answer> {
    // Read here when the page hasn't yet: a password is never asked of somebody who has none. If it can't be read, the password is the likelier way.
    const ways = now('factors') ?? (await fresh(api().call(IDENTITY_FACTOR_STATUS, undefined)));
    const good: Proof[] = [
      ...((ways?.passkeys.count ?? 0) > 0 ? (['passkey'] as const) : []),
      ...(ways?.password === false ? [] : (['password'] as const)),
    ];
    if (!good.length) {
      const identifier = await address();
      if (!identifier) return refused('no_mail', 'This needs your email address, which can’t be read right now. Try again in a minute.');
      let flowId = '';
      const send = async (): Promise<Answer | null> => {
        const sent = await api().call(IDENTITY_AUTH_LOGIN_CODE_REQUEST, { identifier, ...mailLang() });
        if (!sent.ok) return notYet(sent);
        flowId = sent.data.flowId;
        return null;
      };
      const no = await send();
      if (no) return no;
      const asked = asks(words, ['mailed code'], (proof) => run({ flowId, code: (proof.code ?? '').trim() }), {
        sentTo: hiddenMail(identifier),
        until: Date.now() + MAIL_MS,
      });
      if (asked.result === 'asks') open.get(asked.ask.id)!.send = send;
      return asked;
    }
    return asks(words, good, async (proof) => {
      if (proof.with === 'password') return run({ password: proof.code ?? '' });
      const signed = await requestOwnerPasskey(api());
      return signed.ok ? run({ passkey: signed.data }) : notYet(signed);
    });
  }
  const told = <T>(answer: ApiResult<T>, words: string | ((data: T) => string), field?: Parameters<typeof failed>[1]): Answer =>
    answer.ok ? done(typeof words === 'string' ? words : words(answer.data)) : failed(answer, field);

  /** Before the freeze, which signs this device out. It never keeps the freeze from going. */
  const stopsThere = async (): Promise<string | null> => (stopsToo ? stopsToo.run().catch(() => null) : null);
  /** Whoever holds a phone that was lost shouldn't go on reading on its lock screen what happens in the account. */
  const silenceOthers = async (): Promise<boolean> => {
    const quiet = await disableOtherDevices(api()).catch(() => null);
    reads.told.again();
    return quiet?.result === 'done';
  };
  const STILL_TOLD = 'Your other devices may still get our notifications. Turn them off in Notifications.';

  // ---------------------------------------------------------------- the ways in

  const named = (credentialId: string): string =>
    now('passkeys')?.passkeys.find((one) => one.credentialId === credentialId)?.label ?? 'this passkey';
  /** Some changes need a proof only when there is something to prove it with. The service says which: the same change goes out again with it. */
  async function maybeProved(
    words: string,
    request: (clientRequestId: string) => StepUpBegin,
    run: (proof: Approved | null) => Promise<OrProof>,
  ): Promise<Answer> {
    const first = await run(null);
    if (first !== 'proof') return first;
    const clientRequestId = id();
    return confirmed(words, request(clientRequestId), async (stepUpApprovalId) => {
      const second = await run({ clientRequestId, stepUpApprovalId });
      return second === 'proof' ? refused('proof_not_taken', 'Verification wasn’t accepted. Start again.') : second;
    });
  }
  function clean(): void {
    const keys = now('passkeys'),
      totp = now('totp');
    if (keys && totp) settle(owner(), new Set(keys.passkeys.map((one) => one.credentialId)), totp.enabled, Date.now());
  }
  /** What was read before a passkey was added. Until it is read anew, "you have none" would be untrue. */
  let outdated: Facts['factors'] | null = null;
  const newPasskey = (label: string): Promise<Answer> => {
    clean();
    return maybeProved(
      'Add a passkey',
      (clientRequestId) => ({
        scope: 'identity.step_up.passkey_add',
        purpose: 'account.passkey.add',
        target: clientRequestId,
        fields: { label, clientRequestId },
      }),
      async (proof) => {
        const answer = (await alone(owner(), () => addPasskey(api(), owner(), label, proof))) as OrProof;
        if (answer !== 'proof') {
          if (answer.result === 'done') outdated = now('factors');
          again('passkeys', 'factors', 'methods', 'broken');
        }
        return answer;
      },
    );
  };
  function newAuthenticator(): Promise<Answer> {
    clean();
    const words = 'Add an authenticator',
      request = (clientRequestId: string): StepUpBegin => ({
        scope: 'identity.step_up.totp_add',
        purpose: 'account.totp.add',
        target: clientRequestId,
        fields: { clientRequestId },
      });
    return maybeProved(words, request, async (proof) => {
      const setup = await alone(owner(), async () => startAuthenticator(api(), owner(), proof));
      if (setup === 'proof' || 'result' in (setup as object)) return setup as OrProof;
      const { uri, key, codes, confirm, over } = setup as Exclude<Awaited<ReturnType<typeof startAuthenticator>>, Answer | 'proof'>;
      const shown = secret('Your authenticator’s key', [uri, key]),
        end = (): void => {
          shown.forget();
          over();
        };
      return thenCode(
        words,
        request,
        (held, orAgain) =>
          asks(
            words,
            ['new authenticator'],
            async (given) => {
              const answer = await confirm((given.code ?? '').replace(/\s/g, ''), held);
              if (answer.result === 'refused') return orAgain(answer);
              end();
              again('totp', 'factors', 'broken');
              // The codes are shown even when no answer came: if it did go through, they are the only way back.
              return answer.result === 'done'
                ? done('Your authenticator is on.', [secret('Recovery codes', codes)])
                : done('No response, so we can’t tell yet whether it is on. Keep these codes either way.', [
                    secret('Recovery codes', codes),
                  ]);
            },
            { setup: shown },
            end,
          ),
        end,
      )(proof);
    });
  }
  /**
   * A key for a program of theirs. It gets the one permission that reads trades, orders and balances: with it nothing can be traded, moved or changed.
   * A press that is repeated makes no second one, and a key whose answer got lost can never be shown, so then they are told to end it.
   */
  function newKey(name: string | null | undefined): Answer {
    if (!name) return refused('name', 'Use 1 to 64 characters.', { field: 'name' });
    const held = now('factors');
    if (!held) return refused('unread', 'Your passkeys can’t be read right now. Nothing changed. Try again in a minute.');
    if (!held.passkeys.count) return refused('no_factor', 'This needs a passkey, and your account has none.');
    const requestId = id(),
      expiresAt = new Date(Date.now() + KEY_DAYS * 86_400_000).toISOString();
    return asks(`Make a key for ${name}`, ['passkey'], async () => {
      const options = await api().call(IDENTITY_AUTH_STEP_UP_OPTIONS, undefined);
      if (!options.ok) return notYet(options);
      const signed = await signAssertion(options.data);
      if (!signed.ok) return notYet(signed);
      const answer = await api().call(
        IDENTITY_DEVELOPER_KEYS_CREATE,
        { requestId, name, scopes: [...KEY_READS], expiresAt, factorProof: { webauthn: signed.data } },
        { keepSessionFor: ['auth.webauthn_invalid'] },
      );
      again('keys');
      if (answer.ok && answer.data.key)
        return done(`“${name}” can read your trades, orders and balances for ${KEY_DAYS} days.`, [secret('API key', [answer.data.key])]);
      if (answer.ok || mayHaveHappened(answer)) return { result: 'unanswered', words: KEY_UNSEEN };
      return failed(answer, answer.code === 'identity.key_name_taken' ? 'name' : undefined);
    });
  }
  function otherAuthenticator(): Answer {
    const words = 'Change your authenticator',
      clientRequestId = id(),
      request = (one: string): StepUpBegin => stepUpBeginInput('identity.step_up.totp_replace', one);
    return confirmed(words, request(clientRequestId), async (stepUpApprovalId) => {
      const begun = await api().call(IDENTITY_TOTP_MANAGE_REPLACE_START, { clientRequestId, stepUpApprovalId });
      if (!begun.ok) return notYet(begun);
      const shown = secret('Your authenticator’s key', [begun.data.uri, begun.data.secret]),
        end = (): void => shown.forget();
      return thenCode(
        words,
        request,
        (held, orAgain) =>
          asks(
            words,
            ['new authenticator'],
            async (proof) => {
              const answer = await callAs(
                api(),
                IDENTITY_TOTP_MANAGE_REPLACE_CONFIRM,
                {
                  secret: begun.data.secret,
                  newCode: (proof.code ?? '').replace(/\s/g, ''),
                  currentCode: (proof.also ?? '').trim(),
                  ...held!,
                },
                totpReplacedSchema,
                { keepSessionFor: ['auth.mfa_invalid'] },
              );
              again('totp', 'factors', 'sessions', 'broken');
              if (!answer.ok) return orAgain(failed(answer, 'code'));
              end();
              return done('The new authenticator is on, and the old one no longer works. Your other devices were signed out.', [
                secret('Recovery codes', answer.data.recoveryCodes),
              ]);
            },
            { setup: shown, also: 'authenticator' },
            end,
          ),
        end,
      )({ clientRequestId, stepUpApprovalId });
    });
  }
  function newCodes(): Answer {
    if (!now('factors')?.authenticator.on)
      return refused('no_authenticator', 'Recovery codes need an authenticator, and your account has none.');
    const clientRequestId = id();
    return confirmed(
      'Create new recovery codes',
      stepUpBeginInput('identity.step_up.recovery_codes_regenerate', clientRequestId),
      async (stepUpApprovalId) => {
        const answer = await api().call(IDENTITY_TOTP_MANAGE_NEW_CODES, { clientRequestId, stepUpApprovalId });
        again('totp', 'factors');
        if (answer.ok)
          return done('These are your new recovery codes. The old ones no longer work.', [
            secret('Recovery codes', answer.data.recoveryCodes),
          ]);
        // They are shown once. Whoever didn't see them may hold a sheet of codes that are dead.
        return mayHaveHappened(answer)
          ? {
              result: 'unanswered',
              words: 'No response, so your current codes may no longer work. Create new ones until you see them.',
            }
          : failed(answer);
      },
    );
  }
  function dropAuthenticator(): Answer {
    const words = 'Take away your authenticator',
      clientRequestId = id(),
      request = (one: string): StepUpBegin => stepUpBeginInput('identity.step_up.totp_disable', one);
    return confirmed(words, request(clientRequestId), async (stepUpApprovalId) =>
      thenCode(words, request, (held, orAgain) =>
        asks(
          words,
          ['authenticator', ...((now('factors')?.recoveryCodesLeft ?? 0) > 0 ? (['recovery code'] as const) : [])],
          async (proof) => {
            const answer = await api().call(
              IDENTITY_TOTP_MANAGE_DISABLE,
              { code: (proof.code ?? '').trim(), ...held! },
              { keepSessionFor: ['auth.mfa_invalid'] },
            );
            again('totp', 'factors');
            return orAgain(told(answer, 'Authenticator removed.', 'code'));
          },
          { next: 'Code accepted. Now enter the next 6-digit code. Each works only once.' },
        ),
      )({ clientRequestId, stepUpApprovalId }),
    );
  }
  function removeWay({ id: way }: Of<'remove way in'>): Answer {
    if (way === 'authenticator') return dropAuthenticator();
    const clientRequestId = id();
    if (!now('passkeys')?.passkeys.some((one) => one.credentialId === way))
      return refused('no_such_way', 'This sign-in method can’t be removed here.');
    const words = `Take away ${named(way)}`;
    return confirmed(
      words,
      {
        scope: 'identity.step_up.passkey_remove',
        purpose: 'account.passkey.remove',
        target: way,
        fields: { credentialId: way, clientRequestId },
      },
      async (stepUpApprovalId) => {
        const answer = await api().call(IDENTITY_WEBAUTHN_REMOVE, { credentialId: way, clientRequestId, stepUpApprovalId });
        again('passkeys', 'factors', 'methods');
        return told(answer, ({ removed }) => (removed ? 'That passkey no longer opens your account.' : 'It was already removed.'));
      },
    );
  }

  // ---------------------------------------------------------------- closing and opening again

  async function unfreeze(): Promise<Answer> {
    const frozen = now('freeze');
    if (!frozen?.frozen || !frozen.since) return refused('not_frozen', 'Your account isn’t frozen.');
    const clientRequestId = liftRequestId(owner(), frozen.since);
    if (frozen.reason === 'compromise') {
      const asked = await askToOpen();
      if (asked.result !== 'done') return asked;
      const from = opensAt;
      if (from && from > Date.now()) return refused('too_soon', asked.words, { until: from });
    }
    return confirmed(
      'Open your account again',
      {
        scope: 'identity.step_up.self_freeze_lift',
        purpose: 'account.selfFreeze.lift',
        target: clientRequestId,
        fields: { clientRequestId },
      },
      async (stepUpApprovalId) => {
        const answer = await api().call(IDENTITY_SELF_FREEZE_MANAGE_LIFT, { clientRequestId, stepUpApprovalId });
        again('freeze', 'sessions', 'broken');
        if (!answer.ok) return failed(answer);
        return done(
          frozen.reason === 'compromise'
            ? 'Account unfrozen. Every device was signed out again, so sign in with your new password.'
            : 'Account unfrozen. Revoked keys stay revoked.',
        );
      },
    );
  }
  let opensAt: number | null = null;
  async function askToOpen(): Promise<Answer> {
    const answer = await api().call(IDENTITY_SELF_FREEZE_MANAGE_ASK, {});
    if (!answer.ok) return failed(answer);
    opensAt = answer.data.ask ? Date.parse(answer.data.ask.availableAt) : null;
    const wait = opensAt ? opensAt - Date.now() : 0;
    return done(wait > 0 ? `We notified everyone on your account. You can unfreeze it in ${waits(wait)}.` : 'You can unfreeze it now.');
  }

  /** Why it can't be asked for now. Null: it is their own lock, they can prove themselves, and no wait runs yet. */
  function noUnlock(): string | null {
    const lock = lockOf(reads.lock.now.read()),
      way = lockWay(lock, now('factors') ? factors().length > 0 : null, now('freeze')?.frozen ?? null);
    if (way === 'unlock') return null;
    if (way) return lockWords(way, lock.is === 'locked' ? lock.until : null);
    return lock.is === 'open' ? 'Sign-in changes aren’t locked.' : 'Whether sign-in changes are locked can’t be read right now.';
  }
  function unlock(): Answer {
    const no = noUnlock();
    if (no) return refused('no_unlock', no);
    const clientRequestId = id();
    return confirmed(
      'Unlock sign-in changes',
      {
        scope: 'identity.step_up.security_lock_unlock',
        purpose: 'account.securityLock.unlock',
        target: clientRequestId,
        fields: { clientRequestId },
      },
      async (stepUpApprovalId) => {
        const answer = await api().call(IDENTITY_SECURITY_LOCK_REQUEST_UNLOCK, { clientRequestId, stepUpApprovalId });
        again('lock');
        if (!answer.ok) return failed(answer);
        const { locked, unlocksAt } = answer.data;
        if (!locked) return done('Sign-in changes are unlocked.');
        // Only the service says when it ends. A lock that holds without an end is none that was asked for.
        return unlocksAt ? done(`The waiting period has started. The lock ends ${lockEnds(Date.parse(unlocksAt))}.`) : UNANSWERED;
      },
    );
  }

  let waitDays: number | null = null;
  /** Both ask the same proof, each for itself: a proof for closing never keeps an account, and the other way round. */
  const closeStepUp = (intent: 'request' | 'cancel', clientRequestId: string): StepUpBegin => ({
    scope: 'identity.step_up.close_account',
    purpose: 'account.close',
    target: clientRequestId,
    fields: { intent, clientRequestId },
  });
  function close(): Answer {
    const clientRequestId = id();
    return confirmed('Close your account', closeStepUp('request', clientRequestId), async (stepUpApprovalId) => {
      const answer = await api().call(IDENTITY_ACCOUNT_CLOSURE_REQUEST, { stepUpApprovalId, clientRequestId });
      again('closing');
      return told(
        answer,
        ({ effectiveAt }) =>
          `Your account closes on ${dayOf(effectiveAt)}. Until then everything works, and you can cancel here. If something is still open that day, the account stays open.`,
      );
    });
  }
  function keep(): Answer {
    const open = now('closing')?.closure;
    if (!open) return refused('unread', 'We can’t read right now whether it is closing. Try again in a minute.');
    if (open.status !== 'requested') return done('It isn’t closing. Your account stays open.');
    return confirmed('Keep your account', closeStepUp('cancel', open.clientRequestId), async (stepUpApprovalId) => {
      const answer = await api().call(IDENTITY_ACCOUNT_CLOSURE_CANCEL, { stepUpApprovalId });
      again('closing');
      return told(answer, ({ status }) =>
        status === 'cancelled' ? 'Your account stays open.' : 'It is already closed. Support can help.',
      );
    });
  }

  // ---------------------------------------------------------------- every order

  const DO: { [K in PersonOrder['do']]?: (order: Of<K>) => Answer | Promise<Answer> } = {
    'change handle': async ({ handle }) => {
      const was = now('handle');
      if (!was) return refused('unread', 'Your name can’t be read right now.');
      const answer = await api().call(IDENTITY_HANDLE_CHANGE, { handle: handle.trim(), fromHandle: was.handle });
      again('handle');
      changed();
      const said = told(answer, ({ handle: is }) => `Others see you as ${is} now.`, 'handle');
      return answer.ok && said.result === 'done' ? { ...said, named: answer.data.handle } : said;
    },
    'be findable': async ({ on }) => {
      const answer = await api().call(IDENTITY_HANDLE_SET_DISCOVERABLE, { discoverable: on });
      again('handle');
      return told(answer, on ? 'Others can find you by your name.' : 'Others can no longer find you by your name.');
    },
    'tell me by': async ({ way, to }) => {
      if (way === 'telegram') {
        const who = owner(),
          was = now('told')?.telegram;
        const answer = await (to === null
          ? unlinkTelegram(api())
          : linkTelegram(api(), () => {
              if (owner() !== who) return false;
              const is = now('told')?.telegram;
              if (is?.state === 'linked' && !(was?.state === 'linked' && was.linkedAt === is.linkedAt)) return false;
              reads.told.telegram();
              return true;
            }));
        reads.told.telegram();
        return answer;
      }
      if (way !== 'push') return refused('not_here', 'Not available on this page yet.');
      if (to === null) {
        const answer = await disablePushDevice(api());
        reads.told.again();
        return answer;
      }
      if (to === 'others-off') {
        const answer = await disableOtherDevices(api());
        reads.told.again();
        return answer;
      }
      if (/^\d{6}$/.test(to.trim())) {
        const answer = await verifyPushCode(api(), to);
        reads.told.again();
        return answer;
      }
      const res = await enablePushDevice(api(), owner());
      reads.told.again();
      if (res.kind === 'answer') return res.answer;
      // The page, the search and the offer all ask for the digits by this one name, so it stands here as they read it.
      return { result: 'refused', code: PUSH_NEEDS_CODE, words: res.words, field: 'code' };
    },
    'tell me about': async ({ id: what, way, on }) => {
      const answer = await tellAbout(api(), now('told'), what, way, on);
      reads.told.again();
      return answer;
    },
    'change password': async ({ now: current, next }) => {
      const wrong = passwordIssue(next, next);
      if (!current) return refused('password', 'Enter your current password.', { field: 'now' });
      if (wrong) return refused('password', PASSWORD[wrong], { field: 'password' });
      // Whoever signed in without their second step shows it here, for this one change.
      return maybeProved(
        'Change password',
        (clientRequestId) => ({
          scope: 'identity.step_up.password_change_with_second_factor',
          purpose: 'account.password.change',
          target: clientRequestId,
          fields: { clientRequestId },
        }),
        async (proof) => {
          const answer = await api().call(IDENTITY_AUTH_CHANGE_PASSWORD, { currentPassword: current, newPassword: next, ...proof });
          if (!proof && needsProof(answer)) return 'proof';
          again('sessions', 'broken');
          const field = !answer.ok && answer.code === 'auth.invalid_credentials' ? 'now' : 'password';
          if (answer.ok && !(await silenceOthers())) return done(`Your new password works from now on. ${STILL_TOLD}`);
          return told(answer, 'Your new password works from now on. Your other devices were signed out.', field);
        },
      );
    },
    'renew password': async ({ next }) => {
      const wrong = passwordIssue(next, next),
        email = wrong ? null : await address();
      if (wrong) return refused('password', PASSWORD[wrong], { field: 'password' });
      if (!email) return refused('no_mail', 'This needs your email address, which can’t be read right now. Try again in a minute.');
      const send = async (): Promise<Answer | null> => {
        const sent = await api().call(IDENTITY_AUTH_REQUEST_PASSWORD_RESET, { email });
        return sent.ok ? null : notYet(sent);
      };
      const no = await send();
      if (no) return no;
      const words = 'Change password';
      const renew = async (code: string, newPassword: string): Promise<Answer> => {
        const answer = await api().call(
          IDENTITY_AUTH_COMPLETE_PASSWORD_RESET,
          { email, code, newPassword },
          { keepSessionFor: ['auth.reset_proof_invalid'] },
        );
        again('freeze', 'broken', 'sessions');
        // The code fits and still counts, only the password isn't good enough: then another one is all that is asked for.
        if (!answer.ok && NOT_GOOD.has(answer.code ?? ''))
          return asks(
            words,
            ['new password'],
            async ({ code: other = '' }) => {
              const wrong = passwordIssue(other, other);
              return wrong ? refused('password', PASSWORD[wrong], { field: 'code' }) : renew(code, other);
            },
            { because: wordsOf(answer) },
          );
        return told(
          answer,
          standing()?.is === 'frozen'
            ? 'Password changed. Every device was signed out, including this one. Sign in with it, then unfreeze your account.'
            : 'Password saved. Every device was signed out, including this one. Sign in with it.',
          'code',
        );
      };
      const asked = asks(words, ['mailed code'], (proof) => renew((proof.code ?? '').trim(), next), { sentTo: hiddenMail(email) });
      if (asked.result === 'asks') open.get(asked.ask.id)!.send = send;
      return asked;
    },
    'prove email': async () => {
      const mail = now('methods')?.emailCode;
      if (!mail?.address) return refused('no_mail', 'Your email address can’t be read right now. Try again in a minute.');
      if (mail.proved) return done('Your email address is already confirmed.');
      const send = async (): Promise<Answer | null> => {
        const sent = await api().call(IDENTITY_AUTH_REQUEST_EMAIL_CONFIRMATION, undefined);
        return sent.ok ? null : notYet(sent);
      };
      const no = await send();
      // A code that went out a moment ago still counts, so there is something to type.
      if (no && !(no.result === 'refused' && no.code === 'auth.email_confirm_resend_too_soon')) return no;
      const asked = asks(
        'Confirm your email',
        ['mailed code'],
        async (proof) => {
          const code = (proof.code ?? '').replace(/\s/g, '');
          if (!/^\d{6}$/.test(code)) return refused('code', 'Enter the 6 digits from the email.', { field: 'code' });
          const answer = await api().call(IDENTITY_AUTH_CONFIRM_EMAIL_CODE, { code });
          again('methods');
          changed();
          return told(answer, 'Email address confirmed.', 'code');
        },
        { sentTo: hiddenMail(mail.address), until: Date.now() + MAIL_MS },
      );
      if (asked.result === 'asks') open.get(asked.ask.id)!.send = send;
      return asked;
    },
    'add passkey': ({ label }) => newPasskey(cleanName(label) ?? ''),
    'rename passkey': ({ id: credentialId, label }) => {
      const name = cleanName(label),
        clientRequestId = id();
      if (!name) return refused('name', 'Use 1 to 64 characters.', { field: 'label' });
      return confirmed(`Call it ${name}`, renameStepUp(credentialId, name, clientRequestId), async (stepUpApprovalId) => {
        const answer = await api().call(IDENTITY_RENAME_PASSKEY, { credentialId, label: name, clientRequestId, stepUpApprovalId });
        again('passkeys');
        return told(answer, `It is called ${name} now.`);
      });
    },
    'ask for my passkey': ({ on }) => {
      const clientRequestId = id();
      return confirmed(
        on ? 'Ask for your passkey at every sign-in' : 'Stop asking for your passkey at sign-in',
        secondStepStepUp(on, clientRequestId),
        async (stepUpApprovalId) => {
          const answer = await api().call(IDENTITY_SET_PASSKEY_SECOND_STEP, { on, clientRequestId, stepUpApprovalId });
          again('passkeys', 'factors');
          return told(answer, on ? 'Every sign-in now requires your passkey.' : 'A password or an email code is enough again.');
        },
      );
    },
    'stop the reset': async () => {
      const answer = await api().call(IDENTITY_MFA_RESET_CANCEL, {});
      again('reset', 'factors', 'totp');
      return told(answer, ({ cancelled }) => (cancelled ? 'Stopped. Your authenticator stays.' : 'It had already ended. Nothing to stop.'));
    },
    'add authenticator': newAuthenticator,
    'replace authenticator': otherAuthenticator,
    'new recovery codes': newCodes,
    'remove way in': removeWay,
    'set idle sign-out': async ({ seconds }) => {
      const answer = await api().call(IDENTITY_SET_IDLE_SIGNOUT, { seconds });
      again('idle');
      return told(
        answer,
        seconds === null ? 'You stay signed in until you sign out.' : `You are signed out after ${waits(seconds * 1000)} without activity.`,
      );
    },
    'sign out': () => leave(api()),
    'sign out device': async ({ id: familyId }) => {
      const answer = await api().call(IDENTITY_REVOKE_SESSION_FAMILY, { familyId });
      again('sessions', 'trusted');
      return told(answer, 'Signed out.');
    },
    'forget device': ({ id: device }) => {
      const deviceId = device.replace(/^known:/, ''),
        clientRequestId = id();
      return confirmed('Sign it out and remove it', removeStepUp(deviceId, clientRequestId), async (stepUpApprovalId) => {
        const answer = await api().call(IDENTITY_TRUSTED_DEVICES_REMOVE, { deviceId, clientRequestId, stepUpApprovalId });
        again('sessions', 'trusted');
        return told(answer, 'Signed out. It must verify at the next sign-in.');
      });
    },
    'sign out the others': async () => {
      const answer = await api().call(IDENTITY_REVOKE_OTHER_SESSIONS, {});
      again('sessions', 'trusted');
      if (answer.ok && !(await silenceOthers())) return refused('still_told', `They are signed out. ${STILL_TOLD}`);
      return told(answer, ({ revokedFamilies: n }) =>
        n === 0 ? 'Nobody else was signed in.' : n === 1 ? 'The other device is signed out.' : `${n} other devices are signed out.`,
      );
    },
    'that was me': async ({ id: device }) => {
      const answer = await api().call(IDENTITY_TRUSTED_DEVICES_CONFIRM_SIGN_IN, { deviceId: device.replace(/^known:/, '') });
      again('trusted');
      return told(answer, 'Confirmed. We won’t ask again.');
    },
    'let in': ({ id: flowId }) =>
      confirmed('Approve that device', approveStepUp(flowId), async (stepUpApprovalId) => {
        const answer = await api().call(IDENTITY_TRUSTED_DEVICES_APPROVE, { flowId, stepUpApprovalId });
        again('sessions', 'trusted');
        return told(answer, 'It is in.');
      }),
    freeze: ({ why }) =>
      owned('Freeze everything', async (proof) => {
        const reason = why === 'someone got in' ? 'compromise' : why === 'a break' ? 'temporary' : 'personal',
          also = why === 'a break' ? null : await stopsThere();
        freezesHere(true);
        const answer = await api().call(IDENTITY_AUTH_SELF_FREEZE, { reason, ...proof });
        if (!answer.ok && !mayHaveHappened(answer)) freezesHere(false);
        again('freeze', 'sessions', 'keys');
        return told(
          answer,
          `Your account is frozen. Every device is signed out, including this one. ${also ? `${also} ` : ''}Sign in again to see what was already sent.`,
        );
      }),
    'ask to unlock': unlock,
    'ask to unfreeze': askToOpen,
    unfreeze,
    'someone got in': () =>
      owned('Unauthorized account access', async (proof) => {
        const also = await stopsThere();
        freezesHere(true);
        const answer = await api().call(IDENTITY_ACCOUNT_COMPROMISED_START, proof);
        if (!answer.ok && !mayHaveHappened(answer)) freezesHere(false);
        again('freeze', 'broken', 'sessions', 'keys');
        return told(
          answer,
          `Your account is frozen and signed out, including this device. ${also ? `${also} ` : ''}Sign in again for the next steps.`,
        );
      }),
    'looked over': async ({ what }) => {
      const answer = await api().call(IDENTITY_ACCOUNT_COMPROMISED_MARK_REVIEWED, { item: what });
      again('broken');
      return told(answer, 'Noted.');
    },
    'tell of stolen money': async ({ words }) => {
      const body = words.trim();
      if (!body) return refused('words', 'Write what happened first.', { field: 'reason' });
      if (body.length > COMPROMISE_NOTE_MAX)
        return refused('words', `Too long. ${COMPROMISE_NOTE_MAX} characters maximum.`, { field: 'reason' });
      const answer = await api().call(IDENTITY_ACCOUNT_COMPROMISED_REPORT_STOLEN_FUNDS, {
        body,
        clientRequestId: `stolen-funds:${noteId(body)}`,
      });
      again('broken');
      return told(answer, 'Report received.', 'reason');
    },
    'close account': close,
    'keep account': keep,
    'make key': ({ name }) => newKey(cleanName(name)),
    'make my link': async () => {
      const answer = await api().call(IDENTITY_AFFILIATES_MAKE_SHARE, undefined);
      again('inviting');
      return told(answer, 'Your link is ready.');
    },
    'end key': async ({ id: keyId, why }) => {
      const answer = await revokeDeveloperKey(api(), keyId, why ?? '');
      again('keys', 'broken');
      return told(answer, 'That key no longer works.');
    },
    'end all keys': async () => {
      // Asked now and not taken from what the page has: a list nobody has read yet would count as "there are none".
      const list = () => readDeveloperKeys(api(), new AbortController().signal);
      const was = await list();
      if (!was.ok) return refused('unread', 'Your keys can’t be read right now. None was ended. Try again in a minute.');
      const mine = was.data.keys.filter((one) => !one.revoked);
      await Promise.all(mine.map((one) => revokeDeveloperKey(api(), one.id, '')));
      again('keys', 'broken');
      // Whether none works any more, only the service can say: an answer can get lost, and the list holds no more than the newest 200.
      const is = await list();
      if (!is.ok) return UNANSWERED;
      const { live } = is.data.cap;
      if (live) return refused('some_left', `${live === 1 ? 'One key still works' : `${live} keys still work`}. Try again.`);
      return done(mine.length ? 'All keys ended.' : 'There was no active key.');
    },
  };

  /** The same report sent twice is one report: its name comes from this try of its words. */
  let note: { body: string; id: string } | null = null;
  const noteId = (body: string): string => (note?.body === body ? note : (note = { body, id: id() })).id;

  /** A change that the lock refused says that it holds: whose it is, is read again at once. */
  const heard = (answer: Answer): Answer => {
    if (answer.result === 'refused' && answer.code.startsWith('identity.security_lock')) reads.lock.again();
    return answer;
  };
  const one = async (order: PersonOrder): Promise<Answer> => {
    // On this device only, so it needs neither a sign-in nor an answer.
    if (order.do === 'set') return settings(order.settings);
    const work = DO[order.do] as ((order: PersonOrder) => Answer | Promise<Answer>) | undefined;
    if (!userId()) return refused('visitor', 'Sign in first.');
    if (!work || !CAN.has(order.do)) return refused('not_here', 'This page can’t do that.');
    try {
      return heard(await work(order));
    } catch {
      return UNANSWERED;
    }
  };

  return {
    waits: (days) => void (waitDays = days),
    before(order): Before {
      const takes: string[] = [];
      let no: string | null = null,
        warns: Before['warns'];
      const f = now('factors'),
        others = (now('sessions')?.sessions ?? []).filter((x) => !x.isCurrent).length;
      switch (order.do) {
        case 'freeze':
        case 'someone got in':
          takes.push('Every device is signed out, including this one.');
          takes.push(
            'Every key ends. We accept no orders from any device, except to close a trade or cancel an order. Your wallet’s permissions stay until you revoke them.',
          );
          takes.push(
            'INTAFACED places no orders for you. Only a stop loss on a coin set or moved more than a day ago stays active. It sells that coin into your trading account.',
          );
          takes.push('Copies and ideas that trade for you stop for good. What they hold stays open, with the stop loss it has.');
          takes.push('Your money stays in your own wallet and in your trading account.');
          if (order.do !== 'freeze' || order.why !== 'a break') takes.push(...(stopsToo?.says() ?? []));
          // Where sign-in changes are locked or the account is frozen already, a passkey would be refused, so it isn't offered.
          if (f && f !== outdated && !canUnfreeze(f))
            warns = { words: ONLY_SUPPORT, ...(now('lock')?.locked || now('freeze')?.frozen ? {} : { first: 'add passkey' as const }) };
          break;
        case 'sign out the others':
          if (others === 0) no = 'Nobody else is signed in.';
          break;
        case 'remove way in':
          if (order.id !== 'authenticator' && f?.passkeys.count === 1 && now('passkeys')?.secondStep)
            takes.push('Without it, your email or password alone is enough to sign in.');
          if (order.id === 'authenticator') takes.push('Your recovery codes stop working too.');
          break;
        case 'new recovery codes':
          takes.push('Your current codes stop working immediately.');
          break;
        case 'change password':
          takes.push('Your other devices are signed out.');
          break;
        case 'end key': {
          const key = now('keys')?.keys.find((one) => one.id === order.id);
          if (key) takes.push(`“${key.name}”, which starts with ${key.prefix}, stops working immediately. It can’t be turned on again.`);
          break;
        }
        case 'end all keys': {
          const work = now('keys')?.keys.filter((one) => !endedAt(one, Date.now()));
          if (work && !work.length) no = 'No program has an active key.';
          else if (work)
            takes.push(
              `${work.map((one) => `“${one.name}”`).join(', ')}${work.length > 1 ? ': every one of them' : ''} stops working immediately.`,
            );
          break;
        }
        case 'close account':
          if (standing()?.is === 'frozen') no = 'A frozen account can’t be closed. Unfreeze it first.';
          else if (!factors().length) no = 'Closing it needs a passkey or an authenticator, and your account has none. Add one first.';
          takes.push(
            waitDays === null
              ? 'It doesn’t close immediately. Until then everything works, and you can cancel here.'
              : `It closes in ${waits(waitDays * 86_400_000)}. Until then everything works, and you can keep it with one press.`,
          );
          takes.push('On that day every device is signed out, every program key ends, and sign-in stops for good.');
          takes.push('Your money stays yours. It is in your own wallet and your trading account, never with us.');
          break;
        case 'keep account':
          if (!factors().length) no = 'This needs a passkey or an authenticator, and your account has none. Support can help.';
          break;
        case 'ask to unlock':
          no = noUnlock();
          break;
        case 'unfreeze':
          if (standing()?.is !== 'frozen') no = 'Your account isn’t frozen.';
          else if (!factors().length) no = 'Unfreezing needs a passkey or an authenticator, and your account has none. Support can help.';
          break;
        case 'ask for my passkey':
          if (order.on && !secondStep({ factors: f!, passkeys: now('passkeys')! }) && f?.passkeys.count === 1)
            takes.push('If you lose this passkey, recovery takes a while. Add a second one on another device.');
          break;
      }
      return { refused: no, ...(warns ? { warns } : {}), takes };
    },
    do: one,
    async prove(ask, proof) {
      const mine = open.get(ask.id);
      if (!mine || Date.now() > ask.until) {
        mine?.over?.();
        open.delete(ask.id);
        return refused('too_late', 'Timed out. Start again.');
      }
      if (!ask.good.includes(proof.with)) return refused('wrong_proof', 'That verification method isn’t available.');
      const wrong =
        badCode(proof) ??
        (ask.also && (proof.also ?? '').trim().length < 6 ? 'Enter the code from your old authenticator, or a recovery code.' : null);
      if (wrong) return refused('code', wrong, { field: 'code' });
      let answer: Answer;
      try {
        answer = heard(await mine.go(proof));
      } catch {
        answer = UNANSWERED;
      }
      // A wrong code can be typed again. Anything else ends it: a proof is good for one order, once.
      if (answer.result !== 'refused') open.delete(ask.id);
      return answer;
    },
    async again(ask) {
      const mine = open.get(ask.id);
      if (!mine?.send) return refused('no_code', 'No code was sent for this.');
      return (await mine.send()) ?? { result: 'asks', ask };
    },
    over(ask) {
      open.get(ask.id)?.over?.();
      open.delete(ask.id);
    },
  };
}

const dayOf = (iso: string): string => {
  const at = Date.parse(iso);
  return `${weekdayLong(at, 'device')} ${Number(dayIn(at, 'device').slice(8))} ${monthLong(at, 'device')}`;
};
/** "20 seconds", "12 minutes", "3 hours", "30 days". */
export function waits(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000)),
    say = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (s < 90) return say(s, 'second');
  if (s < 90 * 60) return say(Math.round(s / 60), 'minute');
  if (s < 48 * 3600) return say(Math.round(s / 3600), 'hour');
  return say(Math.round(s / 86_400), 'day');
}

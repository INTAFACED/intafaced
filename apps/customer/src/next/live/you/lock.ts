/**
 * The two changes that this machine does a part of itself: a new passkey, and a new authenticator. One tab at a time, and each is noted before it is sent
 * and struck off when its answer is there, in the same journal as on today's page: so a lost answer never leads to a second one.
 */
import { passkeyRegisteredSchema, totpConfirmedSchema } from '@intafaced/contracts/identity-account-room';
import { IDENTITY_TOTP_CONFIRM, IDENTITY_TOTP_ENROL } from '@intafaced/contracts/identity-totp-procedures';
import { IDENTITY_WEBAUTHN_REGISTER_OPTIONS, IDENTITY_WEBAUTHN_REGISTER_VERIFY } from '@intafaced/contracts/identity-webauthn-procedures';
import { nativeRegistration, registrationFor, registrationPayload } from '../../../features/account/plain';
import {
  actionBlocked,
  finishSecurity,
  isPreEffectRefusal,
  prepareSecurity,
  readSecurity,
  saveSecurity,
  securitySessionLock,
  type SecurityKind,
  type SecurityRecord,
} from '../../../features/account/security-guards';
import { callAs, type ApiClient, type ApiResult } from '../../../shared/api';
import { isAppWithoutPasskeys } from '../../../shared/passkeys-here';
import type { Answer } from '../../plug/person';
import { noAnswer } from '../orders/words';
import { failed, refused, UNANSWERED } from './parts';

export interface Approved {
  readonly clientRequestId: string;
  readonly stepUpApprovalId: string;
}
/** An answer, or the order needs a proof first and nothing was changed. */
export type OrProof<T = Answer> = T | 'proof';

const STORAGE = refused('storage', 'This browser can’t save data, so nothing was sent. Private windows often can’t.');
const STILL_OPEN = refused('still_open', 'An earlier change is still unconfirmed. Reload the page in a minute.');

const record = (owner: string, kind: SecurityKind, more: Partial<SecurityRecord> = {}): SecurityRecord => ({
  owner,
  requestId: crypto.randomUUID(),
  kind,
  state: 'sent',
  createdAt: new Date().toISOString(),
  ...more,
});
/** Only one tab changes how this person gets in. */
export async function alone<T extends Answer | object | 'proof'>(owner: string, work: () => Promise<T>): Promise<T | Answer> {
  if (!navigator.locks) return refused('no_locks', 'This browser doesn’t support this securely. Use Chrome, Safari or Firefox.');
  return navigator.locks.request(securitySessionLock(owner), { ifAvailable: true }, async (lock) =>
    lock ? work() : refused('other_tab', 'Another tab is changing your sign-in. Finish there first.'),
  );
}
export const needsProof = (answer: ApiResult<unknown>): boolean => !answer.ok && answer.code === 'identity.step_up_required';

/**
 * What an earlier try left open is settled by the list the service has now: a passkey that stands there was added, and one that doesn't, minutes after
 * it was sent, wasn't.
 */
const SETTLED_MS = 180_000;
export function settle(owner: string, passkeys: ReadonlySet<string>, authenticator: boolean, now: number): void {
  for (const one of readSecurity(owner).records) {
    if (one.state !== 'sent') continue;
    const old = now - Date.parse(one.createdAt) > SETTLED_MS;
    if (
      one.kind === 'register'
        ? passkeys.has(one.credential ?? '') || old
        : one.kind === 'remove'
          ? !passkeys.has(one.credential ?? '') || old
          : one.kind === 'confirm'
            ? authenticator || old
            : old
    )
      finishSecurity(one);
  }
}

export async function addPasskey(api: ApiClient, owner: string, label: string, proof: Approved | null): Promise<OrProof> {
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials?.create)
    return refused(
      'no_passkeys',
      isAppWithoutPasskeys()
        ? 'This app can’t use passkeys. Open INTAFACED in your browser to add one.'
        : 'This browser can’t create a passkey here.',
    );
  const before = readSecurity(owner);
  if (before.failed) return STORAGE;
  if (actionBlocked(before, 'register')) return STILL_OPEN;
  const mine = { label, ...proof };
  const options = await callAs(api, IDENTITY_WEBAUTHN_REGISTER_OPTIONS, mine, registrationFor(owner));
  if (needsProof(options) && !proof) return 'proof';
  if (!options.ok) return noAnswer(options) ? refused('no_answer', 'No response. Nothing changed. Try again.') : failed(options);
  let made: ReturnType<typeof registrationPayload>;
  try {
    made = registrationPayload(await navigator.credentials.create(nativeRegistration(options.data, new AbortController().signal)));
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'InvalidStateError') return refused('passkey_here', 'This device already has a passkey for your account.');
    return name === 'NotAllowedError' || name === 'AbortError'
      ? refused('passkey_stopped', 'No passkey was created. Nothing changed.')
      : refused('passkey_failed', 'This device couldn’t create a passkey. Nothing changed.');
  }
  if (!made) return refused('passkey_failed', 'This device couldn’t create a passkey. Nothing changed.');
  const note = record(owner, 'register', { credential: made.rawId });
  if (!saveSecurity(note)) return STORAGE;
  const { rawId } = made;
  const answer = await callAs(
    api,
    IDENTITY_WEBAUTHN_REGISTER_VERIFY,
    { ...made, ...mine },
    passkeyRegisteredSchema.refine((value) => value.credentialId === rawId),
  );
  if (!answer.ok && !isPreEffectRefusal('register', answer)) return UNANSWERED;
  finishSecurity(note);
  return answer.ok ? { result: 'done', words: 'Your passkey is ready.' } : failed(answer);
}

/** An authenticator that is being set up. The key and the codes live in this object only. */
export interface Setup {
  readonly uri: string;
  readonly key: string;
  readonly codes: readonly string[];
  /** `proof` is the one for this try: the service takes each only once, also with a code that doesn't fit. */
  confirm(code: string, proof: Approved | null): Promise<Answer>;
  /** The person kept their codes, or gave up. */
  over(): void;
}
export async function startAuthenticator(api: ApiClient, owner: string, proof: Approved | null): Promise<OrProof<Answer | Setup>> {
  const before = readSecurity(owner);
  if (before.failed) return STORAGE;
  if (actionBlocked(before, 'setup')) return STILL_OPEN;
  const note = record(owner, 'setup');
  if (!saveSecurity(note)) return STORAGE;
  const answer = await api.call(IDENTITY_TOTP_ENROL, proof ?? undefined);
  if (!answer.ok) {
    if (isPreEffectRefusal('setup', answer) || needsProof(answer)) finishSecurity(note);
    return needsProof(answer) && !proof ? 'proof' : failed(answer);
  }
  if (!prepareSecurity(note)) return STORAGE;
  const prepared: SecurityRecord = { ...note, state: 'prepared' };
  const { secret, uri, recoveryCodes } = answer.data;
  return {
    uri,
    key: secret,
    codes: recoveryCodes,
    over: () => void finishSecurity(prepared),
    confirm: async (code, held) =>
      (await alone(owner, async (): Promise<Answer> => {
        const latest = readSecurity(owner);
        if (latest.failed) return STORAGE;
        if (!latest.records.some((one) => one.requestId === prepared.requestId && one.state === 'prepared'))
          return refused('setup_changed', 'It was set up again elsewhere, so this key is no longer valid. Start again.');
        const sent = record(owner, 'confirm', { setupRequest: prepared.requestId });
        if (!saveSecurity(sent)) return STORAGE;
        const said = await callAs(api, IDENTITY_TOTP_CONFIRM, { secret, code, ...held }, totpConfirmedSchema, {
          keepSessionFor: ['auth.mfa_invalid'],
        });
        if (said.ok || isPreEffectRefusal('confirm', said)) finishSecurity(sent);
        return said.ok ? { result: 'done', words: 'Your authenticator is on.' } : failed(said, 'code');
      })) as Answer,
  };
}

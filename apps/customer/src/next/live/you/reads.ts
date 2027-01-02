/** What our services know about the person themselves, each asked once and shared by every room that shows it. */
import { IDENTITY_ASSISTANT_LIST } from '@intafaced/contracts/identity-assistant-procedures';
import { IDENTITY_ACCOUNT_CLOSURE_STATUS } from '@intafaced/contracts/identity-account-closure-procedures';
import { IDENTITY_ACCOUNT_COMPROMISED_MINE } from '@intafaced/contracts/identity-account-procedures';
import { IDENTITY_AFFILIATES_SHARE } from '@intafaced/contracts/identity-affiliates-procedures';
import { IDENTITY_AUTH_SELF_FREEZE_STATUS } from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_EMBEDDED_WALLET_KEPT, IDENTITY_EMBEDDED_WALLET_RECOVERY } from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { IDENTITY_FACTOR_STATUS } from '@intafaced/contracts/identity-factor-status-procedures';
import { IDENTITY_HANDLE_GET } from '@intafaced/contracts/identity-handle-procedures';
import { IDENTITY_LIST_PASSKEYS } from '@intafaced/contracts/identity-list-passkeys-procedures';
import { IDENTITY_LIST_SESSIONS } from '@intafaced/contracts/identity-list-sessions-procedures';
import { IDENTITY_MFA_RESET_STATUS } from '@intafaced/contracts/identity-mfa-reset-procedures';
import { IDENTITY_SECURITY_LOG } from '@intafaced/contracts/identity-security-log-procedures';
import { IDENTITY_SECURITY_LOCK_READ } from '@intafaced/contracts/identity-security-lock-procedures';
import { IDENTITY_SELF_FREEZE_MANAGE_WAIT } from '@intafaced/contracts/identity-self-freeze-manage-procedures';
import { IDENTITY_SESSION_SETTINGS } from '@intafaced/contracts/identity-session-settings-procedures';
import { IDENTITY_SIGNIN_METHODS } from '@intafaced/contracts/identity-signin-methods-procedures';
import { IDENTITY_TOTP_MANAGE_STATUS } from '@intafaced/contracts/identity-totp-manage-procedures';
import { IDENTITY_TRUSTED_DEVICES_LIST } from '@intafaced/contracts/identity-trusted-devices-procedures';
import { readDeveloperKeys } from '../../../features/account/developer-keys-api';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Answer, Store } from '../store';
import { createTold } from './told';

/** One read of the person's own: what it says now, and "look again". */
export interface Own<T> {
  readonly now: Store<Answer<T>>;
  again(): void;
}
export type MakeOwn = <T>(name: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>, everyMs: number, why: string) => Own<T>;

const SOON_MS = 15_000;
const SLOW_MS = 60_000;
const DEVICES = 100;
const LOG = 40;

export function createReads(own: MakeOwn, api: () => ApiClient, userId: () => string | null) {
  const why = (what: string) => `${what} can’t be read right now.`;
  return {
    factors: own('factors', (signal) => api().call(IDENTITY_FACTOR_STATUS, undefined, { signal }), SLOW_MS, why('Sign-in methods')),
    methods: own('methods', (signal) => api().call(IDENTITY_SIGNIN_METHODS, {}, { signal }), SLOW_MS, why('Sign-in methods')),
    passkeys: own('passkeys', (signal) => api().call(IDENTITY_LIST_PASSKEYS, { limit: 200 }, { signal }), SLOW_MS, why('Your passkeys')),
    totp: own('totp', (signal) => api().call(IDENTITY_TOTP_MANAGE_STATUS, undefined, { signal }), SLOW_MS, why('Your authenticator')),
    idle: own('idle', (signal) => api().call(IDENTITY_SESSION_SETTINGS, {}, { signal }), SLOW_MS, why('When you are signed out')),
    reset: own('reset', (signal) => api().call(IDENTITY_MFA_RESET_STATUS, undefined, { signal }), SLOW_MS, why('Your authenticator')),
    lock: own(
      'sign-in-lock',
      (signal) => api().call(IDENTITY_SECURITY_LOCK_READ, undefined, { signal }),
      SLOW_MS,
      why('Whether sign-in changes are locked'),
    ),
    log: own(
      'log',
      (signal) => api().call(IDENTITY_SECURITY_LOG, { limit: LOG }, { signal }),
      SLOW_MS,
      why('What happened to your account'),
    ),
    sessions: own(
      'sessions',
      (signal) => api().call(IDENTITY_LIST_SESSIONS, { userId: userId() ?? '', limit: DEVICES }, { signal }),
      SOON_MS,
      why('Who is signed in'),
    ),
    trusted: own('trusted', (signal) => api().call(IDENTITY_TRUSTED_DEVICES_LIST, undefined, { signal }), SOON_MS, why('Your devices')),
    freeze: own(
      'freeze',
      (signal) => api().call(IDENTITY_AUTH_SELF_FREEZE_STATUS, undefined, { signal }),
      SLOW_MS,
      why('Whether it is frozen'),
    ),
    wait: own('freeze-wait', (signal) => api().call(IDENTITY_SELF_FREEZE_MANAGE_WAIT, undefined, { signal }), SLOW_MS, why('The wait')),
    broken: own('broken', (signal) => api().call(IDENTITY_ACCOUNT_COMPROMISED_MINE, undefined, { signal }), SLOW_MS, why('The list')),
    closing: own(
      'closing',
      (signal) => api().call(IDENTITY_ACCOUNT_CLOSURE_STATUS, undefined, { signal }),
      SLOW_MS,
      why('Whether it closes'),
    ),
    handle: own('handle', (signal) => api().call(IDENTITY_HANDLE_GET, undefined, { signal }), SLOW_MS, why('Your name')),
    /** Who opens the wallet we made with them, as its provider has it. Each look costs several questions there, so it is read only while its card is open. */
    walletKept: own(
      'wallet-kept',
      (signal) => api().call(IDENTITY_EMBEDDED_WALLET_KEPT, undefined, { signal }),
      SLOW_MS,
      why('Your wallet’s passkeys'),
    ),
    walletBack: own(
      'wallet-back',
      (signal) => api().call(IDENTITY_EMBEDDED_WALLET_RECOVERY, undefined, { signal }),
      SOON_MS,
      why('Whether somebody asked for a new passkey'),
    ),
    told: createTold(own, api),
    assistant: own('assistant', (signal) => api().call(IDENTITY_ASSISTANT_LIST, undefined, { signal }), 5_000, why('Your assistant')),
    inviting: own('inviting', (signal) => api().call(IDENTITY_AFFILIATES_SHARE, undefined, { signal }), SLOW_MS, why('Your link')),
    keys: own('dev-keys', (signal) => readDeveloperKeys(api(), signal), SLOW_MS, why('Your keys')),
  };
}
export type Reads = ReturnType<typeof createReads>;

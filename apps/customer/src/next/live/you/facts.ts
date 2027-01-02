/**
 * What the services' answers mean for a person: how they get in, who is signed in, whether it is open, and what one lost thing would open for a
 * stranger. Only rules that svc-identity really holds are told here, and every one of them is read, never taken for granted.
 */
import { byFamily, deviceName } from '../../../features/account/plain';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { IDENTITY_SECURITY_LOG } from '@intafaced/contracts/identity-security-log-procedures';
import type { Device, Devices, Happened, Limit, Reach, Security, SignInLock, Standing, WayIn } from '../../plug/person';
import { has, type Answer } from '../store';
import type { Reads } from './reads';

type Of<K extends keyof Reads> = Reads[K]['now'] extends { read(): Answer<infer V> } ? V : never;
export type Facts = { [K in keyof Reads]: Of<K> };

const time = (iso: string | null | undefined): number | null => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(at) ? null : at;
};
/** "Chrome on a Mac". What a program calls itself is never shown as it is. */
export function nameOf(agent: string | null | undefined): string {
  const name = deviceName({ userAgent: agent ?? null, device: null });
  if (!name) return 'A device we don’t know';
  return name
    .replace('iOS', /iPad/.test(agent ?? '') ? 'an iPad' : 'an iPhone')
    .replace('macOS', 'a Mac')
    .replace('Android', 'an Android phone');
}

// ---------------------------------------------------------------- how they get in

/** What asks for more than a password or a mailed code when somebody signs in. Null: nothing does. */
export const secondStep = (f: Pick<Facts, 'factors' | 'passkeys'>): 'authenticator' | 'passkey' | null =>
  f.factors.authenticator.on ? 'authenticator' : f.passkeys.secondStep && f.passkeys.passkeys.length > 0 ? 'passkey' : null;

type InSecurity = Pick<Facts, 'factors' | 'methods' | 'passkeys' | 'totp' | 'idle' | 'trusted'>;
/** A lock that couldn't be read is said as that: the rest of the page still stands, and nobody is told that nothing is locked. */
export function lockOf(read: Answer<Facts['lock']>): SignInLock {
  if (!has(read)) return { is: read.missing === 'loading' ? 'loading' : 'unread' };
  const { locked, setBy, unlocksAt } = read.value;
  if (!locked) return { is: 'open' };
  return { is: 'locked', by: setBy === 'self' ? 'you' : setBy === 'support' ? 'us' : null, until: time(unlocksAt) };
}
export function security(f: InSecurity & Pick<Facts, 'reset'>, lock: SignInLock): Security {
  const second = secondStep(f),
    ways: WayIn[] = [];
  if (f.methods.password) ways.push({ id: 'password', kind: 'password', words: 'Password', added: null, for: ['sign in'] });
  if (f.methods.emailCode.on && f.methods.emailCode.address && f.methods.emailCode.proved)
    ways.push({ id: 'mail', kind: 'mailed code', words: hiddenMail(f.methods.emailCode.address), added: null, for: ['sign in'] });
  for (const one of f.passkeys.passkeys)
    ways.push({
      id: one.credentialId,
      kind: 'passkey',
      words: one.label ?? 'Passkey',
      added: time(one.createdAt),
      for: ['sign in', 'second step'],
    });
  if (f.totp.enabled)
    ways.push({
      id: 'authenticator',
      kind: 'authenticator',
      words: f.totp.label ?? 'Authenticator',
      added: time(f.totp.enrolledAt),
      for: ['second step'],
    });
  for (const { address, linkedAt } of f.methods.wallets)
    ways.push({
      id: `wallet:${address}`,
      kind: 'wallet',
      words: `${address.slice(0, 6)}…${address.slice(-4)}`,
      added: time(linkedAt),
      for: ['sign in'],
    });
  const keys = f.passkeys.passkeys.length,
    open: { words: string; why: string; order: Security['open'][number]['order'] }[] = [];
  if (!second && keys === 0)
    open.push({ words: 'Add a passkey', why: 'Your email or password alone is then no longer enough.', order: 'add passkey' });
  if (!second && keys > 0)
    open.push({
      words: 'Ask for your passkey at every sign-in',
      why: 'Until then a passkey is optional.',
      order: 'ask for my passkey',
    });
  if (second === 'passkey' && keys === 1 && !f.factors.authenticator.on)
    open.push({ words: 'Add a second passkey', why: 'If you lose your only one, you are locked out for a while.', order: 'add passkey' });
  if (f.factors.authenticator.on && f.factors.recoveryCodesLeft < 3)
    open.push({
      words: 'Create new recovery codes',
      why: `Only ${f.factors.recoveryCodesLeft} of your recovery codes are left.`,
      order: 'new recovery codes',
    });
  return {
    ways,
    recoveryCodesLeft: f.totp.enabled ? f.totp.recoveryCodesLeft : null,
    mailWord: null,
    asksForPasskey: f.passkeys.secondStep && keys > 0,
    knowsDevices: f.trusted.check === 'on',
    lock,
    idle: { seconds: f.idle.own.idleSeconds, range: { from: f.idle.range.minSeconds, to: f.idle.range.maxSeconds } },
    reset: f.reset.waiting ? { until: Date.parse(f.reset.waiting.completesAt) } : null,
    open,
  };
}
export const hiddenMail = (address: string): string => {
  const [name = '', at = ''] = address.split('@');
  return at ? `${name.slice(0, 2)}•••@${at}` : address;
};

// ---------------------------------------------------------------- how far a stranger gets

const LOCK = { authenticator: 'Your authenticator', passkey: 'Your passkey' } as const;
/** The worst first. A second step stops both the password and the mail. Without it whoever has either is in, and may add a way in of their own. */
/** `frozen`: then whoever got in can look and do nothing else. */
export function reach(f: InSecurity, frozen = false): readonly Reach[] {
  const second = secondStep(f),
    stops = second ? LOCK[second] : null,
    close: Reach['close'] = second
      ? null
      : f.passkeys.passkeys.length > 0
        ? { words: 'Ask for your passkey', order: { do: 'ask for my passkey', on: true } }
        : { words: 'Add a passkey', order: { do: 'add passkey', label: '' } },
    all: Reach[] = [];
  if (f.methods.emailCode.on && f.methods.emailCode.proved)
    all.push({ id: 'mail', of: 'mail', words: 'Your mail', gets: second ? [] : ['see', 'change sign-in'], stops, close });
  if (f.methods.password) {
    const mail = !second && f.trusted.check === 'on' ? 'An email code' : null;
    all.push({
      id: 'password',
      of: 'password',
      words: 'Your password',
      gets: second || mail ? [] : ['see', 'change sign-in'],
      stops: stops ?? mail,
      close: second || mail ? null : close,
    });
  }
  // Somebody who holds an unlocked device is in already. What a second step still keeps from them is another way in.
  const factor = f.factors.authenticator.on ? LOCK.authenticator : f.passkeys.passkeys.length > 0 ? LOCK.passkey : null;
  all.push({
    id: 'device',
    of: 'device',
    words: 'This device, unlocked',
    gets: factor ? ['see', 'trade'] : ['see', 'trade', 'change sign-in'],
    stops: factor,
    close: null,
  });
  // A freeze stops every trade and every new lock. A new password still goes over the mail, or with the old one: that is how its owner gets back in.
  if (frozen)
    return all.map((one) => ({ ...one, close: null, ...(one.of === 'device' ? { gets: ['see'] as const, stops: 'The freeze' } : {}) }));
  return all;
}

// ---------------------------------------------------------------- who is signed in

export function devices(sessions: Facts['sessions'], trusted: Facts['trusted']): Devices {
  const list: Device[] = byFamily(sessions.sessions).map((one) => ({
    id: one.familyId,
    name: nameOf(one.userAgent ?? one.device),
    here: one.isCurrent,
    signedIn: true,
    trustedUntil: null,
    used: time(one.lastUsedAt) ?? 0,
    country: one.country && !/^(XX|T1|ZZ)$/.test(one.country) ? one.country : null,
    unseen: false,
  }));
  // What a device may do at the next sign-in, and whether anybody said "that was me", is kept for the device and not for the sign-in.
  for (const one of trusted.devices)
    if (one.trustedUntil || one.newSignIn)
      list.push({
        id: `known:${one.id}`,
        name: nameOf(one.label),
        here: one.current,
        signedIn: false,
        trustedUntil: time(one.trustedUntil),
        used: time(one.lastSeenAt) ?? 0,
        country: null,
        unseen: one.newSignIn && !one.current,
      });
  return {
    list,
    waiting: trusted.waiting.map((one) => ({
      id: one.flowId,
      name: nameOf(one.label),
      at: time(one.createdAt) ?? 0,
      until: time(one.expiresAt) ?? 0,
    })),
  };
}

// ---------------------------------------------------------------- open, frozen, or broken into

const WHY = {
  compromise: 'You froze it because someone may have had access.',
  temporary: 'You froze it for a break.',
  personal: 'You froze it.',
} as const;
/** Only these two lift a freeze. */
export const canUnfreeze = (f: Pick<Facts['factors'], 'passkeys' | 'authenticator'>): boolean => f.passkeys.count > 0 || f.authenticator.on;
export const ONLY_SUPPORT = 'You have no passkey or authenticator. Without one, only Support can unfreeze your account.';
const TODO = {
  password: ['password', 'Change password'],
  second_factor: ['second step', 'Add a passkey or an authenticator'],
  devices: ['devices', 'Check your devices'],
  api_keys: ['keys', 'End keys you don’t recognize'],
  addresses: ['addresses', 'Check your saved addresses'],
} as const;
/** `closing` null: that isn't known, and then the standing says so. `factors` null: what they have isn't known, and then it names both ways. */
export function standing(
  freeze: Facts['freeze'],
  broken: Facts['broken'],
  factors: Parameters<typeof canUnfreeze>[0] | null,
  closing: Facts['closing'] | null = null,
): Standing {
  const limits: Limit[] = [];
  if (freeze.frozen)
    limits.push({
      kind: 'you froze it',
      words: WHY[freeze.reason ?? 'personal'],
      since: time(freeze.since),
      stops: ['trade', 'withdraw', 'make a key', 'change sign-in', 'add an address'],
      out:
        factors && !canUnfreeze(factors)
          ? { by: 'us', words: ONLY_SUPPORT, from: null, order: null }
          : {
              by: 'you',
              words: factors
                ? 'You can unfreeze it with your passkey or authenticator.'
                : 'Unfreezing needs a passkey or an authenticator. Without one, only Support can unfreeze your account.',
              from: null,
              order: { do: 'unfreeze' },
            },
    });
  const one = broken.case,
    on = closing?.closure?.status === 'requested' ? time(closing.closure.effectiveAt) : null;
  return {
    is: freeze.frozen ? 'frozen' : on === null ? 'open' : 'closing',
    limits,
    may: freeze.frozen ? ['sign in', 'close positions'] : ['sign in', 'trade', 'withdraw', 'close positions', 'change sign-in'],
    appeal: null,
    closing: closing === null ? undefined : on === null ? null : { on },
    brokenInto: one
      ? {
          since: time(one.openedAt) ?? 0,
          ended: { devices: one.sessionsEnded, keys: one.keysEnded },
          todo: one.checklist.map(({ item, doneAt }) => ({ what: TODO[item][0], words: TODO[item][1], done: time(doneAt) })),
          told: one.notes.map((note) => ({ at: time(note.createdAt) ?? 0, words: note.body })),
        }
      : null,
  };
}

// ---------------------------------------------------------------- what happened to it

type Event = ProcedureOutput<typeof IDENTITY_SECURITY_LOG>['events'][number];
const DID: Readonly<Record<Event['kind'], string>> = {
  account_made: 'Account made',
  email_verified: 'Email address confirmed',
  signed_in: 'Signed in',
  api_key_created: 'API key created',
  api_key_revoked: 'API key revoked',
  totp_added: 'Authenticator added',
  totp_removed: 'Authenticator removed',
  totp_replaced: 'Authenticator changed',
  recovery_codes_renewed: 'New recovery codes made',
  passkey_added: 'Passkey added',
  passkey_removed: 'Passkey removed',
  signin_method_added: 'Sign-in method added',
  signin_method_removed: 'Sign-in method removed',
  passkey_step_on: 'Passkey asked for at sign-in',
  passkey_step_off: 'Passkey no longer asked for at sign-in',
  wallet_recovery_started: 'Wallet recovery started',
  wallet_recovery_stopped: 'Wallet recovery stopped',
  wallet_recovery_done: 'Wallet recovery code used',
  password_changed: 'Password changed',
  anti_phishing_set: 'Anti-phishing code set',
  anti_phishing_cleared: 'Anti-phishing code removed',
  account_frozen: 'Account frozen',
  account_reactivated: 'Account unfrozen',
};
const BY: Readonly<Record<string, string>> = {
  password: 'with the password',
  email_code: 'with an email code',
  passkey: 'with a passkey',
  wallet: 'with a wallet',
};
export const happened = ({ events }: Facts['log']): readonly Happened[] =>
  events.map((one, at) => ({
    id: `${one.at} ${one.kind} ${at}`,
    at: time(one.at) ?? 0,
    words: one.kind === 'signed_in' && one.label && BY[one.label] ? `${DID.signed_in} ${BY[one.label]}` : DID[one.kind],
    by: 'you',
    device: one.userAgent ? nameOf(one.userAgent) : null,
  }));

// ---------------------------------------------------------------- keys for programs and agents

type OneKey = Facts['keys']['keys'][number];
/** When a key stopped working, and why. Null: it works. */
export function endedAt(key: Pick<OneKey, 'revoked' | 'revokedAt' | 'expiresAt'>, now: number): { at: number; words: string } | null {
  if (key.revoked) return { at: time(key.revokedAt) ?? 0, words: 'Ended' };
  const ends = time(key.expiresAt);
  return ends !== null && ends <= now ? { at: ends, words: 'Ran out' } : null;
}
const AREA: Readonly<Record<string, string>> = {
  identity: 'your profile',
  bank: 'your bank',
  notify: 'your notices',
  support: 'your messages to us',
  tax: 'your taxes',
  campaigns: 'your rewards',
  ops: 'operations',
  quant: 'your strategies',
  p2p: 'your P2P offers',
};
/** What a key may do, in words, from the permissions the service wrote on it. */
export function allowed(scopes: readonly string[]): readonly string[] {
  const more = scopes.filter((one) => !one.endsWith(':read'));
  if (!more.length) return ['only reads'];
  const others = [...new Set(more.filter((one) => one !== 'trade:write').map((one) => one.split(':')[0]!))];
  return [...(more.includes('trade:write') ? ['places orders'] : []), ...others.map((area) => `changes ${AREA[area] ?? area}`)];
}

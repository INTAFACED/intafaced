import { IDENTITY_ACCOUNT_CLOSURE_STATUS } from '@intafaced/contracts/identity-account-closure-procedures';
import { IDENTITY_ACCOUNT_COMPROMISED_MINE } from '@intafaced/contracts/identity-account-procedures';
import { IDENTITY_AUTH_SELF_FREEZE_STATUS } from '@intafaced/contracts/identity-auth-procedures';
import type { ApiClient } from '../../../shared/api';
import type { Limit, Standing } from '../../plug/person';
import type { Facts } from './facts';
import type { MakeOwn } from './reads';

const SLOW_MS = 60_000;
export function standingReads(own: MakeOwn, api: () => ApiClient) {
  const why = (what: string) => `${what} can’t be read right now.`;
  return {
    freeze: own(
      'freeze',
      (signal) => api().call(IDENTITY_AUTH_SELF_FREEZE_STATUS, undefined, { signal }),
      SLOW_MS,
      why('Whether it is frozen'),
    ),
    broken: own('broken', (signal) => api().call(IDENTITY_ACCOUNT_COMPROMISED_MINE, undefined, { signal }), SLOW_MS, why('The list')),
    closing: own(
      'closing',
      (signal) => api().call(IDENTITY_ACCOUNT_CLOSURE_STATUS, undefined, { signal }),
      SLOW_MS,
      why('Whether it closes'),
    ),
  };
}

export const time = (iso: string | null | undefined): number | null => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(at) ? null : at;
};
// ---------------------------------------------------------------- open, frozen, or broken into

const WHY = {
  compromise: 'You froze it because somebody may have got in.',
  temporary: 'You froze it for a break.',
  personal: 'You froze it.',
} as const;
const TODO = {
  password: ['password', 'Take a new password'],
  second_factor: ['second step', 'Add a passkey or an authenticator'],
  devices: ['devices', 'Look over your devices'],
  api_keys: ['keys', 'End the keys you don’t know'],
  addresses: ['addresses', 'Look over your saved addresses'],
} as const;
/** `closing` null: that isn't known, and then the standing says so. */
export function standing(
  freeze: Facts['freeze'],
  broken: Facts['broken'],
  mayAsk: number | null,
  closing: Facts['closing'] | null = null,
): Standing {
  const limits: Limit[] = [];
  if (freeze.frozen)
    limits.push({
      kind: 'you froze it',
      words: WHY[freeze.reason ?? 'personal'],
      since: time(freeze.since),
      stops: ['trade', 'withdraw', 'make a key', 'change sign-in', 'add an address'],
      out: {
        by: 'you',
        words: 'You can open it again with your passkey or your authenticator.',
        from: mayAsk,
        order: { do: 'unfreeze' },
      },
    });
  const one = broken.case,
    on = closing?.closure?.status === 'requested' ? time(closing.closure.effectiveAt) : null;
  return {
    is: freeze.frozen ? 'frozen' : on === null ? 'open' : 'closing',
    limits,
    may: freeze.frozen ? ['sign in'] : ['sign in', 'trade', 'withdraw', 'close positions', 'change sign-in'],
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

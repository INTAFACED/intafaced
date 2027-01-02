/** How somebody's account stands, which the door and every page ask. What their account page says beside it is in `facts.ts`. */
import type { Limit, Standing } from '../../plug/person';
import type { Facts } from './facts';

export const time = (iso: string | null | undefined): number | null => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(at) ? null : at;
};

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

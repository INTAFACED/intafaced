import { concat, keccak256, type Address, type Hex } from 'viem';
import { pqRefusal } from './pq-account.js';

/**
 * THE DAILY CAP ON RELAYER SENDS. The post-quantum account's relayer pays the gas of every call it sends, so
 * nothing reaches it uncounted: each signed call a person hands over takes one of this UTC day's sends, once per call
 * (the same signed call sent again is not counted again), before it is posted. Past the platform's cap, or past one
 * person's share of it, the relayer is not asked and the call refuses `protocol.pq_relay_spent`. The cap is the owner's
 * setting (`PROTOCOL_PQ_RELAY_SENDS_PER_DAY`); blank, the post-quantum account is not set up at all.
 */

const PQ_RELAY_SPENT = 'protocol.pq_relay_spent' as const;

/** The UTC day a send is counted in, `YYYY-MM-DD`. */
export const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

/** One person's share of the day's sends: a tenth of the cap, at least one, and below the cap when the cap allows. */
export function perPersonRelaySends(cap: number): number {
  if (cap <= 1) return cap;
  return Math.min(cap - 1, Math.max(1, Math.floor(cap / 10)));
}

export interface RelaySendTake {
  /** Which limit refused this send (`cap` = the platform's day, `person` = this person's share); absent when taken. */
  readonly refusedBy?: 'cap' | 'person';
  /** The day's count after the call. */
  readonly count: number;
}

export interface RelaySendStore {
  /**
   * Counts `key` on `day` unless it is already counted there, refusing when the day already holds `cap` sends or `userId`
   * already holds `perPerson`. Two calls at once never both take the last place.
   */
  take(input: { key: string; userId: string; day: string; at: Date }, cap: number, perPerson: number): Promise<RelaySendTake>;
}

/** The business key a send is counted under: the person and the exact call the relayer would send. */
export const relaySendKey = (userId: string, call: { to: Address; data: Hex }) =>
  `pq-relay:${userId}:${keccak256(concat([call.to, call.data]))}`;

export interface RelayCapDeps {
  store: RelaySendStore;
  /** The day's cap on sends, from the owner's setting. */
  cap: number;
}

/** Takes one of today's relayer sends for `userId`'s `call`, or refuses `protocol.pq_relay_spent`; nothing is sent then. */
export async function takeRelaySend(
  deps: RelayCapDeps,
  input: { userId: string; call: { to: Address; data: Hex }; now: Date },
): Promise<void> {
  const day = dayOf(input.now);
  const perPerson = perPersonRelaySends(deps.cap);
  const took = await deps.store.take(
    { key: relaySendKey(input.userId, input.call), userId: input.userId, day, at: input.now },
    deps.cap,
    perPerson,
  );
  if (took.refusedBy === 'person')
    throw pqRefusal(
      'TOO_MANY_REQUESTS',
      PQ_RELAY_SPENT,
      `your ${perPerson} network-fee-paid sends for today (UTC) are used up; nothing was sent. Try again tomorrow.`,
    );
  if (took.refusedBy === 'cap')
    throw pqRefusal(
      'TOO_MANY_REQUESTS',
      PQ_RELAY_SPENT,
      `today's ${deps.cap} network-fee-paid sends (UTC) are used up; nothing was sent. Try again tomorrow.`,
    );
}

/**
 * `PROTOCOL_PQ_RELAY_SENDS_PER_DAY`, read once at boot: a whole number of at least 1, or blank (unset: the post-quantum
 * account is not set up). Anything else refuses to boot.
 */
export function relayCapFromSetting(raw: string | undefined): number | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  if (!/^[1-9]\d{0,6}$/.test(value))
    throw new Error('PROTOCOL_PQ_RELAY_SENDS_PER_DAY must be a whole number of at least 1. Refusing to boot.');
  return Number(value);
}

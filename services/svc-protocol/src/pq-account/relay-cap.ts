import { concat, keccak256, type Address, type Hex } from 'viem';
import { pqRefusal } from './pq-account.js';

const PQ_RELAY_SPENT = 'protocol.pq_relay_spent' as const;

export const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

export function perPersonRelaySends(cap: number): number {
  if (cap <= 1) return cap;
  return Math.min(cap - 1, Math.max(1, Math.floor(cap / 10)));
}

export interface RelaySendTake {
  readonly refusedBy?: 'cap' | 'person';
  readonly count: number;
}

export interface RelaySendStore {
  take(input: { key: string; userId: string; day: string; at: Date }, cap: number, perPerson: number): Promise<RelaySendTake>;
}

export const relaySendKey = (userId: string, call: { to: Address; data: Hex }) =>
  `pq-relay:${userId}:${keccak256(concat([call.to, call.data]))}`;

export interface RelayCapDeps {
  store: RelaySendStore;
  cap: number;
}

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

export function relayCapFromSetting(raw: string | undefined): number | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  if (!/^[1-9]\d{0,6}$/.test(value))
    throw new Error('PROTOCOL_PQ_RELAY_SENDS_PER_DAY must be a whole number of at least 1. Refusing to boot.');
  return Number(value);
}

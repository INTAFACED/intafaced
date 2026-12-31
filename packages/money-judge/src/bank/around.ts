import { createHash } from 'node:crypto';
import { z } from 'zod';
import { at, door, parsed, yes, type Door } from './wires.js';

/** Whom the bank asks about a person: whether they are who they are, and whether they have shut their own account. */
export interface Identity extends Door {
  /** Shut by themselves, or by the lock that a stolen phone calls for. */
  readonly frozen: Set<string>;
  readonly locked: Set<string>;
  /** Every time that somebody's account was shut, in the order in which it happened. `until` is null while it still is. */
  readonly times: Map<string, { since: number; until: number | null }[]>;
}
const DAY_MS = 86_400_000;
/** Whatever was, was a day earlier: a night has gone by. */
export const aDayOlder = ({ times }: Identity): void => {
  for (const all of times.values())
    for (const one of all) [one.since, one.until] = [one.since - DAY_MS, one.until === null ? null : one.until - DAY_MS];
};
const CAN = ['custody_crypto', 'custody_fiat', 'transfer_crypto', 'transfer_fiat', 'trade_crypto'];
export async function identity(): Promise<Identity> {
  const [frozen, locked] = [new Set<string>(), new Set<string>()];
  const since = '2026-12-31T00:00:00.000Z';
  const times = new Map<string, { since: number; until: number | null }[]>();
  const opened = await door(async ({ path }) => {
    const url = new URL(path, 'http://identity');
    const [, about, who = ''] = /^\/internal\/([a-z-]+)\/(.+)$/.exec(decodeURIComponent(url.pathname)) ?? [];
    switch (about ?? url.pathname) {
      case '/trpc/kyc.gates.read': {
        const userId = at(parsed(url.searchParams.get('input') ?? '{}'), 'userId');
        const capabilities = CAN.map((capability) => ({ capability, state: 'active' }));
        return yes({ result: { data: { userId, mapped: true, capabilities } } });
      }
      case 'account':
        return yes({ userId: who, status: 'active', kycTier: 'full', archived: false });
      case 'security-lock': {
        const is = locked.has(who);
        const [lockedAt, unlocksAt] = is ? [since, '2099-01-01T00:00:00.000Z'] : [null, null];
        return yes({ userId: who, locked: is, lockedAt, setBy: is ? 'self' : null, unlockRequestedAt: null, unlocksAt });
      }
      case 'self-freeze':
        return yes({ userId: who, frozen: frozen.has(who), since: frozen.has(who) ? since : null });
      case 'account-pause': {
        const last = times.get(who)?.at(-1);
        const changedAt = last ? new Date(last.until ?? last.since).toISOString() : null;
        return yes({ userId: who, now: frozen.has(who) || locked.has(who), changedAt });
      }
      case 'bank-freezes': {
        const intervals = (times.get(who) ?? []).map((one) => ({
          sinceMs: String(one.since),
          untilMs: one.until === null ? null : String(one.until),
        }));
        return yes({ userId: who, observedMs: String(Date.now()), intervals });
      }
      case 'handle':
        return yes({ userId: who, handle: `user_${who.slice(0, 6)}` });
      case 'extra-controls':
        return yes({ userId: who, controls: [], allowance: null });
      default:
        return { status: 404, text: '{}' };
    }
  });
  return { ...opened, frozen, locked, times };
}

/** The ledger is asked only whether anything may be booked at all. */
export const ledger = (): Promise<Door> =>
  door(async ({ path }) => (path.startsWith('/trpc/balances') ? { status: 200, text: '[]' } : yes({ postingEnabled: true })));

export const TOKEN = '0x000000000000000000000000000000000000d011';
const CALL = z.object({ id: z.unknown(), method: z.string(), params: z.array(z.unknown()).default([]) });
const word = (n: bigint): string => `0x${n.toString(16).padStart(64, '0')}`;
/** A test network on which nobody ever pays anything. The beta's own loop writes the balances of filled accounts into it. */
export function network(): Promise<Door> {
  const [gas, holds, slots] = [new Map<string, string>(), new Map<string, bigint>(), new Map<string, string>()];
  const says = (method: string, [first, second, third]: readonly unknown[]): unknown => {
    const one = String(first).toLowerCase();
    switch (method) {
      case 'web3_clientVersion':
        return 'anvil/0.2.0';
      case 'eth_blockNumber':
        return '0x1';
      case 'eth_getLogs':
        return [];
      case 'eth_getCode':
        return '0x6001';
      case 'eth_getBalance':
        return gas.get(one) ?? '0x0';
      case 'anvil_setBalance':
        gas.set(one, String(second));
        return null;
      case 'eth_call':
        return word(holds.get(`0x${String(at(first, 'data')).toLowerCase().slice(-40)}`) ?? 0n);
      case 'web3_sha3': {
        const slot = `0x${createHash('sha256').update(one).digest('hex')}`;
        slots.set(slot, `0x${one.slice(26, 66)}`);
        return slot;
      }
      case 'eth_getStorageAt':
        return word(0n);
      case 'anvil_setStorageAt': {
        const who = slots.get(String(second).toLowerCase());
        if (who !== undefined) holds.set(who, BigInt(String(third)));
        return null;
      }
      default:
        return null;
    }
  };
  return door(async ({ body }) => {
    const { id, method, params } = CALL.parse(parsed(body));
    return yes({ jsonrpc: '2.0', id, result: says(method, params) });
  });
}

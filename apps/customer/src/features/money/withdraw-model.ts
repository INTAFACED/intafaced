import { parseAmount } from '../../shared/money';

export type AmountCheck = 'empty' | 'invalid' | 'zero' | 'tooMuch' | 'unknown' | 'ok';

export function checkAmount(input: string, available: string | null): AmountCheck {
  const typed = input.trim();
  if (!typed) return 'empty';
  let value: bigint;
  try {
    if (!/^\d+(\.\d+)?$/.test(typed)) return 'invalid';
    value = parseAmount(typed);
  } catch {
    return 'invalid';
  }
  if (value <= 0n) return 'zero';
  if (available === null) return 'unknown';
  try {
    return value > parseAmount(available) ? 'tooMuch' : 'ok';
  } catch {
    return 'unknown';
  }
}

export function shortenAddress(address: string): string {
  const clean = address.trim();
  return clean.length <= 14 ? clean : `${clean.slice(0, 6)}…${clean.slice(-4)}`;
}

export type Cooling = { state: 'ends' | 'ended'; at: string } | { state: 'unset' };

export function coolingOf(row: { coolingOffEndsAt: string | null }, now: number): Cooling {
  const end = row.coolingOffEndsAt === null ? Number.NaN : Date.parse(row.coolingOffEndsAt);
  if (row.coolingOffEndsAt === null || !Number.isFinite(end)) return { state: 'unset' };
  return { state: end > now ? 'ends' : 'ended', at: row.coolingOffEndsAt };
}

export type EntryCheck = 'ok' | 'empty' | 'invalid';
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const hasControl = (value: string) => [...value].some((ch) => ch.charCodeAt(0) <= 0x1f);
export function checkAddress(input: string): EntryCheck {
  const value = input.trim();
  if (!value) return 'empty';
  return EVM_ADDRESS.test(value) ? 'ok' : 'invalid';
}
export function checkLabel(input: string): EntryCheck {
  if (!input.trim()) return 'empty';
  return input.trim() === input && input.length <= 64 && !hasControl(input) ? 'ok' : 'invalid';
}
export function checkTag(input: string): EntryCheck {
  if (input === '') return 'ok';
  return input.trim() === input && input.length <= 64 && !hasControl(input) ? 'ok' : 'invalid';
}

export type SavedAddressState = 'pending' | 'cooling' | 'active' | 'blocked' | 'archived';

export function shownState(state: SavedAddressState, cooling: 'ends' | 'ended' | 'unset'): SavedAddressState {
  if (state !== 'active' && state !== 'cooling') return state;
  return cooling === 'ends' ? 'cooling' : cooling === 'unset' ? 'blocked' : 'active';
}

export const SAVED_STATE_WORDS = {
  pending: 'aStatePending',
  cooling: 'aStateCooling',
  active: 'aStateActive',
  blocked: 'aStateBlocked',
  archived: 'aStateArchived',
} as const satisfies Record<SavedAddressState, string>;

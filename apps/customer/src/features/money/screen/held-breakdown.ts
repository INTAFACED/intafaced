import { add, dec, str, sumOf, type Scaled } from '../../../data/decimal';
import type { Decimal, Loadable } from '../../../data';
import type { BalanceEntry } from '../../../data/derive';
import type { LockSplit, NamedAccount } from './portfolio-source';

type SpacesState = 'known' | 'waiting' | 'unavailable' | 'not-in-amount';

export interface Spaces {
  state: SpacesState;
  byAsset: ReadonlyMap<string, Scaled>;
}

export interface Held {
  available: Decimal | null;
  inOrders: Decimal | null;
  locked: Decimal | null;
  claims: LockSplit['claims'];
  inSpaces: Decimal | null;
  adds: boolean | null;
}

export function spacesFor(accounts: Loadable<NamedAccount[]>, source: 'server' | 'derived'): Spaces {
  if (source === 'derived') return { state: 'not-in-amount', byAsset: new Map() };
  if (accounts.status === 'empty') return { state: 'known', byAsset: new Map() };
  if (accounts.status === 'loading') return { state: 'waiting', byAsset: new Map() };
  if (accounts.status !== 'ready') return { state: 'unavailable', byAsset: new Map() };
  const balances = accounts.data.map((account) => ({ asset: account.asset, balance: dec(account.balance) }));
  if (balances.some((row) => row.balance === null)) return { state: 'unavailable', byAsset: new Map() };
  const grouped = new Map<string, Scaled[]>();
  for (const row of balances) grouped.set(row.asset, [...(grouped.get(row.asset) ?? []), row.balance!]);
  return { state: 'known', byAsset: new Map([...grouped].map(([asset, values]) => [asset, sumOf(values)])) };
}

export function heldFor(
  asset: string,
  amount: Decimal,
  balance: BalanceEntry | undefined,
  spaces: Spaces,
  locks?: Record<string, LockSplit> | undefined,
): Held {
  const inSpaces: Scaled | null = spaces.state === 'known' ? (spaces.byAsset.get(asset) ?? 0n) : null;
  const split = locks === undefined ? undefined : (locks[asset] ?? { available: '0', inOrders: '0', locked: '0', claims: [] });
  const free = dec(split ? split.available : balance?.free);
  const used = dec(split ? split.inOrders : balance?.used);
  const lockedAmount = split ? dec(split.locked) : 0n;
  const total = dec(amount);
  const held = free === null || used === null || lockedAmount === null ? null : add(add(free, used), lockedAmount);
  const adds =
    held === null || total === null
      ? null
      : spaces.state === 'not-in-amount'
        ? held === total
        : inSpaces === null
          ? null
          : add(held, inSpaces) === total;
  return {
    available: split ? split.available : (balance?.free ?? null),
    inOrders: split ? split.inOrders : (balance?.used ?? null),
    locked: split ? split.locked : null,
    claims: split ? split.claims : [],
    inSpaces: inSpaces === null ? null : str(inSpaces),
    adds,
  };
}

export function allAdd(held: readonly Held[]): boolean | null {
  const checked = held.filter((row) => row.adds !== null);
  return checked.length === 0 ? null : checked.every((row) => row.adds === true);
}

/**
 * One public account in both rooms. Home borrows it, the desk shows the same one, and whoever closes it in one room has closed it in the other. An
 * account is told apart by its reading: read again it is another one, and nothing that was asked about the last one belongs to it.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Known, Live, Plug } from '../plug.ts';
import type { CopyNow, CopyPart, Found, Looks } from '../plug/copy.ts';
import { still } from './known.ts';
import { useLive, usePart } from './use-live.ts';

/** Only for this page: where the account comes from stands in no address and in nothing that is kept. */
export const readingOf = (found: Found): string =>
  [found.address ?? 'borrowed', found.at, found.here, found.dollars, found.trades.length].join('|');

/** One word in every room. Whose the one is that we lend, nobody is told. What stands at an address that they pasted is public there. */
export const accountWord = (address: string | null): string => (address ? 'Public account' : 'Borrowed account');
export const lookOnlyWords = (address: string | null): string =>
  `This is a ${accountWord(address).toLowerCase()}. You can look at it, not trade it.`;

/** What somebody signed in only looks at now, or null. While it stands, nothing of their own is sent. */
export function lookedAt(now: Live<CopyNow> | undefined): (Extract<CopyNow, { at: 'read' }> & { readonly looks: Looks }) | null {
  const is = now?.read();
  if (!is || !('value' in is) || is.value.at !== 'read') return null;
  const { looks } = is.value;
  return looks ? { ...is.value, looks } : null;
}

interface Rooms {
  /** The reading that a signed-in person looks at on Home. What a visitor read is always the one they look at. */
  shown: string | null;
  /** The reading that somebody closed. Our service still has it, and no room shows it again. */
  left: string | null;
}
const NONE: Rooms = { shown: null, left: null };
const rooms = new WeakMap<CopyPart, Rooms>();
const watchers = new Set<() => void>();
const put = (copy: CopyPart, next: Rooms): void => {
  rooms.set(copy, next);
  for (const tell of watchers) tell();
};
const watch = (onChange: () => void): (() => void) => {
  watchers.add(onChange);
  return () => void watchers.delete(onChange);
};
const roomsOf = (copy: CopyPart | undefined): Rooms => (copy && rooms.get(copy)) ?? NONE;

/** Home shows this reading now. */
export function showReading(copy: CopyPart, found: Found): void {
  const key = readingOf(found);
  if (roomsOf(copy).shown !== key) put(copy, { shown: key, left: null });
}
/** Closed in one room, so it is closed in both. It sends nothing: a signed-in person's own account was never touched by it. */
export function leaveReading(copy: CopyPart, found: Found): void {
  put(copy, { shown: null, left: readingOf(found) });
}
/** Whether this reading was closed, in whichever room. */
export function useLeftReading(copy: CopyPart | undefined, now: CopyNow | null | undefined): boolean {
  const left = useSyncExternalStore(watch, () => roomsOf(copy).left);
  return left !== null && now?.at === 'read' && readingOf(now.found) === left;
}

const NOTHING_READ: Live<CopyNow> = still<CopyNow>({ is: 'known', value: { at: 'none' }, at: 0 });
/** The reading that stands in the rooms now, or null while they show the person's own account. */
function standing(now: Known<CopyNow>, { shown, left }: Rooms): Found | null {
  const state = 'value' in now && now.value.at === 'read' ? now.value : null;
  if (!state) return null;
  const key = readingOf(state.found);
  return key !== left && (!!state.visiting || key === shown) ? state.found : null;
}
/** The desk of the account that was borrowed, or null while it is the person's own desk. */
export function useBorrowed(plug: Plug): Plug | null {
  // The list of markets says whether accounts can be read here at all, so once it is there this looks again.
  usePart(plug.markets, (all) => all.length > 0);
  const copy = plug.copy,
    now = useLive(copy?.now ?? NOTHING_READ),
    is = useSyncExternalStore(
      watch,
      useCallback(() => roomsOf(copy), [copy]),
    ),
    found = standing(now, is);
  return useMemo(() => (found && copy?.desk ? copy.desk(plug, found) : null), [found, copy, plug]);
}
/** The same outside a screen: the account that somebody only looks at while they ask. On the borrowed desk it is that desk itself. */
export function borrowedNow(plug: Plug): Plug | null {
  if (plug.mode === 'watching') return plug;
  const { copy } = plug,
    found = copy ? standing(copy.now.read(), roomsOf(copy)) : null;
  return found && copy?.desk ? copy.desk(plug, found) : null;
}

/** What becomes of a looked-at account's trades before the newest ones. */
export const OLDER = { coming: 'Reading older ones', missing: 'Older ones can’t be read right now' } as const;
/** Among the newest ones no trade closed. Whether an older one did, nobody knows yet. */
export const NONE_CLOSED_YET = {
  coming: 'Closed trades are still being read. The newest fills are here already.',
  missing: 'Closed trades can’t be read right now. The newest fills are here, and we keep asking.',
} as const;

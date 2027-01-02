/**
 * Our pages beside the app that Search and the account can open: what each does, in a few words. One that doesn't run isn't there. While nobody knows
 * which of them run, each is still found and says that, and nothing opens.
 */
import type { Live } from '../plug.ts';
import type { NextDoor } from '../plug/next-door.ts';
import type { Place } from './command/rows.ts';

export interface PageNextDoor {
  readonly name: string;
  readonly title: string;
  readonly does: string;
  /** Null: it can't be opened now, and `off` says why. */
  readonly open: (() => void) | null;
  readonly off: string | null;
}
const PAGES = [
  {
    name: 'record',
    title: 'A trader’s record',
    does: 'what a public address really made, after every fee',
    called: ['track record', 'trader record'],
    also: 'proof verify history address results signed csv pdf tax file',
  },
  {
    name: 'payouts',
    title: 'Payout desk',
    does: 'a whole list of people, sent at once from your own wallet',
    called: ['payout', 'payouts', 'payroll'],
    also: 'salary wages team many people list bulk firm usdc',
  },
  {
    name: 'desks',
    title: 'Partner desk',
    does: 'your group trades, and you earn a part of the fee',
    called: ['partner', 'partners', 'partner link'],
    also: 'earn commission refer referral affiliate invite community leader',
  },
] as const;

const CHECKING = 'Checking whether this is open…';
const UNREAD = 'We can’t check right now whether this is open. We keep trying.';

/** An answer that is no longer sure opens nothing: a press could lead to a page that isn't there. */
const those = (rooms: Live<readonly NextDoor[]> | undefined) => {
  if (!rooms) return [];
  const now = rooms.read();
  if (now.is !== 'known') return PAGES.map((one) => ({ ...one, open: null, off: now.is === 'loading' ? CHECKING : UNREAD }));
  // The payout desk is a room of the app by now. Where that runs, its page beside the app is no second way to the same thing: desks opened there stay there.
  const isHere = now.value.some((room) => room.name === 'firm-payouts');
  return PAGES.flatMap((one) => {
    if (isHere && one.name === 'payouts') return [];
    const page = now.value.find((room) => room.name === one.name)?.page;
    return page ? [{ ...one, open: () => void window.open(page, '_blank', 'noopener,noreferrer'), off: null }] : [];
  });
};
export const pagesNextDoor = (rooms: Live<readonly NextDoor[]> | undefined): readonly PageNextDoor[] => those(rooms);
export const placesNextDoor = (rooms: Live<readonly NextDoor[]> | undefined): readonly Place[] =>
  those(rooms).map(({ name, title, does, called, also, open, off }) => ({
    id: `next-door-${name}`,
    title,
    called,
    also,
    now: () => `${does[0]!.toUpperCase()}${does.slice(1)}.`,
    kind: 'room',
    go: () => open?.(),
    ...(off ? { off } : {}),
  }));

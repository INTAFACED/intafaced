import { isHiddenPath } from '../../../app/feature-registry';
import { bankPath } from '../../../app/rooms/money';

// The bank's rooms people can open. The ones the beta hides wait in git at the tag before-purge-2026-12-22 until their
// turn (project-state decision PR #5314; that the hidden bank parts wait there too: project-state decision PR #5326).
export const bankRooms = ['Overview', 'Spaces', 'Cards'] as const;
export const bankLabels = {
  Overview: 'nav.overview',
  Spaces: 'nav.spaces',
  Cards: 'nav.cards',
} as const;
export const bankRoomHref = (room: (typeof bankRooms)[number]) => bankPath(room.toLowerCase() as Lowercase<typeof room>);
export const shownBankRooms = (current?: string) => bankRooms.filter((room) => room === current || !isHiddenPath(bankRoomHref(room)));

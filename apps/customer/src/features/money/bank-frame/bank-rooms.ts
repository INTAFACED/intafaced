import { isHiddenPath } from '../../../app/feature-registry';
import { bankPath } from '../../../app/rooms/money';

// The bank's rooms people can open. The others wait in git at the tag before-purge-2026-12-22.
export const bankRooms = ['Overview', 'Spaces', 'Cards'] as const;
export const bankLabels = {
  Overview: 'nav.overview',
  Spaces: 'nav.spaces',
  Cards: 'nav.cards',
} as const;
export const bankRoomHref = (room: (typeof bankRooms)[number]) => bankPath(room.toLowerCase() as Lowercase<typeof room>);
export const shownBankRooms = (current?: string) => bankRooms.filter((room) => room === current || !isHiddenPath(bankRoomHref(room)));

import { isHiddenPath } from '../../../app/feature-registry';
import { bankPath } from '../../../app/rooms/money';

export const bankRooms = ['Spaces'] as const;
export const bankLabels = {
  Spaces: 'nav.spaces',
} as const;
export const bankRoomHref = (room: (typeof bankRooms)[number]) => bankPath(room.toLowerCase() as Lowercase<typeof room>);
export const shownBankRooms = (current?: string) => bankRooms.filter((room) => room === current || !isHiddenPath(bankRoomHref(room)));

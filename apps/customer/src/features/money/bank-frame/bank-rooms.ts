import { isHiddenPath } from '../../../app/feature-registry';
import { bankPath } from '../../../app/rooms/money';

export const bankRooms = ['Overview', 'Spaces', 'Transfers', 'Earn', 'Loans', 'Cards', 'Ramps', 'Analytics', 'Business'] as const;
export const bankLabels = {
  Overview: 'nav.overview',
  Spaces: 'nav.spaces',
  Transfers: 'nav.transfers',
  Earn: 'nav.earn',
  Loans: 'nav.loans',
  Cards: 'nav.cards',
  Ramps: 'nav.ramps',
  Analytics: 'nav.analytics',
  Business: 'nav.business',
} as const;
export const bankRoomHref = (room: (typeof bankRooms)[number]) => bankPath(room.toLowerCase() as Lowercase<typeof room>);
export const shownBankRooms = (current?: string) => bankRooms.filter((room) => room === current || !isHiddenPath(bankRoomHref(room)));

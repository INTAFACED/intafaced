import type { OfferHours } from '../plug/rooms/shop.ts';

/** Indonesia's three times, by how many minutes they are ahead of UTC. */
export const ZONES = { '420': 'Jakarta time', '480': 'Bali time', '540': 'Papua time' } as const;
/** The one this device lives by. Elsewhere it is Bali's, and the page says so. */
export const zoneHere = (minutes = -new Date().getTimezoneOffset()): OfferHours['zone'] =>
  minutes === 420 ? '420' : minutes === 540 ? '540' : '480';
export const hoursSay = ({ from, to, zone }: OfferHours): string => (from === to ? 'all day' : `${from} to ${to}, ${ZONES[zone]}`);

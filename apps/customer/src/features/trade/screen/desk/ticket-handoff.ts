import { navigate } from '../../../../app/location';
import type { VenueMarket } from '../../venue-api';
import type { TicketFill } from '../futures/VenueTicket';

export interface TicketWanted {
  side: 'buy' | 'sell';
  fill?: TicketFill | undefined;
}
interface Held extends TicketWanted {
  symbol: string;
  at: number;
}

const HELD_MS = 20_000;
const KEPT_IN_ADDRESS = ['layout', 'deskLink'] as const;

let held: Held | null = null;

export function deskHrefOf({ kind, symbol }: Pick<VenueMarket, 'kind' | 'symbol'>, from: 'spot' | 'perpetual', search: string): string {
  const query = new URLSearchParams();
  if (kind === 'spot' && from === 'spot') {
    const now = new URLSearchParams(search);
    for (const name of KEPT_IN_ADDRESS) {
      const value = now.get(name);
      if (value) query.set(name, value);
    }
  }
  if (kind !== 'spot') query.set('symbol', symbol);
  const path = kind === 'spot' ? `/trade/spot/${encodeURIComponent(symbol)}` : '/trade/futures';
  return query.size > 0 ? `${path}?${query.toString()}` : path;
}

export function openDeskOn(market: Pick<VenueMarket, 'kind' | 'symbol'>, from: 'spot' | 'perpetual', wanted?: TicketWanted): void {
  held = wanted
    ? { side: wanted.side, fill: wanted.fill && { ...wanted.fill, review: false }, symbol: market.symbol, at: Date.now() }
    : null;
  navigate(deskHrefOf(market, from, location.search));
}

export const ticketWantedOn = (symbol: string): TicketWanted | null =>
  held !== null && held.symbol === symbol && Date.now() - held.at < HELD_MS ? held : null;

export function ticketAnswered(wanted: TicketWanted): void {
  if (held === wanted) held = null;
}

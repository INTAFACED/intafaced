import { DESK_BOOK_DEPTH } from '../../desk/VenueMarketData';
import { useVenueBook } from '../../../venue/live-reads';

export function usePricesLate(symbol: string): boolean {
  const { failure } = useVenueBook(symbol, DESK_BOOK_DEPTH);
  return failure?.reason === 'unreachable';
}

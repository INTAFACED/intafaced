import { fmtPrice, useVenueTickers } from '../../../../data';
import { useVenueTape } from '../../venue/live-reads';
import { TAPE_ROWS } from '../desk/VenueMarketData';

export function PositionLast({ symbol, tick }: { symbol: string; tick: string | null }) {
  const tickers = useVenueTickers();
  const tape = useVenueTape(symbol, TAPE_ROWS);
  const ticked = tickers.status === 'ready' ? (tickers.data.value[symbol]?.last ?? null) : null;
  return <>{fmtPrice(ticked ?? tape.data?.value[0]?.price ?? null, tick)}</>;
}

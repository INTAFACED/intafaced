/**
 * The positions table's Last column (S29): the venue ticker's last trade, else the newest print on the market's tape,
 * the read the desk's chart and tape show (issue 14398: a perpetual's ticker carries no last trade, so the column was a
 * dash beside a chart showing the fresh print). A dash only while neither has one.
 */
import { fmtPrice, useVenueTickers } from '../../../data';
import { useVenueTape } from '../../../features/trade/venue/live-reads';
import { TAPE_ROWS } from '../desk/VenueMarketData';

export function PositionLast({ symbol, tick }: { symbol: string; tick: string | null }) {
  const tickers = useVenueTickers();
  const tape = useVenueTape(symbol, TAPE_ROWS);
  const ticked = tickers.status === 'ready' ? (tickers.data.value[symbol]?.last ?? null) : null;
  return <>{fmtPrice(ticked ?? tape.data?.value[0]?.price ?? null, tick)}</>;
}

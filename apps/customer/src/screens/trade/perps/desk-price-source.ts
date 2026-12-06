/**
 * The price the desk chart's bars are built from (J-charts-desk-01 #6), as the Charts room offers it: last trade, best
 * bid or mark. Last is the venue's candles; Mark is the venue's published mark history (`/venue/price-history`, the
 * room's own read); Bid has no series anywhere, so it is refused at once. A source the market does not serve (a spot
 * market has no mark) is refused with its reason, and the chart stays on last trade. The pick belongs to one market.
 */
import { useState } from 'react';
import { BASIS_UNPUBLISHED, PRICE_BASES, PUBLISHED_BASES, type PriceBasis } from '../../charts/chart-style';
import { useMarkCandles } from '../../charts/mark-candles';
import type { ChartInterval } from '../chart/candles';
import type { Candle } from '../../../data/types';

export { BASIS_UNPUBLISHED, PRICE_BASES, type PriceBasis };

/** Why a picked source is not drawn: nobody publishes it, or the venue answered no series for this market. */
export type SourceRefusal = { basis: PriceBasis; why: 'unpublished' | 'unserved' | 'failed' };

export interface DeskPriceSource {
  /** The source the chart draws now. */
  basis: PriceBasis;
  /** The mark candles while Mark is drawn; null on last trade or while they are read. */
  bars: readonly Candle[] | null;
  /** Mark is picked and its candles are still being read. */
  reading: boolean;
  refusal: SourceRefusal | null;
  pick: (basis: PriceBasis) => void;
}

/** Whether a source has a series any market may serve: Last from the candles, Mark from the venue's mark history. */
export const servable = (basis: PriceBasis): boolean => PUBLISHED_BASES.includes(basis) || basis === 'mark';

export function useDeskPriceSource(symbol: string, interval: ChartInterval, limit: number): DeskPriceSource {
  const [picked, setPicked] = useState<{ symbol: string; basis: PriceBasis; refused: PriceBasis | null }>({
    symbol,
    basis: 'last',
    refused: null,
  });
  const mine = picked.symbol === symbol ? picked : { symbol, basis: 'last' as const, refused: null };
  const markWanted = mine.basis === 'mark';
  const mark = useMarkCandles(symbol, interval, markWanted, limit);
  const markRefusal: SourceRefusal | null = !markWanted
    ? null
    : mark.status === 'refused' || mark.status === 'empty'
      ? { basis: 'mark', why: 'unserved' }
      : mark.status === 'error'
        ? { basis: 'mark', why: 'failed' }
        : null;
  const basis: PriceBasis = markWanted && !markRefusal ? 'mark' : 'last';
  const refusal = markRefusal ?? (mine.refused ? { basis: mine.refused, why: 'unpublished' as const } : null);
  return {
    basis,
    bars: basis === 'mark' && mark.status === 'ready' ? mark.data : null,
    reading: basis === 'mark' && mark.status === 'loading',
    refusal,
    pick: (next) => setPicked(servable(next) ? { symbol, basis: next, refused: null } : { symbol, basis: 'last', refused: next }),
  };
}

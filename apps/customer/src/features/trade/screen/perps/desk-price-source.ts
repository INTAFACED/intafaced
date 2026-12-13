import { useState } from 'react';
import { BASIS_UNPUBLISHED, PRICE_BASES, PUBLISHED_BASES, type PriceBasis } from '../../../charts';
import { useMarkCandles } from '../../../charts';
import type { ChartInterval } from '../chart/candles';
import type { Candle } from '../../../../data/types';

export { BASIS_UNPUBLISHED, PRICE_BASES };

type SourceRefusal = { basis: PriceBasis; why: 'unpublished' | 'unserved' | 'failed' };

export interface DeskPriceSource {
  basis: PriceBasis;
  bars: readonly Candle[] | null;
  reading: boolean;
  refusal: SourceRefusal | null;
  pick: (basis: PriceBasis) => void;
}

const servable = (basis: PriceBasis): boolean => PUBLISHED_BASES.includes(basis) || basis === 'mark';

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

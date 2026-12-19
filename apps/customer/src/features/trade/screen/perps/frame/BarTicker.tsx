import { useMemo } from 'react';
import { Button } from '@intafaced/ui/lit';
import { fmtPrice, useVenueTickers, venuePrices } from '../../../../../data';
import type { VenueMarket } from '../../../venue-api';
import { majorsFirst } from '../markets-logic';
import { Change } from '../wings/parts';
import { wingsCopy } from '../wings/wings-copy';

const SHOWN = 8;

export function BarTicker({ perps, choose }: { perps: readonly VenueMarket[]; choose: (symbol: string) => void }) {
  const { t } = wingsCopy.useCopy();
  const tickers = useVenueTickers();
  const prices = useMemo(() => venuePrices(tickers), [tickers]);
  return (
    <div className="dz-ticker" role="group" aria-label={t('Market wing')}>
      {majorsFirst(perps)
        .slice(0, SHOWN)
        .map((market) => (
          <Button
            key={market.symbol}
            tone="bare"
            className="dz-ticker-key"
            aria-label={t('Choose market', { symbol: market.symbol })}
            onClick={() => choose(market.symbol)}
          >
            <b>{market.baseAsset}</b>
            <span className="lt-num">{fmtPrice(market.mark.known ? market.mark.value : null, market.tickSize)}</span>
            <Change ratio={prices.status === 'ready' ? (prices.data[market.symbol]?.changePct24h ?? null) : null} />
          </Button>
        ))}
    </div>
  );
}

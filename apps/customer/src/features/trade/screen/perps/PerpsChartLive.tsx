import { memo } from 'react';
import { displayAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import { newestPrintMs } from '../../../charts';
import { useVenueTape } from '../../venue/live-reads';
import { useUnverified } from '../../venue/public-reads';
import type { SharedRead } from '../../venue/shared-read';
import { ReadProblem } from '../../venue/VenueKit';
import { TAPE_ROWS } from '../desk/VenueMarketData';
import { perpsChartCopy } from './chart-copy';

export interface NewestTrade {
  readonly symbol: string;
  readonly ms: number;
}

export const LastPrice = memo(function LastPrice({
  symbol,
  otherwise,
  onNewest,
}: {
  symbol: string;
  otherwise: string | undefined;
  onNewest: (newest: NewestTrade) => void;
}) {
  const { t } = perpsChartCopy.useCopy();
  const tape = useVenueTape(symbol, TAPE_ROWS);
  const last = tape.data?.value[0];
  const newestMs = newestPrintMs(tape.data?.value);
  useWhenSet(newestMs === null ? null : `${symbol}:${Math.floor(newestMs / 1000)}`, () => {
    if (newestMs !== null) onNewest({ symbol, ms: newestMs });
  });
  const price = last?.price ?? otherwise;
  return (
    <span
      className="chart-price"
      aria-label={t('Last price')}
      title={t('Last price')}
      data-testid="perps-chart-last"
      data-trade-id={last?.tradeId}
      data-none={price ? undefined : ''}
    >
      {price ? displayAmount(price) : t('No print')}
    </span>
  );
});

export const ChartReadProblem = memo(function ChartReadProblem({
  symbol,
  venueName,
  failure,
  reload,
  offersRetry,
}: {
  symbol: string;
  venueName: string;
  failure: SharedRead<unknown>['failure'];
  reload: () => void;
  offersRetry: boolean;
}) {
  const unverified = useUnverified();
  const tape = useVenueTape(symbol, TAPE_ROWS);
  return (
    <ReadProblem
      failure={failure ?? (unverified ? null : tape.failure)}
      venueName={venueName}
      retry={offersRetry ? (failure ? reload : tape.reload) : undefined}
    />
  );
});

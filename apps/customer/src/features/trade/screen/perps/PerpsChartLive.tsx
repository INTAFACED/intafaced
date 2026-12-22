import { memo } from 'react';
import { UNKNOWN } from '../../../../data';
import { displayAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import { newestPrintMs } from '../../../charts';
import { useVenueTape } from '../../venue/live-reads';
import { useUnverified } from '../../venue/public-reads';
import type { SharedRead } from '../../venue/shared-read';
import { ReadProblem } from '../../venue/VenueKit';
import { TAPE_ROWS } from '../desk/VenueMarketData';
import { perpsChartCopy } from './chart-copy';
import { useSaidForTheDesk } from './read-problem';

export interface NewestTrade {
  readonly symbol: string;
  readonly ms: number;
}

export const LastPrice = memo(function LastPrice({
  symbol,
  otherwise,
  named,
  onNewest,
}: {
  symbol: string;
  otherwise: string | undefined;
  named: boolean;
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
  if (!named)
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
  const reading = !price && !tape.failure && !tape.data;
  const isClose = !last && !!otherwise;
  return (
    <span className="chart-price" title={t(isClose ? 'Close price' : 'Last price')} data-none={price || reading ? undefined : ''}>
      {price || reading ? <span className="chart-price-name">{t(isClose ? 'Close' : 'Last')} </span> : null}
      <span data-testid="perps-chart-last" data-trade-id={last?.tradeId}>
        {price ? displayAmount(price) : reading ? UNKNOWN : t(tape.failure ? 'Last unavailable' : 'No trades')}
      </span>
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
  const everywhere = useSaidForTheDesk(tape.failure);
  const saidInHead = offersRetry && !failure && !everywhere;
  if (saidInHead) return null;
  return (
    <ReadProblem
      failure={failure ?? (unverified ? null : tape.failure)}
      venueName={venueName}
      retry={offersRetry ? (failure ? reload : tape.reload) : undefined}
    />
  );
});

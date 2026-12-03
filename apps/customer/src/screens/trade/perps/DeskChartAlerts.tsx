import { useMemo } from 'react';
import { useSession } from '../../../features/session/session';
import type { ApiClient } from '../../../shared/api';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { AlertLevels } from '../../charts/alerts/ChartAlerts';
import { alertsOnVenueMarket } from '../../charts/alerts/chart-alerts';
import type { ChartHost } from '../../charts/chart-host';
import { useDeskAlerts } from './desk-alerts-read';

interface Props {
  host: ChartHost | null;
  market: VenueMarket;
  /** The person's chart setting: the levels on the chart. Off, the alerts stay set and listed in the alerts panel. */
  levels: boolean;
}

/** The signed-in person's price alerts on this market, as the full chart draws them: a level each, dragged to move it. */
export function DeskChartAlerts(props: Props) {
  const { api, userId } = useSession();
  return userId ? <SignedIn {...props} api={api} userId={userId} /> : null;
}

function SignedIn({ host, market, levels, api, userId }: Props & { api: ApiClient; userId: string }) {
  const { data, reload } = useDeskAlerts(api, userId);
  const shown = useMemo(() => alertsOnVenueMarket(data?.items ?? [], market.symbol, userId), [data, market.symbol, userId]);
  return (
    <AlertLevels
      host={host}
      market={{ quote: market.quoteAsset, tickSize: market.tickSize }}
      shown={shown}
      reload={reload}
      levels={levels}
      listed={false}
    />
  );
}

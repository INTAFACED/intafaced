import { useMemo } from 'react';
import { useSession } from '../../../session';
import type { ApiClient } from '../../../../shared/api';
import type { VenueMarket } from '../../venue-api';
import { AlertLevels } from '../../../charts';
import { alertsOnVenueMarket } from '../../../charts';
import type { ChartHost } from '../../../charts';
import { useDeskAlerts } from './desk-alerts-read';

interface Props {
  host: ChartHost | null;
  market: VenueMarket;
  levels: boolean;
}

export function DeskChartAlerts(props: Props) {
  const { api, userId } = useSession();
  return userId ? <SignedIn {...props} api={api} userId={userId} /> : null;
}

function SignedIn({ host, market, levels, api, userId }: Props & { api: ApiClient; userId: string }) {
  const { data, reload } = useDeskAlerts(api, userId);
  const shown = useMemo(() => (data ? alertsOnVenueMarket(data.items, market.symbol, userId) : []), [data, market.symbol, userId]);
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

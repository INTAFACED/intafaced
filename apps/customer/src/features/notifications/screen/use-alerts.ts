import { useMemo } from 'react';
import { z } from 'zod';
import { useSession } from '../../session';
import type { ApiResult } from '../../../shared/api';
import { useKept } from '../../../shared/kept';
import { held, useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { listAlerts, type AlertEvaluation, type PriceAlert } from './notify-api';
import { marketRow } from '@intafaced/contracts/customer-screens-notifications-use-alerts';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;
export type AlertsState =
  { status: 'loading' } | { status: 'failed'; failure: Failure } | { status: 'ready'; items: PriceAlert[]; evaluation: AlertEvaluation };

export function useAlerts() {
  const { api, userId } = useSession();
  const { resource, reload } = useResource<{ items: PriceAlert[]; evaluation: AlertEvaluation }>(
    userId
      ? async (signal) => {
          const result = await listAlerts(api, signal);
          if (!result.ok) return result;
          const items = result.data.items.filter(
            (row, index, all) => row.userId === userId && all.findIndex((other) => other.id === row.id) === index,
          );
          return { ok: true, data: { items, evaluation: result.data.evaluation } };
        }
      : held,
    `notify-alerts:${keyOf(api, userId)}`,
  );
  const answer = useKept(resource.status === 'loading' ? null : resource);
  const state = useMemo<AlertsState>(
    () =>
      answer === null
        ? { status: 'loading' }
        : answer.status === 'ready'
          ? { status: 'ready', ...answer.data }
          : { status: 'failed', failure: answer.failure },
    [answer],
  );
  return { state, reload };
}

export interface AlertMarket {
  id: string;
  symbol: string;
  label: string;
  quote: string;
  tickSize: string | null;
}
export type MarketsState =
  { status: 'loading' } | { status: 'failed' } | { status: 'ready'; markets: AlertMarket[]; tradable: AlertMarket[] };

type ListedMarket = z.infer<typeof marketRow>;

export function tradableAlertMarkets(rows: readonly ListedMarket[]): AlertMarket[] {
  return listedAlertMarkets(
    rows.filter(
      (row) => row.orderable === true && (row.lifecycle ? row.lifecycle.state === 'OPEN' : true) && (row.listing ?? 'open') === 'open',
    ),
  );
}

function listedAlertMarkets(rows: readonly ListedMarket[]): AlertMarket[] {
  return rows
    .filter((row) => row.spot !== false && row.paper !== true)
    .map((row) => ({
      id: row.id,
      symbol: row.symbol ?? `${row.base}/${row.quote}`,
      label: `${row.base}/${row.quote}`,
      quote: row.quote,
      tickSize: row.precision?.price ?? null,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function useListedMarkets(wanted: boolean) {
  const { api, userId } = useSession();
  const { resource } = useResource<ListedMarket[]>(
    userId && wanted ? (signal) => api.rest('/markets', z.array(marketRow), { query: { limit: 500 }, signal }) : held,
    `notify-alert-markets:${keyOf(api, userId)}:${wanted}`,
  );
  return useKept(resource.status === 'loading' ? null : resource);
}

export type OwnMarket = Pick<AlertMarket, 'id' | 'symbol' | 'tickSize'>;
export type OwnMarketsState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; markets: readonly OwnMarket[] };

export function useOwnMarkets(wanted: boolean): OwnMarketsState {
  const answer = useListedMarkets(wanted);
  return useMemo<OwnMarketsState>(
    () =>
      answer === null
        ? { status: 'loading' }
        : answer.status === 'ready'
          ? {
              status: 'ready',
              markets: answer.data.map((row) => ({
                id: row.id,
                symbol: row.symbol ?? `${row.base}/${row.quote}`,
                tickSize: row.precision?.price ?? null,
              })),
            }
          : { status: 'failed' },
    [answer],
  );
}

export function useAlertMarkets(): MarketsState {
  const answer = useListedMarkets(true);
  return useMemo<MarketsState>(
    () =>
      answer === null
        ? { status: 'loading' }
        : answer.status === 'ready'
          ? { status: 'ready', markets: listedAlertMarkets(answer.data), tradable: tradableAlertMarkets(answer.data) }
          : { status: 'failed' },
    [answer],
  );
}

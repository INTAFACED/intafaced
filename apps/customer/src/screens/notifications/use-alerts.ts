import { useMemo } from 'react';
import { z } from 'zod';
import { useSession } from '../../features/session/session';
import type { ApiResult } from '../../shared/api';
import { useKept } from '../../shared/kept';
import { held, useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { listAlerts, type AlertEvaluation, type PriceAlert } from './notify-api';
import { marketRow } from '@intafaced/contracts/customer-screens-notifications-use-alerts';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;
export type AlertsState =
  { status: 'loading' } | { status: 'failed'; failure: Failure } | { status: 'ready'; items: PriceAlert[]; evaluation: AlertEvaluation };

/** The signed-in person's alerts. Another account's rows and repeated ids are dropped, never shown. */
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
  // Read again (`reload`, or a new session), it keeps what is on screen while the new answer comes.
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
  /** The market's symbol ("BTC/USDT"), which its price is read under. */
  symbol: string;
  label: string;
  quote: string;
  /** The price step, so the price beside the form lines up with the market's; null when the listing carries none. */
  tickSize: string | null;
}
export type MarketsState =
  | { status: 'loading' }
  | { status: 'failed' }
  /** `markets` names every listed spot market, so a saved alert on a paused one keeps its name; `tradable` is what a new alert may pick. */
  | { status: 'ready'; markets: AlertMarket[]; tradable: AlertMarket[] };

type ListedMarket = z.infer<typeof marketRow>;

/**
 * The markets an alert can watch: real spot markets that take an order now, as the trade list counts them (orderable,
 * open, and neither announced nor delisted). A paused, halted, upcoming, delisting or delisted market is left out.
 */
export function tradableAlertMarkets(rows: readonly ListedMarket[]): AlertMarket[] {
  return listedAlertMarkets(
    rows.filter(
      (row) => row.orderable === true && (row.lifecycle ? row.lifecycle.state === 'OPEN' : true) && (row.listing ?? 'open') === 'open',
    ),
  );
}

/** Every real spot market listed, tradable or not, by name. */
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

/** The markets an alert can watch (`tradableAlertMarkets`). Read once when the page opens. */
export function useAlertMarkets(): MarketsState {
  const { api, userId } = useSession();
  const { resource } = useResource<ListedMarket[]>(
    userId ? (signal) => api.rest('/markets', z.array(marketRow), { query: { limit: 500 }, signal }) : held,
    `notify-alert-markets:${keyOf(api, userId)}`,
  );
  const answer = useKept(resource.status === 'loading' ? null : resource);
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

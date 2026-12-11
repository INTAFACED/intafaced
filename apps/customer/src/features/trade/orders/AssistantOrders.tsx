import { useMemo } from 'react';
import type { ApiResult } from '../../../shared/api';
import { displayAmount } from '../../../shared/money';
import { EmptyState } from '@intafaced/ui/lit';
import { FailureNote } from '../../../shared/failure-note';
import { held, useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { WaitingRows } from './orders-parts';
import { useSession } from '../../session';
import { venueApi, type VenueKeptOrder } from '../venue-api';
import type { OrdersT } from './orders-copy';

/** The most pages of kept orders read per wallet; past it the list says only the first ones are read. */
export const ASSISTANT_ORDER_PAGES = 20;

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type State =
  | { status: 'loading' }
  | { status: 'off' }
  | { status: 'failed'; failure: Refusal }
  | { status: 'ready'; rows: VenueKeptOrder[]; partial: number | null };
type Read = Extract<State, { status: 'off' | 'ready' }>;

/** The assistant's orders among what the door kept on one wallet's accounts: those whose origin names an agent key, newest first. */
export function assistantOrders(kept: readonly VenueKeptOrder[]): VenueKeptOrder[] {
  return kept.filter((o) => o.origin?.startsWith('agent:')).reverse();
}

const VENUE_STATUS: Record<
  string,
  'venuePending' | 'venueOpen' | 'venuePartlyFilled' | 'venueFilled' | 'venueCanceled' | 'venueRejected' | 'venueExpired'
> = {
  pending: 'venuePending',
  open: 'venueOpen',
  partially_filled: 'venuePartlyFilled',
  filled: 'venueFilled',
  canceled: 'venueCanceled',
  rejected: 'venueRejected',
  expired: 'venueExpired',
};

function statusWords(row: VenueKeptOrder, t: OrdersT): string {
  if (row.state === 'unknown') return t('keptUnknown');
  if (row.state === 'refused') return t('keptRefused');
  if (row.state === 'not_sent') return t('keptNotSent');
  const key = row.order ? VENUE_STATUS[row.order.status] : undefined;
  return key ? t(key) : (row.order?.status ?? t('keptUnknown'));
}

/** Every wallet's kept orders through the door, wallet by wallet, each wallet's newest first; `off` when the door is off. */
async function readAssistantOrders(venue: ReturnType<typeof venueApi>, signal: AbortSignal): Promise<ApiResult<Read>> {
  const accounts = await venue.agentAccounts(signal);
  if (!accounts.ok) return accounts.code === 'trade.user_venue_off' ? { ok: true, data: { status: 'off' } } : accounts;
  const owners = [...new Set(accounts.data.accounts.map((a) => a.owner.toLowerCase()))];
  // Wallet by wallet, each wallet's newest first: the door's record gives an order's keep order, not a time to merge by.
  const rows: VenueKeptOrder[] = [];
  let partial: number | null = null;
  for (const owner of owners) {
    const kept: VenueKeptOrder[] = [];
    let cursor: string | undefined;
    for (let page = 0; ; page += 1) {
      if (page === ASSISTANT_ORDER_PAGES) {
        partial = (partial ?? 0) + kept.length;
        break;
      }
      const read = await venue.keptOrders(owner, cursor, signal);
      if (!read.ok) return read;
      kept.push(...read.data.orders);
      if (!read.data.nextCursor) break;
      cursor = read.data.nextCursor;
    }
    rows.push(...assistantOrders(kept));
  }
  return { ok: true, data: { status: 'ready', rows, partial } };
}

/**
 * Orders by your assistant, on `/trade/orders` (J-agents-21 #7): every order the person's own outside assistant placed
 * with its agent key on its agent account, read from the venue through the person's door and tagged "by your
 * assistant". Read only: nothing here signs, sends or cancels.
 */
export function AssistantOrders({ t, revision }: { t: OrdersT; revision: number }) {
  const { api, userId } = useSession();
  const venue = useMemo(() => venueApi(api), [api]);
  const { resource } = useResource(
    (signal): Promise<ApiResult<Read>> => (userId ? readAssistantOrders(venue, signal) : held()),
    `assistant-orders:${keyOf(venue, userId, revision)}`,
  );
  const state: State =
    resource.status === 'ready' ? resource.data : resource.status === 'failed' ? { status: 'failed', failure: resource.failure } : resource;

  return (
    <section data-testid="assistant-orders" aria-labelledby="assistant-orders-title" className="lt-stack">
      <h3 id="assistant-orders-title">{t('assistantTitle')}</h3>
      <p className="lt-hint">{t('assistantLead')}</p>
      {state.status === 'loading' ? <WaitingRows label={t('assistantLoading')} /> : null}
      {state.status === 'off' ? <p className="lt-hint">{t('assistantOff')}</p> : null}
      {state.status === 'failed' ? <FailureNote result={state.failure} /> : null}
      {state.status === 'ready' && state.rows.length === 0 ? <EmptyState title={t('assistantNone')} /> : null}
      {state.status === 'ready' && state.rows.length > 0 ? (
        <div className="lt-table-scroll">
          <table className="lt-table">
            <thead>
              <tr>
                <th scope="col">{t('colMarket')}</th>
                <th scope="col">{t('colSide')}</th>
                <th scope="col">{t('colAmount')}</th>
                <th scope="col">{t('colFilled')}</th>
                <th scope="col">{t('colAvgPrice')}</th>
                <th scope="col">{t('colStatus')}</th>
                <th scope="col">{t('colPlacedBy')}</th>
              </tr>
            </thead>
            <tbody>
              {state.rows.map((row) => (
                <tr key={row.actionKey} data-venue-client-order-id={row.venueClientOrderId ?? ''} data-action-key={row.actionKey}>
                  <td data-label={t('colMarket')}>{row.order?.symbol ?? t('notKnown')}</td>
                  <td data-label={t('colSide')}>{row.order ? (row.order.side === 'buy' ? t('sideBuy') : t('sideSell')) : t('notKnown')}</td>
                  <td className="lt-num" data-label={t('colAmount')}>
                    {row.order ? displayAmount(row.order.amount) : t('notKnown')}
                  </td>
                  <td className="lt-num" data-label={t('colFilled')}>
                    {row.order ? displayAmount(row.order.filled) : t('notKnown')}
                  </td>
                  <td className="lt-num" data-label={t('colAvgPrice')}>
                    {row.order?.averagePrice ? displayAmount(row.order.averagePrice) : t('notKnown')}
                  </td>
                  <td data-label={t('colStatus')} data-order-status={row.order?.status ?? row.state}>
                    {statusWords(row, t)}
                  </td>
                  <td data-label={t('colPlacedBy')}>
                    <span className="lt-chip" data-placed-by="assistant">
                      {t('byAssistant')}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {state.status === 'ready' && state.partial !== null ? (
        <p className="lt-hint">{t('assistantMore', { count: String(state.partial) })}</p>
      ) : null}
    </section>
  );
}

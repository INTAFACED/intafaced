import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { navigate } from '../../../app/location';
import { compare, dec, ratio, str, sub, times, toFixedString } from '../../../data/decimal';
import { fmtPct } from '../../../data/format';
import type { ApiResult } from '../../../shared/api';
import { displayAmount } from '../../../shared/money';
import { unitOf } from '../screen/records/figures';
import { usePreferences } from '../../../shared/preferences';
import { held, useResource } from '../../../shared/resource';
import { stamp } from '../../../shared/time';
import { TRADE_HISTORY_HREF } from '../../../shared/trade-history';
import { Button, DataTable, EmptyState, Failure, Loading, Page } from '../../../shared/ui';
import { useSession } from '../../session';
import { useVenueMode } from '../use-venue-mode';
import { sendOneCancel } from '../screen/futures/cancel-one';
import { useOrderDrop } from '../screen/futures/order-drop';
import {
  heldReadSeconds,
  type VenueFill,
  type VenueHistoryPage,
  type VenueHistoryQuery,
  type VenueLiquidation,
  type VenueOrder,
  type VenueOrderOrigin,
  type VenueOrderRecord,
  type VenueBestPrices,
  type VenueUp,
} from '../venue-api';
import {
  AsOfLine,
  OutcomeLine,
  VENUE_POLL_MS,
  heldKeys,
  orderPrice,
  useVenueActions,
  useVenueApi,
  word,
  type ActionResult,
} from '../venue/VenueKit';
import { READS_HELD } from '../venue/poll';
import { useVenueRead } from '../venue/shared-read';
import { RowGone, useStillRows } from '../venue/still-rows';
import { venueCopy } from '../venue/venue-copy';
import { groupVenueFillsByOrder } from '../venue/venue-fill-groups';
import { ProductSwitch } from './FuturesOrdersRoom';
import { whyEnded, whyKey } from './venue-order-reason';
import { venueOrdersCopy } from './venue-orders-copy';
import { readVenueParams, type VenueHistoryParams, type VenueOrdersView } from './venue-orders-address';
import { EmptyFills } from './orders-parts';
import { ordersCopy } from './orders-copy';
import { AssistantOrders } from './AssistantOrders';
import { fromMarket } from './orders-records-math';
import { ordersRecordsCopy } from './orders-records-copy';
import './orders.css';
import { ButtonLink, DateInput, Field, Segmented } from '@intafaced/ui/lit';
import { deskName } from '../venue/desk-name';
import { useAlikeNames } from '../venue/live-listing';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

/** The wallet's own reader says a read is held, but not for how long, so the page picks its own wait. */
const HELD_ASK_AGAIN_SECONDS = 5;

function limitWaitSeconds(failure: Refusal): number | null {
  return failure.code === READS_HELD ? HELD_ASK_AGAIN_SECONDS : heldReadSeconds(failure);
}

function askAgainAfterLimit(failure: Refusal): number | null {
  const seconds = limitWaitSeconds(failure);
  return seconds === null ? null : seconds * 1000;
}

function ReadFailure({
  failure,
  retry,
  asksAgain = true,
  polledMs,
}: {
  failure: Refusal;
  retry: () => void;
  asksAgain?: boolean;
  polledMs?: number;
}) {
  const { t } = venueOrdersCopy.useCopy();
  const seconds = limitWaitSeconds(failure);
  if (seconds === null) return <Failure result={failure} retry={retry} />;
  return (
    <div className="lt-refusal" role="status" data-testid="venue-orders-held">
      <h3 className="lt-refusal-title">{t('heldTitle')}</h3>
      <p className="lt-refusal-body">
        {t(asksAgain ? 'heldAsksAgain' : 'heldRefresh', { count: polledMs === undefined ? seconds : polledMs / 1000 })}
      </p>
      <Button variant="secondary" onClick={retry}>
        {t('refresh')}
      </Button>
    </div>
  );
}

/** External: How the records room lays the orders out: the chosen order in its side pane, and the market each open order waits against. */
export type OrdersLayout = {
  readonly side: HTMLElement | null;
  readonly chosen: string | null;
  readonly pricesOf: (symbol: string) => VenueBestPrices | undefined;
};

const orderHref = (id: string) => `/trade/orders/${id}`;
const isChosen = (id: string | null | undefined, records: OrdersLayout | undefined) =>
  Boolean(id && records?.chosen && records.chosen.toLowerCase() === id.toLowerCase());
const VENUE_ORIGINS: readonly VenueOrderOrigin[] = ['user', 'stop', 'take_profit', 'liquidation', 'adl'];
const ORDER_LABEL = /^[A-Za-z0-9._:-]{1,36}$/;

function writeVenueParams(params: VenueHistoryParams): string {
  const out = new URLSearchParams({ product: 'venue' });
  if (params.view !== 'history') out.set('view', params.view);
  for (const key of ['side', 'status', 'origin', 'label', 'from', 'to', 'size'] as const) if (params[key] !== '') out.set(key, params[key]);
  return `?${out.toString()}`;
}

export function historyQuery(params: VenueHistoryParams, before: string | null): VenueHistoryQuery {
  const dayStart = (day: string, plus: number) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!m) return day;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + plus).toISOString();
  };
  const q: Record<string, string> = {};
  if (params.side) q.side = params.side;
  if (params.status) q.status = params.status;
  if (params.origin) q.origin = params.origin;
  if (params.label) q.label = params.label;
  if (params.from) q.from = dayStart(params.from, 0);
  if (params.to) q.to = dayStart(params.to, 1);
  if (params.size) q.limit = params.size;
  if (before) q.before = before;
  return q;
}

function orderOrigin(o: Pick<VenueOrder, 'origin' | 'trigger'>): VenueOrderOrigin {
  if (o.origin) return o.origin;
  if (o.trigger) return o.trigger.role === 'take_profit' ? 'take_profit' : 'stop';
  return 'user';
}

function originWord(t: ReturnType<typeof venueOrdersCopy.useCopy>['t'], origin: VenueOrderOrigin): string {
  return t(`origin_${origin}` as 'origin_user');
}

function useDayTime(): (iso: string) => string {
  const { timeZone } = usePreferences();
  return (iso: string) => stamp(iso, timeZone, Date.now(), true);
}

interface VenueRoomContext {
  readonly owner: string;
  readonly test: boolean;
  readonly venueName: string;
  readonly cancelsPerAction: number;
}

export function VenueOrdersRefusal() {
  const { t } = venueOrdersCopy.useCopy();
  const mode = useVenueMode();
  const { userId } = useSession();
  if (!userId)
    return (
      <Page eyebrow={t('eyebrow')} title={t('historyTitle')}>
        <EmptyState
          title={t('signedOutTitle')}
          action={
            <a className="lt-button lt-button-primary" href={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}>
              {t('signIn')}
            </a>
          }
        >
          {t('signedOutBody')}
        </EmptyState>
      </Page>
    );
  if (mode.mode === 'checking')
    return (
      <Page eyebrow={t('eyebrow')} title={t('historyTitle')}>
        <Loading label={t('historyTitle')} />
      </Page>
    );
  return (
    <Page eyebrow={t('eyebrow')} title={t('historyTitle')}>
      <EmptyState title={t('historyTitle')}>{t('venueOff')}</EmptyState>
    </Page>
  );
}

type HistoryState =
  | { status: 'loading' }
  | { status: 'refused'; words: string }
  | { status: 'failed'; failure: Refusal }
  | { status: 'ready'; rows: VenueHistoryPage['orders']; next: string | null; asOf: string; venueName?: string; loadingMore: boolean };

export function VenueOrdersPanel({
  path,
  owner,
  status,
  order = null,
  records,
}: {
  path: string;
  owner: string | null;
  status: VenueUp;
  order?: string | null;
  records?: OrdersLayout;
}) {
  useAlikeNames();
  const { t } = venueOrdersCopy.useCopy();
  const o = ordersCopy.useCopy().t;
  const url = new URL(path, location.origin);
  const params = useMemo(() => readVenueParams(url.search), [url.search]);
  const plain = !url.searchParams.has('product');
  const ctx: VenueRoomContext | null = owner
    ? { owner, test: status.test, venueName: status.venue.displayName, cancelsPerAction: status.cancelsPerAction ?? 0 }
    : null;
  const shows = ctx ? (
    <Segmented
      options={[
        { value: 'open', label: t('viewOpen') },
        { value: 'history', label: t('viewHistory') },
        { value: 'executions', label: t('viewExecutions') },
      ]}
      value={params.view}
      label={t('viewLabel')}
      onChange={(view) => navigate(`/trade/orders${writeVenueParams({ ...params, view: view as VenueOrdersView })}`, true)}
    />
  ) : null;
  const panel = (
    <div className="lt-stack orders-panel" data-testid="venue-orders-panel">
      {records ? (
        <div className="rec-switches">
          <ProductSwitch product="venue" />
          {shows}
        </div>
      ) : (
        <ProductSwitch product="venue" />
      )}
      {ctx ? (
        <>
          {records ? null : shows}
          {params.view === 'open' ? (
            <VenueOpenOrders ctx={ctx} records={records} />
          ) : params.view === 'executions' ? (
            <VenueExecutions ctx={ctx} records={records} />
          ) : (
            <VenueHistory path={path} ctx={ctx} records={records} />
          )}
        </>
      ) : (
        <EmptyState title={t('noneYet')}>{t('connectFirst')}</EmptyState>
      )}
      {plain ? <AssistantOrders t={o} revision={0} /> : null}
    </div>
  );
  return order === null ? (
    panel
  ) : (
    <VenueOrderSheet key={order.toLowerCase()} clientOrderId={order} owner={owner} status={status} list={panel} records={records} />
  );
}

const openRowKey = (o: VenueOrder) => o.venueClientOrderId ?? o.venueOrderId ?? `${o.symbol}:${o.price}`;
const NO_ORDERS: readonly VenueOrder[] = [];

function VenueOpenOrders({ ctx, records }: { ctx: VenueRoomContext; records?: OrdersLayout }) {
  const { owner, venueName, cancelsPerAction } = ctx;
  const { t } = venueOrdersCopy.useCopy();
  const r = ordersRecordsCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const api = useVenueApi();
  const { run } = useVenueActions(owner);
  const keysHeld = useMemo(() => heldKeys(owner), [owner]);
  const [cancelResult, setCancelResult] = useState<ActionResult | null>(null);
  const read = useVenueRead((signal) => api.openOrders(owner, signal), `o:${owner}`, VENUE_POLL_MS);
  const list = useRef<HTMLElement>(null);
  const still = useStillRows(list, read.data?.value ?? NO_ORDERS, openRowKey, { order: owner });

  const drop = useOrderDrop({
    owner,
    send: async (order, terms) => {
      const key = keysHeld.get(order.venueClientOrderId ?? '');
      const answer = await sendOneCancel({ run, owner, order, key, cancelsPerAction, terms });
      if (!answer) return;
      setCancelResult(answer);
      read.reload();
    },
  });

  return (
    <section data-testid="venue-open-orders" ref={list} {...still.list}>
      {still.says}
      <p className="lt-muted">{t('openLead')}</p>
      <OutcomeLine result={cancelResult} owner={owner} />
      {drop.review}
      {read.data === null && read.failure === null ? <Loading label={t('viewOpen')} /> : null}
      {read.failure !== null ? <ReadFailure failure={read.failure} retry={read.reload} polledMs={VENUE_POLL_MS} /> : null}
      {read.data !== null ? (
        read.data.value.length === 0 ? (
          <p className="lt-muted">{t('noneOpen')}</p>
        ) : (
          <>
            <DataTable
              label={t('viewOpen')}
              headers={[
                v('Venue'),
                v('Market'),
                v('Side'),
                v('Type'),
                v('Price'),
                ...(records ? [r('fromMarket')] : []),
                v('Amount'),
                v('Filled'),
                v('Locked'),
                t('origin'),
                v('Status'),
                '',
              ]}
              words={records ? [0, 1, 2, 3, 9, 10] : [0, 1, 2, 3, 8, 9]}
            >
              {still.rows.map((o) => {
                const gone = still.isGone(o);
                const origin = orderOrigin(o);
                const id = o.venueClientOrderId;
                const canCancel =
                  Boolean(id) &&
                  (o.status === 'open' || o.status === 'partially_filled') &&
                  origin !== 'liquidation' &&
                  Boolean((id && keysHeld.get(id)) || cancelsPerAction >= 1);
                return (
                  <tr
                    key={openRowKey(o)}
                    {...(gone ? { 'data-gone': '' } : { 'data-client-order-id': id ?? '' })}
                    data-chosen={isChosen(id, records) || undefined}
                  >
                    <td data-cell="venue">
                      {venueName || read.data?.venueId}
                      {gone ? <RowGone /> : null}
                    </td>
                    <td>{deskName(o.symbol)}</td>
                    <td>{word(v, 'side', o.side)}</td>
                    <td>{word(v, 'type', o.type)}</td>
                    <td className="lt-num">{displayAmount(orderPrice(o))}</td>
                    {records ? <FromMarket order={o} prices={records.pricesOf(o.symbol)} /> : null}
                    <td className="lt-num">{displayAmount(o.amount)}</td>
                    <td className="lt-num">{displayAmount(o.filled)}</td>
                    <td className="lt-num">{`${displayAmount(o.locked)} ${records ? unitOf(o.lockedAsset) : o.lockedAsset}`}</td>
                    <td data-cell="origin" data-origin={origin}>
                      {originWord(t, origin)}
                      {o.label ? (
                        <>
                          {' '}
                          <span data-cell="label">{o.label}</span>
                        </>
                      ) : null}
                    </td>
                    <td data-cell="status">{word(v, 'status', o.status)}</td>
                    <td data-cell="actions">
                      <span className="lt-actions">
                        {id ? (
                          <a
                            className="lt-link"
                            data-testid="venue-order-link"
                            href={orderHref(id)}
                            aria-current={isChosen(id, records) || undefined}
                          >
                            {t('open')}
                          </a>
                        ) : null}
                        {canCancel ? (
                          <Button variant="secondary" onClick={() => drop.cancel(o)}>
                            {v('Cancel')}
                          </Button>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </DataTable>
            <AsOfLine of={read.data} />
          </>
        )
      ) : null}
    </section>
  );
}

function VenueHistory({ path, ctx, records }: { path: string; ctx: VenueRoomContext; records?: OrdersLayout }) {
  const { owner, venueName } = ctx;
  const { t } = venueOrdersCopy.useCopy();
  const r = ordersRecordsCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const api = useVenueApi();
  const time = useDayTime();
  const search = new URL(path, location.origin).search;
  const params = useMemo(() => readVenueParams(search), [search]);
  const [round, setRound] = useState(0);
  const [draft, setDraft] = useState<{ base: string; value: string }>({ base: params.label, value: params.label });
  const labelDraft = draft.base === params.label ? draft.value : params.label;
  const labelBad = labelDraft.trim() !== '' && !ORDER_LABEL.test(labelDraft.trim());
  const key = `venue-history:${owner}:${search}:${round}`;
  const { resource } = useResource((signal) => api.orderHistory(owner, historyQuery(params, null), signal), key, askAgainAfterLimit);
  const [more, setMore] = useState<{ key: string; state: HistoryState } | null>(null);
  const refused = (failure: Refusal): HistoryState =>
    failure.code === 'trade.invalid_filter' || failure.code === 'trade.order_label_invalid'
      ? { status: 'refused', words: failure.message }
      : failure.code === 'trade.invalid_cursor'
        ? { status: 'refused', words: t('refusedCursor') }
        : { status: 'failed', failure };
  const first: HistoryState =
    resource.status === 'loading'
      ? { status: 'loading' }
      : resource.status === 'failed'
        ? refused(resource.failure)
        : {
            status: 'ready',
            rows: resource.data.orders,
            next: resource.data.next,
            asOf: resource.data.asOf,
            venueName: resource.data.venueName,
            loadingMore: false,
          };
  const state = more && more.key === key && resource.status === 'ready' ? more.state : first;
  const setState = (next: HistoryState) => setMore({ key, state: next });
  const set = (next: Partial<VenueHistoryParams>) => navigate(`/trade/orders${writeVenueParams({ ...params, ...next })}`, true);

  async function older() {
    if (state.status !== 'ready' || !state.next || state.loadingMore) return;
    setState({ ...state, loadingMore: true });
    const result = await api.orderHistory(owner, historyQuery(params, state.next));
    if (!result.ok) {
      setState(refused(result));
      return;
    }
    const seen = new Set(state.rows.map((r) => r.order.venueClientOrderId));
    const added = result.data.orders.filter((r) => !seen.has(r.order.venueClientOrderId));
    setState({
      status: 'ready',
      rows: [...state.rows, ...added],
      next: result.data.next,
      asOf: result.data.asOf,
      venueName: result.data.venueName ?? state.venueName,
      loadingMore: false,
    });
  }

  const select = (label: string, value: string, options: [string, string][], onChange: (value: string) => void) => (
    <label className="lt-field">
      <span>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const states = ['open', 'partially_filled', 'filled', 'canceled', 'rejected'];
  const shownVenue = (state.status === 'ready' ? state.venueName : undefined) || venueName;
  return (
    <section data-testid="venue-history">
      <p className="lt-muted">{t('historyLead')}</p>
      <div className="orders-filters" role="group" aria-label={t('historyTitle')}>
        {select(
          v('Side'),
          params.side,
          [
            ['', t('allStates')],
            ['buy', v('side_buy')],
            ['sell', v('side_sell')],
          ],
          (side) => set({ side }),
        )}
        {select(
          v('Status'),
          params.status,
          [['', t('allStates')], ...states.map((s): [string, string] => [s, word(v, 'status', s)])],
          (status) => set({ status }),
        )}
        {select(
          t('origin'),
          params.origin,
          [['', t('allStates')], ...VENUE_ORIGINS.map((o): [string, string] => [o, originWord(t, o)])],
          (origin) => set({ origin }),
        )}
        <label className="lt-field">
          <span>{t('from')}</span>
          <DateInput type="date" aria-label={t('from')} value={params.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="lt-field">
          <span>{t('to')}</span>
          <DateInput type="date" aria-label={t('to')} value={params.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
        {select(
          t('perPage'),
          params.size || '20',
          [
            ['20', '20'],
            ['50', '50'],
            ['100', '100'],
          ],
          (size) => set({ size }),
        )}
        <Field
          label={t('label')}
          value={labelDraft}
          maxLength={36}
          hint={labelBad ? undefined : t('labelHint')}
          error={labelBad ? t('refusedLabel') : undefined}
          onChange={(e) => setDraft({ base: params.label, value: e.target.value })}
        />
        <Button variant="secondary" disabled={labelBad} onClick={() => !labelBad && set({ label: labelDraft.trim() })}>
          {t('apply')}
        </Button>
      </div>
      {state.status === 'loading' ? <Loading label={t('historyTitle')} /> : null}
      {state.status === 'refused' ? (
        <div role="alert" className="lt-refusal">
          <strong>{t('refusedTitle')}</strong>
          <p>{state.words}</p>
        </div>
      ) : null}
      {state.status === 'failed' ? (
        <ReadFailure failure={state.failure} retry={() => setRound((n) => n + 1)} asksAgain={state === first} />
      ) : null}
      {state.status === 'ready' ? (
        state.rows.length === 0 ? (
          <p className="lt-muted">{t('none')}</p>
        ) : (
          <>
            <DataTable
              label={t('historyTitle')}
              headers={[
                t('placed'),
                v('Venue'),
                v('Market'),
                v('Side'),
                v('Type'),
                v('Price'),
                v('Amount'),
                v('Filled'),
                t('origin'),
                v('Status'),
                ...(records ? [r('why')] : []),
                '',
              ]}
              words={[0, 1, 2, 3, 4, 8, 9, 10]}
            >
              {state.rows.map(({ order: o, placedAt }) => {
                const origin = orderOrigin(o);
                return (
                  <tr
                    key={o.venueClientOrderId ?? o.venueOrderId ?? placedAt}
                    data-client-order-id={o.venueClientOrderId ?? ''}
                    data-chosen={isChosen(o.venueClientOrderId, records) || undefined}
                  >
                    <td>{time(placedAt)}</td>
                    <td data-cell="venue">{shownVenue}</td>
                    <td>{deskName(o.symbol)}</td>
                    <td>{word(v, 'side', o.side)}</td>
                    <td>{word(v, 'type', o.type)}</td>
                    <td className="lt-num">{displayAmount(orderPrice(o))}</td>
                    <td className="lt-num">{displayAmount(o.amount)}</td>
                    <td className="lt-num">{displayAmount(o.filled)}</td>
                    <td data-cell="origin" data-origin={origin}>
                      {originWord(t, origin)}
                      {o.label ? (
                        <>
                          {' '}
                          <span data-cell="label">{o.label}</span>
                        </>
                      ) : null}
                    </td>
                    <td data-cell="status">{word(v, 'status', o.status)}</td>
                    {records ? <td data-cell="why">{hasEnded(o) ? r(`why_${whyKey(o)}`) : ''}</td> : null}
                    <td>
                      {o.venueClientOrderId ? (
                        <a
                          className="lt-link"
                          data-testid="venue-order-link"
                          href={orderHref(o.venueClientOrderId)}
                          aria-current={isChosen(o.venueClientOrderId, records) || undefined}
                        >
                          {t('open')}
                        </a>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </DataTable>
            <p>{t('shownCount', { count: state.rows.length })}</p>
            {state.next ? (
              <Button variant="secondary" disabled={state.loadingMore} onClick={() => void older()}>
                {t('older')}
              </Button>
            ) : (
              <p className="lt-muted">{t('end')}</p>
            )}
            <AsOfLine asOf={state.asOf} />
          </>
        )
      ) : null}
    </section>
  );
}

type ExecutionRow =
  | { kind: 'trade'; at: string; fill: VenueFill }
  | { kind: 'liquidation'; at: string; symbol: string; side: 'buy' | 'sell'; part: VenueLiquidation['parts'][number] };

function VenueExecutions({ ctx, records }: { ctx: VenueRoomContext; records?: OrdersLayout }) {
  const { owner, venueName } = ctx;
  const { t } = venueOrdersCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const api = useVenueApi();
  const time = useDayTime();
  const [round, setRound] = useState(0);
  const { resource } = useResource(
    async (signal) => {
      const [fills, liqs] = await Promise.all([api.fills(owner, new Date(0).toISOString(), signal), api.liquidations(owner, signal)]);
      if (!fills.ok) return fills;
      const rows: ExecutionRow[] = fills.data.value.map((fill) => ({ kind: 'trade', at: fill.filledAt, fill }));
      if (liqs.ok) {
        for (const l of liqs.data.value) {
          const side = l.side === 'long' ? 'sell' : 'buy';
          for (const part of l.parts) rows.push({ kind: 'liquidation', at: part.liquidatedAt, symbol: l.symbol, side, part });
        }
      }
      rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      return { ok: true as const, data: { venueId: fills.data.venueId, asOf: fills.data.asOf, rows } };
    },
    `venue-executions:${owner}:${round}`,
    askAgainAfterLimit,
  );

  return (
    <section data-testid="venue-executions">
      <p className="lt-muted">{t('executionsLead')}</p>
      <p className="lt-muted">
        <a className="lt-link" data-testid="trade-history-link" href={TRADE_HISTORY_HREF}>
          {t('tradeHistoryLink')}
        </a>
      </p>
      {resource.status === 'loading' ? <Loading label={t('viewExecutions')} /> : null}
      {resource.status === 'failed' ? <ReadFailure failure={resource.failure} retry={() => setRound((n) => n + 1)} /> : null}
      {resource.status === 'ready' ? (
        resource.data.rows.length === 0 ? (
          <p className="lt-muted">{t('noneExecutions')}</p>
        ) : (
          <>
            <DataTable
              label={t('viewExecutions')}
              headers={[
                v('Time'),
                v('Venue'),
                v('Market'),
                t('kind'),
                v('Side'),
                v('Price'),
                v('Amount'),
                v('Role'),
                v('Venue fee'),
                v('Our builder fee'),
                v('Realised result'),
                t('order'),
              ]}
              words={[0, 1, 2, 3, 4, 7]}
            >
              {resource.data.rows.map((row) =>
                row.kind === 'trade' ? (
                  <tr key={`fill:${row.fill.fillId}`} data-fill={row.fill.fillId} data-client-order-id={row.fill.venueClientOrderId ?? ''}>
                    <td>{time(row.at)}</td>
                    <td data-cell="venue">{venueName || resource.data.venueId}</td>
                    <td>{deskName(row.fill.symbol)}</td>
                    <td data-cell="kind">{t('kindTrade')}</td>
                    <td>{word(v, 'side', row.fill.side)}</td>
                    <td className="lt-num" data-cell="price">
                      {displayAmount(row.fill.price)}
                    </td>
                    <td className="lt-num" data-cell="amount">
                      {displayAmount(row.fill.amount)}
                    </td>
                    <td data-cell="role">{word(v, 'role', row.fill.role)}</td>
                    <td className="lt-num" data-cell="venue-fee">{`${row.fill.venueFee} ${row.fill.feeAsset}`}</td>
                    <td className="lt-num" data-cell="builder-fee">{`${row.fill.builderFee} ${row.fill.feeAsset}`}</td>
                    <td className="lt-num" data-cell="realised">
                      {row.fill.realisedPnl ?? '—'}
                    </td>
                    <td>
                      {row.fill.venueClientOrderId ? (
                        <a
                          className="lt-link"
                          data-testid="venue-order-link"
                          href={orderHref(row.fill.venueClientOrderId)}
                          aria-current={isChosen(row.fill.venueClientOrderId, records) || undefined}
                        >
                          {t('open')}
                        </a>
                      ) : null}
                    </td>
                  </tr>
                ) : (
                  <tr key={`liq:${row.part.partId}`} data-part={row.part.partId}>
                    <td>{time(row.at)}</td>
                    <td data-cell="venue">{venueName || resource.data.venueId}</td>
                    <td>{deskName(row.symbol)}</td>
                    <td data-cell="kind">{t('kindLiquidation')}</td>
                    <td>{word(v, 'side', row.side)}</td>
                    <td className="lt-num" data-cell="price">
                      {displayAmount(row.part.price)}
                    </td>
                    <td className="lt-num" data-cell="amount">
                      {displayAmount(row.part.size)}
                    </td>
                    <td data-cell="role">{t('kindLiquidation')}</td>
                    <td className="lt-num" data-cell="venue-fee">{`${row.part.fee} ${row.part.feeAsset}`}</td>
                    <td className="lt-num" data-cell="builder-fee">{`0 ${row.part.feeAsset}`}</td>
                    <td className="lt-num" data-cell="realised">
                      {v('Not known')}
                    </td>
                    <td />
                  </tr>
                ),
              )}
            </DataTable>
            <p>{t('executionsCount', { count: resource.data.rows.length })}</p>
            <AsOfLine asOf={resource.data.asOf} />
          </>
        )
      ) : null}
    </section>
  );
}

type Read<T> = { status: 'loading' } | { status: 'failed'; failure: Refusal } | { status: 'ready'; data: T };

function percentOf(a: string, b: string): string | null {
  const share = ratio(dec(a)!, dec(b)!);
  return share === null ? null : toFixedString(times(share, dec('100')!), 2);
}

function VenueOrderSheet({
  clientOrderId,
  owner,
  status,
  list,
  records,
}: {
  clientOrderId: string;
  owner: string | null;
  status: VenueUp;
  list: ReactNode;
  records?: OrdersLayout;
}) {
  const { t } = venueOrdersCopy.useCopy();
  const titleId = useId();
  const sheet = (body: ReactNode) =>
    records ? (
      <>
        {list}
        {records.side
          ? createPortal(
              <section className="rec-picked rec-order" aria-labelledby={titleId} data-testid="venue-order-sheet">
                <header className="rec-picked-head">
                  <h2 id={titleId}>{t('detailTitle')}</h2>
                  <ButtonLink tone="quiet" size="sm" href="/trade/orders?product=venue" data-testid="venue-order-sheet-close">
                    {t('detailClose')}
                  </ButtonLink>
                </header>
                <div className="rec-order-body">{body}</div>
              </section>,
              records.side,
            )
          : null}
      </>
    ) : (
      <>
        {list}
        <section className="orders-sheet" role="dialog" aria-labelledby={titleId} data-testid="venue-order-sheet">
          <header className="orders-sheet-head">
            <h2 id={titleId} className="orders-sheet-title">
              {t('detailTitle')}
            </h2>
            <ButtonLink tone="quiet" size="sm" href="/trade/orders?product=venue" data-testid="venue-order-sheet-close">
              {t('detailClose')}
            </ButtonLink>
          </header>
          <div className="orders-sheet-body">{body}</div>
        </section>
      </>
    );
  if (!owner) return sheet(<p className="lt-muted">{t('connectFirst')}</p>);
  return (
    <VenueOrderBody
      owner={owner}
      clientOrderId={clientOrderId.toLowerCase()}
      test={status.test}
      venueName={status.venue.displayName}
      sheet={sheet}
    />
  );
}

function VenueOrderBody({
  owner,
  clientOrderId,
  venueName,
  sheet,
}: {
  owner: string;
  clientOrderId: string;
  test: boolean;
  venueName: string;
  sheet: (body: ReactNode) => ReactNode;
}) {
  const { t } = venueOrdersCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const api = useVenueApi();
  const time = useDayTime();
  const [round, setRound] = useState(0);
  const key = `${owner}:${clientOrderId}:${round}`;
  const order = useResource(
    (signal) => api.orderByClientId(owner, clientOrderId, signal),
    `venue-order:${key}`,
    askAgainAfterLimit,
  ).resource;
  const record = useResource(
    (signal) => api.orderRecord(owner, clientOrderId, signal),
    `venue-order-record:${key}`,
    askAgainAfterLimit,
  ).resource;
  const since = record.status === 'ready' ? (record.data.placedAt ?? new Date(0).toISOString()) : null;
  const fills: Read<VenueFill[]> = useResource<VenueFill[]>(
    async (signal) => {
      if (since === null) return held<VenueFill[]>();
      const read = await api.fills(owner, since, signal);
      return read.ok ? { ok: true, data: read.data.value.filter((f) => f.venueClientOrderId === clientOrderId) } : read;
    },
    `venue-order-fills:${key}:${since ?? ''}`,
    askAgainAfterLimit,
  ).resource;
  const markets = useResource((signal) => api.markets(signal), `venue-markets:${round}`, askAgainAfterLimit).resource;
  const retry = () => setRound((n) => n + 1);
  const missing = (
    <div className="lt-stack orders-panel" data-testid="venue-orders-panel">
      <EmptyState title={t('notFoundTitle')}>
        <p>{t('notFoundBody')}</p>
        <ButtonLink tone="quiet" size="sm" href="/trade/orders?product=venue" data-testid="venue-order-history-link">
          {t('historyTitle')}
        </ButtonLink>
      </EmptyState>
    </div>
  );
  if (order.status === 'loading' || record.status === 'loading') return sheet(<Loading label={t('historyTitle')} />);
  if (order.status === 'failed') return sheet(<ReadFailure failure={order.failure} retry={retry} />);
  if (!order.data.value || (record.status === 'failed' && record.failure.code === 'trade.venue_order_not_found')) return missing;
  if (record.status === 'failed') return sheet(<ReadFailure failure={record.failure} retry={retry} />);
  if (fills.status === 'loading') return sheet(<Loading label={t('historyTitle')} />);
  const o = order.data.value;
  const ours = record.data;
  const market = markets.status === 'ready' ? markets.data.value.find((m) => m.symbol === o.symbol) : undefined;
  const quote = market ? market.quoteAsset : '';
  const base = deskName(o.symbol.split('-')[0] ?? '');
  const ended = o.status === 'canceled' || o.status === 'rejected' || o.status === 'expired';
  const origin = o.origin ?? ours.origin ?? orderOrigin(o);
  const originRef = o.originRef ?? ours.originRef ?? null;
  const label = o.label ?? ours.label ?? null;
  const shownVenue = ours.venueName || venueName || order.data.venueId;
  const average = o.averagePrice ?? averageOf(o, fills);
  const reason = whyEnded(t, o);
  return sheet(
    <article data-testid="venue-order">
      <h2 data-testid="venue-order-heading">
        {t('detailHeading', { side: word(v, 'side', o.side), symbol: deskName(o.symbol) })}{' '}
        <span data-cell="status">{word(v, 'status', o.status)}</span>
      </h2>
      <dl className="orders-list" data-testid="venue-order-facts">
        <Row label={v('Venue')}>{shownVenue}</Row>
        <Row label={t('origin')}>{originWord(t, origin)}</Row>
        {originRef ? (
          <Row label={t('originRef')}>
            {origin === 'liquidation' ? t('originRefLiquidation', { ref: originRef }) : t('originRefOther', { ref: originRef })}
          </Row>
        ) : null}
        <Row label={t('label')}>{label ?? t('labelNone')}</Row>
        <Row label={t('orderId')}>{o.venueClientOrderId}</Row>
        {ours.placedAt ? <Row label={t('placed')}>{time(ours.placedAt)}</Row> : null}
        <Row label={v('Type')}>{word(v, 'type', o.type)}</Row>
        <Row label={t('timeInForce')}>{word(v, 'tif', o.timeInForce)}</Row>
        <Row label={v('Price')}>{`${displayAmount(o.price)} ${quote}`}</Row>
        <Row label={v('Amount')}>{`${displayAmount(o.amount)} ${base}`}</Row>
        <Row label={v('Filled')}>{`${displayAmount(o.filled)} ${base}`}</Row>
        <Row label={t('remaining')}>{`${displayAmount(o.remaining)} ${base}`}</Row>
        <Row label={t('average')}>{average ? `${displayAmount(average)} ${quote}` : v('Not known')}</Row>
        <Row label={t('locked')}>{`${displayAmount(o.locked)} ${o.lockedAsset}`}</Row>
        {ended ? <Row label={t('reason')}>{reason}</Row> : null}
        {o.trigger ? <TriggerRows order={o} average={average} ended={ended} base={base} quote={quote} time={time} /> : null}
      </dl>
      <h3>{t('fills')}</h3>
      {fills.status === 'failed' ? <ReadFailure failure={fills.failure} retry={retry} /> : null}
      {fills.status === 'ready' ? (
        fills.data.length === 0 ? (
          <EmptyFills filled={o.filled} />
        ) : (
          <ul className="orders-fills">
            {fills.data.map((f) => (
              <li key={f.fillId} data-testid="venue-order-fill" data-fill={f.fillId}>
                <details>
                  <summary>
                    {t('fillSummary', {
                      amount: `${displayAmount(f.amount)} ${base}`,
                      price: `${displayAmount(f.price)} ${quote}`,
                      role: word(v, 'role', f.role),
                      time: time(f.filledAt),
                    })}
                  </summary>
                  <dl className="orders-list">
                    <Row label={t('fillPrice')}>{`${displayAmount(f.price)} ${quote}`}</Row>
                    <Row label={t('fillSize')}>{`${displayAmount(f.amount)} ${base}`}</Row>
                    <Row label={t('fillRole')}>{word(v, 'role', f.role)}</Row>
                    <Row label={t('venueFee')}>{`${f.venueFee} ${f.feeAsset}`}</Row>
                    <Row label={t('builderFee')}>{`${f.builderFee} ${f.feeAsset}`}</Row>
                    <Row label={t('feeAsset')}>{f.feeAsset}</Row>
                    <Row label={t('rankDiscount')}>{rankDiscount(t, ours)}</Row>
                  </dl>
                </details>
              </li>
            ))}
          </ul>
        )
      ) : null}
      <h3>{t('changes')}</h3>
      {ours.amendments.length === 0 ? (
        <p className="lt-muted">{t('noChanges')}</p>
      ) : (
        <ol data-testid="venue-order-changes">
          {ours.amendments.map((a) => (
            <li key={a.actionKey}>{t('changedTo', { amount: `${displayAmount(a.amount)} ${base}`, time: time(a.recordedAt) })}</li>
          ))}
        </ol>
      )}
      <AsOfLine asOf={order.data.asOf} />
      <Button variant="secondary" onClick={retry}>
        {t('refresh')}
      </Button>
    </article>,
  );
}

const hasEnded = (o: Pick<VenueOrder, 'status'>) => o.status === 'canceled' || o.status === 'rejected' || o.status === 'expired';

function FromMarket({ order, prices }: { order: VenueOrder; prices: VenueBestPrices | undefined }) {
  const r = ordersRecordsCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const gap = fromMarket(order, prices);
  const parsed = dec(gap);
  const pct = gap === null ? '' : fmtPct(parsed !== null && parsed < 0n ? str(-parsed) : gap, { places: 2, signed: false });
  return (
    <td className="lt-num" data-cell="from-market">
      {parsed === null ? v('Not known') : parsed === 0n ? r('atMarket') : parsed < 0n ? r('below', { pct }) : r('above', { pct })}
    </td>
  );
}

function rankDiscount(t: ReturnType<typeof venueOrdersCopy.useCopy>['t'], ours: VenueOrderRecord): string {
  const fee = ours.builderFee;
  if (!fee || fee.discountBps === 0) return t('rankNone');
  if (fee.discountBps === null) return t('rankUnknown');
  return t('rankOff', { pct: toFixedString(dec(String(fee.discountBps))! / 100n, 2) });
}

function sourceWord(t: ReturnType<typeof venueOrdersCopy.useCopy>['t'], source: string): string {
  if (source === 'mark') return t('source_mark');
  if (source === 'last') return t('source_last');
  if (source === 'oracle') return t('source_oracle');
  return source;
}

function averageOf(order: VenueOrder, fills: Read<VenueFill[]>): string | null {
  if (fills.status !== 'ready') return null;
  const [group, ...others] = groupVenueFillsByOrder(fills.data);
  return group && others.length === 0 && compare(dec(group.amount)!, dec(order.filled)!) === 0 ? group.average : null;
}

function TriggerRows({
  order,
  average,
  ended,
  base,
  quote,
  time,
}: {
  order: VenueOrder;
  average: string | null;
  ended: boolean;
  base: string;
  quote: string;
  time: (iso: string) => string;
}) {
  const { t } = venueOrdersCopy.useCopy();
  const trigger = order.trigger!;
  const source = sourceWord(t, trigger.source);
  const price = `${displayAmount(trigger.price)} ${quote}`;
  const why =
    trigger.state === 'failed'
      ? t('triggerFailed', { failure: trigger.failure ?? '' })
      : trigger.state === 'triggered'
        ? trigger.triggeredAt
          ? t('triggerFired', { source, price, time: time(trigger.triggeredAt) })
          : t('triggerFiredNoTime')
        : t(ended ? 'triggerNever' : 'triggerWaiting', { source, price });
  const nothing = compare(dec(order.filled)!, 0n) === 0;
  const since = order.side === 'buy' ? 'sinceTriggerBuy' : 'sinceTriggerSell';
  let slippage = nothing ? t('slippageNotYet') : venueCopy.t('Not known');
  if (average) {
    const diff = sub(dec(average)!, dec(trigger.price)!);
    const worse = order.side === 'buy' ? compare(diff, 0n) > 0 : compare(diff, 0n) < 0;
    const size = diff < 0n ? -diff : diff;
    const amount = `${displayAmount(str(size))} ${quote}`;
    const pct = percentOf(str(size), trigger.price) ?? '0';
    slippage = size === 0n ? t('slippageNone') : worse ? t('slippageWorse', { amount, pct }) : t('slippageBetter', { amount, pct });
  }
  return (
    <>
      <Row label={t('trigger')}>{why}</Row>
      {trigger.state === 'waiting' ? null : (
        <Row label={t('sinceTrigger')}>
          {t(nothing ? `${since}None` : since, {
            filled: `${displayAmount(order.filled)} ${base}`,
            open: `${displayAmount(order.remaining)} ${base}`,
          })}
        </Row>
      )}
      <Row label={t('triggerPrice')}>{price}</Row>
      <Row label={t('executionPrice')}>{average ? `${displayAmount(average)} ${quote}` : venueCopy.t('Not known')}</Row>
      <Row label={t('slippage')}>{slippage}</Row>
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="orders-row" data-testid="venue-order-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

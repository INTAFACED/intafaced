import { useMemo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { localeNumber } from '@intafaced/i18n/display';
import { Button, Segmented, Select } from '@intafaced/ui/lit';
import { displayAmount, displayCents } from '../../../../shared/money';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import type { AsOf, VenueFill, VenueMarket } from '../../venue-api';
import type { VenueOrderHistoryEntry } from '../../venue/venue-fill-groups';
import { AsOfLine, useVenueApi, VENUE_POLL_MS } from '../../venue/VenueKit';
import { useVenueRead } from '../../venue/shared-read';
import { VENUE_FILLS_KEPT } from '../perps/day-results';
import { RowsNote } from '../perps/link-rows';
import { usePanelMarket, useRowsMarket } from '../perps/panel-market';
import { useBalance, useDeskView } from './desk-view';
import { Explained } from './explained';
import { historyCopy } from './history-copy';
import { downloadCsv } from './history-csv';
import {
  fillsCsv,
  heldSideOfOrder,
  HISTORY_RANGES,
  historyShown,
  inDeskFills,
  newestOf,
  ordersCsv,
  rangeStart,
  sumOfTrades,
  tradesCsv,
  type HeldSide,
  type HistoryFilter,
  type HistoryRange,
  type HistoryShown,
  type HistorySum,
} from './history-model';
import { ClosedTradesTable, DeskFillsTable, signOf } from './history-tables';
import { signedText } from './signed';
import { futuresVenueCopy } from './venue-copy';
import { moneyUnit } from './venue-history-logic';

const DAY_MS = 86_400_000;
const FUNDING_WINDOW_MS = 90 * DAY_MS;
const LONG_RANGE_POLL_MS = 60_000;
const MINUTE_MS = 60_000;

export type HistoryList = 'trades' | 'orders';
export interface HistoryChoice extends HistoryFilter {
  readonly list: HistoryList;
}
export const OPENING_HISTORY: HistoryChoice = { list: 'trades', range: '7D', market: null, side: null };

const historyFile = (what: string, { range, market, side }: HistoryFilter) =>
  `${[what, market, side, range].filter(Boolean).join('-').toLowerCase()}.csv`;

export function HistoryBar({
  choice,
  choose,
  markets,
  at,
  children,
}: {
  choice: HistoryChoice;
  choose: (next: HistoryChoice) => void;
  markets: readonly string[];
  at: HTMLElement | null;
  children?: ReactNode;
}) {
  const { t } = historyCopy.useCopy();
  const held = usePanelMarket();
  if (!at) return null;
  const listed = [...new Set([...markets, ...(choice.market ? [choice.market] : [])])].sort();
  return createPortal(
    <div className="pd-history-bar" role="group" aria-label={t('Filters')} data-lit-segmented="ranges" data-testid="venue-history-bar">
      <Segmented<HistoryList>
        label={t('Shows')}
        value={choice.list}
        onChange={(list) => choose({ ...choice, list })}
        options={[
          { value: 'trades', label: t('Shows trades') },
          { value: 'orders', label: t('Shows orders') },
        ]}
      />
      <Segmented<HistoryRange>
        label={t('Range')}
        value={choice.range}
        onChange={(range) => choose({ ...choice, range })}
        options={HISTORY_RANGES.map((range) => ({ value: range, label: range, name: t(`Range ${range}`) }))}
      />
      {held ? null : (
        <Select
          label={<span className="lit-sr">{t('Market')}</span>}
          value={choice.market ?? ''}
          onChange={(market) => choose({ ...choice, market: market || null })}
          options={[{ value: '', label: t('Every market') }, ...listed.map((symbol) => ({ value: symbol, label: symbol }))]}
        />
      )}
      <Select
        label={<span className="lit-sr">{t('Side')}</span>}
        value={choice.side ?? ''}
        onChange={(side) => choose({ ...choice, side: side === '' ? null : (side as HeldSide) })}
        options={[
          { value: '', label: t('Both sides') },
          { value: 'long', label: t('Long') },
          { value: 'short', label: t('Short') },
        ]}
      />
      {children}
    </div>,
    at,
  );
}

const PAST_ORDERS = 100;

export interface PastOrders {
  readonly rows: readonly VenueOrderHistoryEntry[] | null;
  readonly elsewhere: number | undefined;
  readonly more: boolean;
  readonly failure: { message: string; code?: string } | null;
}

export function usePastOrders(owner: string, filter: HistoryFilter | null): PastOrders {
  const venue = useVenueApi();
  const linked = useRowsMarket() !== null;
  const market = filter?.market ?? null;
  const ordersOf = (one: string | null) => async (signal: AbortSignal) => {
    if (filter === null) return null;
    const from = new Date(rangeStart(filter.range, Date.now())).toISOString();
    const page = await venue.orderHistory(owner, { limit: String(PAST_ORDERS), from, ...(one ? { symbol: one } : {}) }, signal);
    return page.ok ? { ok: true as const, data: { orders: page.data.orders, more: page.data.next !== null } } : page;
  };
  const keyOf = (one: string | null) => (filter === null ? null : `past-orders:${owner}:${filter.range}:${one}`);
  const read = useVenueRead(ordersOf(market), keyOf(market), VENUE_POLL_MS);
  const everywhere = useVenueRead(ordersOf(null), linked ? keyOf(null) : null, VENUE_POLL_MS);
  const side = filter?.side ?? null;
  const rows = useMemo(
    () =>
      read.data?.orders.filter((r) => (market === null || r.order.symbol === market) && (side === null || heldSideOfOrder(r) === side)) ??
      null,
    [read.data, market, side],
  );
  const elsewhere = useMemo(
    () => everywhere.data?.orders.filter((r) => r.order.symbol !== market && (side === null || heldSideOfOrder(r) === side)).length,
    [everywhere.data, market, side],
  );
  return { rows, elsewhere, more: read.data?.more ?? false, failure: read.failure };
}

export function PastOrdersNote({ past, filter, at }: { past: PastOrders; filter: HistoryFilter; at: HTMLElement | null }) {
  const { t } = historyCopy.useCopy();
  const shown = past.rows?.length;
  return (
    <>
      <RowsNote total={shown === undefined || past.elsewhere === undefined ? undefined : shown + past.elsewhere} shown={shown} />
      {at
        ? createPortal(
            <ExportKey
              label={t('Export orders')}
              name={historyFile('orders', filter)}
              rows={past.rows?.length ?? 0}
              text={() => ordersCsv(past.rows ?? [])}
            />,
            at,
          )
        : null}
      {past.more ? <p className="lt-note">{t('Orders kept', { limit: String(PAST_ORDERS) })}</p> : null}
    </>
  );
}

function ExportKey({ label, name, rows, text }: { label: string; name: string; rows: number; text: () => string }) {
  const { t } = historyCopy.useCopy();
  return (
    <Button tone="quiet" size="sm" disabled={rows === 0} title={t('Export name')} onClick={() => downloadCsv(name, text())}>
      {label}
    </Button>
  );
}

function SumLine({ sum, count, place }: { sum: HistorySum; count: number; place: 'tabs' | 'foot' }) {
  const { t } = historyCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const figure = (name: string, value: string | null, signed: boolean) =>
    value === null ? null : (
      <Explained words={hideBalances ? null : signed ? signedText(displayAmount(value)) : displayAmount(value)}>
        {name}{' '}
        <b className="lt-num" {...(signed && !hideBalances ? signOf(value) : {})}>
          {shown(signed ? signedText(displayCents(value)) : displayCents(value))}
        </b>
      </Explained>
    );
  return (
    <p className="pd-tabs-sum" data-place={place} data-testid={`venue-history-sum-${place}`}>
      <span>{t('Trades count', { count })}</span>
      {sum.net === null ? figure(t('Sum after fees'), sum.afterFees, true) : figure(t('Net'), sum.net, true)}
      {figure(t('Sum fees'), sum.fees, false)}
      {figure(t('Funding'), sum.funding, true)}
      <span>{sum.unit}</span>
    </p>
  );
}

export function HistoryTrades({
  owner,
  recent,
  perps,
  choice,
  choose,
  empty,
  at,
}: {
  owner: string;
  recent: AsOf<VenueFill[]> | null;
  perps: readonly VenueMarket[];
  choice: HistoryChoice;
  choose: (next: HistoryChoice) => void;
  empty: ReactNode;
  at: HTMLElement | null;
}) {
  const { t } = historyCopy.useCopy();
  const v = futuresVenueCopy.useCopy().t;
  const venue = useVenueApi();
  const held = usePanelMarket();
  const filter = useMemo<HistoryFilter>(
    () => ({ range: choice.range, side: choice.side, market: held?.symbol ?? choice.market }),
    [choice.range, choice.side, choice.market, held?.symbol],
  );
  const near = inDeskFills(filter.range);
  const older = useVenueRead(
    (signal) =>
      near ? Promise.resolve(null) : venue.fills(owner, new Date(rangeStart(filter.range, Date.now()) - 7 * DAY_MS).toISOString(), signal),
    near ? 'history-fills:off' : `history-fills:${owner}:${filter.range}`,
    LONG_RANGE_POLL_MS,
  );
  const since = useMemo(() => new Date(Date.now() - FUNDING_WINDOW_MS).toISOString(), []);
  const funding = useVenueRead((signal) => venue.fundingPayments(owner, since, signal), `funding:${owner}`, VENUE_POLL_MS);
  const settledIn = useMemo(() => {
    const units = new Map(
      perps.map((m) => [m.symbol, moneyUnit(m.marginAccount?.known ? m.marginAccount.value.collateralAsset : m.quoteAsset)]),
    );
    return (symbol: string) => units.get(symbol) ?? null;
  }, [perps]);
  const tickOf = useMemo(() => {
    const ticks = new Map(perps.map((m) => [m.symbol, m.tickSize]));
    return (symbol: string) => ticks.get(symbol) ?? null;
  }, [perps]);
  const fills = useMemo(
    () => (near ? (recent?.value ?? []) : newestOf(older.data?.value, recent?.value)),
    [near, older.data?.value, recent?.value],
  );
  const payments = funding.data?.value ?? null;
  const minute = recent ? Math.ceil(Date.parse(recent.asOf) / MINUTE_MS) * MINUTE_MS : null;
  const seen = useMemo(
    () => (minute === null ? null : historyShown(fills, payments, settledIn, filter, minute)),
    [fills, payments, settledIn, filter, minute],
  );
  const linked = useRowsMarket() !== null;
  const everywhere = useMemo(
    () => (linked && minute !== null ? historyShown(fills, payments, settledIn, { ...filter, market: null }, minute) : null),
    [linked, fills, payments, settledIn, filter, minute],
  );
  const rowsIn = (one: HistoryShown | null) => (one ? one.trades.length + one.fills.length : undefined);
  const markets = useMemo(() => [...new Set(fills.map((f) => f.symbol))], [fills]);
  const waiting = !near && older.data === null && older.failure === null;
  const whole = near || older.data !== null;
  const sum = useMemo(() => (seen && whole ? sumOfTrades(seen.trades) : null), [seen, whole]);
  const list = `${filter.range}:${filter.market}:${filter.side}`;
  const full = fills.length >= VENUE_FILLS_KEPT;
  return (
    <>
      <HistoryBar choice={choice} choose={choose} markets={markets} at={at}>
        <ExportKey
          label={t('Export trades')}
          name={historyFile('trades', filter)}
          rows={whole ? (seen?.trades.length ?? 0) : 0}
          text={() => tradesCsv(seen?.trades ?? [])}
        />
        <ExportKey
          label={t('Export fills')}
          name={historyFile('fills', filter)}
          rows={whole ? (seen?.fills.length ?? 0) : 0}
          text={() => fillsCsv(seen?.fills ?? [])}
        />
        {sum ? <SumLine sum={sum} count={seen!.trades.length} place="tabs" /> : null}
      </HistoryBar>
      {waiting ? (
        <p className="lt-quiet" role="status">
          {t('Reading', { range: t(`Range ${filter.range}`).toLowerCase() })}
        </p>
      ) : null}
      {!near && older.data === null && older.failure ? (
        <p className="lt-note lt-note-bad" role="alert">
          {t('Unread', { detail: older.failure.message })}
        </p>
      ) : null}
      {full ? <p className="lt-note">{t('Fills kept', { limit: localeNumber(VENUE_FILLS_KEPT) })}</p> : null}
      <div data-testid="venue-history">
        <RowsNote total={rowsIn(everywhere)} shown={rowsIn(seen)} />
        {seen === null ? null : seen.trades.length === 0 && seen.fills.length === 0 ? (
          (recent?.value.length ?? 0) === 0 && fills.length === 0 ? (
            empty
          ) : (
            <p className="lt-quiet pd-history-none">{t('No trades here')}</p>
          )
        ) : (
          <>
            {seen.trades.length > 0 ? <ClosedTradesTable trades={seen.trades} list={list} tickOf={tickOf} /> : null}
            {seen.fills.length > 0 ? <DeskFillsTable fills={seen.fills} list={list} /> : null}
          </>
        )}
        {sum ? <SumLine sum={sum} count={seen!.trades.length} place="foot" /> : null}
        <AsOfLine of={recent} />
        {seen && seen.trades.length > 0 ? (
          <p className="lt-quiet">
            {t('Net rule')} {payments === null ? t('Funding unread') : null}
          </p>
        ) : null}
        <p className="lt-quiet">
          <a className="lt-link" data-testid="trade-history-link" href={TRADE_HISTORY_HREF}>
            {v('Trade history link')}
          </a>
        </p>
      </div>
    </>
  );
}

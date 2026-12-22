import { useState } from 'react';
import {
  ChipGroup,
  Door,
  ErrLine,
  Fields,
  Icon,
  Key,
  Note,
  OnlyOn,
  Panel,
  PFig,
  PanelKeys,
  PanelLink,
  PLine,
  Row,
  Rows,
  StatusWord,
  TextField,
} from '@intafaced/ui/app';
import type { ApiResult } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { payCopy } from '../copy';
import { PayTime } from '../volt/parts';
import type { PersonalPayApi } from '../pay-api';
import type { OrderExport, OrderPage, OrderTab } from '../schemas';
import { downloadText } from '../portal/csv';
import { UnreadBadge, useUnreadCounts } from './Unread';
import type { UnreadCount } from './p2p-chat-model';
import { p2pDepth } from './p2p-depth-copy';
import { orderHistoryCopy } from './order-history-copy';
import { MerchantTodos } from './p2p-console';
import type { OrderFilter } from './p2p-model';
import { boardCopy } from '../p2p-board/board-copy';
import { dayText, readDay } from '../p2p-board/parts';
import { AppFailure, AppState } from '../p2p-app/parts';
import { useOrderPages } from './order-pages';
import { num } from '../../../data';
import { OrdersSummary } from '../p2p-order/OrdersSummary';
import { utcDay } from '../../../shared/time';

const PAGE = 50;
const TAB: Record<Exclude<OrderFilter, 'all'>, OrderTab> = {
  active: 'in_progress',
  disputed: 'in_dispute',
  completed: 'completed',
  cancelled: 'cancelled',
};
type Row = OrderPage['trades'][number];

export function OrderHistory({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  return (
    <>
      <MerchantTodos pay={pay} userId={userId} />
      <YourOrders pay={pay} userId={userId} />
      <ExportOrders pay={pay} />
    </>
  );
}

export function YourOrders({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  const [filter, setFilter] = useState<OrderFilter>('all');
  const tab = filter === 'all' ? undefined : TAB[filter];
  const first = useResource((signal) => pay.orderPage({ limit: PAGE, tab }, signal), `pay:order-page:${userId}:${filter}`);
  return (
    <Panel
      title={payCopy.t('yourOrders')}
      action={
        <PanelLink icon="refresh" onPress={first.reload}>
          {payCopy.t('refreshOrders')}
        </PanelLink>
      }
    >
      <PLine top>{payCopy.t('terminalStatusAndLedgerSettlementTimeStay')}</PLine>
      <AppState resource={first.resource} retry={first.reload}>
        {(page) => <OrderPages pay={pay} userId={userId} first={page} filter={filter} tab={tab} onFilter={setFilter} />}
      </AppState>
    </Panel>
  );
}

function OrderPages({
  pay,
  userId,
  first,
  filter,
  tab,
  onFilter,
}: {
  pay: PersonalPayApi;
  userId: string | null;
  first: OrderPage;
  filter: OrderFilter;
  tab: OrderTab | undefined;
  onFilter: (filter: OrderFilter) => void;
}) {
  const { t } = orderHistoryCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const { pages, rows, older, loading, failure, more } = useOrderPages(pay, first, { limit: PAGE, tab });
  const [unread, setUnread] = useState<Record<string, UnreadCount>>({});
  const c = first.counts;
  const counts: Record<OrderFilter, number> = {
    all: c.in_progress + c.in_dispute + c.completed + c.cancelled,
    active: c.in_progress,
    disputed: c.in_dispute,
    completed: c.completed,
    cancelled: c.cancelled,
  };
  if (counts.all === 0) return <Note center tight name={payCopy.t('noP2pOrdersReturned')} />;
  const tabs: [string, OrderFilter][] = [
    [depth.t('ordersAll'), 'all'],
    [depth.t('ordersActive'), 'active'],
    [depth.t('ordersDisputed'), 'disputed'],
    [depth.t('ordersCompleted'), 'completed'],
    [depth.t('ordersCancelled'), 'cancelled'],
  ];
  return (
    <>
      <OnlyOn on="desktop">
        <OrdersSummary rows={rows} userId={userId} counts={counts} />
      </OnlyOn>
      <div data-testid="order-filters">
        <ChipGroup
          scroll
          label={depth.t('ordersFilterLabel')}
          options={tabs.map(([label, key]) => ({ id: key, label: `${label} `, count: `(${counts[key]})` }))}
          chosen={filter}
          onChoose={onFilter}
        />
      </div>
      <PLine>{t('countsNote')}</PLine>
      {pages.map((page, index) => (
        <PageUnread key={index} pay={pay} rows={page} onCounts={setUnread} />
      ))}
      {rows.length === 0 ? <Note center tight name={depth.t('ordersNone')} /> : <OrderTable userId={userId} rows={rows} unread={unread} />}
      <PLine>
        <span role="status">{t('shownOfTotal', { shown: String(rows.length), total: String(counts[filter]) })}</span>
      </PLine>
      {failure ? <AppFailure result={failure} retry={older} /> : null}
      {more ? (
        <PanelKeys>
          <Key variant="line" onClick={older} disabled={loading}>
            {loading ? t('loadingOlder') : t('loadOlder')}
          </Key>
        </PanelKeys>
      ) : rows.length > 0 ? (
        <PLine>{t('reachedOldest')}</PLine>
      ) : null}
    </>
  );
}

function PageUnread({
  pay,
  rows,
  onCounts,
}: {
  pay: PersonalPayApi;
  rows: Row[];
  onCounts: (merge: (current: Record<string, UnreadCount>) => Record<string, UnreadCount>) => void;
}) {
  useUnreadCounts(pay, rows, (tradeId, count) => onCounts((current) => ({ ...current, [tradeId]: count })));
  return null;
}

const TONE = { in_progress: 'waiting', in_dispute: 'waiting', completed: 'done', cancelled: 'plain' } as const satisfies Record<
  OrderTab,
  'waiting' | 'done' | 'plain'
>;
const STATUS = { in_progress: 'pending', in_dispute: 'pending', completed: 'done', cancelled: 'failed' } as const satisfies Record<
  OrderTab,
  string
>;
const orderHref = (trade: Row) => `/uc/order?tradeId=${encodeURIComponent(trade.id)}`;
const side = (trade: Row, userId: string | null) => (trade.buyerId === userId ? payCopy.t('buy') : payCopy.t('sell'));

function OrderTable({ userId, rows, unread }: { userId: string | null; rows: Row[]; unread: Record<string, UnreadCount> }) {
  const { t } = orderHistoryCopy.useCopy();
  const headers = [payCopy.t('order'), payCopy.t('you'), payCopy.t('assetQuantity'), payCopy.t('externalPayment'), t('statusColumn'), ''];
  return (
    <div className="app-p2p-scroll" tabIndex={0} role="region" aria-label={payCopy.t('yourP2pOrders')}>
      <table className="app-table">
        <thead>
          <tr>
            {headers.map((header, index) => (
              <th key={index} scope="col" className={index < 2 ? 'app-table__l' : undefined}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((trade) => (
            <tr key={trade.id} data-order={trade.id}>
              <td className="app-table__l">
                <span className="app-table__two">
                  <span lang="zxx">{trade.id.slice(0, 8)}</span>
                  <span className="app-label">
                    <PayTime value={trade.createdAt} />
                  </span>
                </span>
              </td>
              <td className="app-table__l">{side(trade, userId)}</td>
              <td>
                {num.exact(trade.amount)} {trade.asset}
              </td>
              <td>
                {num.asSent(trade.fiatAmount)} {trade.fiatCurrency}
              </td>
              <td>
                <span className="app-table__two">
                  <span data-status={STATUS[trade.tab]}>
                    <StatusWord tone={TONE[trade.tab]}>{t(trade.displayStatus)}</StatusWord>
                  </span>
                  <span className="app-label">
                    {trade.settledAt ? payCopy.t('ledgerSettled') : payCopy.t('ledgerSettlementNotConfirmed')}
                  </span>
                </span>
              </td>
              <td>
                <Door href={orderHref(trade)}>{payCopy.t('open2').replace(/\s*→$/, '')}</Door> <UnreadBadge count={unread[trade.id]} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const lastMonthStart = (): string => {
  const now = new Date(Date.now());
  return utcDay(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
};

export function historyRefusal(
  result: Extract<ApiResult<unknown>, { ok: false }>,
  t: ReturnType<typeof orderHistoryCopy.useCopy>['t'],
  time: (iso: string) => string,
): string | null {
  const text = `${result.code ?? ''} ${result.message}`;
  const days = /export_range_too_large: at most (\d+) days/.exec(text);
  if (days) return t('exportRangeTooLarge', { days: days[1]! });
  const rows = /export_too_many_rows: (\d+) rows, at most (\d+)/.exec(text);
  if (rows) return t('exportTooManyRows', { rows: rows[1]!, max: rows[2]! });
  if (text.includes('p2p.export_range_invalid')) return t('exportRangeInvalid');
  const exportReset = /export_quota_reached: .*resets at (\S+)/.exec(text);
  if (exportReset) return t('exportQuotaDaily', { time: time(exportReset[1]!) });
  const reset = /receipt_quota_reached: .*resets at (\S+)/.exec(text);
  if (reset) return t('receiptQuotaDaily', { time: time(reset[1]!) });
  if (text.includes('p2p.receipt_quota_reached')) return t('receiptQuotaTrade');
  if (text.includes('p2p.receipt_not_available')) return t('receiptOnlyCompleted');
  const unset = /p2p\.config_unset: (\w+)/.exec(text);
  if (unset) return t('notSetUp', { setting: unset[1]! });
  return null;
}

export function ExportOrders({ pay, compact = false }: { pay: PersonalPayApi; compact?: boolean }) {
  const { t } = orderHistoryCopy.useCopy();
  const board = boardCopy.useCopy();
  const [from, setFrom] = useState(() => dayText(lastMonthStart()));
  const [to, setTo] = useState(() => dayText(utcDay(Date.now())));
  const [badDay, setBadDay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ file: string; data: OrderExport } | Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const run = async () => {
    const first = readDay(from);
    const last = readDay(to);
    setResult(null);
    setBadDay(!first || !last);
    if (!first || !last) return;
    setBusy(true);
    const range = { from: `${first}T00:00:00.000Z`, to: `${last}T23:59:59.999Z` };
    const answer = await pay.exportOrders(range);
    setBusy(false);
    if (!answer.ok) return setResult(answer);
    const file = `p2p-orders-${first}-to-${last}.csv`;
    downloadText(file, answer.data.csv);
    setResult({ file, data: answer.data });
  };
  const dayField = (label: string, text: string, set: (text: string) => void) => (
    <TextField
      label={label}
      autoComplete="off"
      required
      value={text}
      onChange={(event) => set(event.target.value)}
      onBlur={() => {
        const day = readDay(text);
        if (day) set(dayText(day));
      }}
    />
  );
  return (
    <Panel title={t('exportTitle')}>
      {compact ? null : <PLine top>{t('exportBody')}</PLine>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <PFig>
          <Fields two>
            {dayField(t('exportFrom'), from, setFrom)}
            {dayField(t('exportTo'), to, setTo)}
          </Fields>
        </PFig>
        <PanelKeys even>
          <Key variant="grey" type="submit" disabled={busy}>
            <Icon name="deposit" small />
            {busy ? t('exporting') : t('exportAction')}
          </Key>
        </PanelKeys>
      </form>
      {badDay ? <ErrLine>{board.t('dateFormat', { example: dayText(utcDay(Date.now())) })}</ErrLine> : null}
      {result === null ? null : 'file' in result ? (
        <div role="status" data-testid="order-export">
          <PLine>{t('exportReady', { file: result.file, rows: String(result.data.rows) })}</PLine>
          {result.data.totals.length === 0 ? (
            <PLine>{t('exportNone')}</PLine>
          ) : (
            <Rows label={t('exportTotals')}>
              {result.data.totals.map((total) => (
                <li key={`${total.asset}:${total.fiatCurrency}`}>
                  <Row
                    size="one"
                    name={t('exportTotalLine', {
                      amount: num.exact(total.amount),
                      asset: total.asset,
                      fiatAmount: num.asSent(total.fiatAmount),
                      fiat: total.fiatCurrency,
                    })}
                  />
                </li>
              ))}
            </Rows>
          )}
        </div>
      ) : (
        <ExportRefusal result={result} retry={run} />
      )}
    </Panel>
  );
}

function ExportRefusal({ result, retry }: { result: Extract<ApiResult<unknown>, { ok: false }>; retry: () => void }) {
  const { t } = orderHistoryCopy.useCopy();
  const words = historyRefusal(result, t, (iso) => iso);
  if (!words) return <AppFailure result={result} retry={retry} />;
  return (
    <div data-testid="failure">
      <ErrLine>{words}</ErrLine>
    </div>
  );
}

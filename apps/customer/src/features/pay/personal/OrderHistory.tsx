// Your P2P orders and their export, in the APP look (packages/ui/src/app): the tabs with their counts from svc-p2p's
// order page, the orders as rows (on /p2p) or a table (on /uc/order), and the CSV export of a date range.
import { useState } from 'react';
import {
  ArrivalCard,
  ChipGroup,
  Door,
  ErrLine,
  Fields,
  Icon,
  Key,
  Note,
  Panel,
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
import { displayAmount } from '../../../shared/money';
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
import { AppFailure, AppState, ExactAmount } from '../p2p-app/parts';

const PAGE = 50;
const TAB: Record<Exclude<OrderFilter, 'all'>, OrderTab> = {
  active: 'in_progress',
  disputed: 'in_dispute',
  completed: 'completed',
  cancelled: 'cancelled',
};
type Row = OrderPage['trades'][number];

/** The whole order list (/uc/order): the console's to-do list, every order in a table, and the export. */
export function OrderHistory({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  return (
    <>
      <MerchantTodos pay={pay} userId={userId} />
      <YourOrders pay={pay} userId={userId} />
      <ExportOrders pay={pay} />
    </>
  );
}

/**
 * "Your orders": the tabs with their counts and the orders under them. compact is the board's column (/p2p): the four
 * tabs from Active, the open order's progress, and rows; otherwise All too, and a table.
 */
export function YourOrders({ pay, userId, compact = false }: { pay: PersonalPayApi; userId: string | null; compact?: boolean }) {
  const [filter, setFilter] = useState<OrderFilter>(compact ? 'active' : 'all');
  const tab = filter === 'all' ? undefined : TAB[filter];
  const first = useResource((signal) => pay.orderPage({ limit: PAGE, tab }, signal), `pay:order-page:${userId}:${filter}`);
  return (
    <Panel title={payCopy.t('yourOrders')} action={<PanelLink onPress={first.reload}>{payCopy.t('refreshOrders')}</PanelLink>}>
      {compact ? null : <PLine top>{payCopy.t('terminalStatusAndLedgerSettlementTimeStay')}</PLine>}
      <AppState resource={first.resource} retry={first.reload}>
        {(page) => <OrderPages pay={pay} userId={userId} first={page} filter={filter} tab={tab} onFilter={setFilter} compact={compact} />}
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
  compact,
}: {
  pay: PersonalPayApi;
  userId: string | null;
  first: OrderPage;
  filter: OrderFilter;
  tab: OrderTab | undefined;
  onFilter: (filter: OrderFilter) => void;
  compact: boolean;
}) {
  const { t } = orderHistoryCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const [pages, setPages] = useState<Row[][]>([first.trades]);
  const [cursor, setCursor] = useState(first.nextCursor);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [unread, setUnread] = useState<Record<string, UnreadCount>>({});
  const rows = pages.flat();
  const c = first.counts;
  const counts: Record<OrderFilter, number> = {
    all: c.in_progress + c.in_dispute + c.completed + c.cancelled,
    active: c.in_progress,
    disputed: c.in_dispute,
    completed: c.completed,
    cancelled: c.cancelled,
  };
  const older = async () => {
    if (!cursor) return;
    setLoading(true);
    setFailure(null);
    const result = await pay.orderPage({ limit: PAGE, cursor, tab });
    setLoading(false);
    if (!result.ok) return setFailure(result);
    const seen = new Set(rows.map((row) => row.id));
    setPages((current) => [...current, result.data.trades.filter((row) => !seen.has(row.id))]);
    setCursor(result.data.nextCursor);
  };
  if (counts.all === 0) return <Note center tight name={payCopy.t('noP2pOrdersReturned')} />;
  const tabs: [string, OrderFilter][] = [
    ...(compact ? [] : ([[depth.t('ordersAll'), 'all']] as [string, OrderFilter][])),
    [depth.t('ordersActive'), 'active'],
    [depth.t('ordersDisputed'), 'disputed'],
    [depth.t('ordersCompleted'), 'completed'],
    [depth.t('ordersCancelled'), 'cancelled'],
  ];
  const open = compact ? rows.find((row) => row.tab === 'in_progress') : undefined;
  return (
    <>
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
      {open ? <OpenOrder row={open} userId={userId} /> : null}
      {rows.length === 0 ? (
        <Note center tight name={depth.t('ordersNone')} />
      ) : compact ? (
        <OrderList userId={userId} rows={rows.filter((row) => row !== open)} unread={unread} />
      ) : (
        <OrderTable userId={userId} rows={rows} unread={unread} />
      )}
      <PLine>
        <span role="status">{t('shownOfTotal', { shown: String(rows.length), total: String(counts[filter]) })}</span>
      </PLine>
      {failure ? <AppFailure result={failure} retry={older} /> : null}
      {cursor ? (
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
const orderHref = (trade: Row) => `/uc/order?tradeId=${encodeURIComponent(trade.id)}`;
const side = (trade: Row, userId: string | null) => (trade.buyerId === userId ? payCopy.t('buy') : payCopy.t('sell'));

/** The open order on the board's column: where it is, from svc-p2p's own status, and what it holds. */
function OpenOrder({ row, userId }: { row: Row; userId: string | null }) {
  const { t } = orderHistoryCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const held = row.status === 'escrowed' || row.status === 'fiat_sent';
  const paid = row.status === 'fiat_sent';
  return (
    <a className="app-p2p-open" href={orderHref(row)}>
      <ArrivalCard
        label={t(row.displayStatus)}
        title={
          <>
            {side(row, userId)} <ExactAmount value={row.amount} unit={row.asset} />
          </>
        }
        sub={`${displayAmount(row.fiatAmount)} ${row.fiatCurrency} · ${row.method}`}
        stages={[
          { label: depth.t('stepEscrowed'), state: held ? 'done' : 'now' },
          { label: depth.t('stepFiatSent'), state: paid ? 'done' : held ? 'now' : 'next' },
          { label: depth.t('closedReleased'), state: paid ? 'now' : 'next' },
        ]}
      />
    </a>
  );
}

/** The orders as rows: what, when, and its status; each opens its order. */
function OrderList({ userId, rows, unread }: { userId: string | null; rows: Row[]; unread: Record<string, UnreadCount> }) {
  const { t } = orderHistoryCopy.useCopy();
  return (
    <Rows label={payCopy.t('yourP2pOrders')}>
      {rows.map((trade) => (
        <li key={trade.id} data-order={trade.id}>
          <Row
            href={orderHref(trade)}
            lead={<Icon name={trade.tab === 'completed' ? 'check' : trade.tab === 'cancelled' ? 'close' : 'clock'} small />}
            name={
              <>
                {side(trade, userId)} <ExactAmount value={trade.amount} unit={trade.asset} />
              </>
            }
            sub={
              <>
                <PayTime value={trade.createdAt} /> · {displayAmount(trade.fiatAmount)} {trade.fiatCurrency}
              </>
            }
            trailing={
              <span className="app-row__end">
                <StatusWord tone={TONE[trade.tab]}>{t(trade.displayStatus)}</StatusWord>
                <UnreadBadge count={unread[trade.id]} />
              </span>
            }
          />
        </li>
      ))}
    </Rows>
  );
}

/** The orders as a table (/uc/order): order, side, quantity, payment, status and settlement, and a door to each. */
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
                {displayAmount(trade.amount)} {trade.asset}
              </td>
              <td>
                {displayAmount(trade.fiatAmount)} {trade.fiatCurrency}
              </td>
              <td>
                <span className="app-table__two">
                  <StatusWord tone={TONE[trade.tab]}>{t(trade.displayStatus)}</StatusWord>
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

const DAY_MS = 86_400_000;
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);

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

/** "Export order history": a CSV of the orders opened between two dates, with its totals. */
export function ExportOrders({ pay }: { pay: PersonalPayApi }) {
  const { t } = orderHistoryCopy.useCopy();
  const [from, setFrom] = useState(() => isoDay(Date.now() - 29 * DAY_MS));
  const [to, setTo] = useState(() => isoDay(Date.now()));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ file: string; data: OrderExport } | Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const run = async () => {
    setBusy(true);
    setResult(null);
    const range = { from: `${from}T00:00:00.000Z`, to: `${to}T23:59:59.999Z` };
    const answer = await pay.exportOrders(range);
    setBusy(false);
    if (!answer.ok) return setResult(answer);
    const file = `p2p-orders-${from}-to-${to}.csv`;
    downloadText(file, answer.data.csv);
    setResult({ file, data: answer.data });
  };
  const day = { type: 'text', inputMode: 'numeric', pattern: '\\d{4}-\\d{2}-\\d{2}', placeholder: 'YYYY-MM-DD', required: true } as const;
  return (
    <Panel title={t('exportTitle')}>
      <PLine top>{t('exportBody')}</PLine>
      <form
        className="app-pfig"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <Fields two>
          <TextField label={t('exportFrom')} {...day} value={from} onChange={(event) => setFrom(event.target.value)} />
          <TextField label={t('exportTo')} {...day} value={to} onChange={(event) => setTo(event.target.value)} />
        </Fields>
        <PanelKeys even>
          <Key variant="grey" type="submit" disabled={busy}>
            {busy ? t('exporting') : t('exportAction')}
          </Key>
        </PanelKeys>
      </form>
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
                      amount: displayAmount(total.amount),
                      asset: total.asset,
                      fiatAmount: displayAmount(total.fiatAmount),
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

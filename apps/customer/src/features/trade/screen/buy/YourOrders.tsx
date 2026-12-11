import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon, Key, Rows, StatusWord, Table, Tag, type TableColumn } from '@intafaced/ui/app';
import { ORDERS_HREF } from './BuyCard';
import { buyCopy } from './copy';
import { defaultPoller, fmtAmount, refusalCopy, type Loadable } from '../../../../data';
import { navigate } from '../../../../app/location';
import { useSession } from '../../../session';
import { useNow } from '../../../../shared/outside';
import { createTradeApi, type Order, type TradeApi } from '../../trade-api';
import { useClosedOrders, useOpenOrders } from '../desk/data';
import { SheetDialog, SheetNotice, SheetState } from '../sheet-parts';
import { baseOf, canCancel, pickRows, statusWord, type OrderStatusWord } from './orders-view';
import { plainRefusal } from './quote-flow';
import { recheckCancel } from './cancel-recheck';
import { usePendingNote } from './order-flow';
import { clearPending, runGuarded, type Pending } from './write-lock';
import { dateTimeFormatter } from '@intafaced/i18n/display';

const ORDERS_STALE_AFTER_MS = 30_000;

type Notice = { text: string; tone: 'ok' | 'warn'; recheck?: { order: Order; pendingId: string } };

/** Your orders beside the Trade sheet: open first, then the latest finished ones (a panel of the APP system). */
export function YourOrders() {
  const { session } = useSession();
  return session ? <OrdersPanel /> : null;
}

function readyData(read: Loadable<Order[]>): Order[] {
  return read.status === 'ready' ? read.data : [];
}

function OrdersPanel() {
  const { t } = buyCopy.useCopy();
  const { api, userId } = useSession();
  const tradeApi: TradeApi = useMemo(() => createTradeApi(api), [api]);
  const open = useOpenOrders();
  const closed = useClosedOrders(true);
  const [confirming, setConfirming] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const sending = useRef(false);
  const note = usePendingNote(userId);
  const lostCancel = note.state === 'pending' && note.pending.kind === 'cancel' ? note.pending : null;
  const [lostText, setLostText] = useState<string | null>(null);

  const reads = [open, closed];
  const refused = reads.find((read) => read.status === 'refused');
  const failed = reads.find((read) => read.status === 'error');
  const loading = reads.some((read) => read.status === 'loading');
  const status: 'ready' | 'loading' | 'error' = failed || refused ? 'error' : loading ? 'loading' : 'ready';
  const rows = useMemo(() => pickRows(readyData(open), readyData(closed)), [open, closed]);
  const stamps = reads.flatMap((read) => (read.status === 'ready' ? [read.asOf] : []));
  const asOf = stamps.length === reads.length ? Math.min(...stamps) : null;

  const refreshReads = () => {
    if (!userId) return;
    defaultPoller().refresh(`desk-open:${userId}`);
    defaultPoller().refresh(`desk-closed:${userId}`);
    defaultPoller().refresh(`balance:${userId}`);
  };
  const retry = () => {
    if (failed?.status === 'error') failed.retry();
    refreshReads();
  };

  const blockedText = (reason: string) =>
    reason === 'otherTab'
      ? t('Other tab')
      : reason === 'signedOut'
        ? t('Sign in again')
        : reason === 'pending'
          ? t('Earlier order body')
          : t('No safe storage');

  async function confirmCancel(order: Order) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNotice(null);
    const pending: Pending = { kind: 'cancel', symbol: order.symbol, id: `cancel:${order.id}`, orderId: order.id, startedAt: Date.now() };
    const unknown: Notice = { text: t('Cancel not confirmed'), tone: 'warn', recheck: { order, pendingId: pending.id } };
    try {
      const guarded = await runGuarded(
        userId,
        pending,
        () => tradeApi.cancel({ id: order.id, symbol: order.symbol }),
        (result) => !result.ok && result.reason === 'uncertain',
      );
      setConfirming(null);
      if (guarded.kind === 'blocked') setNotice({ text: blockedText(guarded.reason), tone: 'warn' });
      else if (guarded.kind === 'threw') setNotice(unknown);
      else if (guarded.value.ok) setNotice({ text: t('Order cancelled'), tone: 'ok' });
      else if (guarded.value.reason === 'uncertain') setNotice(unknown);
      else {
        const copy = plainRefusal(guarded.value, {});
        setNotice({ text: `${copy.title}. ${copy.body}`.trim(), tone: 'warn' });
      }
    } finally {
      sending.current = false;
      setBusy(false);
      refreshReads();
    }
  }

  async function checkAgain(target: { order: Order; pendingId: string }) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      refreshReads();
      const result = await tradeApi.order({ id: target.order.id, symbol: target.order.symbol });
      if (!result.ok) {
        setNotice({ text: t('Cancel not confirmed'), tone: 'warn', recheck: target });
        return;
      }
      if (result.data.recoveryRequired) {
        setNotice({ text: t('Still being checked'), tone: 'warn', recheck: target });
        return;
      }
      if (userId) clearPending(userId, target.pendingId);
      setNotice(result.data.status === 'open' ? { text: t('Still open'), tone: 'warn' } : { text: t('Order cancelled'), tone: 'ok' });
    } catch {
      setNotice({ text: t('Cancel not confirmed'), tone: 'warn', recheck: target });
    } finally {
      sending.current = false;
      setBusy(false);
      refreshReads();
    }
  }

  async function checkLostCancel(pending: Pending) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setLostText(null);
    try {
      const result = await recheckCancel(tradeApi, userId, pending);
      if (result.kind === 'unknown') setLostText(t('Cancel not confirmed'));
      else if (result.kind === 'checking') setLostText(t('Still being checked'));
      else setNotice(result.kind === 'open' ? { text: t('Still open'), tone: 'warn' } : { text: t('Order cancelled'), tone: 'ok' });
    } finally {
      sending.current = false;
      setBusy(false);
      refreshReads();
    }
  }

  const timeFormat = useMemo(() => dateTimeFormatter({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), []);
  const words: Record<OrderStatusWord, string> = {
    open: t('Status open'),
    partly: t('Status partly'),
    filled: t('Status filled'),
    cancelled: t('Status cancelled'),
    rejected: t('Status rejected'),
    expired: t('Status expired'),
    checking: t('Status checking'),
  };
  const sideWord = (order: Order) => (order.side === 'sell' ? t('Sell') : t('Buy'));

  const now = useNow(5_000);
  const freshness = refused ? 'refused' : asOf === null ? 'unknown' : now - asOf > ORDERS_STALE_AFTER_MS ? 'stale' : 'live';
  const stateWord = (order: Order): ReactNode => {
    const word = statusWord(order);
    if (word === null) return null;
    const reason = order.recoveryRequired ? order.recoveryReason : null;
    return (
      <span title={reason ?? undefined}>
        <StatusWord
          tone={word === 'open' || word === 'partly' ? 'live' : word === 'checking' ? 'waiting' : word === 'filled' ? 'done' : 'plain'}
        >
          {words[word]}
        </StatusWord>
      </span>
    );
  };
  const cancelKey = (order: Order) =>
    canCancel(order) ? (
      <Key
        variant="quiet"
        disabled={busy}
        aria-label={t('Cancel order for {market}', { market: order.symbol, side: sideWord(order).toLowerCase() })}
        onClick={(event) => {
          event.stopPropagation();
          setConfirming(order);
        }}
      >
        {t('Cancel')}
      </Key>
    ) : null;

  type Col = 'time' | 'market' | 'side' | 'amount' | 'filled' | 'status' | 'action';
  const columns: TableColumn<Col>[] = [
    { id: 'time', label: t('Time'), start: true },
    { id: 'market', label: t('Market'), start: true },
    { id: 'side', label: t('Side'), start: true },
    { id: 'amount', label: t('Amount') },
    { id: 'filled', label: t('Filled') },
    { id: 'status', label: t('Status') },
    { id: 'action', label: t('Cancel order') },
  ];

  const checking = rows.filter((order) => order.recoveryRequired && order.recoveryReason);
  const errorState =
    refused?.status === 'refused' ? (
      (() => {
        const copy = refusalCopy(refused.code);
        return <SheetState kind="refused" title={copy.title} body={copy.body} code={copy.reference} action={copy.action} />;
      })()
    ) : (
      <SheetState kind="error" title={t('Couldn’t load orders')} onRetry={retry} retryLabel={t('Retry')} />
    );

  return (
    <section className="app-panel" aria-label={t('Your orders')} data-testid="your-orders">
      <div className="app-panel__head">
        <h2 className="app-head">
          {t('Your orders')}
          <span className="app-panel__count">{t('Your orders hint')}</span>
        </h2>
        <span data-testid="orders-freshness" data-freshness={freshness}>
          <StatusWord tone={freshness === 'live' ? 'live' : freshness === 'stale' ? 'waiting' : 'plain'}>
            {t(
              freshness === 'live'
                ? 'Price live'
                : freshness === 'stale'
                  ? 'Price stale'
                  : freshness === 'refused'
                    ? 'Price refused word'
                    : 'Price unknown',
            )}
          </StatusWord>
        </span>
        <a className="app-link" href={ORDERS_HREF}>
          {t('Open in Activity')}
          <Icon name="chev" small />
        </a>
      </div>
      {lostCancel && !notice?.recheck ? (
        <div className="app-panel__tools">
          <SheetNotice
            role="status"
            testId="orders-lost-cancel"
            marks={{ 'data-tone': 'warn' }}
            keys={
              <Key variant="line" disabled={busy} aria-busy={busy || undefined} onClick={() => void checkLostCancel(lostCancel)}>
                {t('Check again')}
              </Key>
            }
          >
            {lostText ?? t('Cancel not confirmed')}
          </SheetNotice>
        </div>
      ) : null}
      {notice ? (
        <div className="app-panel__tools">
          <SheetNotice
            role="status"
            testId="orders-notice"
            marks={{ 'data-tone': notice.tone }}
            keys={
              notice.recheck ? (
                <Key variant="line" disabled={busy} aria-busy={busy || undefined} onClick={() => void checkAgain(notice.recheck!)}>
                  {t('Check again')}
                </Key>
              ) : undefined
            }
          >
            {notice.text}
          </SheetNotice>
        </div>
      ) : null}
      {status === 'loading' ? (
        <SheetState kind="loading" rows={4} label={t('Your orders')} />
      ) : status === 'error' ? (
        <div className="app-panel__tools">{errorState}</div>
      ) : rows.length === 0 ? (
        <SheetState kind="empty" title={t('Orders empty title')} body={t('Orders empty body')} />
      ) : (
        <>
          <div className="app-only-p">
            <Rows label={t('Your orders')}>
              {rows.map((order) => (
                <li key={order.id}>
                  <div className="app-row">
                    <span className="app-row__lead">
                      <Icon name={order.side === 'sell' ? 'withdraw' : 'deposit'} />
                    </span>
                    <a className="app-row__main" href={ORDERS_HREF}>
                      <span className="app-row__name">
                        {sideWord(order)} {fmtAmount(order.amount, { places: 8 })} {baseOf(order.symbol)}
                      </span>
                      <span className="app-row__sub">
                        {order.symbol} · {timeFormat.format(order.timestamp)}
                      </span>
                    </a>
                    <span className="app-row__end">{cancelKey(order) ?? stateWord(order)}</span>
                  </div>
                </li>
              ))}
            </Rows>
          </div>
          <div className="app-only-l">
            <Table
              label={t('Your orders')}
              columns={columns}
              rows={rows.map((order) => ({
                id: order.id,
                onPress: () => navigate(ORDERS_HREF),
                cells: {
                  time: <span className="app-t2">{timeFormat.format(order.timestamp)}</span>,
                  market: order.symbol,
                  side: <Tag>{sideWord(order)}</Tag>,
                  amount: `${fmtAmount(order.amount, { places: 8 })} ${baseOf(order.symbol)}`,
                  filled: fmtAmount(order.filled, { places: 8 }),
                  status: stateWord(order),
                  action: cancelKey(order) ?? '—',
                },
              }))}
            />
          </div>
        </>
      )}
      {checking.length > 0 ? (
        <ul className="app-rows">
          {checking.map((order) => (
            <li key={order.id} className="app-pline">
              {order.symbol}: {order.recoveryReason}
            </li>
          ))}
        </ul>
      ) : null}
      {confirming ? (
        <SheetDialog
          alert
          title={t('Cancel this order title')}
          description={t('Cancel this order body', {
            side: sideWord(confirming),
            amount: fmtAmount(confirming.remaining, { places: 8 }),
            coin: baseOf(confirming.symbol),
          })}
          onClose={() => {
            if (!busy) setConfirming(null);
          }}
          foot={
            <div className="app-panelkeys app-panelkeys--even">
              <Key variant="line" disabled={busy} onClick={() => setConfirming(null)}>
                {t('Keep order')}
              </Key>
              <Key variant="grey" disabled={busy} aria-busy={busy || undefined} onClick={() => void confirmCancel(confirming)}>
                {busy ? t('Cancelling') : t('Cancel order')}
              </Key>
            </div>
          }
        >
          {null}
        </SheetDialog>
      ) : null}
    </section>
  );
}

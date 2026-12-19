import { useRef, useState } from 'react';
import { useReveal } from '../../../../shared/reveal';
import type { Trade } from '@intafaced/exchange-contract/schemas';
import { useDataEnv } from '../../../../data/hooks';
import { useSession } from '../../../session';
import { isTerminalOrder, type Order } from '../../trade-api';
import { usePreferences } from '../../../../shared/preferences';
import { deskCopy } from './copy';
import { useDeskApi } from './data';
import { Button } from '@intafaced/ui/lit';
import { fmtAmount, fmtPct, fmtPrice, refusalCopy, type Loadable } from '../../../../data';
import { CheckField, StatusChip } from '@intafaced/ui/lit/templates';
import { KitState } from '../kit-parts';
import type { DeskMarket } from './market';
import { fillFeeRate, fillRebate, fillRole, fillZeroFee } from './fill-detail';
import { groupFillsByOrder } from './fill-groups';
import { parseAmount } from '../../../../shared/money';
import { dayTime } from './time';
import { placesOf, quotePlaces } from './text';
import { canEdit, canEditStop, exitKindKey } from './order-kind';
import { orderTag } from './tif';
import { OrderChanges } from './OrderChanges';

const FEE_FALLBACK: Record<
  string,
  'Fee fallback insufficient' | 'Fee fallback rebate' | 'Fee fallback dust' | 'Fee fallback no price' | 'Fee fallback refused'
> = {
  'trade.fee_ifc_insufficient': 'Fee fallback insufficient',
  'trade.fee_ifc_rebate_fill': 'Fee fallback rebate',
  'trade.fee_ifc_dust': 'Fee fallback dust',
  'trade.fee_ifc_index_unset': 'Fee fallback no price',
  'trade.fee_ifc_refused': 'Fee fallback refused',
};

export interface Precision {
  tickOf: (symbol: string) => string | undefined;
  lotOf: (symbol: string) => number;
  marketOf: (symbol: string) => DeskMarket | undefined;
}

export function precisionOf(markets: readonly DeskMarket[], fallback?: DeskMarket): Precision {
  const same = (a: string, b: string) => a.replace('-', '/') === b.replace('-', '/');
  const find = (symbol: string) => markets.find((m) => same(m.symbol, symbol)) ?? fallback;
  return {
    marketOf: find,
    tickOf: (symbol) => find(symbol)?.tickSize,
    lotOf: (symbol) => {
      const lot = find(symbol)?.lotSize;
      return lot === undefined ? 8 : placesOf(lot);
    },
  };
}

const byNewest = <T extends { timestamp: number }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => b.timestamp - a.timestamp);

function Side({ side }: { side: 'buy' | 'sell' }) {
  const { t } = deskCopy.useCopy();
  return <span data-side={side}>{side === 'buy' ? t('Side buy') : t('Side sell')}</span>;
}

function OrderTag({ order }: { order: Pick<Order, 'timeInForce' | 'postOnly'> }) {
  const { t } = deskCopy.useCopy();
  const tag = orderTag(order);
  if (tag === null) return null;
  return <span className="lt-hint">{tag === 'PO' ? t('Tag post only') : tag}</span>;
}

function ExitLegs({ order, tick }: { order: Pick<Order, 'exit'>; tick: string | undefined }) {
  const { t } = deskCopy.useCopy();
  const exit = order.exit;
  if (!exit) return null;
  const takeProfit = fmtPrice(exit.takeProfit, tick);
  const stopLoss = fmtPrice(exit.stopLoss, tick);
  return (
    <span className="lt-hint">
      {exit.stopLossLimit
        ? t('Exit legs limit', { takeProfit, stopLoss, limit: fmtPrice(exit.stopLossLimit, tick) })
        : t('Exit legs', { takeProfit, stopLoss })}
    </span>
  );
}

function OtoLink({ order, tick, quote }: { order: Pick<Order, 'linked'>; tick: string | undefined; quote: string }) {
  const { t } = deskCopy.useCopy();
  const link = order.linked;
  if (!link) return null;
  if (link.role === 'close')
    return (
      <a className="lt-link" href={`/trade/orders/${encodeURIComponent(link.entryOrderId)}`} aria-label={t('Oto entry link label')}>
        {t('Oto close of')}
      </a>
    );
  const price = fmtPrice(link.closePrice, tick);
  if (link.closeOrderId === null) return <span className="lt-hint">{t('Oto close waiting', { price, quote })}</span>;
  return (
    <a className="lt-link" href={`/trade/orders/${encodeURIComponent(link.closeOrderId)}`} aria-label={t('Oto close link label')}>
      {t('Oto close placed', { price, quote })}
    </a>
  );
}

function OrderStatusChip({ status, label }: { status: 'filled' | 'working' | 'cancelled' | 'failed'; label: string }) {
  return (
    <span data-slot="status-tag" data-status={status}>
      <StatusChip status={status === 'filled' ? 'done' : status === 'working' ? 'pending' : 'failed'} label={label} />
    </span>
  );
}

export function orderStatus(order: Order, t: ReturnType<typeof deskCopy.useCopy>['t']) {
  if (order.status === 'open') {
    const partly = order.filled !== '0' && order.remaining !== '0';
    return <OrderStatusChip status="working" label={partly ? t('Order status partly') : t('Order status open')} />;
  }
  if (order.status === 'closed') return <OrderStatusChip status="filled" label={t('Order status closed')} />;
  if (order.status === 'canceled' && order.rejectCode === 'self_trade_prevention')
    return <OrderStatusChip status="cancelled" label={t('Order status self trade')} />;
  if (order.status === 'canceled') return <OrderStatusChip status="cancelled" label={t('Order status canceled')} />;
  if (order.status === 'expired') return <OrderStatusChip status="cancelled" label={t('Order status expired')} />;
  return <OrderStatusChip status="failed" label={t('Order status rejected')} />;
}

export function LoadState<T>({
  load,
  thing,
  children,
}: {
  load: Loadable<T>;
  thing: 'orders' | 'trades' | 'assets';
  children: (data: T) => React.ReactNode;
}) {
  const { t } = deskCopy.useCopy();
  const { userId } = useSession();
  if (load.status === 'loading' || load.status === 'empty') return <KitState kind="loading" rows={4} />;
  if (load.status === 'error')
    return (
      <KitState
        kind="error"
        title={
          thing === 'orders' ? t('Couldn’t load orders') : thing === 'trades' ? t('Couldn’t load trade history') : t('Couldn’t load assets')
        }
        onRetry={load.retry}
        retryLabel={t('Try again')}
      />
    );
  if (load.status === 'refused') {
    if (!userId)
      return (
        <KitState
          kind="empty"
          title={t('Log in to see your orders')}
          action={{ label: t('Log in'), href: `/login?redirect=${encodeURIComponent(`${location.pathname}${location.search}`)}` }}
        />
      );
    const words = refusalCopy(load.code);
    return <KitState kind="refused" title={words.title} body={words.body} action={words.action} />;
  }
  return <>{children(load.data)}</>;
}

function CancelButton({ order, onDone }: { order: Order; onDone: () => void }) {
  const { t } = deskCopy.useCopy();
  const env = useDataEnv();
  const api = useDeskApi();
  const busyRef = useRef(false);
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'uncertain' | 'refused'>('idle');
  const asset = order.symbol.split('/')[0] ?? '';
  async function cancel() {
    if (busyRef.current) return;
    busyRef.current = true;
    setState('busy');
    env.poller.recordExternalRequest();
    const result = await api.cancel(order);
    busyRef.current = false;
    setState(result.ok ? 'done' : result.reason === 'uncertain' ? 'uncertain' : 'refused');
    onDone();
  }
  if (state === 'done') return <span className="lt-hint">{t('Cancel done')}</span>;
  if (state === 'uncertain')
    return (
      <span className="lt-hint" data-tone="bad">
        {t('Cancel uncertain')}
      </span>
    );
  return (
    <span className="lt-actions">
      <Button
        tone="secondary"
        disabled={state === 'busy'}
        aria-busy={state === 'busy' || undefined}
        onClick={() => void cancel()}
        aria-label={t('Cancel order label', {
          side: order.side === 'buy' ? t('Order placed side buy') : t('Order placed side sell'),
          amount: fmtAmount(order.amount, { places: 8 }),
          asset,
        })}
      >
        {state === 'busy' ? t('Cancelling') : t('Cancel order')}
      </Button>
      {state === 'refused' ? (
        <span className="lt-hint" data-tone="bad">
          {t('Cancel refused')}
        </span>
      ) : null}
    </span>
  );
}

export const baseOf = (symbol: string): string => symbol.split('/')[0] ?? symbol;
export const quoteOf = (symbol: string): string => symbol.split('/')[1] ?? '';

function typeWordOf(order: Order, t: ReturnType<typeof deskCopy.useCopy>['t'], precision: Precision): string {
  if (order.exit) return t(exitKindKey(order.exit.kind));
  if (order.linked) return t(order.linked.role === 'entry' ? 'Order type oto' : 'Order type oto close');
  if (order.type === 'limit') return t('Order type limit');
  if (order.type === 'market') return t('Order type market');
  if (order.type === 'stop_limit' || order.type === 'stop')
    return `${t(order.type === 'stop' ? 'Order type stopMarket' : 'Order type stopLimit')}${order.stopPrice ? ` @ ${fmtPrice(order.stopPrice, precision.tickOf(order.symbol))}` : ''}`;
  return order.type;
}

export function OrdersTable({
  rows,
  withAction,
  precision,
  onChanged,
  desk = false,
  onEdit,
  lastPriceOf,
  selected,
  onSelect,
}: {
  rows: Order[];
  withAction: boolean;
  precision: Precision;
  onChanged: () => void;
  desk?: boolean;
  onEdit?: (order: Order) => void;
  lastPriceOf?: (symbol: string) => string | null;
  selected?: ReadonlySet<string>;
  onSelect?: (id: string, on: boolean) => void;
}) {
  const { t } = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const detailsTitle = t('Order details open');
  return (
    <>
      <table data-testid="dk-table" className="lt-table">
        <thead>
          <tr>
            {withAction && onSelect ? (
              <th>
                <span className="lt-sr">{t('Select order')}</span>
              </th>
            ) : null}
            <th>{t('Time')}</th>
            <th>{t('Pair')}</th>
            <th>{t('Type')}</th>
            <th>{t('Side')}</th>
            <th data-align="end">{t('Price')}</th>
            <th data-align="end">{t('Amount')}</th>
            <th data-align="end">{t('Filled')}</th>
            {withAction ? <th data-align="end">{t('Held')}</th> : null}
            {withAction || !desk ? null : (
              <>
                <th data-align="end">{t('Average price')}</th>
                <th data-align="end">{t('Cost')}</th>
              </>
            )}
            <th>{withAction ? t('Action') : t('Status')}</th>
          </tr>
        </thead>
        <tbody>
          {byNewest(rows).map((order) => (
            <tr key={order.id}>
              {withAction && onSelect ? (
                <td>
                  {isTerminalOrder(order) ? null : (
                    <CheckField
                      label=""
                      checked={selected?.has(order.id) ?? false}
                      onChange={(on) => onSelect(order.id, on)}
                      aria-label={t('Select order label', {
                        side: order.side === 'buy' ? t('Order placed side buy') : t('Order placed side sell'),
                        amount: fmtAmount(order.amount, { places: 8 }),
                        asset: baseOf(order.symbol),
                        pair: order.symbol,
                      })}
                    />
                  )}
                </td>
              ) : null}
              <td data-label={t('Time')}>
                <a
                  data-testid="dk-order-link"
                  className="lt-link"
                  href={`/trade/orders/${encodeURIComponent(order.id)}`}
                  title={detailsTitle}
                >
                  {dayTime(order.timestamp, timeZone)}
                </a>
              </td>
              <td data-label={t('Pair')}>{order.symbol}</td>
              <td data-label={t('Type')}>
                <span className="lt-actions">
                  {typeWordOf(order, t, precision)}
                  <OrderTag order={order} />
                  <ExitLegs order={order} tick={precision.tickOf(order.symbol)} />
                  <OtoLink order={order} tick={precision.tickOf(order.symbol)} quote={quoteOf(order.symbol)} />
                  {withAction && lastPriceOf ? (
                    <PendingStop order={order} tick={precision.tickOf(order.symbol)} last={lastPriceOf(order.symbol)} />
                  ) : null}
                  {order.tag ? (
                    <span className="lt-hint" title={t('Order tag label', { tag: order.tag })}>
                      {order.tag}
                    </span>
                  ) : null}
                </span>
              </td>
              <td data-label={t('Side')}>
                <Side side={order.side} />
              </td>
              <td data-align="end" data-label={t('Price')}>
                {order.price === null ? t('Market price word') : fmtPrice(order.price, precision.tickOf(order.symbol))}
              </td>
              <td data-align="end" data-label={t('Amount')}>
                {fmtAmount(order.amount, { places: precision.lotOf(order.symbol) })}
              </td>
              <td data-align="end" data-label={t('Filled')}>
                {fmtAmount(order.filled, { places: precision.lotOf(order.symbol) })}
              </td>
              {withAction ? (
                <td data-align="end" data-label={t('Held')}>
                  <Held order={order} lot={precision.lotOf(order.symbol)} unknown={t('Held unknown label')} />
                </td>
              ) : null}
              {withAction || !desk ? null : (
                <>
                  <td data-align="end" data-label={t('Average price')}>
                    {order.average ? fmtPrice(order.average, precision.tickOf(order.symbol)) : '—'}
                  </td>
                  <td data-align="end" data-label={t('Cost')}>
                    <span>
                      {order.cost === null ? '—' : fmtAmount(order.cost, { places: quotePlaces(quoteOf(order.symbol)), fixed: true })}{' '}
                      {order.cost === null ? null : <span className="lt-hint">{quoteOf(order.symbol)}</span>}
                    </span>
                  </td>
                </>
              )}
              <td data-label={withAction ? t('Action') : t('Status')}>
                {withAction && !isTerminalOrder(order) ? (
                  <span className="lt-actions">
                    {onEdit && (canEdit(order) || canEditStop(order)) && precision.marketOf(order.symbol) ? (
                      <Button
                        tone="secondary"
                        onClick={() => onEdit?.(order)}
                        aria-label={t(canEditStop(order) ? 'Edit stop label' : 'Edit order label', {
                          side: order.side === 'buy' ? t('Order placed side buy') : t('Order placed side sell'),
                          amount: fmtAmount(order.amount, { places: 8 }),
                          asset: baseOf(order.symbol),
                        })}
                      >
                        {t('Edit order')}
                      </Button>
                    ) : null}
                    <CancelButton order={order} onDone={onChanged} />
                  </span>
                ) : (
                  orderStatus(order, t)
                )}{' '}
                {desk ? <OrderChanges orderId={order.id} tick={precision.tickOf(order.symbol)} /> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function PendingStop({ order, tick, last }: { order: Order; tick: string | undefined; last: string | null }) {
  const { t } = deskCopy.useCopy();
  if ((order.type !== 'stop_limit' && order.type !== 'stop') || !order.stopPrice || order.triggered !== null || isTerminalOrder(order))
    return null;
  return (
    <span className="lt-hint">
      {t('Pending trigger', { stop: fmtPrice(order.stopPrice, tick), quote: quoteOf(order.symbol) })}
      {' · '}
      {last ? t('Pending last price', { price: fmtPrice(last, tick) }) : t('Pending last price unknown')}
    </span>
  );
}

function Held({ order, lot, unknown }: { order: Order; lot: number; unknown: string }) {
  const hold = order.hold;
  if (!hold) return <span title={unknown}>—</span>;
  const quote = hold.asset === quoteOf(order.symbol);
  return (
    <>
      {fmtAmount(hold.amount, quote ? { places: quotePlaces(hold.asset), fixed: true } : { places: lot })}{' '}
      <span className="lt-hint">{hold.asset}</span>
    </>
  );
}

const roleWord = (role: 'maker' | 'taker' | null, t: (key: 'Maker' | 'Taker') => string): string =>
  role === 'maker' ? t('Maker') : role === 'taker' ? t('Taker') : '—';

export function FillsTable({
  rows,
  precision,
  layout = 'desk',
  orders,
  current = null,
}: {
  rows: Trade[];
  precision: Precision;
  layout?: 'desk' | 'activity';
  orders?: ReadonlyMap<string, Order>;
  current?: string | null;
}) {
  const { t } = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const activity = layout === 'activity';
  const label = activity ? { time: t('Time'), trade: t('Trade'), price: t('Price'), total: t('Total'), fee: t('Fee') } : null;
  const isCurrent = (id: string) => current !== null && id.toLowerCase() === current.toLowerCase();
  const currentShown = rows.some((fill) => isCurrent(fill.id));
  const [arrivals, setArrivals] = useState({ shown: currentShown, count: 0 });
  if (arrivals.shown !== currentShown) setArrivals({ shown: currentShown, count: arrivals.count + (currentShown ? 1 : 0) });
  const currentRow = useReveal<HTMLTableRowElement>(`${current ?? ''}:${arrivals.count}`, { onMount: true });
  const fillRow = (fill: Trade, of: string | null, typeWord: string | null) => {
    const amount = fmtAmount(fill.amount, { places: activity ? 8 : precision.lotOf(fill.symbol) });
    const quote = quoteOf(fill.symbol);
    const zeroFee = fillZeroFee(fill);
    const rate = fillFeeRate(fill);
    const rebate = fillRebate(fill);
    return (
      <tr
        key={fill.id}
        data-fill={fill.id}
        data-of={of ?? undefined}
        data-part={of ? 'fill' : undefined}
        aria-current={isCurrent(fill.id) ? 'true' : undefined}
        ref={isCurrent(fill.id) ? currentRow : undefined}
        data-row={activity ? '' : undefined}
      >
        <td data-label={label?.time} data-phone={activity ? 'bottom' : undefined}>
          {dayTime(fill.timestamp, timeZone)}
        </td>
        {activity ? (
          <td data-label={label?.trade} data-align="start" data-phone={activity ? 'name' : undefined}>
            <span className="lt-lines">
              <span data-testid="dk-trade-what" data-side={fill.side}>
                {t(fill.side === 'buy' ? 'Bought {amount} {asset}' : 'Sold {amount} {asset}', { amount, asset: baseOf(fill.symbol) })}
              </span>
              <span className="lt-hint">{typeWord ? `${fill.symbol} · ${typeWord}` : fill.symbol}</span>
            </span>
          </td>
        ) : (
          <>
            <td>{fill.symbol}</td>
            <td>
              <Side side={fill.side} />
            </td>
          </>
        )}
        <td data-align="end" data-label={label?.price}>
          {fmtPrice(fill.price, precision.tickOf(fill.symbol))}
        </td>
        {activity ? null : <td data-align="end">{amount}</td>}
        <td data-align="end" data-label={label?.total} data-phone={activity ? 'top' : undefined}>
          <span>
            {fmtAmount(fill.cost, { places: quotePlaces(quote), fixed: true })} <span className="lt-hint">{quote}</span>
          </span>
        </td>
        {activity ? null : <td>{roleWord(fillRole(fill), t)}</td>}
        <td data-align="end" data-fee={zeroFee ? 'zero' : undefined} data-label={label?.fee}>
          <span>
            {zeroFee ? t('Zero fee') : fill.fee ? `${fmtAmount(fill.fee.cost, { places: 8 })} ${fill.fee.currency}` : '—'}
            {!activity && !zeroFee && rate ? <span className="lt-hint"> {fmtPct(rate, { signed: false })}</span> : null}
            {fill.feeFallback && fill.fee && FEE_FALLBACK[fill.feeFallback] ? (
              <span className="lt-hint" data-fee-fallback={fill.feeFallback}>
                {' · '}
                {t(FEE_FALLBACK[fill.feeFallback]!, { asset: fill.fee.currency })}
              </span>
            ) : null}
            {rebate ? (
              <span data-testid="dk-rebate" className="lt-hint" data-rebate={rebate.cost}>
                {' '}
                {t('Rebate {amount} {asset}', { amount: fmtAmount(rebate.cost, { places: 8 }), asset: rebate.currency })}
                {activity ? null : <span className="lt-hint"> {fmtPct(rebate.rate, { signed: false })}</span>}
              </span>
            ) : null}
          </span>
        </td>
      </tr>
    );
  };
  return (
    <table
      data-testid="dk-table"
      className={activity ? 'app-table app-gridtable' : 'lt-table'}
      data-phone={activity ? 'line' : undefined}
      data-layout={layout}
    >
      <thead>
        <tr>
          <th>{t('Time')}</th>
          {activity ? (
            <th data-align="start">{t('Trade')}</th>
          ) : (
            <>
              <th>{t('Pair')}</th>
              <th>{t('Side')}</th>
            </>
          )}
          <th data-align="end">{t('Price')}</th>
          {activity ? null : <th data-align="end">{t('Amount')}</th>}
          <th data-align="end">{t('Total')}</th>
          {activity ? null : <th>{t('Role')}</th>}
          <th data-align="end">{t('Fee')}</th>
        </tr>
      </thead>
      <tbody>
        {activity
          ? groupFillsByOrder(rows).flatMap((group) => {
              const order = group.order ? orders?.get(group.order) : undefined;
              const typeWord = order ? typeWordOf(order, t, precision) : null;
              const [first] = group.fills;
              if (!first) return [];
              if (group.fills.length === 1) return [fillRow(first, null, typeWord)];
              const quote = quoteOf(first.symbol);
              const head = (
                <tr key={`order:${group.order}`} data-part="order" data-order={group.order ?? undefined} data-row="">
                  <td data-label={label?.time} data-phone="bottom">
                    {dayTime(first.timestamp, timeZone)}
                  </td>
                  <td data-label={label?.trade} data-align="start" data-phone="name">
                    <span className="lt-stack">
                      <span data-testid="dk-trade-what" data-side={first.side}>
                        {t(first.side === 'buy' ? 'Bought {amount} {asset}' : 'Sold {amount} {asset}', {
                          amount: fmtAmount(group.amount, { places: 8 }),
                          asset: baseOf(first.symbol),
                        })}
                      </span>
                      <span className="lt-hint">
                        {typeWord
                          ? t('Order of fills', { type: typeWord, count: group.fills.length })
                          : t('Order of fills no type', { count: group.fills.length })}
                        {order && parseAmount(order.filled) > parseAmount(group.amount) ? ` · ${t('Order of fills older')}` : null}
                      </span>
                    </span>
                  </td>
                  <td data-align="end" title={t('Average price')} data-label={label?.price}>
                    {group.average ? fmtPrice(group.average, precision.tickOf(first.symbol)) : '—'}
                  </td>
                  <td data-align="end" data-label={label?.total} data-phone="top">
                    <span>
                      {fmtAmount(group.cost, { places: quotePlaces(quote), fixed: true })} <span className="lt-hint">{quote}</span>
                    </span>
                  </td>
                  <td data-align="end" data-fee={fillZeroFee(group) ? 'zero' : undefined} data-label={label?.fee}>
                    <span>
                      {fillZeroFee(group)
                        ? t('Zero fee')
                        : group.fee
                          ? `${fmtAmount(group.fee.cost, { places: 8 })} ${group.fee.currency}`
                          : '—'}
                      {group.rebate ? (
                        <span data-testid="dk-rebate" className="lt-hint">
                          {' '}
                          {t('Rebate {amount} {asset}', {
                            amount: fmtAmount(group.rebate.cost, { places: 8 }),
                            asset: group.rebate.currency,
                          })}
                        </span>
                      ) : null}
                    </span>
                  </td>
                </tr>
              );
              return [head, ...group.fills.map((fill) => fillRow(fill, group.order, null))];
            })
          : byNewest(rows).map((fill) => fillRow(fill, null, null))}
      </tbody>
    </table>
  );
}

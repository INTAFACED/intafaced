import { useMemo, type ReactNode } from 'react';
import type { OrderBook } from '@intafaced/exchange-contract/schemas';
import type { Loadable } from '../../../../data/types';
import type { ApiResult } from '../../../../shared/api';
import type { Preferences } from '../../../../shared/preferences';
import { answerIsYoungerThan, useFreshAsOf, useVenueRead } from '../../venue/shared-read';
import type { VenueMarket, VenueOrder } from '../../venue-api';
import { VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';
import { ownerValue, useChartOwnerCounts } from '../../../charts';
import { fmtAmount, fmtPct, fmtPrice } from './deps';
import { flowCopy } from './order-flow-copy';
import { OrderFlowView, type LadderPick } from './OrderFlow';
import { RowCancelView, type CancelOutcome } from './OneClick';
import { STALE_BOOK_MS } from './OrderBook';
import type { DomSetting, FlowMarket, TapePrint } from './order-flow';
import { placesOf } from './text';
import { useBalance, useDeskView } from '../futures/desk-view';
import { flowMarketOf, printsReach, venueBookAsOrderBook, venuePrintsAsTape, venueQueueEstimate } from './venue-flow';

const DOM_BOOK_DEPTH = 50;
const DOM_TAPE_LIMIT = 500;

function loadableOf<T, U>(
  read: { data: T | null; failure: Extract<ApiResult<T>, { ok: false }> | null; reload: () => void },
  map: (data: T) => U,
): Loadable<U> {
  if (read.data !== null) return { status: 'ready', data: map(read.data), asOf: Date.now() };
  if (read.failure?.code) return { status: 'refused', code: read.failure.code };
  if (read.failure) return { status: 'error', retry: read.reload };
  return { status: 'loading' };
}

export interface VenueRow {
  id: string;
  side: 'buy' | 'sell';
  price: string;
  remaining: string;
  order: VenueOrder;
}

const working = (o: VenueOrder) => o.status === 'open' || o.status === 'partially_filled';

interface Props {
  market: VenueMarket;
  openOrders: readonly VenueOrder[] | null;
  zone: Preferences['timeZone'];
  setting: DomSetting;
  onSetting: (next: DomSetting) => void;
  onPick: (pick: LadderPick) => void;
  onClose: () => void;
  instant: boolean;
  oneClick: ReactNode;
  cancelOne: (order: VenueOrder) => Promise<CancelOutcome>;
  onCancelled: () => void;
  reveal?: boolean;
}

export function VenueOrderFlow({
  market,
  openOrders,
  zone,
  setting,
  onSetting,
  onPick,
  onClose,
  instant,
  oneClick,
  cancelOne,
  onCancelled,
  reveal = false,
}: Props) {
  const venue = useVenueApi();
  const flow = useMemo(() => flowMarketOf(market), [market]);
  const bookRead = useVenueRead(
    (signal) => venue.book(market.symbol, DOM_BOOK_DEPTH, signal),
    `venue-dom-book:${market.symbol}`,
    VENUE_POLL_MS,
  );
  const tapeRead = useVenueRead(
    (signal) => venue.trades(market.symbol, DOM_TAPE_LIMIT, signal),
    `venue-dom-tape:${market.symbol}`,
    VENUE_POLL_MS,
  );
  const book = useMemo(() => loadableOf(bookRead, venueBookAsOrderBook), [bookRead]);
  const tape = useMemo<Loadable<readonly TapePrint[]>>(() => loadableOf(tapeRead, (read) => venuePrintsAsTape(read.value)), [tapeRead]);
  const tapeAt = useFreshAsOf(tapeRead.data);
  const mine = useMemo<VenueRow[]>(
    () =>
      (openOrders ?? [])
        .filter((o) => o.symbol === market.symbol && working(o) && o.venueClientOrderId)
        .map((o) => ({ id: o.venueClientOrderId!, side: o.side, price: o.price, remaining: o.remaining, order: o })),
    [openOrders, market.symbol],
  );
  const renderCancel = (orders: VenueRow[]) => (
    <RowCancelView market={flow} orders={orders} instant={instant} onDone={onCancelled} cancelOne={(row) => cancelOne(row.order)} />
  );
  const tapeAsOf = tapeAt ? Date.parse(tapeAt) : null;
  return (
    <OrderFlowView
      market={flow}
      book={book}
      mine={mine}
      tape={tape}
      queue={
        <VenueQueue
          market={flow}
          mine={mine}
          book={book.status === 'ready' ? book.data : null}
          prints={tape.status === 'ready' ? tape.data : null}
          tapeAsOfMs={tapeAsOf}
        />
      }
      renderCancel={renderCancel}
      zone={zone}
      setting={setting}
      onSetting={onSetting}
      onPick={(pick) => onPick({ ...pick, old: !answerIsYoungerThan(bookRead.data, STALE_BOOK_MS) })}
      onClose={onClose}
      instant={instant}
      oneClick={oneClick}
      reveal={reveal}
    />
  );
}

function VenueQueue({
  market,
  mine,
  book,
  prints,
  tapeAsOfMs,
}: {
  market: FlowMarket;
  mine: readonly VenueRow[];
  book: OrderBook | null;
  prints: readonly TapePrint[] | null;
  tapeAsOfMs: number | null;
}) {
  const { t } = flowCopy.useCopy();
  const owner = useChartOwnerCounts();
  const fillWindow = ownerValue(owner, 'queueFillWindowSeconds');
  const resting = mine.filter((row) => row.order.type === 'limit');
  return (
    <section className="lt-stack-tight lt-tight" aria-label={t('My queue')} data-testid="of-queue">
      <h3 className="lt-label">{t('My queue')}</h3>
      {resting.length === 0 ? (
        <p className="lt-note">{t('My queue none')}</p>
      ) : (
        <ul className="lt-list lt-tight lt-list-rule">
          {resting.map((row) => (
            <VenueQueueRow
              key={row.id}
              market={market}
              row={row}
              book={book}
              prints={prints}
              tapeAsOfMs={tapeAsOfMs}
              fillWindow={fillWindow}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function VenueQueueRow({
  market,
  row,
  book,
  prints,
  tapeAsOfMs,
  fillWindow,
}: {
  market: FlowMarket;
  row: VenueRow;
  book: OrderBook | null;
  prints: readonly TapePrint[] | null;
  tapeAsOfMs: number | null;
  fillWindow: ReturnType<typeof ownerValue<'queueFillWindowSeconds'>>;
}) {
  const { t } = flowCopy.useCopy();
  const amountPlaces = placesOf(market.lotSize);
  const size = (value: string) => fmtAmount(value, { places: amountPlaces });
  const balance = useBalance();
  const { hideBalances } = useDeskView();
  const mine = (value: string | undefined) => (hideBalances ? undefined : value);
  const head = t('My queue order', {
    side: row.side === 'buy' ? t('My queue side buy') : t('My queue side sell'),
    amount: balance(size(row.remaining)),
    asset: market.base,
    price: balance(fmtPrice(row.price, market.tickSize)),
  });
  if (!book || !prints || tapeAsOfMs === null || (!fillWindow.ok && fillWindow.why === 'loading'))
    return (
      <li className="lt-stack-tight lt-tight" data-testid="of-queue-row" data-order-id={row.id} data-state="loading">
        <span className="lt-strong">{head}</span>
        <span className="lt-note">{t('My queue loading')}</span>
      </li>
    );
  const windowSeconds = fillWindow.ok ? fillWindow.value : null;
  const sinceMs = windowSeconds === null ? tapeAsOfMs : tapeAsOfMs - windowSeconds * 1000;
  const q = venueQueueEstimate({
    side: row.side,
    price: row.price,
    remaining: row.remaining,
    book,
    prints,
    tapeAsOfMs,
    windowSeconds,
    printsComplete: printsReach(prints, DOM_TAPE_LIMIT, sinceMs),
  });
  if (q.kind === 'not_in_book')
    return (
      <li className="lt-stack-tight lt-tight" data-testid="of-queue-row" data-order-id={row.id} data-state="not-in-book">
        <span className="lt-strong">{head}</span>
        <span className="lt-note" role="status">
          {t('My queue venue past book')}
        </span>
      </li>
    );
  const chance = q.chance.kind === 'estimate' ? q.chance : null;
  const ahead = q.sizeAheadAtMost === '0' ? null : q.sizeAheadAtMost;
  return (
    <li
      className="lt-stack-tight lt-tight"
      data-testid="of-queue-row"
      data-state="ready"
      data-order-id={row.id}
      data-side={row.side}
      data-price={mine(row.price)}
      data-level-total={q.levelTotal}
      data-remaining={mine(q.remaining)}
      data-size-ahead={q.sizeAheadAtMost}
      data-as-of={book.datetime}
      data-tape-as-of={new Date(tapeAsOfMs).toISOString()}
      data-source="venue_l2"
      data-chance={chance ? chance.ratio : 'unset'}
      data-window={chance?.windowSeconds ?? ''}
      data-window-start={chance ? new Date(chance.windowStartMs).toISOString() : ''}
      data-traded={chance?.tradedThrough ?? ''}
      data-to-fill={mine(chance?.sizeToFill ?? '')}
      data-complete={chance ? String(chance.complete) : ''}
    >
      <span className="lt-strong">{head}</span>
      <span data-testid="of-queue-ahead">
        {ahead === null ? t('My queue venue first') : t('My queue venue ahead', { size: size(ahead), asset: market.base })}
      </span>
      <span data-testid="of-queue-chance">
        {chance ? t('My queue chance', { pct: fmtPct(chance.ratio, { signed: false }) }) : t('My queue chance unset')}
      </span>
      <span className="lt-note" data-testid="of-queue-basis">
        {chance
          ? t('My queue venue basis', {
              traded: size(chance.tradedThrough),
              asset: market.base,
              count: chance.windowSeconds,
              toFill: balance(size(chance.sizeToFill)),
            })
          : !fillWindow.ok && fillWindow.why === 'unavailable'
            ? t('My queue venue window unread')
            : t('My queue venue basis unset')}
        {chance && !chance.complete ? <> {t('My queue venue partial')}</> : null} {t('My queue venue source')}
      </span>
    </li>
  );
}

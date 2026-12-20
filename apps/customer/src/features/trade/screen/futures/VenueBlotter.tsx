import { useBalance, useDeskView } from './desk-view';
import { useMemo, useRef, useState } from 'react';
import type { Ref } from '@intafaced/contracts/actions/ref';
import type { ReviewedOrder } from '@intafaced/contracts/trade-venue-review-procedures';
import { useReview, type Review } from '../../../../actions/review/host';
import { ReviewSheet } from '../../../../actions/review/ReviewSheet';
import { useSend } from '../../../../actions/send';
import { createPortal } from 'react-dom';
import { useAppProduct } from '@intafaced/ui/product';
import { Button, Segmented } from '@intafaced/ui/lit';
import { Sheet, Table, TextField, type Column, type SortState } from '@intafaced/ui/lit/templates';
import { fmtAmount, fmtPct, fmtPrice } from '../../../../data';
import { PositionLast } from './position-last';
import { openResultRatio, orderTotal, positionValue } from './position-figures';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { usePreferences, type Preferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import { useVenueRead } from '../../venue/shared-read';
import {
  draftId,
  heldReadSeconds,
  isNotOffered,
  keys,
  leverageTimes,
  partOf,
  type AsOf,
  type VenueFill,
  type VenueMarket,
  type VenueOrder,
  type VenuePosition,
  type VenuePreview,
  type VenueSettlement,
  type VenueUp,
} from '../../venue-api';
import {
  AsOfLine,
  FillsTable,
  Known,
  OrdersTable,
  OutcomeLine,
  VENUE_POLL_MS,
  heldKeys,
  heldTags,
  outcomeText,
  keepsDraft,
  ReadBack,
  useVenueApi,
  partialEnd,
  word,
  type ActionResult,
  type RunAction,
  type VenueAccount,
  useEventTime,
  ReadProblem,
  orderTypeWords,
} from '../../venue/VenueKit';
import { groupVenueFillsByOrder, type VenueFillGroup, type VenueOrderHistoryEntry } from '../../venue/venue-fill-groups';
import { closedPositionsOf, type ClosedPosition } from './venue-history-logic';
import { useDeskTable, type DeskColumnKeys } from '../../venue/table-view';
import { venueCopy } from '../../venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { closeMarketPrice, closeWorstPrice } from './close-prices';
import { VenueCancelMany, VenueEditOrder } from '../desk/VenueOrderChanges';
import { VenueDeadMan } from '../desk/VenueDeadMan';
import { spotVenueCopy } from '../desk/venue-copy';
import { LostStopWarning, ProtectDialog, ReverseDialog } from './VenueProtect';
import { lostStop } from './lost-stop';
import { venueProtectCopy } from './venue-protect-copy';
import { VenueCalculator } from './VenueCalculator';
import { BreakevenAnswer } from './BreakevenAnswer';
import type { BreakevenNote } from './use-breakeven';
import { exitLinesCopy } from './exit-lines-copy';
import { VenueFunding } from './VenueFunding';
import { DeskEmpty, type DeskEmptyKind } from '../perps/desk-empty';
import { useDeskPlace } from '../perps/places';
import { usePanelKeys } from '../perps/panel-keys';
import { usePanelMarket } from '../perps/panel-market';
import { useLeave } from '../../../../shared/leave';
import type { TicketFill } from './VenueTicket';
import { isVenueOrderStatus, VENUE_ORDER_FINAL } from '@intafaced/venue-contracts';

function VenueCalculatorWithFees({
  market,
  owner,
  venueId,
  venueName,
  builderFeeBps,
  test,
}: {
  market: VenueMarket;
  owner: string;
  venueId: string;
  venueName: string;
  builderFeeBps: string | null;
  test: boolean;
}) {
  const venue = useVenueApi();
  const drawsOnDeployersAccount = market.listedBy?.known === true && market.listedBy.value.kind === 'hip3';
  const account = market.marginModes.includes('cross') && !drawsOnDeployersAccount ? owner : null;
  const summary = useVenueRead(
    (signal) => (account ? venue.accountSummary(account, signal, venueId) : Promise.resolve(null)),
    `calc-account-summary:${venueId}:${account ?? ''}`,
    60_000,
  );
  const cross = summary.data?.value.crossAvailable;
  const needRates = !market.takerFeeBps.known;
  const published = useVenueRead(
    (signal) => (needRates ? venue.publicFees(signal, venueId) : Promise.resolve(null)),
    needRates ? `calc-public-fees:${venueId}` : 'calc-public-fees:off',
    60_000,
  );
  const resolved = useMemo(() => {
    if (!needRates) return market;
    const listed = published.data?.value.markets.find((m) => m.symbol === market.symbol);
    if (!listed?.takerFeeBps.known) return market;
    return { ...market, takerFeeBps: listed.takerFeeBps, makerFeeBps: listed.makerFeeBps };
  }, [market, needRates, published.data]);
  return (
    <VenueCalculator
      market={resolved}
      venueName={venueName}
      builderFeeBps={builderFeeBps}
      crossAvailable={cross?.known ? cross.value : null}
      reading={
        (needRates && published.data === null && published.failure === null) ||
        (account !== null && summary.data === null && summary.failure === null)
      }
      test={test}
    />
  );
}

export interface BlotterDesk {
  onTrade: () => void;
  allVenues?: React.ReactNode;
}

export function Blotter({
  status,
  market,
  perps,
  owner,
  account,
  run,
  onBreakeven,
  breakevenBusy,
  breakevenNote,
  desk,
  only,
}: {
  status: VenueUp;
  market: VenueMarket;
  perps: readonly VenueMarket[];
  owner: string;
  account: VenueAccount;
  run: RunAction;
  onBreakeven: (symbol: string) => void;
  breakevenBusy: boolean;
  breakevenNote: (symbol: string) => BreakevenNote | null;
  desk: BlotterDesk;
  only?: 'orders';
}) {
  const { t } = futuresVenueCopy.useCopy();
  const { hideBalances } = useDeskView();
  const s = spotVenueCopy.useCopy().t;
  const place = useDeskPlace();
  const [tab, setTab] = useState<'positions' | 'orders' | 'history' | 'funding' | 'calculator' | 'venues'>(
    () => only ?? (desk.allVenues && place === 'positions' ? 'venues' : 'positions'),
  );
  const keysHeld = useMemo(() => heldKeys(owner), [owner]);
  const tags = useMemo(() => heldTags(owner), [owner]);
  const open = account.openOrders.data?.value ?? [];
  const tagOf = (clientOrderId: string) => open.find((o) => o.venueClientOrderId === clientOrderId)?.label ?? tags.get(clientOrderId);
  const [cancelResult, setCancelResult] = useState<{ order: VenueOrder; answer: ActionResult } | null>(null);
  const cancelOne = (order: VenueOrder) => {
    const id = order.venueClientOrderId;
    if (!id) return;
    const key = keysHeld.get(id);
    const done = (answer: ActionResult) => (setCancelResult({ order, answer }), account.reload());
    if (key) void run({ kind: 'cancel_order', symbol: order.symbol, clientOrderKey: key }, { removesStop: true }).then(done);
    else if ((status.cancelsPerAction ?? 0) >= 1)
      void run(
        { kind: 'cancel_orders', orders: [{ symbol: order.symbol, venueClientOrderId: id }] },
        { actionKey: keys.cancelBatch(owner, `one-${id.slice(2)}`), removesStop: true },
      ).then(done);
  };
  const [editing, setEditing] = useState<VenueOrder | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const narrowed = usePanelMarket();
  const positions = onMarket(account.positions.data, narrowed?.symbol);
  const shownOrders = onMarket(account.openOrders.data, narrowed?.symbol);
  const v = venueCopy.useCopy().t;
  const headKeys = usePanelKeys();
  const docked = useAppProduct() === 'desktop';
  const venuesKey = desk.allVenues ? (
    <Button
      tone="bare"
      size="sm"
      aria-pressed={tab === 'venues'}
      onClick={() => setTab(tab === 'venues' ? 'positions' : 'venues')}
      data-testid="perps-blotter-venues"
    >
      {t('All venues')}
    </Button>
  ) : null;
  const empty = (kind: DeskEmptyKind, text: string) => ({
    empty: <DeskEmpty kind={kind} text={text} asset={narrowed?.asset ?? market.baseAsset} onTrade={desk.onTrade} />,
  });
  return (
    <section
      className="lt-panel pd-blotter"
      data-testid={only ? `venue-blotter-${only}` : 'venue-blotter'}
      data-lit-segmented={docked ? 'tabs-line' : 'title'}
    >
      {only || !docked ? null : (
        <h2 className="widget-title" data-panel-title="">
          {t('Positions')}
        </h2>
      )}
      {only ? null : (
        <Segmented
          options={[
            { value: 'positions', label: t('Positions') },
            { value: 'orders', label: t('Orders') },
            { value: 'history', label: t('History') },
            { value: 'funding', label: t('Funding') },
            { value: 'calculator', label: t('Calculator') },
            ...(tab === 'venues' ? [{ value: 'venues', label: t('All venues') }] : []),
          ]}
          value={tab}
          onChange={(x) => setTab(x as typeof tab)}
          label={t('Positions')}
        />
      )}
      {venuesKey && headKeys ? createPortal(venuesKey, headKeys) : headKeys === undefined ? venuesKey : null}
      {tab === 'venues' ? desk.allVenues : null}
      {tab === 'funding' ? <VenueFunding market={market} owner={owner} venueName={status.venue.displayName} /> : null}
      {tab === 'calculator' ? (
        <VenueCalculatorWithFees
          key={market.symbol}
          market={market}
          owner={owner}
          venueId={status.venue.id}
          venueName={status.venue.displayName}
          builderFeeBps={status.builder?.feeBps ?? null}
          test={status.test}
        />
      ) : null}
      {tab === 'positions' ? (
        <PositionsTable
          positions={positions}
          failure={account.positions.failure}
          perps={perps}
          owner={owner}
          run={run}
          venueName={status.venue.displayName}
          ordersPerAction={status.ordersPerAction ?? 1}
          closeSlippageBps={status.closeSlippageBps ?? null}
          onDone={account.reload}
          fills={account.fills.data?.value ?? null}
          resting={account.openOrders.data?.value ?? null}
          onBreakeven={onBreakeven}
          breakevenBusy={breakevenBusy}
          breakevenNote={breakevenNote}
          desk={empty('positions', narrowed ? t('No positions on market', { asset: narrowed.asset }) : t('No positions'))}
        />
      ) : tab === 'orders' ? (
        <>
          <OrdersTable
            orders={shownOrders}
            read={{ failure: account.openOrders.failure, venueName: status.venue.displayName }}
            hidden={hideBalances}
            tagOf={tagOf}
            onEdit={setEditing}
            desk={empty('orders', narrowed ? t('No orders on market', { asset: narrowed.asset }) : v('No open orders'))}
            select={{
              selected,
              header: s('Select'),
              label: (id) => s('Select order', { id }),
              onToggle: (id) =>
                setSelected((now) => {
                  const next = new Set(now);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                }),
            }}
            onCancel={cancelOne}
          />
          <OutcomeLine
            result={cancelResult?.answer ?? null}
            owner={owner}
            onSession={() => {
              if (cancelResult) cancelOne(cancelResult.order);
            }}
          />
          <VenueDeadMan status={status} owner={owner} run={run} />
          <VenueCancelMany
            orders={open}
            market={market}
            markets={[market]}
            status={status}
            owner={owner}
            run={run}
            spotOnly={false}
            labelOf={tagOf}
            selected={(shownOrders?.value ?? []).filter((o) => o.venueClientOrderId && selected.has(o.venueClientOrderId))}
            onDone={() => {
              setSelected(new Set());
              account.reload();
            }}
          />
          {editing ? (
            <VenueEditOrder
              key={editing.venueClientOrderId ?? ''}
              order={editing}
              market={perps.find((m) => m.symbol === editing.symbol) ?? null}
              status={status}
              owner={owner}
              run={run}
              onDone={account.reload}
              onClose={() => setEditing(null)}
            />
          ) : null}
        </>
      ) : tab === 'funding' || tab === 'calculator' || tab === 'venues' ? null : (
        <>
          <Settlements owner={owner} />
          <RecentOrders owner={owner} fills={account.fills.data?.value ?? null} />
          <History fills={account.fills.data} desk={empty('history', v('No fills'))} />
        </>
      )}
    </section>
  );
}

function PositionsTable({
  positions,
  failure,
  perps,
  owner,
  run,
  venueName,
  ordersPerAction,
  closeSlippageBps,
  onDone,
  fills,
  resting,
  onBreakeven,
  breakevenBusy,
  breakevenNote,
  desk,
}: {
  positions: AsOf<VenuePosition[]> | null;
  failure: { message: string; code?: string } | null;
  perps: readonly VenueMarket[];
  owner: string;
  run: RunAction;
  venueName: string;
  ordersPerAction: number;
  closeSlippageBps: number | null;
  onDone: () => void;
  fills: readonly VenueFill[] | null;
  resting: readonly VenueOrder[] | null;
  onBreakeven: (symbol: string) => void;
  breakevenBusy: boolean;
  breakevenNote: (symbol: string) => BreakevenNote | null;
  desk: { empty: React.ReactNode };
}) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const v = venueCopy.useCopy().t;
  const p = venueProtectCopy.useCopy().t;
  const x = exitLinesCopy.useCopy().t;
  const rows = positions?.value ?? [];
  const venue = useVenueApi();
  const exits = useVenueRead((signal) => venue.protections(owner, signal), `protections:${owner}`, VENUE_POLL_MS);
  const lostOf = (row: VenuePosition) => lostStop(row, exits.data?.protections ?? null, fills, resting);
  const [open, setOpen] = useState<{ kind: 'protect' | 'reverse'; position: VenuePosition } | null>(null);
  const closeReview = useReview();
  const [closing, setClosing] = useState<Closing | null>(null);
  const liveOf = (symbol: string) => rows.find((r) => r.symbol === symbol && parseAmount(r.size) > 0n) ?? null;
  const marketOf = (symbol: string) => perps.find((m) => m.symbol === symbol) ?? null;
  const dialogMarket = open ? marketOf(open.position.symbol) : null;
  const sorting = useDeskTable('positions', rows, POSITION_SORT, true, OPENING_SORT);
  const closeOf = (row: VenuePosition) => (
    <CloseControl
      position={row}
      figuresAsOf={positions?.asOf ?? null}
      market={marketOf(row.symbol)}
      owner={owner}
      run={run}
      closeSlippageBps={closeSlippageBps}
      onDone={onDone}
      review={closeReview}
      onReview={setClosing}
    />
  );
  const keysOf = (row: VenuePosition) => (
    <>
      <Button
        tone="secondary"
        disabled={breakevenBusy}
        aria-label={x('Breakeven on row', { symbol: row.symbol })}
        onClick={() => onBreakeven(row.symbol)}
      >
        {x('Breakeven')}
      </Button>{' '}
      <Button
        tone="secondary"
        disabled={marketOf(row.symbol) === null}
        aria-label={p('Protect button', { symbol: row.symbol })}
        onClick={() => setOpen({ kind: 'protect', position: row })}
      >
        {p('Protect key')}
      </Button>{' '}
      <Button
        tone="secondary"
        disabled={marketOf(row.symbol) === null}
        aria-label={p('Reverse button', { symbol: row.symbol })}
        onClick={() => setOpen({ kind: 'reverse', position: row })}
      >
        {p('Reverse key')}
      </Button>
      <BreakevenAnswer note={breakevenNote(row.symbol)} />
    </>
  );
  const tickOf = (symbol: string) => marketOf(symbol)?.tickSize ?? null;
  const money = (value: string | null) => shown(fmtPrice(value, '0.01'));
  const pct = (ratio: string | null) => shown(fmtPct(ratio));
  const deskColumns: Column<VenuePosition>[] = [
    {
      key: 'market',
      label: v('Market'),
      cell: (row) => {
        const lost = lostOf(row);
        return lost ? (
          <span className="lt-stack-tight">
            {row.symbol}
            <LostStopWarning stop={lost} testId="position-lost-stop" />
          </span>
        ) : (
          row.symbol
        );
      },
    },
    { key: 'side', label: v('Side'), cell: (row) => word(v, 'side', row.side), cellMarks: (row) => ({ 'data-side': row.side }) },
    {
      key: 'size',
      label: t('Quantity column'),
      align: 'end',
      cell: (row) => shown(row.size),
      cellMarks: () => ({ 'data-cell': 'size' }),
    },
    {
      key: 'value',
      label: t('Market value'),
      align: 'end',
      cell: (row) => money(positionValue(row)),
      cellMarks: () => ({ 'data-cell': 'value' }),
    },
    {
      key: 'mark',
      label: t('Mark'),
      align: 'end',
      cell: (row) => <MarketPrice value={row.markPrice} tick={tickOf(row.symbol)} />,
      cellMarks: () => ({ 'data-cell': 'mark' }),
    },
    {
      key: 'entry',
      label: t('Average price'),
      align: 'end',
      cell: (row) => <MarketPrice value={row.entryPrice} tick={tickOf(row.symbol)} hide={shown} />,
      cellMarks: () => ({ 'data-cell': 'entry' }),
    },
    {
      key: 'last',
      label: t('Last price'),
      align: 'end',
      cell: (row) => <PositionLast symbol={row.symbol} tick={tickOf(row.symbol)} />,
      cellMarks: () => ({ 'data-cell': 'last' }),
    },
    {
      key: 'unrealised',
      label: t('Position open result'),
      align: 'end',
      cell: (row) => shown(row.unrealisedPnl),
      cellMarks: (row) => ({ 'data-cell': 'unrealised', ...signOf(row.unrealisedPnl) }),
    },
    {
      key: 'unrealised-pct',
      label: t('Open result percent'),
      align: 'end',
      cell: (row) => pct(openResultRatio(row)),
      cellMarks: (row) => ({ 'data-cell': 'unrealised-pct', ...signOf(row.unrealisedPnl) }),
    },
    {
      key: 'margin',
      label: t('Margin'),
      align: 'end',
      cell: (row) => shown(fmtAmount(row.margin, { places: row.margin.split('.')[1]?.length ?? 0, fixed: true })),
      cellMarks: () => ({ 'data-cell': 'margin' }),
    },
    {
      key: 'leverage',
      label: t('Leverage'),
      align: 'end',
      cell: (row) => `${leverageTimes(row.leverageBps)}x ${t(`mode_${row.marginMode}`)}`,
      cellMarks: () => ({ 'data-cell': 'leverage' }),
    },
    {
      key: 'liquidation',
      label: t('Liquidation price'),
      align: 'end',
      cell: (row) => (
        <Known value={row.liquidationPrice} render={(value) => <MarketPrice value={value} tick={tickOf(row.symbol)} hide={shown} />} />
      ),
      cellMarks: () => ({ 'data-cell': 'liquidation' }),
    },
    { key: 'keys', label: '', cell: keysOf, cellMarks: () => ({ 'data-cell': 'keys' }) },
    { key: 'actions', label: '', cell: closeOf, cellMarks: () => ({ 'data-cell': 'actions' }) },
  ];
  return (
    <div data-testid="venue-positions" data-lit-keys="row">
      <ReadProblem failure={failure} venueName={venueName} />
      {rows.length === 0 && !positions ? (
        failure ? null : (
          <p className="lt-quiet" role="status" data-testid="venue-positions-loading">
            {t('Positions loading', { venue: venueName })}
          </p>
        )
      ) : (
        <Table
          caption={t('Positions')}
          dense
          scroll
          {...sorting.tableProps}
          columns={sorting.columns(deskColumns)}
          rows={sorting.rows}
          rowKey={(row) => row.symbol}
          rowMarks={(row) => ({ 'data-symbol': row.symbol })}
          empty={desk.empty}
        />
      )}
      <AsOfLine of={positions} />
      {closeReview.shown && closing ? <CloseReview review={closeReview} {...closing} /> : null}
      {open && dialogMarket && open.kind === 'protect' ? (
        <ProtectDialog
          market={dialogMarket}
          position={liveOf(open.position.symbol)}
          side={open.position.side}
          owner={owner}
          venueName={venueName}
          run={run}
          onClose={() => setOpen(null)}
          fills={fills}
          resting={resting}
        />
      ) : null}
      {open && dialogMarket && open.kind === 'reverse' ? (
        <ReverseDialog
          snapshot={open.position}
          live={liveOf(open.position.symbol)}
          market={dialogMarket}
          owner={owner}
          run={run}
          together={ordersPerAction >= 2}
          worstPrice={(position) => closeWorstPrice(position, dialogMarket.tickSize, closeSlippageBps)}
          onDone={onDone}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

function MarketPrice({ value, tick, hide }: { value: string; tick: string | null; hide?: (text: string) => string }) {
  const text = fmtPrice(value, tick);
  const seen = hide ? hide(text) : text;
  return <span title={seen === text ? value : undefined}>{seen}</span>;
}

const OPENING_SORT: SortState = { columnId: 'market', direction: 'asc' };

const POSITION_SORT: DeskColumnKeys<VenuePosition> = {
  market: { type: 'text', value: (row) => row.symbol },
  side: { type: 'text', value: (row) => row.side },
  size: { type: 'decimal', value: (row) => row.size },
  value: { type: 'decimal', value: (row) => positionValue(row) },
  entry: { type: 'decimal', value: (row) => row.entryPrice },
  mark: { type: 'decimal', value: (row) => row.markPrice },
  unrealised: { type: 'decimal', value: (row) => row.unrealisedPnl },
  'unrealised-pct': { type: 'decimal', value: (row) => openResultRatio(row) },
  margin: { type: 'decimal', value: (row) => row.margin },
  liquidation: { type: 'decimal', value: (row) => (row.liquidationPrice.known ? row.liquidationPrice.value : null) },
};

const CLOSE_HOLD_WAIT_MAX_MS = 15_000;
const CLOSE_BEST_PRICES_MAX_MS = 3_000;

function closePart(percent: string): number | null {
  if (!/^\d+$/.test(percent.trim())) return null;
  const part = Number(percent);
  return part >= 1 && part <= 100 ? part : null;
}

interface CloseDraft {
  readonly target: Ref | null;
  readonly percent: string;
  readonly order: ReviewedOrder;
}

interface Closing {
  readonly order: ReviewedOrder;
  readonly market: VenueMarket;
}

function CloseReview({ review, order, market }: Closing & { review: Review }) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <ReviewSheet
      review={review}
      title={t('Close review title', { symbol: order.symbol })}
      testId="venue-close-review"
      confirmLabel={t('Close confirm')}
      assets={{ base: market.baseAsset, quote: market.quoteAsset }}
      lines={(ready) => <CloseLines order={ready?.order ?? order} preview={ready?.preview.value} market={market} />}
      after={
        <>
          <AsOfLine asOf={review.shown?.ready?.preview.asOf} />
          <p className="lt-quiet">{t('Close review note')}</p>
        </>
      }
    />
  );
}

function CloseLines({ order, preview, market }: { order: ReviewedOrder; preview: VenuePreview | undefined; market: VenueMarket }) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const v = venueCopy.useCopy().t;
  const fee = (value: VenuePreview['venueFee'] | undefined) =>
    value?.known ? `${shown(displayAmount(value.value.amount))} ${value.value.asset}` : v('Not known');
  return (
    <>
      <div>
        <dt>{t('Close review size')}</dt>
        <dd className="lt-num" data-line="close-size" data-value={order.amount}>
          {shown(displayAmount(order.amount))} {market.baseAsset}
        </dd>
      </div>
      <div>
        <dt>{t('Close review side')}</dt>
        <dd data-line="close-side" data-value={order.side}>
          {t('Close review side value', { side: word(v, 'side', order.side) })}
        </dd>
      </div>
      <div>
        <dt>{t('Close review worst')}</dt>
        <dd className="lt-num" data-line="worst-price" data-value={order.price}>
          {displayAmount(order.price)} {market.quoteAsset}
        </dd>
      </div>
      <div>
        <dt>{v('Venue fee')}</dt>
        <dd className="lt-num" data-line="venue-fee">
          {fee(preview?.venueFee)}
        </dd>
      </div>
      <div>
        <dt>{v('Our builder fee')}</dt>
        <dd className="lt-num" data-line="builder-fee">
          {fee(preview?.builderFee)}
        </dd>
      </div>
    </>
  );
}

function CloseControl({
  position,
  figuresAsOf,
  market,
  owner,
  run,
  closeSlippageBps,
  onDone,
  review,
  onReview,
}: {
  position: VenuePosition;
  figuresAsOf: string | null;
  market: VenueMarket | null;
  owner: string;
  run: RunAction;
  closeSlippageBps: number | null;
  onDone: () => void;
  review: Review;
  onReview: (closing: Closing) => void;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const send = useSend(owner);
  const [percent, setPercent] = useState('40');
  const part = closePart(percent);
  const [result, setResult] = useState<{ amount: string; asset: string; result: ActionResult } | null>(null);
  const [draft, setDraft] = useState<CloseDraft | null>(null);
  const [fromLast, setFromLast] = useState(false);
  const sendingLast = useRef(false);
  const [busyLast, setBusyLast] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const waitStop = useRef<AbortController | null>(null);
  useLeave(() => waitStop.current?.abort());
  const [settledId, setSettledId] = useState<string | null>(null);
  const read = result?.result.kind === 'unknown' ? result.result : null;
  const unknown = read && read.clientOrderId !== settledId ? read : null;
  const refuse = (detail: string) => setProblem(t('Close refused', { detail }));

  async function reviewClose() {
    if (unknown || !market || part === null || reading) return;
    setProblem(null);
    setReading(true);
    waitStop.current?.abort();
    const stop = new AbortController();
    waitStop.current = stop;
    try {
      const held = await venue.positionRefs(owner, { onWait: setWaiting, signal: stop.signal, maxMs: CLOSE_HOLD_WAIT_MAX_MS });
      if (stop.signal.aborted) return;
      if (!held.ok && heldReadSeconds(held) === null) return refuse(held.message);
      const now = held.ok ? held.data.positions.find((p) => p.symbol === position.symbol && p.side === position.side) : null;
      if (now === undefined) return refuse(t('Close gone', { symbol: position.symbol }));
      const next = await draftOf(market, part, now);
      if (stop.signal.aborted) return;
      setDraft(next);
      if (now) openReview({ order: next.order, market }, now.ref);
      else setFromLast(true);
    } catch (e) {
      refuse(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
      setWaiting(null);
    }
  }

  async function draftOf(market: VenueMarket, part: number, now: { readonly ref: Ref; readonly size: string } | null): Promise<CloseDraft> {
    const target = now?.ref ?? null;
    const size = now?.size ?? position.size;
    const amount = part === 100 ? size : partOf(size, part, market.lotSize);
    if (draft?.target === target && draft.percent === percent && draft.order.amount === amount) return draft;
    const type = market.orderTypes.includes('market') ? 'market' : 'limit';
    const best = type === 'market' ? await venue.bestPrices(position.symbol, AbortSignal.timeout(CLOSE_BEST_PRICES_MAX_MS)) : null;
    const price =
      type === 'market'
        ? closeMarketPrice(position, market.tickSize, best?.ok ? best.data : null, closeSlippageBps)
        : closeWorstPrice(position, market.tickSize, closeSlippageBps);
    return {
      target,
      percent,
      order: {
        kind: 'place_order',
        symbol: position.symbol,
        side: position.side === 'long' ? 'sell' : 'buy',
        type,
        amount,
        price,
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: keys.close(owner, target ?? position.symbol, draftId()),
        builderFee: null,
      },
    };
  }

  const answered = (answer: ActionResult, sent: ReviewedOrder) => {
    if (!keepsDraft(answer)) setDraft(null);
    setResult({ amount: sent.amount, asset: market?.baseAsset ?? '', result: answer });
    onDone();
  };

  function openReview({ order, market }: Closing, target: Ref) {
    onReview({ order, market });
    let maxMs: number | undefined = CLOSE_HOLD_WAIT_MAX_MS;
    review.open({
      id: 'position.close',
      quote: (closed) => {
        const heard = venue.review({ owner, target, order }, { signal: closed, maxMs });
        maxMs = undefined;
        return heard;
      },
      send,
      refused: (refusal) => {
        if (heldReadSeconds(refusal) !== null) return setFromLast(true);
        setDraft(null);
        refuse(refusal.message);
      },
      answered: (answer, sent) => {
        answered(answer, sent);
        if (answer.kind !== 'unknown') review.close();
      },
    });
  }

  async function confirmLast({ order }: CloseDraft) {
    if (sendingLast.current) return;
    sendingLast.current = true;
    setBusyLast(true);
    const answer = await run(order);
    sendingLast.current = false;
    setBusyLast(false);
    setFromLast(false);
    answered(answer, order);
  }

  return (
    <div className="lt-stack" data-testid="venue-close">
      <TextField
        label={t('Close percent', { symbol: position.symbol })}
        inputMode="numeric"
        aria-label={t('Close percent', { symbol: position.symbol })}
        value={percent}
        onChange={setPercent}
        aria-invalid={part === null || undefined}
        hint={part === null ? t('Close percent range') : undefined}
      />
      <Button
        tone="secondary"
        disabled={unknown !== null || market === null || part === null || waiting !== null || reading}
        onClick={() => void reviewClose()}
      >
        {part === null ? t('Close button no percent') : t('Close button', { percent: String(part) })}
      </Button>
      {reading && waiting === null ? (
        <p className="lt-quiet" role="status" data-testid="venue-close-reading">
          {t('Close reading')}
        </p>
      ) : null}
      {waiting !== null ? (
        <p className="lt-quiet" role="status" data-testid="venue-close-waiting">
          {t('Close waiting', { count: String(waiting) })}
        </p>
      ) : null}
      {problem ? (
        <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-close-refused">
          {problem}
        </p>
      ) : null}
      {fromLast && draft && market ? (
        <Sheet
          open
          title={t('Close review title', { symbol: position.symbol })}
          testId="venue-close-review"
          onClose={() => setFromLast(false)}
          closeButton={false}
          footer={
            <>
              <Button tone="secondary" data-autofocus="" onClick={() => setFromLast(false)}>
                {v('Close review')}
              </Button>
              <Button tone="primary" busy={busyLast} onClick={() => void confirmLast(draft)}>
                {t('Close confirm')}
              </Button>
            </>
          }
        >
          <div className="lt-stack">
            <dl className="lt-kv">
              <CloseLines order={draft.order} preview={undefined} market={market} />
            </dl>
            <p className="lt-quiet" role="status" data-testid="venue-close-last-figures">
              {t('Close review last figures')}
            </p>
            <AsOfLine asOf={figuresAsOf} />
            <p className="lt-quiet">{t('Close review note')}</p>
          </div>
        </Sheet>
      ) : null}
      {market === null ? (
        <p className="lt-quiet" data-testid="venue-close-unlisted">
          {t('Close unlisted', { symbol: position.symbol })}
        </p>
      ) : null}
      {result ? (
        <p role="status" data-testid="venue-close-outcome">
          {t('Close sent', { amount: shown(displayAmount(result.amount)), asset: result.asset, outcome: outcomeText(v, result.result) })}
        </p>
      ) : null}
      {read?.clientOrderId ? (
        <ReadBack
          owner={owner}
          clientOrderId={read.clientOrderId}
          onSettled={() => {
            if (settledId === read.clientOrderId) return;
            setDraft(null);
            setSettledId(read.clientOrderId);
            onDone();
          }}
        />
      ) : null}
    </div>
  );
}

function History({ fills, desk }: { fills: AsOf<VenueFill[]> | null; desk: { empty: React.ReactNode } }) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const v = venueCopy.useCopy().t;
  const closed: ClosedRow[] = useMemo(() => closedPositionsOf(fills?.value ?? []), [fills]);
  const sorting = useDeskTable('closed', closed, CLOSED_SORT, true);
  return (
    <div data-testid="venue-history">
      {closed.length > 0 ? (
        <Table
          caption={t('Closed positions')}
          dense
          scroll
          {...sorting.tableProps}
          columns={sorting.columns([
            { key: 'market', label: v('Market'), cell: (r) => r.symbol },
            {
              key: 'realised',
              label: v('Realised result'),
              align: 'end',
              cell: (r) => shown(r.realised),
              cellMarks: () => ({ 'data-cell': 'realised' }),
            },
            {
              key: 'venue-fees',
              label: v('Venue fee'),
              align: 'end',
              cell: (r) => shown(r.venueFee),
              cellMarks: () => ({ 'data-cell': 'venue-fees' }),
            },
            {
              key: 'builder-fees',
              label: v('Our builder fee'),
              align: 'end',
              cell: (r) => shown(r.builderFee),
              cellMarks: () => ({ 'data-cell': 'builder-fees' }),
            },
          ])}
          rows={sorting.rows}
          rowKey={(r) => `${r.symbol}:${r.closedAt}`}
          rowMarks={(r) => ({ 'data-closed': r.symbol, 'data-closed-at': r.closedAt })}
        />
      ) : null}
      <FillsTable fills={fills} desk={desk} hidden={hideBalances} />
      <p className="lt-quiet">
        <a className="lt-link" data-testid="trade-history-link" href={TRADE_HISTORY_HREF}>
          {t('Trade history link')}
        </a>
      </p>
    </div>
  );
}

const RECENT_ORDERS = '20';

function recentOrderAvgFillPrice(order: VenueOrder, fillsByOrder: ReadonlyMap<string, VenueFillGroup>): string | null {
  const filled = parseAmount(order.filled);
  if (filled <= 0n) return null;
  if (order.averagePrice !== null) return order.averagePrice;
  if (!order.venueClientOrderId) return null;
  const group = fillsByOrder.get(order.venueClientOrderId.toLowerCase());
  if (!group || group.average === null) return null;
  return parseAmount(group.amount) === filled ? group.average : null;
}

function recentOrderTotal(order: VenueOrder, fillsByOrder: ReadonlyMap<string, VenueFillGroup>): string | null {
  return orderTotal(order.filled, recentOrderAvgFillPrice(order, fillsByOrder));
}

function recentOrderRealised(order: VenueOrder, fillsByOrder: ReadonlyMap<string, VenueFillGroup>): string | null {
  if (!order.venueClientOrderId) return null;
  return fillsByOrder.get(order.venueClientOrderId.toLowerCase())?.realisedPnl ?? null;
}

function signOf(value: string | null): Record<string, string> {
  const n = value === null ? null : parseAmount(value);
  return n === null || n === 0n ? {} : { 'data-sign': n > 0n ? 'up' : 'down' };
}

function recentOrderLimitPrice(order: VenueOrder): string | null {
  return order.type === 'limit' || order.type === 'stop_limit' ? order.price : null;
}

function placeAgainFill(order: VenueOrder): TicketFill | null {
  if (!(isVenueOrderStatus(order.status) && VENUE_ORDER_FINAL[order.status])) return null;
  if (order.type !== 'market' && order.type !== 'limit') return null;
  if (order.trigger || order.reduceOnly) return null;
  if (order.origin !== undefined && order.origin !== 'user') return null;
  if (parseAmount(order.amount) <= 0n) return null;
  const price = recentOrderLimitPrice(order);
  return price === null ? { size: order.amount } : { size: order.amount, price };
}

export function RecentOrders({
  owner,
  fills,
  panel,
}: {
  owner: string;
  fills: readonly VenueFill[] | null;
  panel?: BlotterDesk & {
    venueName: string;
    asset: string;
    placeAgain?: (order: VenueOrder, fill: TicketFill) => (() => void) | null;
  };
}) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const v = venueCopy.useCopy().t;
  const time = useEventTime();
  const venue = useVenueApi();
  const read = useVenueRead(
    async (signal) => {
      const page = await venue.orderHistory(owner, { limit: RECENT_ORDERS }, signal);
      return page.ok ? { ok: true as const, data: { asOf: page.data.asOf, value: page.data.orders } } : page;
    },
    `venue-recent-orders:${owner}`,
    VENUE_POLL_MS,
  );
  const fillsByOrder = useMemo(() => {
    const map = new Map<string, VenueFillGroup>();
    if (!fills?.length) return map;
    for (const group of groupVenueFillsByOrder(fills)) {
      if (group.order) map.set(group.order.toLowerCase(), group);
    }
    return map;
  }, [fills]);
  const narrowed = usePanelMarket();
  const rows: VenueOrderHistoryEntry[] = (read.data?.value ?? []).filter((r) => !narrowed || r.order.symbol === narrowed.symbol);
  const sortKeys = useMemo(() => recentOrderSortKeys(fillsByOrder), [fillsByOrder]);
  const sorting = useDeskTable('recent-orders', rows, sortKeys, true, OPENING_SORT);
  if (rows.length === 0 && panel && !read.data) return <ReadProblem failure={read.failure} venueName={panel.venueName} />;
  if (rows.length === 0 && !panel) return null;
  return (
    <div className={panel ? 'pd-blotter' : undefined} data-testid={panel ? 'perps-recent-orders' : 'venue-recent-orders'}>
      <Table
        caption={t('Recent orders')}
        dense
        scroll
        {...sorting.tableProps}
        columns={sorting.columns([
          { key: 'market', label: v('Market'), cell: (r) => r.order.symbol },
          {
            key: 'status',
            label: v('Status'),
            cell: (r) => {
              const part = partialEnd(r.order);
              return part ? v('Status part filled', { unfilled: shown(displayAmount(part.unfilled)) }) : word(v, 'status', r.order.status);
            },
            cellMarks: (r) => ({ 'data-cell': 'status', 'data-status': r.order.status }),
          },
          {
            key: 'side',
            label: v('Side'),
            cell: (r) => word(v, 'side', r.order.side),
            cellMarks: (r) => ({ 'data-side': r.order.side }),
          },
          {
            key: 'type',
            label: v('Type'),
            cell: (r) => orderTypeWords(v, r.order, hideBalances),
            cellMarks: () => ({ 'data-cell': 'type' }),
          },
          {
            key: 'amount',
            label: v('Amount'),
            align: 'end',
            cell: (r) => shown(displayAmount(r.order.amount)),
            cellMarks: () => ({ 'data-cell': 'amount' }),
          },
          {
            key: 'filled',
            label: v('Filled'),
            align: 'end',
            cell: (r) => shown(displayAmount(r.order.filled)),
            cellMarks: () => ({ 'data-cell': 'filled' }),
          },
          {
            key: 'avg-fill-price',
            label: t('Avg fill price'),
            align: 'end',
            cell: (r) => shown(displayAmount(recentOrderAvgFillPrice(r.order, fillsByOrder))),
            cellMarks: () => ({ 'data-cell': 'avg-fill-price' }),
          },
          {
            key: 'limit',
            label: t('Limit'),
            align: 'end',
            cell: (r) => shown(displayAmount(recentOrderLimitPrice(r.order))),
            cellMarks: () => ({ 'data-cell': 'limit' }),
          },
          {
            key: 'total',
            label: t('Total cost'),
            align: 'end',
            cell: (r) => shown(fmtPrice(recentOrderTotal(r.order, fillsByOrder), '0.01')),
            cellMarks: () => ({ 'data-cell': 'total' }),
          },
          {
            key: 'realised',
            label: t('Order realised'),
            align: 'end',
            cell: (r) => shown(fmtPrice(recentOrderRealised(r.order, fillsByOrder), '0.01')),
            cellMarks: (r) => ({ 'data-cell': 'realised', ...signOf(recentOrderRealised(r.order, fillsByOrder)) }),
          },
          { key: 'time', label: v('Time'), cell: (r: VenueOrderHistoryEntry) => time(r.placedAt) },
          ...(panel?.placeAgain
            ? [
                {
                  key: 'again',
                  label: '',
                  cell: (r: VenueOrderHistoryEntry) => {
                    const fill = placeAgainFill(r.order);
                    const press = fill ? panel.placeAgain!(r.order, fill) : null;
                    if (!press) return null;
                    const words = { side: word(v, 'side', r.order.side), size: displayAmount(r.order.amount), symbol: r.order.symbol };
                    return (
                      <Button
                        tone="secondary"
                        size="sm"
                        aria-label={t(hideBalances ? 'Place again on hidden row' : 'Place again on row', words)}
                        onClick={press}
                      >
                        {t('Place again')}
                      </Button>
                    );
                  },
                  cellMarks: () => ({ 'data-cell': 'again' }),
                },
              ]
            : []),
        ])}
        rows={sorting.rows}
        rowKey={(r) => r.order.venueClientOrderId ?? r.order.venueOrderId ?? `${r.order.symbol}:${r.placedAt}`}
        rowMarks={(r) => (r.order.venueClientOrderId ? { 'data-client-order-id': r.order.venueClientOrderId } : {})}
        empty={
          panel ? (
            <DeskEmpty
              kind="recent"
              text={narrowed ? t('No orders on market', { asset: narrowed.asset }) : t('No recent orders')}
              asset={narrowed?.asset ?? panel.asset}
              onTrade={panel.onTrade}
            />
          ) : undefined
        }
      />
    </div>
  );
}

function onMarket<T extends { symbol: string }>(read: AsOf<T[]> | null, symbol: string | undefined): AsOf<T[]> | null {
  return read && symbol ? { ...read, value: read.value.filter((row) => row.symbol === symbol) } : read;
}

function recentOrderSortKeys(fillsByOrder: ReadonlyMap<string, VenueFillGroup>): DeskColumnKeys<VenueOrderHistoryEntry> {
  return {
    time: { type: 'text', value: (r) => r.placedAt },
    market: { type: 'text', value: (r) => r.order.symbol },
    side: { type: 'text', value: (r) => r.order.side },
    type: { type: 'text', value: (r) => r.order.type },
    'avg-fill-price': { type: 'decimal', value: (r) => recentOrderAvgFillPrice(r.order, fillsByOrder) },
    limit: { type: 'decimal', value: (r) => recentOrderLimitPrice(r.order) },
    amount: { type: 'decimal', value: (r) => r.order.amount },
    filled: { type: 'decimal', value: (r) => r.order.filled },
    total: { type: 'decimal', value: (r) => recentOrderTotal(r.order, fillsByOrder) },
    realised: { type: 'decimal', value: (r) => recentOrderRealised(r.order, fillsByOrder) },
    status: { type: 'text', value: (r) => r.order.status },
  };
}

type ClosedRow = ClosedPosition;

const CLOSED_SORT: DeskColumnKeys<ClosedRow> = {
  market: { type: 'text', value: (r) => r.symbol },
  realised: { type: 'decimal', value: (r) => r.realised },
  'venue-fees': { type: 'decimal', value: (r) => r.venueFee },
  'builder-fees': { type: 'decimal', value: (r) => r.builderFee },
};

const SETTLEMENTS_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

function Settlements({ owner }: { owner: string }) {
  const { timeZone } = usePreferences();
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const venue = useVenueApi();
  const since = useMemo(() => new Date(Date.now() - SETTLEMENTS_WINDOW_MS).toISOString(), []);
  const read = useVenueRead((signal) => venue.settlements(owner, since, signal), `settlements:${owner}`, VENUE_POLL_MS);
  const rows: VenueSettlement[] = read.data?.value ?? [];
  const sorting = useDeskTable('settlements', rows, settlementSortKeys(timeZone), true);
  if (read.failure && !read.data && !isNotOffered(read.failure))
    return (
      <p className="lt-refusal" role="alert" data-testid="venue-settlements-unread">
        {t('Settlements unread', { detail: read.failure.message })}
      </p>
    );
  if (rows.length === 0) return null;
  return (
    <div data-testid="venue-settlements">
      <Table
        caption={t('Settlements')}
        dense
        scroll
        {...sorting.tableProps}
        columns={sorting.columns([
          {
            key: 'market',
            label: t('Settlement market'),
            cell: (s) => <>{s.symbol}</>,
          },
          { key: 'why', label: t('Settlement why'), cell: (s) => t(`settlement_${s.kind}`), cellMarks: () => ({ 'data-cell': 'why' }) },
          {
            key: 'position',
            label: t('Settlement position'),
            align: 'end',
            cell: (s) =>
              s.side === null
                ? t('Settlement no position')
                : t('Settlement position value', { side: t(`side_${s.side}`), size: shown(s.size) }),
            cellMarks: () => ({ 'data-cell': 'position' }),
          },
          {
            key: 'price',
            label: t('Settlement price'),
            align: 'end',
            cell: (s) => shown(s.price),
            cellMarks: () => ({ 'data-cell': 'price' }),
          },
          {
            key: 'realised',
            label: t('Settlement result'),
            align: 'end',
            cell: (s) => shown(s.realisedPnl),
            cellMarks: () => ({ 'data-cell': 'realised' }),
          },
          {
            key: 'cancelled',
            label: t('Settlement cancelled'),
            align: 'end',
            cell: (s) => String(s.cancelledOrders.length),
            cellMarks: () => ({ 'data-cell': 'cancelled' }),
          },
          {
            key: 'time',
            label: t('Settlement time'),
            cell: (s) => <time dateTime={s.settledAt}>{stamp(s.settledAt, timeZone)}</time>,
            cellMarks: () => ({ 'data-cell': 'time' }),
          },
        ])}
        rows={sorting.rows}
        rowKey={(s) => `${s.symbol}:${s.settledAt}`}
        rowMarks={(s) => ({ 'data-settled': s.symbol, 'data-kind': s.kind, 'data-at': s.settledAt })}
      />
    </div>
  );
}

const settlementSortKeys = (zone: Preferences['timeZone']): DeskColumnKeys<VenueSettlement> => ({
  market: { type: 'text', value: (s) => s.symbol },
  why: { type: 'text', value: (s) => s.kind },
  price: { type: 'decimal', value: (s) => s.price },
  realised: { type: 'decimal', value: (s) => s.realisedPnl },
  time: { type: 'text', value: (s) => `${s.settledAt} ${stamp(s.settledAt, zone)}` },
});

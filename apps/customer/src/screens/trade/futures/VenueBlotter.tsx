import { venueBound } from '@intafaced/contracts/venue-price';
import { useBalance, useDeskView } from './desk-view';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Segmented } from '@intafaced/ui/lit';
import { Sheet, Table, TextField, type Column, type SortState } from '@intafaced/ui/lit/templates';
import { fmtPct, fmtPrice, useVenueTickers } from '../../../data';
import { openResultRatio, orderTotal, positionValue } from './position-figures';
import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { usePreferences, type Preferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import {
  draftId,
  heldReadSeconds,
  keys,
  leverageTimes,
  partOf,
  type AsOf,
  type VenueFill,
  type VenueBestPrices,
  type VenueMarket,
  type OrderIntent,
  type VenueOrder,
  type VenuePosition,
  type VenuePreview,
  type VenueSettlement,
  type VenueUp,
} from '../../../features/trade/venue-api';
import {
  AsOfLine,
  FillsTable,
  Known,
  OrdersTable,
  OutcomeLine,
  TestMark,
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
} from '../../../features/trade/venue/VenueKit';
import { groupVenueFillsByOrder, type VenueFillGroup, type VenueOrderHistoryEntry } from '../../../features/trade/venue/venue-fill-groups';
import { closedPositionsOf, type ClosedPosition } from './venue-history-logic';
import { useDeskTable, type DeskColumnKeys } from '../../../features/trade/venue/table-view';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { slippageLimit } from '../desk/venue-desk';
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
import { WIDE } from '../perps/frame/frame-fit';
import { useMediaQuery } from '../../../shared/outside';
import type { TicketFill } from './VenueTicket';
import { isVenueOrderStatus, VENUE_ORDER_FINAL } from '@intafaced/venue-contracts';

/** When a venue charges by tier and leaves `market.takerFeeBps` unknown on the public listing, fill from `/venue/fees` (new-account tier). */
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

/** What the blotter asks of the desk that draws it. */
export interface BlotterDesk {
  /** Takes the person to the order ticket (an empty list's "Trade BTC"). */
  onTrade: () => void;
  /**
   * The All venues tab: every connected venue's positions with their totals, close all and the sub-accounts
   * (AllVenuesPositions, what /trade/positions was). The address opens on it with `?open=positions`.
   */
  allVenues?: React.ReactNode;
}

/**
 * A market close's worst price: the owner's close tolerance (`/venue/status` `closeSlippageBps`, svc-trade's
 * TRADE_CLOSE_SLIPPAGE_BPS) from the venue's best price on the side the close meets, else from the mark. With the
 * tolerance blank svc-trade refuses the close by name (`trade.close_slippage_unset`); never a tolerance of our own.
 */
export function closeMarketPrice(
  position: VenuePosition,
  tick: string,
  read: { value: VenueBestPrices } | null,
  closeSlippageBps: number | null,
): string {
  const side = position.side === 'long' ? 'sell' : 'buy';
  const bound = read && closeSlippageBps !== null ? slippageLimit(side, read.value, String(closeSlippageBps), tick) : null;
  return bound ?? closeWorstPrice(position, tick, closeSlippageBps);
}

/**
 * A close's worst price: the owner's close tolerance from the mark, against the position, on the venue's price rule
 * rounded toward the mark (a long's sell up, a short's buy down; `venueBound`). Blank sends the mark itself, which
 * svc-trade refuses by name (`trade.close_slippage_unset`) before anything is signed.
 */
export function closeWorstPrice(position: VenuePosition, tick: string, closeSlippageBps: number | null): string {
  const mark = parseAmount(position.markPrice);
  const bps = BigInt(closeSlippageBps ?? 0);
  const raw = position.side === 'long' ? (mark * (10_000n - bps)) / 10_000n : (mark * (10_000n + bps)) / 10_000n;
  return venueBound(position.side === 'long' ? 'sell' : 'buy', { moved: formatAmount(raw), reference: formatAmount(mark), tick });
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
  /** Every listed contract: a position row closes on its own contract's lot and asset, whichever one the desk shows. */
  perps: readonly VenueMarket[];
  owner: string;
  account: VenueAccount;
  run: RunAction;
  /** Breakeven on a position's row (J-derivatives-32 #5). */
  onBreakeven: (symbol: string) => void;
  breakevenBusy: boolean;
  breakevenNote: (symbol: string) => BreakevenNote | null;
  desk: BlotterDesk;
  /** One list alone, with no tabs (the perp desk's orders panel). */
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
  const [cancelResult, setCancelResult] = useState<ActionResult | null>(null);
  // J-derivatives-04 #3, #4: a resting order changed (amended in place, or a reviewed cancel-and-replace) and orders
  // cancelled by id, by contract and by label, singly and in one signed batch.
  const [editing, setEditing] = useState<VenueOrder | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const narrowed = usePanelMarket();
  const positions = onMarket(account.positions.data, narrowed?.symbol);
  const shownOrders = onMarket(account.openOrders.data, narrowed?.symbol);
  const v = venueCopy.useCopy().t;
  const headKeys = usePanelKeys();
  const docked = useMediaQuery(WIDE);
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
      {/* On the docked desk the panel's plain title, as every desk panel's (issue 14361), its lists' tabs under it; on a
          phone the tabs are the title's line. */}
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
      {tab === 'funding' ? <VenueFunding market={market} owner={owner} venueName={status.venue.displayName} test={status.test} /> : null}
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
          test={status.test}
          venueName={status.venue.displayName}
          ordersPerAction={status.ordersPerAction ?? 1}
          closeSlippageBps={status.closeSlippageBps ?? null}
          onDone={account.reload}
          fills={account.fills.data?.value ?? null}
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
            test={status.test}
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
            onCancel={(o) => {
              const id = o.venueClientOrderId;
              if (!id) return;
              const key = keysHeld.get(id);
              const done = (r: ActionResult) => (setCancelResult(r), account.reload());
              if (key) void run({ kind: 'cancel_order', symbol: o.symbol, clientOrderKey: key }).then(done);
              // An order this page didn't place (a replacement, or one placed elsewhere) is cancelled by its venue id,
              // under one key per order, so a second press is the same cancel.
              else if ((status.cancelsPerAction ?? 0) >= 1)
                void run(
                  { kind: 'cancel_orders', orders: [{ symbol: o.symbol, venueClientOrderId: id }] },
                  { actionKey: keys.cancelBatch(owner, `one-${id.slice(2)}`) },
                ).then(done);
            }}
          />
          <OutcomeLine result={cancelResult} owner={owner} />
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
          <Settlements owner={owner} test={status.test} />
          <RecentOrders owner={owner} fills={account.fills.data?.value ?? null} test={status.test} />
          <History fills={account.fills.data} test={status.test} desk={empty('history', v('No fills'))} />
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
  test,
  venueName,
  ordersPerAction,
  closeSlippageBps,
  onDone,
  fills,
  onBreakeven,
  breakevenBusy,
  breakevenNote,
  desk,
}: {
  positions: AsOf<VenuePosition[]> | null;
  /** The positions read's last failure: with no rows it is said in place of "no positions"; with rows, beside them. */
  failure: { message: string; code?: string } | null;
  perps: readonly VenueMarket[];
  owner: string;
  run: RunAction;
  test: boolean;
  venueName: string;
  /** The most orders the venue takes in one signed action (status `ordersPerAction`). */
  ordersPerAction: number;
  /** The owner's close tolerance (status `closeSlippageBps`): null is blank, and svc-trade refuses every close. */
  closeSlippageBps: number | null;
  onDone: () => void;
  /** The account's fills: when each open position began, so a stop it lost is told from an earlier one's. */
  fills: readonly VenueFill[] | null;
  onBreakeven: (symbol: string) => void;
  breakevenBusy: boolean;
  breakevenNote: (symbol: string) => BreakevenNote | null;
  /** What it says with no position open. */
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
  const lostOf = (row: VenuePosition) => lostStop(row, exits.data?.protections ?? [], fills);
  // The open dialog, with the position as it was when it was opened: it stays open when the position closes.
  const [open, setOpen] = useState<{ kind: 'protect' | 'reverse'; position: VenuePosition } | null>(null);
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
      cell: (row) => <LastPrice symbol={row.symbol} tick={tickOf(row.symbol)} />,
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
    { key: 'margin', label: t('Margin'), align: 'end', cell: (row) => shown(row.margin), cellMarks: () => ({ 'data-cell': 'margin' }) },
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
      <TestMark test={test} />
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

/**
 * A price on a position's row at its market's own digits, the venue's exact figure on hover (J-derivatives-01 #9). `hide`
 * is privacy mode's mask: while it masks, the exact figure is not on hover either.
 */
function MarketPrice({ value, tick, hide }: { value: string; tick: string | null; hide?: (text: string) => string }) {
  const text = fmtPrice(value, tick);
  const seen = hide ? hide(text) : text;
  return <span title={seen === text ? value : undefined}>{seen}</span>;
}

/** The last trade the venue publishes for a contract; a dash where it publishes none (a perpetual's ticker has no last print). */
function LastPrice({ symbol, tick }: { symbol: string; tick: string | null }) {
  const read = useVenueTickers();
  const last = read.status === 'ready' ? (read.data.value[symbol]?.last ?? null) : null;
  return <>{fmtPrice(last, tick)}</>;
}

/** The redesign's tables open sorted by their first column, A to Z, with its arrow showing (issue 12900). */
const OPENING_SORT: SortState = { columnId: 'market', direction: 'asc' };

/** The positions table's sortable columns on the new perp desk. */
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

/**
 * How long a close waits in all for the venue's request limit before its review opens from the last figures instead:
 * longer than one hold the venue names (a few seconds), far shorter than a trader should wait with a position open.
 */
const CLOSE_HOLD_WAIT_MAX_MS = 15_000;

function closePart(percent: string): number | null {
  if (!/^\d+$/.test(percent.trim())) return null;
  const part = Number(percent);
  return part >= 1 && part <= 100 ? part : null;
}

/**
 * Close part of a position: one reduce-only order at the market with its own close id, sent only once the person has
 * confirmed its review (size, side, worst price and fees, read from svc-trade's own preview of the order, the same check
 * every order passes before it is sent). The id is held until the venue answers definitely, so a double press or a lost
 * answer is the same close, sent once: an answer that is not definite is read back by its client id and Close waits for
 * it. After a definite answer (filled, or a refused or cancelled IOC) the next press is a new close with a new id.
 * Closing never needs a fresh read it can't get: when the venue's request limit still holds its reads after
 * `CLOSE_HOLD_WAIT_MAX_MS`, the review opens from the last figures, marked with their time, its fees not known.
 */
function CloseControl({
  position,
  figuresAsOf,
  market,
  owner,
  run,
  closeSlippageBps,
  onDone,
}: {
  position: VenuePosition;
  /** When the position's figures were read: the time a review from the last figures is marked with. */
  figuresAsOf: string | null;
  /** The position's own contract; null while the venue's list does not name it, and then nothing is sent. */
  market: VenueMarket | null;
  owner: string;
  run: RunAction;
  closeSlippageBps: number | null;
  onDone: () => void;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const [percent, setPercent] = useState('40');
  const part = closePart(percent);
  const [result, setResult] = useState<{ amount: string; asset: string; result: ActionResult } | null>(null);
  const [review, setReview] = useState<{
    intent: OrderIntent;
    /** svc-trade's preview; null when the venue's request limit held it, and the review is from the last figures. */
    preview: AsOf<VenuePreview> | null;
    asset: string;
    quote: string;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const waitStop = useRef<AbortController | null>(null);
  const leaves = useCallback((el: HTMLDivElement | null) => {
    if (el === null) waitStop.current?.abort();
  }, []);
  const sending = useRef(false);
  // The worst price is read once per close id, so a double press sends the same close at the same price.
  const draft = useRef<{ percent: string; size: string; id: string; price: Promise<string> } | null>(null);
  // The client id of a not-definite close the venue's own record has since settled.
  const [settledId, setSettledId] = useState<string | null>(null);
  const read = result?.result.kind === 'unknown' ? result.result : null;
  const unknown = read && read.clientOrderId !== settledId ? read : null;

  async function reviewClose() {
    if (unknown || !market || part === null) return;
    setProblem(null);
    // One close id per (percent, size) until a definite answer: a second press is the same close.
    const type = market.orderTypes.includes('market') ? 'market' : 'limit';
    if (!draft.current || draft.current.percent !== percent || draft.current.size !== position.size)
      draft.current = {
        percent,
        size: position.size,
        id: draftId(),
        price:
          type === 'market'
            ? venue.bestPrices(position.symbol).then(
                (best) => closeMarketPrice(position, market.tickSize, best.ok ? best.data : null, closeSlippageBps),
                () => closeMarketPrice(position, market.tickSize, null, closeSlippageBps),
              )
            : Promise.resolve(closeWorstPrice(position, market.tickSize, closeSlippageBps)),
      };
    const { id, price } = draft.current;
    const amount = part === 100 ? position.size : partOf(position.size, part, market.lotSize);
    const intent: OrderIntent = {
      kind: 'place_order',
      symbol: position.symbol,
      side: position.side === 'long' ? 'sell' : 'buy',
      type,
      amount,
      price: await price,
      timeInForce: 'IOC',
      reduceOnly: true,
      clientOrderKey: keys.close(owner, position.symbol, id),
      builderFee: null,
    };
    waitStop.current?.abort();
    const stop = new AbortController();
    waitStop.current = stop;
    const preview = await venue.preview(owner, intent, { onWait: setWaiting, signal: stop.signal, maxMs: CLOSE_HOLD_WAIT_MAX_MS });
    if (stop.signal.aborted) return;
    setWaiting(null);
    const held = !preview.ok && heldReadSeconds(preview) !== null;
    if (!preview.ok && !held) return setProblem(t('Close refused', { detail: preview.message }));
    setReview({ intent, preview: preview.ok ? preview.data : null, asset: market.baseAsset, quote: market.quoteAsset });
  }

  async function confirm() {
    if (!review || sending.current) return;
    sending.current = true;
    const answer = await run(review.intent);
    sending.current = false;
    if (!keepsDraft(answer)) draft.current = null;
    setReview(null);
    setResult({ amount: review.intent.amount, asset: review.asset, result: answer });
    onDone();
  }

  const fee = (value: AsOf<VenuePreview>['value']['venueFee'] | undefined) =>
    value?.known ? `${shown(displayAmount(value.value.amount))} ${value.value.asset}` : v('Not known');

  return (
    <div className="lt-stack" data-testid="venue-close" ref={leaves}>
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
        disabled={unknown !== null || market === null || part === null || waiting !== null}
        onClick={() => void reviewClose()}
      >
        {part === null ? t('Close button no percent') : t('Close button', { percent: String(part) })}
      </Button>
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
      {review ? (
        <Sheet open title={t('Close review title', { symbol: review.intent.symbol })} onClose={() => setReview(null)} closeButton={false}>
          <div className="lt-stack" data-testid="venue-close-review">
            <dl className="lt-kv">
              <div>
                <dt>{t('Close review size')}</dt>
                <dd className="lt-num" data-line="close-size" data-value={review.intent.amount}>
                  {shown(displayAmount(review.intent.amount))} {review.asset}
                </dd>
              </div>
              <div>
                <dt>{t('Close review side')}</dt>
                <dd data-line="close-side" data-value={review.intent.side}>
                  {t('Close review side value', { side: word(v, 'side', review.intent.side) })}
                </dd>
              </div>
              <div>
                <dt>{t('Close review worst')}</dt>
                <dd className="lt-num" data-line="worst-price" data-value={review.intent.price}>
                  {displayAmount(review.intent.price)} {review.quote}
                </dd>
              </div>
              <div>
                <dt>{v('Venue fee')}</dt>
                <dd className="lt-num" data-line="venue-fee">
                  {fee(review.preview?.value.venueFee)}
                </dd>
              </div>
              <div>
                <dt>{v('Our builder fee')}</dt>
                <dd className="lt-num" data-line="builder-fee">
                  {fee(review.preview?.value.builderFee)}
                </dd>
              </div>
            </dl>
            {review.preview ? null : (
              <p className="lt-quiet" role="status" data-testid="venue-close-last-figures">
                {t('Close review last figures')}
              </p>
            )}
            <AsOfLine asOf={review.preview ? review.preview.asOf : figuresAsOf} />
            <p className="lt-quiet">{t('Close review note')}</p>
            <div className="lt-actions">
              <Button tone="secondary" onClick={() => setReview(null)}>
                {v('Cancel')}
              </Button>
              <Button tone="primary" onClick={() => void confirm()}>
                {t('Close confirm')}
              </Button>
            </div>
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
            // The venue's own record settled the close: the next press is a new close.
            draft.current = null;
            setSettledId(read.clientOrderId);
            onDone();
          }}
        />
      ) : null}
    </div>
  );
}

/** History: the closed positions' realised result and fees, summed from the venue's fills, then every fill. */
function History({ fills, test, desk }: { fills: AsOf<VenueFill[]> | null; test: boolean; desk: { empty: React.ReactNode } }) {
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
      <FillsTable fills={fills} test={test} desk={desk} hidden={hideBalances} />
    </div>
  );
}

/** How many of the venue's newest orders the desk's History lists. */
const RECENT_ORDERS = '20';

/**
 * Average fill price of one order in Recent orders: the venue's own `averagePrice` when reported; else, when the
 * venue's order history leaves it null, the exact weighted average from the account's fills for this order if they
 * cover every unit filled. Never falls back to `order.price` (a market order's slippage bound or a limit's order price).
 */
function recentOrderAvgFillPrice(order: VenueOrder, fillsByOrder: ReadonlyMap<string, VenueFillGroup>): string | null {
  const filled = parseAmount(order.filled);
  if (filled <= 0n) return null;
  if (order.averagePrice !== null) return order.averagePrice;
  if (!order.venueClientOrderId) return null;
  const group = fillsByOrder.get(order.venueClientOrderId.toLowerCase());
  if (!group || group.average === null) return null;
  return parseAmount(group.amount) === filled ? group.average : null;
}

/** An order's total cost in Recent orders: what filled, at its average fill price; a dash until it is known. */
function recentOrderTotal(order: VenueOrder, fillsByOrder: ReadonlyMap<string, VenueFillGroup>): string | null {
  return orderTotal(order.filled, recentOrderAvgFillPrice(order, fillsByOrder));
}

/** An order's realised result in Recent orders: only where every one of its fills carries one (the fill group's sum). */
function recentOrderRealised(order: VenueOrder, fillsByOrder: ReadonlyMap<string, VenueFillGroup>): string | null {
  if (!order.venueClientOrderId) return null;
  return fillsByOrder.get(order.venueClientOrderId.toLowerCase())?.realisedPnl ?? null;
}

/** A figure's sign as a mark the desk colours: up, down, or nothing for zero or a dash. */
function signOf(value: string | null): Record<string, string> {
  const n = value === null ? null : parseAmount(value);
  return n === null || n === 0n ? {} : { 'data-sign': n > 0n ? 'up' : 'down' };
}

/**
 * Limit price of one order in Recent orders: shown for limit orders (where `order.price` is the limit price); absent
 * for market orders (where `order.price` is the slippage bound / worst accepted price).
 */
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

/**
 * The new perp desk's recent orders (S30): the account's newest orders as the venue records them, a cancelled one
 * included, with its status (a cancelled order as an outlined chip) and separate Avg fill price and Limit columns. A
 * record only: nothing here cancels or edits. Shown only once the venue answers with at least one order.
 */
export function RecentOrders({
  owner,
  fills,
  test,
  panel,
}: {
  owner: string;
  fills: readonly VenueFill[] | null;
  test: boolean;
  /** The perp desk's own panel of them, which says when there are none; absent, the History tab's list. */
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
      {panel ? null : <TestMark test={test} />}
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

/** A list read narrowed to one market's rows; the read itself when its panel shows every market. */
function onMarket<T extends { symbol: string }>(read: AsOf<T[]> | null, symbol: string | undefined): AsOf<T[]> | null {
  return read && symbol ? { ...read, value: read.value.filter((row) => row.symbol === symbol) } : read;
}

/** The recent orders' sortable columns on the new perp desk. */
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

/** The closed positions' sortable columns on the new perp desk. */
const CLOSED_SORT: DeskColumnKeys<ClosedRow> = {
  market: { type: 'text', value: (r) => r.symbol },
  realised: { type: 'decimal', value: (r) => r.realised },
  'venue-fees': { type: 'decimal', value: (r) => r.venueFee },
  'builder-fees': { type: 'decimal', value: (r) => r.builderFee },
};

/** How far back the history reads the venue's settlements. */
const SETTLEMENTS_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * The person's positions the venue settled, and orders it cancelled, when a market's deployer halted it or it split
 * (J-derivatives-27 #9 #10): each as the venue records it, with its time and realised result.
 */
function Settlements({ owner, test }: { owner: string; test: boolean }) {
  const { timeZone } = usePreferences();
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const venue = useVenueApi();
  const since = useMemo(() => new Date(Date.now() - SETTLEMENTS_WINDOW_MS).toISOString(), []);
  const read = useVenueRead((signal) => venue.settlements(owner, since, signal), `settlements:${owner}`, VENUE_POLL_MS);
  const rows: VenueSettlement[] = read.data?.value ?? [];
  const sorting = useDeskTable('settlements', rows, settlementSortKeys(timeZone), true);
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
            cell: (s) => (
              <>
                {s.symbol} <TestMark test={test} />
              </>
            ),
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

/** The settlements' sortable and filterable columns on the new perp desk. */
const settlementSortKeys = (zone: Preferences['timeZone']): DeskColumnKeys<VenueSettlement> => ({
  market: { type: 'text', value: (s) => s.symbol },
  why: { type: 'text', value: (s) => s.kind },
  price: { type: 'decimal', value: (s) => s.price },
  realised: { type: 'decimal', value: (s) => s.realisedPnl },
  time: { type: 'text', value: (s) => `${s.settledAt} ${stamp(s.settledAt, zone)}` },
});

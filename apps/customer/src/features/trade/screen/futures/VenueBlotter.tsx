import { useReveal } from '../../../../shared/reveal';
import { useBalance, useDeskView } from './desk-view';
import { useOrderDrop } from './order-drop';
import { sendOneCancel } from './cancel-one';
import type { WaitedOrder } from '../../venue/waited-order';
import { confirmKey, useSendReview, type ReviewCheck } from '../../venue/use-send-review';
import { TypedLine, useKeyboardStart } from '../../venue/keyboard-start';
import { Fragment, Suspense, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppProduct } from '@intafaced/ui/product';
import { Button, Segmented, Tooltip, TooltipContent, TooltipTrigger, useToastIfAny } from '@intafaced/ui/lit';
import { Sheet, Table, TextField, type Column, type SortState } from '@intafaced/ui/lit/templates';
import { fmtAmount, fmtPct, fmtPrice, UNKNOWN } from '../../../../data';
import { PositionLast } from './position-last';
import { openResultRatio, orderTotal, positionValue } from './position-figures';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { amountAtStep, amountWithCoin, priceAtTick } from '../../venue/own-step';
import { lazyPart } from '../../../../shared/lazy-room';
import { useHeldColumns } from '../../../../shared/held-columns';
import { useTimeout, useWhenSet } from '../../../../shared/outside';
import { usePractice } from '../../../../shared/practice';
import { uiCopy } from '../../../../shared/ui-copy';
import { usePreferences, type Preferences } from '../../../../shared/preferences';
import { rowTime, stamp } from '../../../../shared/time';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import { useAccountPollMs, useVenueRead } from '../../venue/shared-read';
import { saidBy, type Said } from '../../venue/last-said';
import { LastSaidLine } from '../../venue/LastSaidLine';
import {
  heldReadSeconds,
  isNotOffered,
  leverageTimes,
  partOf,
  type AsOf,
  type VenueFill,
  type VenueMarket,
  type OrderIntent,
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
  UnsentNote,
} from '../../venue/VenueKit';
import { groupVenueFillsByOrder, type VenueFillGroup, type VenueOrderHistoryEntry } from '../../venue/venue-fill-groups';
import { closedPositionsOf, moneyUnit, type ClosedPosition } from './venue-history-logic';
import { RowGone, useStillRows } from '../../venue/still-rows';
import { useDeskTable, type DeskColumnKeys } from '../../venue/table-view';
import { venueCopy } from '../../venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { SessionFirst, useSessionFirst, useSessionRefused } from '../../venue/VenueSession';
import { smallestWords, underSmallestOrder, type UnderSmallest } from './smallest-order';
import { AtMark } from './at-mark';
import { reverseWorstPrice } from './close-prices';
import {
  lostClosesOf,
  lostCloseSettled,
  lostCloseToRepeat,
  readBackLostCloses,
  endLostClosesOfGone,
  heldCloseIsGone,
  holdsClose,
  endOfLostClose,
  sendClose,
  useEndedCloses,
  useLostCloses,
  type LostClose,
} from './closes-asked';
import { VenueCancelMany, VenueEditOrder } from '../desk/VenueOrderChanges';
import { entryKindOf } from '../../venue/waiting-entry';
import { VenueDeadMan } from '../desk/VenueDeadMan';
import { spotVenueCopy } from '../desk/venue-copy';
import { LostStopWarning, ProtectDialog, ReverseDialog } from './VenueProtect';
import { lostStop } from './lost-stop';
import { stopKindOn } from './venue-protect-logic';
import { venueProtectCopy } from './venue-protect-copy';
import { VenueCalculator } from './VenueCalculator';
import { useCrossAvailable } from './use-cross-available';
import { BreakevenAnswer } from './BreakevenAnswer';
import type { BreakevenNote } from './use-breakeven';
import { useHeldPress } from './use-held-press';
import { ReadingRows } from './OwnWait';
import { onDesk, signedText } from './signed';
import { signedMoney } from './signed-money';
import { exitLinesCopy } from './exit-lines-copy';
import { VenueFunding } from './VenueFunding';
import { DeskEmpty, type DeskEmptyKind } from '../perps/desk-empty';
import { useDeskPlace } from '../perps/places';
import { WaitingOrders } from '../perps/WaitingOrders';
import { openSearch } from '../../../../shared/search-entry';
import { useSummit } from '../summit/summit-context';
import { usePanelKeys } from '../perps/panel-keys';
import { usePanelMarket, useRowInView, useRowPick, useRowsMarket } from '../perps/panel-market';
import { RowsNote } from '../perps/link-rows';
import { linkCopy } from '../perps/link-copy';
import { HistoryTrades, HistoryBar, OPENING_HISTORY, PastOrdersNote, usePastOrders } from './history-panel';
import { historyCopy } from './history-copy';
import type { HistoryFilter } from './history-model';
import { positionCopy } from './position-copy';
import { LiquidationAway, PositionTotals, StopCell, useNearLiquidation } from './position-table';
import { liveFirst, stopOf, urgencyOf } from './position-urgency';
import { useRowStop } from './use-row-stop';
import { useKeepSizes } from './use-keep-sizes';
import { closeCoins, closeNow } from './agreed-close';
import { closeOrder } from './close-order';
import type { TicketFill } from './VenueTicket';
import { isVenueOrderStatus, VENUE_ORDER_FINAL } from '@intafaced/venue-contracts';
import { PracticeMark } from '../../../../shared/PracticeMark';
import { deskName } from '../../venue/desk-name';
import { takeCopy } from '../../take/take-copy';

const ShareTrade = lazyPart(() => import('../../take/ShareTrade').then((m) => ({ default: m.ShareTrade })));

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
  const cross = useCrossAvailable(market, { owner });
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
      crossAvailable={cross.free}
      reading={(needRates && published.data === null && published.failure === null) || cross.reading}
      test={test}
    />
  );
}

export interface BlotterDesk {
  onTrade: () => void;
  placeAgain?: (order: VenueOrder, fill: TicketFill) => (() => void) | null;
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
  const summit = useSummit();
  const [tab, setTab] = useState<'positions' | 'orders' | 'history' | 'funding' | 'calculator' | 'venues'>(
    () => only ?? (desk.allVenues && place === 'positions' ? 'venues' : 'positions'),
  );
  const keysHeld = useMemo(() => heldKeys(owner), [owner]);
  const tags = useMemo(() => heldTags(owner), [owner]);
  const held = saidBy(account.positions);
  const wholeClose = useWholeClose(owner, perps);
  useWhenSet(account.positions.data, (read) => {
    if (heldCloseIsGone(owner, read.value)) wholeClose.sayGone();
    // Their rows went with the position while the answer was still missing.
    for (const { intent, clientOrderId } of endLostClosesOfGone(owner, read)) void wholeClose.findOut(intent, clientOrderId);
  });
  const resting = saidBy(account.openOrders);
  const fills = saidBy(account.fills).data;
  const open = resting.data?.value ?? null;
  const tagOf = (clientOrderId: string) => open?.find((o) => o.venueClientOrderId === clientOrderId)?.label ?? tags.get(clientOrderId);
  const [cancelResult, setCancelResult] = useState<{ order: VenueOrder; answer: ActionResult } | null>(null);
  const drop = useOrderDrop({
    owner,
    markets: perps,
    send: async (order, terms) => {
      const key = keysHeld.get(order.venueClientOrderId ?? '');
      const answer = await sendOneCancel({ run, owner, order, key, cancelsPerAction: status.cancelsPerAction ?? 0, terms });
      if (!answer) return;
      setCancelResult({ order, answer });
      account.reload();
    },
  });
  const [editing, setEditing] = useState<VenueOrder | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const narrowed = usePanelMarket();
  const positions = onMarket(held.data, narrowed?.symbol);
  const shownOrders = onMarket(resting.data, narrowed?.symbol);
  const waiting = useMemo(
    () =>
      shownOrders && {
        ...shownOrders,
        value: liveFirst(shownOrders.value, (one) => one.status).map((one) => ({ ...one, lockedAsset: moneyUnit(one.lockedAsset) })),
      },
    [shownOrders],
  );
  const v = venueCopy.useCopy().t;
  const link = linkCopy.useCopy().t;
  const headKeys = usePanelKeys();
  const [side, setSide] = useState<HTMLDivElement | null>(null);
  const [history, setHistory] = useState(OPENING_HISTORY);
  const past: HistoryFilter = { ...history, market: narrowed?.symbol ?? history.market };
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
  // Summit's panel is as wide as the screen, so its head holds this key. The other desks' panel is narrow: there it stands on the title's line,
  // and on a phone on a line of its own.
  const hurtKey =
    only || (tab !== 'positions' && tab !== 'venues') ? null : (
      <Button
        tone={summit ? 'bare' : 'secondary'}
        size="sm"
        onClick={() => void openSearch('what can hurt me')}
        data-testid="perps-what-can-hurt-me"
      >
        {t('What can hurt me')}
      </Button>
    );
  const headed =
    (summit && hurtKey) || venuesKey ? (
      <>
        {summit ? hurtKey : null}
        {venuesKey}
      </>
    ) : null;
  const empty = (kind: DeskEmptyKind, text: string) => ({
    empty: <DeskEmpty kind={kind} text={text} asset={narrowed?.asset ?? deskName(market.baseAsset)} onTrade={desk.onTrade} />,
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
      {summit ? null : hurtKey}
      {summit && !only ? <div className="pd-tabs-side" ref={setSide} /> : null}
      {headed && headKeys ? createPortal(headed, headKeys) : headKeys === undefined ? headed : null}
      {tab === 'venues' ? desk.allVenues : null}
      {drop.review}
      {tab === 'funding' ? <VenueFunding market={market} markets={perps} owner={owner} venueName={status.venue.displayName} /> : null}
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
          said={held}
          failure={account.positions.failure}
          perps={perps}
          owner={owner}
          run={run}
          status={status}
          reversesTogether={status.reversesTogether ?? (status.ordersPerAction ?? 1) >= 2}
          closeSlippageBps={status.closeSlippageBps ?? null}
          onDone={account.reload}
          fills={fills?.value ?? null}
          resting={resting.data?.value ?? null}
          onBreakeven={onBreakeven}
          breakevenBusy={breakevenBusy}
          breakevenNote={breakevenNote}
          desk={empty('positions', narrowed ? t('No positions on market', { asset: narrowed.asset }) : t('No positions'))}
          totalsAt={side}
        />
      ) : tab === 'orders' ? (
        <>
          <WaitingOrders owner={owner} />
          <RowsNote total={resting.data?.value.length} shown={shownOrders?.value.length} />
          {docked && !shownOrders && !account.openOrders.failure ? (
            <ReadingRows of="orders" venueName={status.venue.displayName} />
          ) : (
            <OrdersTable
              orders={summit ? waiting : shownOrders}
              read={{ failure: account.openOrders.failure, venueName: status.venue.displayName, said: resting.data }}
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
              onCancel={drop.cancel}
            />
          )}
          <OutcomeLine
            result={cancelResult?.answer ?? null}
            owner={owner}
            onSession={() => {
              if (cancelResult) drop.cancel(cancelResult.order);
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
          {summit && history.list === 'trades' ? (
            <HistoryTrades
              owner={owner}
              recent={fills}
              perps={perps}
              choice={history}
              choose={setHistory}
              empty={empty('history', narrowed ? link('No market fills', { asset: narrowed.asset }) : v('No fills')).empty}
              at={side}
            />
          ) : (
            <>
              {summit ? <HistoryBar choice={history} choose={setHistory} markets={perps.map((one) => one.symbol)} at={side} /> : null}
              <RecentOrders
                owner={owner}
                fills={fills?.value ?? null}
                markets={perps}
                panel={summit ? { ...desk, venueName: status.venue.displayName, asset: deskName(market.baseAsset) } : undefined}
                past={summit ? { filter: past, at: side } : undefined}
              />
            </>
          )}
          {summit ? null : (
            <History
              fills={fills}
              desk={empty('history', narrowed && docked ? link('No market fills', { asset: narrowed.asset }) : v('No fills'))}
            />
          )}
        </>
      )}
    </section>
  );
}

function PositionsTable({
  positions,
  said,
  failure,
  perps,
  owner,
  run,
  status,
  reversesTogether,
  closeSlippageBps,
  onDone,
  fills,
  resting,
  onBreakeven,
  breakevenBusy,
  breakevenNote,
  desk,
  totalsAt,
}: {
  positions: AsOf<VenuePosition[]> | null;
  said: Said<AsOf<VenuePosition[]>>;
  failure: { message: string; code?: string } | null;
  perps: readonly VenueMarket[];
  owner: string;
  run: RunAction;
  status: VenueUp;
  reversesTogether: boolean;
  closeSlippageBps: number | null;
  onDone: () => void;
  fills: readonly VenueFill[] | null;
  resting: readonly VenueOrder[] | null;
  onBreakeven: (symbol: string) => void;
  breakevenBusy: boolean;
  breakevenNote: (symbol: string) => BreakevenNote | null;
  desk: { empty: React.ReactNode };
  totalsAt: HTMLElement | null;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const v = venueCopy.useCopy().t;
  const p = venueProtectCopy.useCopy().t;
  const x = exitLinesCopy.useCopy().t;
  const pos = positionCopy.useCopy().t;
  const summit = useSummit();
  const docked = useAppProduct() === 'desktop';
  const venueName = status.venue.displayName;
  const rows = positions?.value ?? [];
  const venue = useVenueApi();
  const accountPollMs = useAccountPollMs(owner);
  const exits = useVenueRead((signal) => venue.protections(owner, signal), `protections:${owner}`, accountPollMs, undefined, VENUE_POLL_MS);
  const protections = saidBy(exits).data?.protections ?? null;
  const lostOf = (row: VenuePosition) => lostStop(row, protections, fills, resting);
  const [open, setOpen] = useState<{ kind: 'protect' | 'stop' | 'reverse' | 'share'; position: VenuePosition } | null>(null);
  const share = takeCopy.useCopy().t;
  const practice = usePractice();
  const liveOf = (symbol: string) => rows.find((r) => r.symbol === symbol && parseAmount(r.size) > 0n) ?? null;
  const marketOf = (symbol: string) => perps.find((m) => m.symbol === symbol) ?? null;
  const dialogMarket = open ? marketOf(open.position.symbol) : null;
  const near = useNearLiquidation(rows);
  const reads = { protections, fills, resting };
  /** A position that went keeps the stop it had, so that its row, whose figures are hidden then, stays exactly as high and as wide. */
  const lastStops = useRef(new Map<string, ReturnType<typeof stopOf>>());
  if (summit) for (const row of rows) lastStops.current.set(row.symbol, stopOf(row, reads));
  const stopFor = lastStops.current;
  const urgency = (row: VenuePosition) => urgencyOf(stopFor.get(row.symbol) ?? { kind: 'unread' }, near.has(row.symbol));
  const sorting = useDeskTable(
    'positions',
    summit ? [...rows].sort((a, b) => a.symbol.localeCompare(b.symbol)) : rows,
    summit ? { ...POSITION_SORT, stop: { type: 'text', value: urgency, filter: false } } : POSITION_SORT,
    true,
    summit ? URGENT_FIRST : OPENING_SORT,
  );
  const rowStop = useRowStop({ owner, reads: { ...reads, positions: said.data?.value ?? null }, perps, status, onDone, headAt: totalsAt });
  const keeps = useKeepSizes({
    owner,
    positions: said.data?.value ?? null,
    fills,
    perps,
    run,
    status,
    onDone,
    headAt: totalsAt,
    table: rowStop.at,
  });
  const changing = rowStop.picked !== null || keeps.active;
  const only = usePanelMarket()?.symbol;
  const still = useStillRows(rowStop.at, sorting.rows, symbolOf, {
    order: JSON.stringify([owner, sorting.sorts, sorting.tableProps.view?.value.filter, only]),
    pinned: changing,
  });
  const measureColumns = useHeldColumns(rowStop.at, changing);
  const pick = useRowPick(rowStop.picked ? [] : rows, symbolOf, symbolOf);
  const inView = useRowInView();
  const closeOf = (row: VenuePosition) => (
    <CloseControl
      position={row}
      old={said.old}
      figuresAsOf={positions?.asOf ?? null}
      market={marketOf(row.symbol)}
      owner={owner}
      run={run}
      closeSlippageBps={closeSlippageBps}
      onDone={onDone}
      gone={still.isGone(row)}
    />
  );
  const keysOf = (row: VenuePosition) => (
    <>
      {rowStop.isPicked(row.symbol) ? rowStop.keysCell() : (keeps.keysCell(row) ?? ownKeysOf(row))}
      <BreakevenAnswer note={breakevenNote(row.symbol)} openOrders={resting} again={() => onBreakeven(row.symbol)} />
    </>
  );
  const ownKeysOf = (row: VenuePosition) => (
    <>
      <Button
        tone="secondary"
        disabled={breakevenBusy}
        aria-label={x('Breakeven on row', { symbol: deskName(row.symbol) })}
        onClick={() => onBreakeven(row.symbol)}
      >
        {x('Breakeven')}
      </Button>{' '}
      <Button
        tone="secondary"
        disabled={marketOf(row.symbol) === null}
        aria-label={p('Protect button', { symbol: deskName(row.symbol) })}
        onClick={() => setOpen({ kind: 'protect', position: row })}
      >
        {p('Protect key')}
      </Button>{' '}
      <Button
        tone="secondary"
        disabled={marketOf(row.symbol) === null}
        aria-label={p('Reverse button', { symbol: deskName(row.symbol) })}
        onClick={() => setOpen({ kind: 'reverse', position: row })}
      >
        {p('Reverse key')}
      </Button>
      {practice ? null : (
        <>
          {' '}
          <Button
            tone="secondary"
            aria-label={share('Share on row', { symbol: deskName(row.symbol) })}
            onClick={() => setOpen({ kind: 'share', position: row })}
          >
            {share('Share')}
          </Button>
        </>
      )}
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
        if (still.isGone(row))
          return (
            <>
              {deskName(row.symbol)}
              <RowGone />
            </>
          );
        const lost = summit ? null : lostOf(row);
        return lost ? (
          <span className="lt-stack-tight">
            {deskName(row.symbol)}
            {docked ? (
              <StopCell stop={{ kind: 'lost', stop: lost }} side={row.side} tick={tickOf(row.symbol)} />
            ) : (
              <LostStopWarning stop={lost} testId="position-lost-stop" />
            )}
          </span>
        ) : (
          deskName(row.symbol)
        );
      },
    },
    { key: 'side', label: v('Side'), cell: (row) => word(v, 'side', row.side), cellMarks: (row) => ({ 'data-side': row.side }) },
    {
      key: 'size',
      label: t('Quantity column'),
      align: 'end',
      cell: keeps.cell,
      cellMarks: () => ({ 'data-cell': 'size' }),
    },
    {
      key: 'value',
      label: t('Market value'),
      align: 'end',
      cell: (row) => <AtMark position={row}>{(at) => money(positionValue(at))}</AtMark>,
      cellMarks: () => ({ 'data-cell': 'value' }),
    },
    {
      key: 'mark',
      label: t('Mark'),
      align: 'end',
      cell: (row) => <AtMark position={row}>{(at) => <MarketPrice value={at.markPrice} tick={tickOf(row.symbol)} />}</AtMark>,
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
      label: summit || !docked ? t('Position open result') : pos('Result'),
      chooserLabel: t('Position open result'),
      align: 'end',
      cell: (row) => (
        <AtMark position={row} signed>
          {(at) => shown(onDesk(signedMoney(at.unrealisedPnl), at.unrealisedPnl))}
        </AtMark>
      ),
      cellMarks: (row) => ({ 'data-cell': 'unrealised', ...signOf(row.unrealisedPnl) }),
    },
    {
      key: 'unrealised-pct',
      label: docked ? pos('Result percent') : t('Open result percent'),
      chooserLabel: t('Open result percent'),
      align: 'end',
      cell: (row) => (
        <AtMark position={row} signed>
          {(at) => pct(openResultRatio(at))}
        </AtMark>
      ),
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
      label: t(docked ? 'Liq compact' : 'Liquidation price'),
      chooserLabel: t('Liquidation price'),
      align: 'end',
      cell: (row) => (
        <>
          <Known value={row.liquidationPrice} render={(value) => <MarketPrice value={value} tick={tickOf(row.symbol)} hide={shown} />} />
          {summit ? <LiquidationAway position={row} /> : null}
        </>
      ),
      cellMarks: (row) => ({ 'data-cell': 'liquidation', ...(summit && near.has(row.symbol) ? { 'data-near': '' } : {}) }),
    },
    ...(summit
      ? [
          {
            key: 'stop',
            label: pos('Stop'),
            align: 'end' as const,
            cell: (row: VenuePosition) =>
              rowStop.isPicked(row.symbol) ? (
                rowStop.stopCell()
              ) : keeps.closesWhole(row.symbol) ? (
                <span className="pd-stop-to">{UNKNOWN}</span>
              ) : (
                <span {...(stopFor.get(row.symbol)?.kind === 'set' ? rowStop.tipOf(row.symbol) : {})}>
                  <StopCell stop={stopFor.get(row.symbol) ?? { kind: 'unread' }} side={row.side} tick={tickOf(row.symbol)} />
                </span>
              ),
            cellMarks: () => ({ 'data-cell': 'stop' }),
          },
        ]
      : []),
    { key: 'keys', label: '', cell: keysOf, cellMarks: () => ({ 'data-cell': 'keys' }) },
    { key: 'actions', label: '', cell: closeOf, cellMarks: () => ({ 'data-cell': 'actions' }) },
  ];
  return (
    <div
      data-testid="venue-positions"
      data-lit-keys="row"
      data-last-known={said.quiet || undefined}
      {...still.list}
      {...rowStop.table}
      onMouseDownCapture={(event) => {
        still.list.onMouseDownCapture(event);
        rowStop.table.onMouseDownCapture(event);
      }}
      onKeyDownCapture={(event) => {
        measureColumns();
        rowStop.table.onKeyDownCapture(event);
        if (!rowStop.picked) keeps.onKeyDownCapture(event);
      }}
    >
      {still.says}
      <ReadProblem failure={failure} venueName={venueName} kept={said.data !== null} />
      <RowsNote total={said.data?.value.length} shown={positions?.value.length} />
      {rows.length === 0 && !positions ? (
        failure ? null : (
          <ReadingRows of="positions" venueName={venueName} />
        )
      ) : (
        <Table
          caption={t('Positions')}
          dense
          scroll
          {...sorting.tableProps}
          {...pick}
          {...inView}
          columns={sorting.columns(deskColumns)}
          rows={still.rows}
          rowKey={symbolOf}
          rowMarks={(row) => (still.isGone(row) ? { 'data-gone': '' } : { 'data-symbol': row.symbol })}
          empty={desk.empty}
        />
      )}
      {rowStop.head ?? keeps.head ?? (
        <PositionTotals rows={sorting.rows} perps={perps} hidden={sorting.tableProps.view?.value.hide ?? []} at={totalsAt} />
      )}
      {said.quiet ? <LastSaidLine of={said.data} /> : <AsOfLine of={positions} />}
      {rowStop.sheet}
      {keeps.sheet}
      {open && dialogMarket && (open.kind === 'protect' || open.kind === 'stop') ? (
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
          {...(open.kind === 'stop' ? { initialKind: stopKindOn(dialogMarket) } : {})}
        />
      ) : null}
      {open && dialogMarket && open.kind === 'reverse' ? (
        <ReverseDialog
          snapshot={open.position}
          live={liveOf(open.position.symbol)}
          market={dialogMarket}
          owner={owner}
          run={run}
          together={reversesTogether}
          worstPrice={(position) => reverseWorstPrice(position, dialogMarket.tickSize, closeSlippageBps)}
          onDone={onDone}
          onClose={() => setOpen(null)}
          onSetStop={(position) => setOpen({ kind: 'stop', position })}
        />
      ) : null}
      {open?.kind === 'share' ? (
        <Suspense fallback={null}>
          <ShareTrade
            owner={owner}
            own={{ symbol: open.position.symbol, side: open.position.side, openedAt: null, closedAt: null }}
            onClose={() => setOpen(null)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

function MarketPrice({ value, tick, hide }: { value: string; tick: string | null; hide?: (text: string) => string }) {
  const text = fmtPrice(value, tick);
  const seen = hide ? hide(text) : text;
  return <span title={seen === text ? value : undefined}>{seen}</span>;
}

const symbolOf = (row: { symbol: string }) => row.symbol;
const closedKey = (row: ClosedRow) => `${row.symbol}:${row.closedAt}`;
const settledKey = (row: VenueSettlement) => `${row.symbol}:${row.settledAt}`;
const recentKey = (row: VenueOrderHistoryEntry) =>
  row.order.venueClientOrderId ?? row.order.venueOrderId ?? `${row.order.symbol}:${row.placedAt}`;
const recentSymbol = (row: VenueOrderHistoryEntry) => row.order.symbol;

const OPENING_SORT: SortState = { columnId: 'market', direction: 'asc' };
const URGENT_FIRST: SortState = { columnId: 'stop', direction: 'asc' };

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
const CLOSE_POSITION_MAX_MS = 3_000;
/** Long enough to read that nothing was sent. */
const STOPPED_SAID_MS = 4_000;
const sameSize = (one: VenuePosition, other: VenuePosition) => parseAmount(one.size) === parseAmount(other.size);
const reduceOnlyMayGoUnread = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));

interface CloseAsk {
  readonly market: VenueMarket;
  readonly part: number;
  /** An amount in coins was asked for, and `part` only says how much of the position that is. */
  readonly coins: string | null;
  /** The size it was agreed for, for a close that waited. */
  readonly agreedFor: string | null;
}
interface CloseFacts {
  readonly market: VenueMarket;
  readonly asked: CloseAsk;
  /** What the position was when this close was agreed, where it grew since and the close is held to that. */
  readonly grewFrom: string | null;
  readonly part: number;
  readonly sentBefore: boolean;
  readonly small: UnderSmallest | null;
  readonly intent: OrderIntent;
  readonly position: VenuePosition;
  readonly positionAsOf: string | null;
  readonly preview: AsOf<VenuePreview> | null;
  readonly asset: string;
  readonly quote: string;
}

function closePart(percent: string): number | null {
  if (!/^\d+$/.test(percent.trim())) return null;
  const part = Number(percent);
  return part >= 1 && part <= 100 ? part : null;
}

type VenueWords = ReturnType<typeof venueCopy.useCopy>['t'];

/** What the venue said of an order when it was asked again. */
function endSaid(v: VenueWords, order: VenueOrder): string {
  const part = partialEnd(order);
  if (part) return v('Outcome part filled', part);
  return order.status === 'filled' ? v('Outcome filled') : v('Read back', { status: word(v, 'status', order.status) });
}

/** A close of the whole takes its row with it, so that it was filled is also said at the top of the screen, as a fired stop is. */
function useWholeClose(owner: string, markets: readonly VenueMarket[]) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const shown = useBalance();
  const venue = useVenueApi();
  const toasts = useToastIfAny();
  function say({ symbol, amount }: OrderIntent, order: VenueOrder | null) {
    if (order?.status !== 'filled' || partialEnd(order)) return;
    const asset = deskName(markets.find((one) => one.symbol === symbol)?.baseAsset ?? symbol);
    toasts?.add({ title: t('Close sent', { amount: shown(displayAmount(amount)), asset, outcome: endSaid(v, order) }) });
  }
  return {
    say,
    /** It went while its button was held, so nothing was sent from here. */
    sayGone: () => toasts?.add({ title: t('Close gone') }),
    /** Its row is gone and its answer never came, or the venue took it without saying yet what became of it. */
    findOut: async (intent: OrderIntent, clientOrderId: string | null) => say(intent, await endOfLostClose(venue, owner, clientOrderId)),
  };
}

const saidOfCloses = new Set<string>();
/** What became of a close. It stands under its row, where it can end below the edge of the panel, so each new one brings itself into view. */
function CloseSays({
  children,
  of,
  ...line
}: {
  children: string;
  /** The key of the close it speaks of. The same line that only comes back, after a press that sent nothing, moves no panel. */
  of?: string;
  role: string;
  className?: string;
  'data-testid': string;
}) {
  const [back] = useState(() => saidOfCloses.has(`${of}:${children}`));
  useWhenSet(of ? `${of}:${children}` : null, (said) => void saidOfCloses.add(said));
  const reveal = useReveal<HTMLParagraphElement>(children, { onMount: !back });
  return (
    <p {...line} ref={reveal}>
      {children}
    </p>
  );
}

/** Something may have reached the venue, so its row keeps saying what became of it until the next close goes out. */
const wentOut = ({ kind }: ActionResult) => kind === 'outcome' || kind === 'unknown' || kind === 'waiting';

/**
 * A hold ends in one of three ways, and its row says in which: the close is `sent`, the review a tap opens takes over (`none`), or
 * the person ended it (`stopped`) or the list did (`moved`). Where nothing could be read to review, the row gives the reason, as it does after a tap.
 */
type Hold = 'none' | 'held' | 'sent' | 'stopped' | 'moved';

export function CloseControl({
  position,
  old,
  figuresAsOf,
  market,
  owner,
  run,
  closeSlippageBps,
  onDone,
  gone = false,
  asked,
}: {
  position: VenuePosition;
  old: boolean;
  figuresAsOf: string | null;
  market: VenueMarket | null;
  owner: string;
  run: RunAction;
  closeSlippageBps: number | null;
  onDone: () => void;
  /** The position is no longer among those the venue lists. Its row only stays until the person leaves the list. */
  gone?: boolean;
  /** `held`: the size that the percent was agreed for, where it was agreed before now. `coins`: an amount instead of a percent. */
  asked?: { waited?: WaitedOrder | undefined; onClose: () => void } & (
    { percent: number; held?: string | null; coins?: undefined } | { coins: string; percent?: undefined; held?: undefined }
  );
}) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const v = venueCopy.useCopy().t;
  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  const venue = useVenueApi();
  const desktop = useAppProduct() === 'desktop';
  const [percent, setPercent] = useState(asked?.percent !== undefined ? String(asked.percent) : desktop ? '100' : '40');
  const [coins, setCoins] = useState(asked?.coins ?? null);
  const part = coins === null ? closePart(percent) : market && closeCoins({ size: position.size, coins, lot: market.lotSize }).percent;
  /** `end`: what became of one that had no answer. Kept here, so that nothing that happens to a later close makes it unknown again. */
  const [result, setResult] = useState<{
    key: string;
    amount: string;
    asset: string;
    result: ActionResult;
    end?: VenueOrder;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const waitStop = useRef<AbortController | null>(null);
  const leaves = useCallback((el: HTMLDivElement | null) => {
    if (el === null) waitStop.current?.abort();
  }, []);
  const held = useRef({ position, asOf: figuresAsOf });
  const sessionFirst = useSessionFirst();
  const sessionRefused = useSessionRefused();
  const [reopens, setReopens] = useState<CloseAsk | null>(null);
  const lost = useLostCloses(owner, position);
  const ended = useEndedCloses(owner, position);
  const [hold, setHold] = useState<Hold>('none');
  useTimeout(() => setHold('none'), hold === 'stopped' || hold === 'moved' ? STOPPED_SAID_MS : null, hold);
  /** Takes back a held close that is still being prepared. */
  const takeBack = useRef<() => void>(() => undefined);
  /** Why a hold gave way to the review, said on top of it. */
  const [heldWhy, setHeldWhy] = useState<string | null>(null);
  const [pressedAgain, setPressedAgain] = useState(false);
  const wholeClose = useWholeClose(owner, market ? [market] : []);
  /** What a close that waited was agreed for. It bounds every close here, until the person asks for all of it on the review. */
  const [agreedFor, setAgreedFor] = useState(asked?.held ?? null);

  async function readPosition(was: VenuePosition): Promise<'open' | 'gone' | 'unread'> {
    const now = await Promise.race([venue.positions(owner).catch(() => null), reduceOnlyMayGoUnread(CLOSE_POSITION_MAX_MS)]);
    if (!now?.ok) return 'unread';
    endLostClosesOfGone(owner, now.data);
    const open = now.data.value.find((p) => p.symbol === was.symbol && p.side === was.side);
    if (!open || parseAmount(open.size) <= 0n) return 'gone';
    held.current = { position: open, asOf: now.data.asOf };
    return 'open';
  }

  async function whyNotRead(): Promise<string | null> {
    if (!old || review.shown) return null;
    const found = await readPosition(held.current.position);
    return found === 'open' ? null : t(found === 'gone' ? 'Close gone' : 'Close unread');
  }

  /** Nobody confirms a held close, so it goes only while the price is still inside the worst one that was shown. */
  async function insideWorst({ intent }: CloseFacts): Promise<'inside' | { passed: string } | { why: string }> {
    const best = await venue.bestPrices(intent.symbol, AbortSignal.timeout(CLOSE_POSITION_MAX_MS)).catch(() => null);
    const sells = intent.side === 'sell';
    const now = best?.ok ? (sells ? best.data.value.bid : best.data.value.ask) : null;
    if (now === null || !intent.price) return { why: t('Hold price unread') };
    const inside = sells ? parseAmount(now) >= parseAmount(intent.price) : parseAmount(now) <= parseAmount(intent.price);
    return inside ? 'inside' : { passed: t('Hold price passed', { price: displayAmount(intent.price) }) };
  }

  /** The last look before a held close goes. What it finds new is for a person to see, so the review opens on that. */
  async function checkHeld(was: CloseFacts): Promise<ReviewCheck> {
    const [found, price] = await Promise.all([readPosition(was.position), insideWorst(was)]);
    if (found !== 'open') return { why: t(found === 'gone' ? 'Close gone' : 'Close unread') };
    // A finger already lifted on a busy page is heard before this goes on.
    await new Promise((resolve) => setTimeout(resolve));
    if (!press.holds()) return 'changed';
    if (!sameSize(held.current.position, was.position)) giveWay(t('Hold changed'));
    else if (price === 'inside') return 'same';
    else if ('why' in price) return price;
    else giveWay(price.passed);
    return 'changed';
  }

  const review = useSendReview<CloseAsk, CloseFacts>({
    scope: `close:${owner}:${position.symbol}`,
    read: async (ask) => {
      const why = await whyNotRead();
      if (why !== null) return { ok: false, why };
      try {
        if (await readBackLostCloses(venue, owner, held.current.position)) {
          onDone();
          if ((await readPosition(held.current.position)) === 'gone') return { ok: false, why: t('Close gone') };
        }
        return { ok: true, value: await readReview(ask, held.current) };
      } catch (e) {
        setProblem(t('Close refused', { detail: e instanceof Error ? e.message : String(e) }));
        return { ok: true, value: null };
      }
    },
    check: async (was) => {
      if (hold === 'held') return checkHeld(was);
      const found = await readPosition(was.position);
      if (found === 'gone') return { why: t('Close gone') };
      if (found === 'unread') return old ? { why: t('Close unread') } : 'same';
      return sameSize(held.current.position, was.position) ? 'same' : 'changed';
    },
    differs: (was, now) => was.intent.amount !== now.intent.amount,
    send: async (facts) => {
      setHeldWhy(null);
      const { intent, asset, market, part, asked: ask } = facts;
      const answer = await (hold === 'held' ? sendHeld(facts) : sendClose(run, owner, { ...facts, waited: asked?.waited }));
      if (answer === null) return;
      if (sessionRefused(answer)) return setReopens({ ...ask, market });
      setResult({ key: intent.clientOrderKey, amount: intent.amount, asset, result: answer });
      if (part === 100 && !asked) {
        const rowGone = !lostClosesOf(owner, facts.position).some((one) => one.intent.clientOrderKey === intent.clientOrderKey);
        if (answer.kind === 'unknown' && rowGone) void wholeClose.findOut(intent, answer.clientOrderId);
        else if (answer.kind === 'outcome' && answer.outcome.accepted) {
          const { order } = answer.outcome;
          if (order) wholeClose.say(intent, order);
          else void wholeClose.findOut(intent, answer.clientOrderId);
        }
      }
      onDone();
    },
    noAnswer: t('Close refused', { detail: '' }),
  });
  const reading = review.stage === 'reading';
  useWhenSet(review.stage === 'idle' ? reopens : null, (ask) => {
    setReopens(null);
    void review.open(ask);
  });

  /** Sends a held close. Until it leaves, the person can still take it back, and then it answers null: nothing was sent. */
  async function sendHeld(facts: CloseFacts): Promise<ActionResult | null> {
    const back = new AbortController();
    const takenBack = new Promise<null>((resolve) => back.signal.addEventListener('abort', () => resolve(null)));
    takeBack.current = () => back.abort();
    const leaves = () => {
      if (!press.holds()) return false;
      press.end();
      holdsClose(owner, null);
      setPressedAgain(false);
      setHold('sent');
      return true;
    };
    const answer = await Promise.race([sendClose(run, owner, facts, { leaves, givenUp: back.signal }), takenBack]);
    if (answer === null) return null;
    toReview();
    return answer;
  }

  /** The hold is over, and what opens now is the review. */
  function toReview() {
    press.end();
    holdsClose(owner, null);
    setHold('none');
  }

  /** The figures the hold had are out of date: the review opens with those of now, and says why nothing was sent. */
  function giveWay(why: string) {
    if (!market || part === null) return;
    toReview();
    review.close();
    setHeldWhy(why);
    setReopens({ market, part, coins, agreedFor });
  }

  function reviewClose() {
    if (!market || part === null) return;
    setProblem(null);
    setHeldWhy(null);
    if (result && !wentOut(result.result)) setResult(null);
    held.current = { position, asOf: figuresAsOf };
    void review.open({ market, part, coins, agreedFor });
  }

  function closeAll(market: VenueMarket) {
    review.close();
    setHeldWhy(null);
    setPercent('100');
    setCoins(null);
    setAgreedFor(null);
    void review.open({ market, part: 100, coins: null, agreedFor: null });
  }

  async function readReview(ask: CloseAsk, { position, asOf: positionAsOf }: typeof held.current): Promise<CloseFacts | null> {
    const { market, agreedFor, coins } = ask;
    const of = { size: position.size, lot: market.lotSize };
    const now = coins === null ? closeNow({ ...of, percent: ask.part, held: agreedFor }) : closeCoins({ ...of, coins });
    const { amount, percent: part, grew } = now;
    const again = lostCloseToRepeat(lostClosesOf(owner, position), part, position.size);
    if (again && (agreedFor !== null || coins !== null) && parseAmount(again.intent.amount) > parseAmount(amount)) {
      setProblem(t('Close earlier first'));
      return null;
    }
    const intent =
      again?.intent ??
      (await closeOrder(venue, {
        owner,
        position,
        market,
        amount,
        closeSlippageBps,
      }));
    waitStop.current?.abort();
    const stop = new AbortController();
    waitStop.current = stop;
    const readAgain = review.shown !== null;
    const maxMs = readAgain ? 0 : CLOSE_HOLD_WAIT_MAX_MS;
    const preview = await venue.preview(owner, intent, { onWait: setWaiting, signal: stop.signal, maxMs });
    if (stop.signal.aborted) return null;
    setWaiting(null);
    const held = !preview.ok && (heldReadSeconds(preview) !== null || (readAgain && !preview.code));
    const small = underSmallestOrder(market, { size: intent.amount, markPrice: position.markPrice });
    if (!preview.ok && !held && !small) {
      // Asking for the fees sends nothing, so a lost answer leaves no request to look for.
      const lostAnswer = preview.reason === 'uncertain' && preview.messageCopy !== undefined;
      setProblem(lostAnswer ? t('Close price unread') : t('Close refused', { detail: preview.message }));
      return null;
    }
    const asset = deskName(market.baseAsset);
    const quote = market.quoteAsset;
    return {
      market,
      asked: ask,
      grewFrom: grew ? agreedFor : null,
      part: again?.part ?? part,
      sentBefore: again !== null,
      small,
      intent,
      position,
      positionAsOf,
      preview: preview.ok ? preview.data : null,
      asset,
      quote,
    };
  }
  /** Only the whole position or half of it goes without a review. A hold on any other part opens the review, as a tap does. */
  const holdSends = part === 100 || part === 50;
  /** Known before it is held: a person has to look first, so the hold opens the review at once and the button never fills. */
  const looksFirst =
    sessionFirst ||
    lost.length > 0 ||
    (market !== null &&
      part !== null &&
      underSmallestOrder(market, {
        size: part === 100 ? position.size : partOf(position.size, part, market.lotSize),
        markPrice: position.markPrice,
      }) !== null);
  const press = useHeldPress({
    onTap: () => {
      setHold('none');
      reviewClose();
    },
    onHold: () => {
      if (holdSends && !looksFirst) {
        setHold('held');
        holdsClose(owner, position);
      } else toReview();
      reviewClose();
    },
    onStop: (moved) => {
      takeBack.current();
      holdsClose(owner, null);
      review.close();
      setHold(moved ? 'moved' : 'stopped');
    },
    onBusy: () => setPressedAgain(true),
  });
  const isHeld = hold === 'held';
  const ready = isHeld ? review.shown : null;
  /** What a person has to see before it is sent: a lost close that goes again, a refusal, a session to start. */
  const needsLook =
    ready !== null &&
    (review.changed ||
      lost.length > 0 ||
      ready.part !== part ||
      ready.sentBefore ||
      ready.small !== null ||
      ready.preview === null ||
      sessionFirst);
  /** A hold sends only what its row says, and the row says another size now. */
  const resized = ready !== null && !sameSize(ready.position, position);
  useWhenSet(needsLook && !resized ? ready : null, toReview);
  useWhenSet(resized ? ready : null, () => {
    held.current = { position, asOf: figuresAsOf };
    giveWay(t('Hold changed'));
  });
  /** At the venue's request limit the row says that the review opens by itself, so it does. */
  useWhenSet(isHeld ? waiting : null, toReview);
  /** While a held close is checked nobody waits to confirm, so the review's words about that are left out. */
  const reviewSays = isHeld && review.stage === 'checking' ? null : review.problem;
  const stopsHold = isHeld ? (problem ?? reviewSays) : null;
  useWhenSet(stopsHold, (why) => {
    toReview();
    review.close();
    // Its row is about to go, and would take the words along.
    if (why === t('Close gone')) wholeClose.sayGone();
    else setProblem(why);
  });
  useWhenSet(gone && isHeld ? position : null, () => {
    takeBack.current();
    toReview();
    review.close();
    wholeClose.sayGone();
  });
  const goes = isHeld && !needsLook && !resized && stopsHold === null && review.armed && review.stage === 'idle';
  useWhenSet(goes ? ready : null, () => void review.confirm());
  /** The review never opens while a button is held: it takes the focus, and anything else that happens ends a hold. */
  const facts = hold === 'none' ? (review.shown ?? review.leaving) : null;
  const refused = problem ?? (facts ? null : reviewSays);
  const tooSmall = facts?.small ? { ...smallestWords(facts.small), part: facts.part } : null;
  const wholeOnly = tooSmall !== null && tooSmall.part < 100;
  const confirms = confirmKey(review);
  const start = useKeyboardStart(
    useContext(TypedLine),
    review.armed &&
      !review.changed &&
      (review.problem === null || review.sameAgain) &&
      !sessionFirst &&
      !tooSmall &&
      !facts?.sentBefore &&
      facts?.preview != null,
    () => {
      if (sessionFirst && !wholeOnly) return 'session first';
      if (review.armed) return 'read first';
      confirms.onClick();
      return review.stage === 'idle' ? 'too early' : null;
    },
  );
  useWhenSet(asked?.coins ?? asked?.percent ?? null, reviewClose);
  const dismiss = () => {
    review.close();
    setHeldWhy(null);
    asked?.onClose();
  };

  const fee = (value: AsOf<VenuePreview>['value']['venueFee'] | undefined) =>
    value?.known ? amountWithCoin(value.value.amount, value.value.asset, shown) : v('Not known');

  const closeSaid = ({ intent }: LostClose, outcome: string) =>
    t('Close sent', { amount: shown(displayAmount(intent.amount)), asset: deskName(market?.baseAsset ?? position.symbol), outcome });
  const sentEnd = result && (result.end ?? ended.find(({ close }) => close.intent.clientOrderKey === result.key)?.order ?? null);
  useWhenSet(sentEnd, (end) => setResult((was) => (was && was.key === result?.key ? { ...was, end } : was)));
  /** What the row's own line says of a close without an answer. Once the venue has said what became of it, that stands. */
  const saidNow = result && !sentEnd && (result.result.kind === 'unknown' || result.result.kind === 'waiting') ? result.key : null;
  /** An earlier close that is known steps aside while this press says something, so that the row says one thing at a time. */
  const thisPress = hold !== 'none' || reading || facts !== null || refused !== null;

  function holdSays() {
    if (hold === 'sent') return <span data-testid="venue-close-sending">{t(pressedAgain ? 'Hold still sending' : 'Hold sending')}</span>;
    if (!isHeld) return null;
    if (reading) return <span data-testid="venue-close-reading">{t('Hold reading')}</span>;
    const goingOut = review.shown ?? review.leaving;
    if (!goingOut || needsLook || resized) return null;
    return (
      <span data-testid="venue-close-holding" data-worst={goingOut.intent.price}>
        {t('Hold sends', {
          side: word(v, 'side', goingOut.intent.side),
          amount: shown(displayAmount(goingOut.intent.amount)),
          asset: goingOut.asset,
          price: `${displayAmount(goingOut.intent.price)} ${goingOut.quote}`,
        })}
      </span>
    );
  }
  const holding = holdSays();
  /** Over the row, so that nothing in the table moves when it comes or goes. On a phone it would lie over the row's other keys: there it
      does so only while the finger holds this one, and then stands where the field's own hint was. */
  const endedBy = hold === 'moved' ? 'Hold moved' : hold === 'stopped' ? 'Hold stopped' : null;
  const tip = holding ?? (endedBy ? <span data-testid="venue-close-let-go">{t(endedBy)}</span> : null);
  const overRow = desktop || isHeld;
  function fieldHint() {
    if (part === null) return t('Close percent range');
    if (desktop) return undefined;
    return tip && !overRow ? <span role="status">{tip}</span> : t('Hold shares');
  }
  /** How far the button is filled: while the figures can be read, while the last look runs, and full once the close goes out. */
  const filled = hold === 'sent' ? 'sent' : review.stage === 'idle' ? 'read' : 'check';

  const notes = (
    <>
      {reading && !isHeld && waiting === null ? (
        <p className="lt-quiet" role="status" data-testid="venue-close-reading">
          {t('Close reading')}
        </p>
      ) : null}
      {waiting !== null ? (
        <p className="lt-quiet" role="status" data-testid="venue-close-waiting">
          {t('Close waiting', { count: String(waiting) })}
        </p>
      ) : null}
      {refused ? (
        <CloseSays className="lt-callout lt-callout-bad" role="alert" data-testid="venue-close-refused">
          {refused}
        </CloseSays>
      ) : null}
      {market === null ? (
        <p className="lt-quiet" data-testid="venue-close-unlisted">
          {t('Close unlisted', { symbol: deskName(position.symbol) })}
        </p>
      ) : null}
      {result && (saidNow !== null || !thisPress) ? (
        <CloseSays of={result.key} role="status" data-testid="venue-close-outcome">
          {t('Close sent', {
            amount: shown(displayAmount(result.amount)),
            asset: result.asset,
            outcome: sentEnd ? endSaid(v, sentEnd) : outcomeText(v, result.result),
          })}
        </CloseSays>
      ) : null}
      {(thisPress ? [] : ended)
        .filter(({ close }) => close.intent.clientOrderKey !== result?.key)
        .map(({ close, order }) => (
          <CloseSays key={close.intent.clientOrderKey} of={close.intent.clientOrderKey} role="status" data-testid="venue-close-settled">
            {closeSaid(close, endSaid(v, order))}
          </CloseSays>
        ))}
      {lost
        .filter((one) => one.state !== 'sending')
        .map((one) => (
          <Fragment key={one.intent.clientOrderKey}>
            {one.intent.clientOrderKey === saidNow ? null : (
              <CloseSays role="status" data-testid="venue-close-unanswered">
                {closeSaid(one, outcomeText(v, { kind: 'unknown', clientOrderId: one.clientOrderId, nonce: null }))}
              </CloseSays>
            )}
            {one.clientOrderId ? (
              <ReadBack
                inView
                owner={owner}
                clientOrderId={one.clientOrderId}
                onSettled={(order) => {
                  if (!lostCloseSettled(owner, position, one, order)) return;
                  if (one.part === 100 && !asked) wholeClose.say(one.intent, order);
                  onDone();
                }}
              />
            ) : null}
          </Fragment>
        ))}
    </>
  );
  const sheet = facts ? (
    <Sheet
      key="review"
      open
      title={t('Close review title', { symbol: deskName(facts.intent.symbol) })}
      mark={<PracticeMark />}
      onClose={dismiss}
      closeButton={false}
    >
      <section className="lt-stack" data-testid="venue-close-review" {...start.review}>
        {review.changed || heldWhy ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-changed">
            {review.changed ? v('Review changed') : heldWhy}
          </p>
        ) : null}
        {review.problem ? (
          <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-problem">
            {review.problem}
          </p>
        ) : null}
        <UnsentNote
          why={wholeOnly && facts.grewFrom ? null : start.unsent}
          confirm={t(wholeOnly ? 'Close whole instead' : 'Close confirm')}
        />
        {facts.grewFrom ? (
          <p className="lt-callout" role="status" data-testid="venue-close-grew" data-from={facts.grewFrom}>
            {t(facts.asked.part === 100 ? 'Close grew whole' : 'Close grew', {
              from: shown(displayAmount(facts.grewFrom)),
              to: shown(displayAmount(facts.position.size)),
              size: shown(displayAmount(facts.intent.amount)),
              percent: String(facts.asked.part),
              base: facts.asset,
            })}
          </p>
        ) : null}
        <dl className="lt-kv">
          <div>
            <dt>{t('Close review size')}</dt>
            <dd className="lt-num" data-line="close-size" data-value={facts.intent.amount}>
              {shown(displayAmount(facts.intent.amount))} {facts.asset}
            </dd>
          </div>
          <div>
            <dt>{t('Close review side')}</dt>
            <dd data-line="close-side" data-value={facts.intent.side}>
              {t('Close review side value', { side: word(v, 'side', facts.intent.side) })}
            </dd>
          </div>
          <div>
            <dt>{t('Close review worst')}</dt>
            <dd className="lt-num" data-line="worst-price" data-value={facts.intent.price}>
              {displayAmount(facts.intent.price)} {facts.quote}
            </dd>
          </div>
          <div>
            <dt>{v('Venue fee')}</dt>
            <dd className="lt-num" data-line="venue-fee">
              {fee(facts.preview?.value.venueFee)}
            </dd>
          </div>
          <div>
            <dt>{v('Our builder fee')}</dt>
            <dd className="lt-num" data-line="builder-fee">
              {fee(facts.preview?.value.builderFee)}
            </dd>
          </div>
        </dl>
        {tooSmall ? (
          <p
            className={wholeOnly ? 'lt-callout lt-callout-bad' : 'lt-callout lt-callout-warn'}
            role="alert"
            data-testid="venue-close-too-small"
          >
            {t(wholeOnly ? (facts.grewFrom ? 'Close agreed small' : 'Close part small') : 'Close whole small', {
              size: shown(displayAmount(facts.intent.amount)),
              whole: shown(displayAmount(facts.position.size)),
              base: facts.asset,
              worth: shown(tooSmall.worth),
              least: tooSmall.least,
              quote: facts.quote,
            })}
          </p>
        ) : null}
        {facts.sentBefore ? (
          <p className="lt-callout lt-callout-warn" role="status" data-testid="venue-close-same-again">
            {t('Close same again')}
          </p>
        ) : null}
        {facts.preview || tooSmall ? null : (
          <p className="lt-quiet" role="status" data-testid="venue-close-last-figures">
            {t('Close review last figures')}
          </p>
        )}
        <AsOfLine asOf={facts.preview ? facts.preview.asOf : facts.positionAsOf} />
        <p className="lt-quiet">{t('Close review note')}</p>
        {wholeOnly ? null : <SessionFirst box />}
        <div className="lt-actions">
          <Button tone="secondary" onClick={dismiss}>
            {v('Cancel')}
          </Button>
          {wholeOnly ? (
            facts.grewFrom ? null : (
              <Button tone="primary" disabled={review.stage !== 'idle'} onClick={() => closeAll(facts.market)}>
                {t('Close whole instead')}
              </Button>
            )
          ) : sessionFirst ? null : (
            <Button tone="primary" {...confirms} {...start.send}>
              {t('Close confirm')}
            </Button>
          )}
        </div>
      </section>
    </Sheet>
  ) : null;
  if (asked)
    return (
      <div data-testid="venue-close-asked" ref={leaves}>
        {sheet ?? (
          <Sheet
            key="notes"
            open
            title={t('Close review title', { symbol: deskName(position.symbol) })}
            mark={<PracticeMark />}
            onClose={dismiss}
            closeLabel={ui('closeDialog')}
            closeLang={uiLanguage('closeDialog')}
          >
            <section className="lt-stack" {...start.review}>
              {notes}
              {refused && market && !reading ? (
                <div className="lt-actions">
                  <Button tone="secondary" onClick={reviewClose} data-testid="venue-close-again">
                    {v('Try again')}
                  </Button>
                </div>
              ) : null}
            </section>
          </Sheet>
        )}
      </div>
    );

  return (
    <div className="lt-stack" data-testid="venue-close" ref={leaves}>
      <TextField
        label={t('Close percent', { symbol: deskName(position.symbol) })}
        inputMode="numeric"
        aria-label={t('Close percent', { symbol: deskName(position.symbol) })}
        value={percent}
        onChange={setPercent}
        aria-invalid={part === null || undefined}
        hint={fieldHint()}
      />
      {/* Only words: it lies over the key for a moment before it is put in its place, and may not count there as something in front of it. */}
      <Tooltip open={tip !== null && overRow} disableHoverablePopup>
        <TooltipTrigger
          render={
            <Button
              tone="secondary"
              className="xd-hold"
              data-hold={holding === null || reading ? undefined : filled}
              title={part === null ? undefined : t(!holdSends ? 'Hold hint other' : looksFirst ? 'Hold hint review' : 'Hold hint')}
              disabled={market === null || part === null || (!isHeld && (waiting !== null || reading || review.stage === 'sending'))}
              {...press.keys}
            />
          }
        >
          {part === null ? t('Close button no percent') : t('Close button', { percent: String(part) })}
        </TooltipTrigger>
        {tip === null || !overRow ? null : (
          <TooltipContent role="status" className="xd-hold-tip" side={desktop ? 'inline-start' : 'top'}>
            {tip}
          </TooltipContent>
        )}
      </Tooltip>
      <div className="pd-close-notes">{notes}</div>
      {sheet}
    </div>
  );
}

function History({ fills: every, desk }: { fills: AsOf<VenueFill[]> | null; desk: { empty: React.ReactNode } }) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const v = venueCopy.useCopy().t;
  const market = useRowsMarket()?.symbol;
  const fills = useMemo(() => onMarket(every, market), [every, market]);
  const closedEverywhere: ClosedRow[] = useMemo(() => closedPositionsOf(every?.value ?? []), [every]);
  const closed = useMemo(() => closedEverywhere.filter((one) => !market || one.symbol === market), [closedEverywhere, market]);
  const sorting = useDeskTable('closed', closed, CLOSED_SORT, true);
  const pick = useRowPick(closed, closedKey, symbolOf);
  return (
    <div data-testid="venue-history">
      <RowsNote
        total={every ? every.value.length + closedEverywhere.length : undefined}
        shown={fills ? fills.value.length + closed.length : undefined}
      />
      {closed.length > 0 ? (
        <Table
          caption={t('Closed positions')}
          dense
          scroll
          {...sorting.tableProps}
          {...pick}
          columns={sorting.columns([
            { key: 'market', label: v('Market'), cell: (r) => deskName(r.symbol) },
            {
              key: 'realised',
              label: v('Realised result'),
              align: 'end',
              cell: (r) => shown(onDesk(signedText(amountAtStep(r.realised, 'USDC')), r.realised)),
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
          rowKey={closedKey}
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

const shortTriggerWords = (t: ReturnType<typeof exitLinesCopy.useCopy>['t'], order: VenueOrder, price: (value: string) => string) => {
  const { trigger, waitsForEntry } = order;
  if (!trigger) return null;
  const said = { price: price(displayAmount(trigger.price)) };
  const entry = entryKindOf(order);
  if (entry) return t(entry === 'breakout' ? 'Breakout brief' : 'Touch brief', said);
  return t(`${trigger.role === 'stop_loss' ? 'Stop' : 'Target'} ${waitsForEntry ? 'held' : 'line'} brief`, said);
};

const MOST_NEEDED_FIRST = [
  'market',
  'status',
  'side',
  'type',
  'amount',
  'filled',
  'limit',
  'time',
  'avg-fill-price',
  'total',
  'realised',
  'again',
];

const mostNeededFirst = <T,>(columns: readonly Column<T>[]): Column<T>[] =>
  columns.toSorted((a, b) => MOST_NEEDED_FIRST.indexOf(a.key) - MOST_NEEDED_FIRST.indexOf(b.key));

const NO_MARKETS: readonly VenueMarket[] = [];

export function RecentOrders({
  owner,
  fills,
  markets = NO_MARKETS,
  panel,
  past,
}: {
  owner: string;
  fills: readonly VenueFill[] | null;
  markets?: readonly VenueMarket[];
  panel?: BlotterDesk & {
    venueName: string;
    asset: string;
  };
  past?: { filter: HistoryFilter; at: HTMLElement | null };
}) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const v = venueCopy.useCopy().t;
  const time = useEventTime();
  const { timeZone } = usePreferences();
  const h = historyCopy.useCopy().t;
  const lines = exitLinesCopy.useCopy().t;
  const venue = useVenueApi();
  const summit = useSummit();
  const docked = useAppProduct() === 'desktop';
  const older = usePastOrders(owner, past?.filter ?? null);
  const read = useVenueRead(
    async (signal) => {
      const page = await venue.orderHistory(owner, { limit: RECENT_ORDERS }, signal);
      return page.ok ? { ok: true as const, data: { asOf: page.data.asOf, value: page.data.orders } } : page;
    },
    past ? null : `venue-recent-orders:${owner}`,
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
  const latest = read.data?.value;
  const latestHere = narrowed ? latest?.filter((r) => r.order.symbol === narrowed.symbol) : latest;
  const market = useRowsMarket()?.symbol ?? null;
  const ofMarket = useVenueRead(
    async (signal) => {
      const page = await venue.orderHistory(owner, { limit: RECENT_ORDERS, ...(market ? { symbol: market } : {}) }, signal);
      if (!page.ok) return page;
      return { ok: true as const, data: { asOf: page.data.asOf, value: page.data.orders.filter((r) => r.order.symbol === market) } };
    },
    market === null ? null : `venue-recent-orders:${owner}:${market}`,
    VENUE_POLL_MS,
  );
  const listed = past ? older.rows : ((market === null ? null : ofMarket.data?.value) ?? latestHere);
  const rows = useMemo(() => {
    const inOrder = docked ? newestFirst(listed ?? []) : [...(listed ?? [])];
    return summit ? liveFirst(inOrder, (one) => one.order.status) : inOrder;
  }, [docked, summit, listed]);
  const sortKeys = useMemo(() => recentOrderSortKeys(fillsByOrder), [fillsByOrder]);
  const sorting = useDeskTable('recent-orders', rows, sortKeys, true, summit ? null : OPENING_SORT);
  const pick = useRowPick(rows, recentKey, recentSymbol);
  const unread = past ? (older.rows === null ? older : null) : rows.length === 0 && !read.data ? read : null;
  if (panel && unread)
    return unread.failure || !docked ? (
      <ReadProblem failure={unread.failure} venueName={panel.venueName} />
    ) : (
      <ReadingRows of="orders" venueName={panel.venueName} />
    );
  if (rows.length === 0 && !panel) return null;
  const columns: Column<VenueOrderHistoryEntry>[] = [
    { key: 'market', label: v('Market'), cell: (r) => deskName(r.order.symbol) },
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
      cell: (r) => {
        const words = orderTypeWords(v, r.order, hideBalances);
        const short = docked ? shortTriggerWords(lines, r.order, shown) : null;
        if (short === null) return words;
        return (
          <span className="pd-type" data-short={short} title={words}>
            <span>{words}</span>
          </span>
        );
      },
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
      cell: (r) => {
        const average = recentOrderAvgFillPrice(r.order, fillsByOrder);
        return shown(
          average === null ? displayAmount(null) : priceAtTick(average, markets.find((m) => m.symbol === r.order.symbol)?.tickSize),
        );
      },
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
      cell: (r) => {
        const realised = recentOrderRealised(r.order, fillsByOrder);
        return shown(onDesk(signedMoney(realised), fmtPrice(realised, '0.01')));
      },
      cellMarks: (r) => ({ 'data-cell': 'realised', ...signOf(recentOrderRealised(r.order, fillsByOrder)) }),
    },
    docked
      ? {
          key: 'time',
          label: v('Time'),
          align: 'end',
          cell: (r: VenueOrderHistoryEntry) => (
            <time
              dateTime={momentOf(r)}
              title={
                momentOf(r) === r.placedAt
                  ? time(r.placedAt)
                  : t('Fired and placed', { fired: time(momentOf(r)), placed: time(r.placedAt) })
              }
            >
              {rowTime(momentOf(r), timeZone)}
            </time>
          ),
          cellMarks: () => ({ 'data-cell': 'time' }),
        }
      : { key: 'time', label: v('Time'), cell: (r: VenueOrderHistoryEntry) => time(r.placedAt) },
    ...(panel?.placeAgain
      ? [
          {
            key: 'again',
            label: '',
            cell: (r: VenueOrderHistoryEntry) => {
              const fill = placeAgainFill(r.order);
              const press = fill ? panel.placeAgain!(r.order, fill) : null;
              if (!press) return null;
              const words = { side: word(v, 'side', r.order.side), size: displayAmount(r.order.amount), symbol: deskName(r.order.symbol) };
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
  ];
  return (
    <div className={panel ? 'pd-blotter' : undefined} data-testid={panel ? 'perps-recent-orders' : 'venue-recent-orders'}>
      <RowsNote total={latest?.length} shown={latestHere?.length} />
      {past ? <PastOrdersNote past={older} filter={past.filter} at={past.at} /> : null}
      <Table
        caption={t('Recent orders')}
        dense
        scroll
        {...sorting.tableProps}
        {...pick}
        columns={sorting.columns(docked ? mostNeededFirst(columns) : columns)}
        rows={sorting.rows}
        rowKey={recentKey}
        rowMarks={(r) => (r.order.venueClientOrderId ? { 'data-client-order-id': r.order.venueClientOrderId } : {})}
        empty={
          past && (past.filter.market ?? past.filter.side) !== null ? (
            <p className="lt-quiet pd-history-none">{h('No orders here')}</p>
          ) : panel ? (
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

const momentOf = (r: VenueOrderHistoryEntry): string => r.order.trigger?.triggeredAt ?? r.placedAt;
const newestFirst = (rows: readonly VenueOrderHistoryEntry[]) =>
  [...rows].sort((a, b) => Date.parse(momentOf(b)) - Date.parse(momentOf(a)));

function recentOrderSortKeys(fillsByOrder: ReadonlyMap<string, VenueFillGroup>): DeskColumnKeys<VenueOrderHistoryEntry> {
  return {
    time: { type: 'text', value: momentOf },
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
  const market = useRowsMarket()?.symbol;
  const every: VenueSettlement[] = read.data?.value ?? [];
  const rows = market ? every.filter((one) => one.symbol === market) : every;
  const pick = useRowPick(rows, settledKey, symbolOf);
  const sorting = useDeskTable('settlements', rows, settlementSortKeys(timeZone), true);
  if (read.failure && !read.data && !isNotOffered(read.failure))
    return (
      <p className="lt-refusal" role="alert" data-testid="venue-settlements-unread">
        {t('Settlements unread', { detail: read.failure.message })}
      </p>
    );
  if (every.length === 0) return null;
  return (
    <div data-testid="venue-settlements">
      <RowsNote total={every.length} shown={rows.length} />
      {rows.length === 0 ? null : (
        <Table
          caption={t('Settlements')}
          dense
          scroll
          {...sorting.tableProps}
          {...pick}
          columns={sorting.columns([
            {
              key: 'market',
              label: t('Settlement market'),
              cell: (s) => <>{deskName(s.symbol)}</>,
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
              cell: (s) => shown(onDesk(signedText(amountAtStep(s.realisedPnl, 'USDC')), s.realisedPnl)),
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
          rowKey={settledKey}
          rowMarks={(s) => ({ 'data-settled': s.symbol, 'data-kind': s.kind, 'data-at': s.settledAt })}
        />
      )}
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

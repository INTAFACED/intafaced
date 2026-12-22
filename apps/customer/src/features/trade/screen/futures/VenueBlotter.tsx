import { useBalance, useDeskView } from './desk-view';
import { useCancelOne } from './cancel-one';
import { restsOnVenue, WorkResting, type RestingWork } from './resting-work';
import { useSendReview } from '../../venue/use-send-review';
import { aHeldKeyPressesNothing, Changed, ConfirmKey } from '../../venue/ConfirmKey';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppProduct } from '@intafaced/ui/product';
import { Button, Segmented } from '@intafaced/ui/lit';
import { Sheet, Table, TextField, type Column, type SortState } from '@intafaced/ui/lit/templates';
import { fmtAmount, fmtPct, fmtPrice } from '../../../../data';
import { PositionLast } from './position-last';
import { openResultRatio, orderTotal, positionValue } from './position-figures';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { amountAtStep, priceAtTick } from '../../venue/own-step';
import { useWhenSet } from '../../../../shared/outside';
import { uiCopy } from '../../../../shared/ui-copy';
import { usePreferences, type Preferences } from '../../../../shared/preferences';
import { rowTime, stamp } from '../../../../shared/time';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import { useVenueRead } from '../../venue/shared-read';
import { saidBy, type Said } from '../../venue/last-said';
import { LastSaidLine } from '../../venue/LastSaidLine';
import {
  draftId,
  heldReadSeconds,
  isNotOffered,
  leverageTimes,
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
  heldTags,
  outcomeText,
  ReadBack,
  useDeskSigning,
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
import { useDeskStatus } from '../../venue/VenueSession';
import { groupVenueFillsByOrder, type VenueFillGroup, type VenueOrderHistoryEntry } from '../../venue/venue-fill-groups';
import { closedPositionsOf, moneyUnit, type ClosedPosition } from './venue-history-logic';
import { useDeskTable, type DeskColumnKeys } from '../../venue/table-view';
import { venueCopy } from '../../venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { SessionFirst, useSessionFirst, useSessionRefused } from '../../venue/VenueSession';
import { smallestWords, underSmallestOrder, type UnderSmallest } from './smallest-order';
import { AtMark } from './at-mark';
import { closeWorstPrice } from './close-prices';
import { bestPricesNow, closeAmount, closeOrder, closePrice, type CloseOrder } from './close-order';
import { closeStillAsked } from './closes-asked';
import { closeIdOf } from './flatten-logic';
import { closeByHold, heldCloseOf, HOLD_PERCENT, holdWaits, type HoldPart } from './hold-close';
import { HeldClosesSaid, HoldKey, useHeldCloses, type WhyNotHeld } from './HoldKey';
import { KeyHint } from './KeyHint';
import { positionKeysCopy } from './position-keys-copy';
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
import { ReadingRows } from './OwnWait';
import { onDesk, signedText } from './signed';
import { signedMoney } from './signed-money';
import { exitLinesCopy } from './exit-lines-copy';
import { VenueFunding } from './VenueFunding';
import { DeskEmpty, type DeskEmptyKind } from '../perps/desk-empty';
import { useDeskPlace } from '../perps/places';
import { useOnDesk } from '../summit/on-desk';
import { usePanelKeys } from '../perps/panel-keys';
import { useHeadTitleAt, usePanelMarket, usePanelRows, useRowInView, useRowPick, useRowsMarket } from '../perps/panel-market';
import { RowsNote } from '../perps/link-rows';
import { linkCopy } from '../perps/link-copy';
import { HistoryTrades, HistoryBar, OPENING_HISTORY, PastOrdersNote, usePastOrders } from './history-panel';
import { historyCopy } from './history-copy';
import type { HistoryFilter } from './history-model';
import { positionCopy } from './position-copy';
import {
  LiquidationAway,
  PositionTotals,
  RowMargin,
  RowMore,
  RowMoreKey,
  StopCell,
  useHeldOrder,
  useNearLiquidation,
} from './position-table';
import { foldsKeys, useRowRoom, useWideEnough } from './position-room';
import { liveFirst, stopOf, urgencyOf } from './position-urgency';
import { useAskedPosition } from './asked-row';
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

const TABS_IN_HEAD = 800;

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
  const summit = useOnDesk();
  const [tab, setTab] = useState<'positions' | 'orders' | 'history' | 'funding' | 'calculator' | 'venues'>(
    () => only ?? (desk.allVenues && place === 'positions' ? 'venues' : 'positions'),
  );
  const tags = useMemo(() => heldTags(owner), [owner]);
  const held = saidBy(account.positions);
  const resting = saidBy(account.openOrders);
  const fills = saidBy(account.fills).data;
  const open = resting.data?.value ?? null;
  const tagOf = (clientOrderId: string) => open?.find((o) => o.venueClientOrderId === clientOrderId)?.label ?? tags.get(clientOrderId);
  const drop = useCancelOne({ owner, markets: perps, status, run, onDone: account.reload });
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
  const headAt = useHeadTitleAt();
  const room = useWideEnough(TABS_IN_HEAD);
  const tabsAt = summit && !only && room.wide ? headAt : null;
  const asked = useAskedPosition();
  useWhenSet(only ? null : asked, () => setTab('positions'));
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
  const tabs = only ? null : (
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
  );
  return (
    <section
      className="lt-panel pd-blotter"
      data-testid={only ? `venue-blotter-${only}` : 'venue-blotter'}
      data-lit-segmented={docked ? 'tabs-line' : 'title'}
      data-shows={summit ? tab : undefined}
      ref={room.ref}
    >
      {only || !docked ? null : (
        <h2 className={summit ? 'lt-sr' : 'widget-title'} data-panel-title="">
          {t('Positions')}
        </h2>
      )}
      {tabsAt ? createPortal(tabs, tabsAt) : tabs}
      {summit && !only ? <div className="pd-tabs-side" ref={setSide} /> : null}
      {venuesKey && headKeys ? createPortal(venuesKey, headKeys) : headKeys === undefined ? venuesKey : null}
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
          venueName={status.venue.displayName}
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
          <OutcomeLine result={drop.last?.answer ?? null} owner={owner} onSession={drop.again} />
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
                panel={summit ? { ...desk, venueName: status.venue.displayName, asset: market.baseAsset } : undefined}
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
  venueName,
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
  venueName: string;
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
  const k = positionKeysCopy.useCopy().t;
  const summit = useOnDesk();
  const docked = useAppProduct() === 'desktop';
  const rows = positions?.value ?? [];
  const venue = useVenueApi();
  const exits = useVenueRead((signal) => venue.protections(owner, signal), `protections:${owner}`, VENUE_POLL_MS);
  const protections = saidBy(exits).data?.protections ?? null;
  const lostOf = (row: VenuePosition) => lostStop(row, protections, fills, resting);
  const [open, setOpen] = useState<{ kind: 'protect' | 'stop' | 'reverse'; position: VenuePosition } | null>(null);
  const liveOf = (symbol: string) => rows.find((r) => r.symbol === symbol && parseAmount(r.size) > 0n) ?? null;
  const marketOf = (symbol: string) => perps.find((m) => m.symbol === symbol) ?? null;
  const dialogMarket = open ? marketOf(open.position.symbol) : null;
  const near = useNearLiquidation(rows);
  const reads = said.old ? { protections: null, fills, resting: null } : { protections: exits.data?.protections ?? null, fills, resting };
  const stopFor = new Map(summit ? rows.map((row) => [row.symbol, stopOf(row, reads)] as const) : []);
  const urgency = (row: VenuePosition) => urgencyOf(stopFor.get(row.symbol) ?? { kind: 'unread' }, near.has(row.symbol));
  const sorting = useDeskTable(
    'positions',
    summit ? [...rows].sort((a, b) => a.symbol.localeCompare(b.symbol)) : rows,
    summit ? { ...POSITION_SORT, stop: { type: 'text', value: urgency, filter: false } } : POSITION_SORT,
    true,
    summit ? URGENT_FIRST : OPENING_SORT,
  );
  const still = useHeldOrder(sorting.rows, symbolOf, sorting.sorts);
  const pick = useRowPick(rows, symbolOf, symbolOf);
  const inView = useRowInView();
  const everyRow = usePanelRows()?.showAll;
  const asked = useAskedPosition();
  const held = asked && rows.some((row) => row.symbol === asked.symbol);
  useWhenSet(asked && (held || everyRow) ? asked : null, (one) => {
    if (!held) return everyRow?.();
    one.met = true;
    const row = room.at.current?.querySelector<HTMLElement>(`tr[data-symbol="${CSS.escape(one.symbol)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.querySelector<HTMLElement>('[data-cell="actions"] button')?.focus({ focusVisible: true } as FocusOptions);
  });
  const hidden = sorting.tableProps.view?.value.hide ?? [];
  const room = useRowRoom(summit, rows.map(symbolOf).join(' '));
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const listId = useId();
  const more = (symbol: string) =>
    setOpened((now) => {
      const next = new Set(now);
      if (!next.delete(symbol)) next.add(symbol);
      return next;
    });
  const modeOf = (row: VenuePosition) => `${leverageTimes(row.leverageBps)}${summit ? '×' : 'x'} ${t(`mode_${row.marginMode}`)}`;
  const closeOf = (row: VenuePosition) => (
    <CloseControl
      position={row}
      old={said.old}
      quiet={said.quiet || failure !== null}
      figuresAsOf={positions?.asOf ?? null}
      market={marketOf(row.symbol)}
      owner={owner}
      run={run}
      closeSlippageBps={closeSlippageBps}
      onDone={onDone}
    />
  );
  const folded = summit && foldsKeys(room.step.tier);
  const wordsOf = (row: VenuePosition) => {
    const sideWord = (side: 'long' | 'short') => word(v, 'side', side).toLowerCase();
    return {
      symbol: row.symbol,
      asset: marketOf(row.symbol)?.baseAsset ?? row.symbol,
      side: sideWord(row.side),
      opposite: sideWord(row.side === 'long' ? 'short' : 'long'),
    };
  };
  const toEntryOf = (row: VenuePosition) => (
    <Button
      tone="quiet"
      size="sm"
      className="pd-row-key pd-entry-key"
      disabled={breakevenBusy}
      aria-label={k('Stop to entry on', wordsOf(row))}
      title={k('Stop to entry hint', wordsOf(row))}
      onClick={() => onBreakeven(row.symbol)}
    >
      {k('Stop to entry')}
    </Button>
  );
  const flipOf = (row: VenuePosition) => (
    <Button
      tone="quiet"
      size="sm"
      className="pd-row-key pd-flip-key"
      disabled={marketOf(row.symbol) === null}
      aria-label={k('Flip on', wordsOf(row))}
      title={k('Flip hint', wordsOf(row))}
      onClick={() => setOpen({ kind: 'reverse', position: row })}
    >
      {k('Flip')}
    </Button>
  );
  const breakevenSaid = (row: VenuePosition) => (
    <BreakevenAnswer note={breakevenNote(row.symbol)} openOrders={resting} again={() => onBreakeven(row.symbol)} />
  );
  const deskKeysOf = (row: VenuePosition) => (
    <>
      {folded ? null : toEntryOf(row)}
      <Button
        tone="quiet"
        size="sm"
        className="pd-row-key"
        disabled={marketOf(row.symbol) === null}
        aria-label={k('Exits on', wordsOf(row))}
        title={k('Exits hint', wordsOf(row))}
        onClick={() => setOpen({ kind: 'protect', position: row })}
      >
        {k('Exits')}
      </Button>
      {folded ? null : flipOf(row)}
      <RowMargin position={row} hidden={hidden} mode={modeOf(row)} />
      {folded || room.step.out.length > 0 ? (
        <RowMoreKey id={`${listId}${row.symbol}`} symbol={row.symbol} open={opened.has(row.symbol)} press={() => more(row.symbol)} />
      ) : null}
      {breakevenSaid(row)}
    </>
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
      {breakevenSaid(row)}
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
        const lost = summit ? null : lostOf(row);
        return lost ? (
          <span className="lt-stack-tight">
            {row.symbol}
            {docked ? (
              <StopCell stop={{ kind: 'lost', stop: lost }} tick={tickOf(row.symbol)} />
            ) : (
              <LostStopWarning stop={lost} testId="position-lost-stop" />
            )}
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
      cell: (row) => shown(onDesk(displayAmount(row.size), row.size)),
      cellMarks: () => ({ 'data-cell': 'size' }),
    },
    {
      key: 'value',
      label: summit ? pos('Value column') : t('Market value'),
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
      cell: modeOf,
      cellMarks: () => ({ 'data-cell': 'leverage' }),
    },
    {
      key: 'liquidation',
      label: t(docked ? 'Liq compact' : 'Liquidation price'),
      chooserLabel: t('Liquidation price'),
      align: 'end',
      cell: (row) => (
        <>
          {summit && !row.liquidationPrice.known && !('none' in row.liquidationPrice && row.liquidationPrice.none) ? (
            pos('Unknown')
          ) : (
            <Known value={row.liquidationPrice} render={(value) => <MarketPrice value={value} tick={tickOf(row.symbol)} hide={shown} />} />
          )}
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
            cell: (row: VenuePosition) => <StopCell stop={stopFor.get(row.symbol) ?? { kind: 'unread' }} tick={tickOf(row.symbol)} />,
            cellMarks: () => ({ 'data-cell': 'stop' }),
          },
        ]
      : []),
    { key: 'keys', label: '', cell: summit ? deskKeysOf : keysOf, cellMarks: () => ({ 'data-cell': 'keys' }) },
    { key: 'actions', label: '', cell: closeOf, cellMarks: () => ({ 'data-cell': 'actions' }) },
  ];
  const outOf = (row: VenuePosition) => {
    const said = folded ? [] : ['margin', 'leverage'];
    const figures = deskColumns.filter((c) => room.step.out.includes(c.key) && !hidden.includes(c.key) && !said.includes(c.key));
    return opened.has(row.symbol) && (folded || room.step.out.length > 0) ? (
      <RowMore id={`${listId}${row.symbol}`} position={row} columns={figures}>
        {folded ? (
          <p className="pd-row-more-keys">
            {toEntryOf(row)} {flipOf(row)}
          </p>
        ) : null}
      </RowMore>
    ) : null;
  };
  const drawn: Column<VenuePosition>[] = summit
    ? [
        ...SUMMIT_ORDER.flatMap((key) => deskColumns.find((c) => c.key === key) ?? []),
        { key: 'more', label: '', cell: outOf, cellMarks: () => ({ 'data-cell': 'more' }) },
      ]
    : deskColumns;
  const kept = sorting.tableProps.view?.value.order ?? [];
  const placeOf = (key: string) => (kept.includes(key) ? kept.indexOf(key) : kept.length + Object.keys(COLUMN_SHARE).indexOf(key));
  const shares = Object.keys(COLUMN_SHARE)
    .filter((key) => key !== 'market' && !hidden.includes(key) && !room.step.out.includes(key))
    .sort((a, b) => placeOf(a) - placeOf(b));
  const tracks = ['market', ...shares].map((key) => `minmax(max-content, ${COLUMN_SHARE[key]}fr)`).join(' ');
  const table = (
    <Table
      caption={t('Positions')}
      dense
      scroll
      {...sorting.tableProps}
      {...pick}
      {...inView}
      columns={sorting.columns(drawn)}
      rows={summit ? still.rows : sorting.rows}
      rowKey={symbolOf}
      rowMarks={(row) => ({ 'data-symbol': row.symbol })}
      empty={desk.empty}
    />
  );
  return (
    <div
      data-testid="venue-positions"
      data-lit-keys="row"
      data-last-known={said.quiet || undefined}
      {...(summit
        ? {
            ...still.holds,
            'data-tier': room.step.tier,
            'data-brief': room.step.brief ? '' : undefined,
            'data-out': room.step.out.join(' '),
            style: { '--pd-cols': tracks } as React.CSSProperties,
          }
        : {})}
    >
      {summit ? <HeldClosesSaid owner={owner} symbols={rows.map(symbolOf)} /> : null}
      <ReadProblem failure={failure} venueName={venueName} kept={said.data !== null} />
      <RowsNote total={said.data?.value.length} shown={positions?.value.length} />
      {rows.length === 0 && !positions ? (
        failure ? null : (
          <ReadingRows of="positions" venueName={venueName} />
        )
      ) : (
        <div className="pd-rows" ref={room.ref}>
          {table}
        </div>
      )}
      <PositionTotals rows={sorting.rows} perps={perps} hidden={hidden} at={totalsAt} asOf={said.quiet ? null : positions} />
      {said.quiet ? <LastSaidLine of={said.data} /> : summit ? null : <AsOfLine of={positions} />}
      {open && dialogMarket && open.kind !== 'reverse' ? (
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
          worstPrice={(position) => closeWorstPrice(position, dialogMarket.tickSize, closeSlippageBps)}
          onDone={onDone}
          onClose={() => setOpen(null)}
          onSetStop={(position) => setOpen({ kind: 'stop', position })}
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

const symbolOf = (row: { symbol: string }) => row.symbol;
const closedKey = (row: ClosedRow) => `${row.symbol}:${row.closedAt}`;
const settledKey = (row: VenueSettlement) => `${row.symbol}:${row.settledAt}`;
const recentKey = (row: VenueOrderHistoryEntry) =>
  row.order.venueClientOrderId ?? row.order.venueOrderId ?? `${row.order.symbol}:${row.placedAt}`;
const recentSymbol = (row: VenueOrderHistoryEntry) => row.order.symbol;

const COLUMN_SHARE: Readonly<Record<string, number>> = {
  market: 119,
  side: 56,
  size: 68,
  value: 105,
  entry: 92,
  mark: 95,
  unrealised: 94,
  'unrealised-pct': 95,
  liquidation: 162,
  stop: 247,
};

const SUMMIT_ORDER = [
  'market',
  'side',
  'size',
  'value',
  'entry',
  'mark',
  'last',
  'unrealised',
  'unrealised-pct',
  'margin',
  'leverage',
  'liquidation',
  'stop',
  'keys',
  'actions',
];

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
const reduceOnlyMayGoUnread = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));

interface CloseFacts {
  readonly market: VenueMarket;
  readonly part: number;
  readonly sentBefore: boolean;
  readonly small: UnderSmallest | null;
  readonly intent: CloseOrder;
  readonly position: VenuePosition;
  readonly positionAsOf: string | null;
  readonly preview: AsOf<VenuePreview> | null;
  readonly asset: string;
  readonly quote: string;
}

const feesOf = ({ value }: AsOf<VenuePreview>) => JSON.stringify([value.venueFee, value.builderFee]);
const samePriced = (was: CloseFacts, now: CloseFacts) =>
  was.intent.price === now.intent.price && (!was.preview || !now.preview || feesOf(was.preview) === feesOf(now.preview));

function closePart(percent: string): number | null {
  if (!/^\d+$/.test(percent.trim())) return null;
  const part = Number(percent);
  return part >= 1 && part <= 100 ? part : null;
}

export function CloseControl({
  position,
  old,
  quiet = false,
  figuresAsOf,
  market,
  owner,
  run,
  closeSlippageBps,
  onDone,
  asked,
}: {
  position: VenuePosition;
  old: boolean;
  quiet?: boolean;
  figuresAsOf: string | null;
  market: VenueMarket | null;
  owner: string;
  run: RunAction;
  closeSlippageBps: number | null;
  onDone: () => void;
  asked?: { percent: number; onClose: () => void };
}) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const v = venueCopy.useCopy().t;
  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  const venue = useVenueApi();
  const k = positionKeysCopy.useCopy().t;
  const { holdToClose } = useDeskView();
  const signing = useDeskSigning();
  const signingNow = useRef(signing);
  signingNow.current = signing;
  const percentBox = useRef<HTMLSpanElement | null>(null);
  const heldNow = heldCloseOf(useHeldCloses(), owner, position.symbol);
  const onDeskNow = useOnDesk();
  const opening = onDeskNow ? '100' : '40';
  const [percent, setPercent] = useState(asked ? String(asked.percent) : opening);
  const part = closePart(percent);
  const [result, setResult] = useState<{ amount: string; asset: string; result: ActionResult } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  const waitStop = useRef<AbortController | null>(null);
  const leaves = useCallback((el: HTMLDivElement | null) => {
    if (el === null) waitStop.current?.abort();
  }, []);
  const draft = useRef<{ part: number; size: string; id: string; price: Promise<string>; mayRest: boolean } | null>(null);
  const held = useRef({ position, asOf: figuresAsOf });
  const sessionFirst = useSessionFirst();
  const sessionRefused = useSessionRefused();
  const [reopens, setReopens] = useState<{ market: VenueMarket; part: number } | null>(null);
  const [settledId, setSettledId] = useState<string | null>(null);
  const read = result?.result.kind === 'unknown' ? result.result : null;

  async function readPosition(was: VenuePosition): Promise<'open' | 'gone' | 'unread'> {
    const now = await Promise.race([venue.positions(owner).catch(() => null), reduceOnlyMayGoUnread(CLOSE_POSITION_MAX_MS)]);
    if (!now?.ok) return 'unread';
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

  const review = useSendReview<{ market: VenueMarket; part: number }, CloseFacts>({
    scope: `close:${owner}:${position.symbol}`,
    read: async (ask) => {
      const why = await whyNotRead();
      if (why !== null) return { ok: false, why };
      try {
        return { ok: true, value: await readReview(ask.market, ask.part, held.current) };
      } catch (e) {
        draft.current = null;
        setProblem(t('Close refused', { detail: e instanceof Error ? e.message : String(e) }));
        return { ok: true, value: null };
      }
    },
    check: async (was) => {
      const found = await readPosition(was.position);
      if (found === 'gone') return { why: t('Close gone') };
      if (found === 'unread') return old ? { why: t('Close unread') } : 'same';
      return parseAmount(held.current.position.size) === parseAmount(was.position.size) ? 'same' : 'changed';
    },
    send: async ({ intent, asset, market, part, sentBefore }) => {
      const answer = await run(intent, sentBefore ? { resendLostWithSameSignature: true } : undefined).catch((): ActionResult => ({
        kind: 'unknown',
        clientOrderId: null,
        nonce: null,
      }));
      if (draft.current) draft.current.mayRest = answer.kind === 'unknown' || answer.kind === 'waiting';
      if (sessionRefused(answer)) return setReopens({ market, part });
      setResult({ amount: intent.amount, asset, result: answer });
      onDone();
    },
    differs: (was, now) => onDeskNow && !samePriced(was, now),
    noAnswer: t('Close refused', { detail: '' }),
  });
  const reading = review.stage === 'reading';
  useWhenSet(review.stage === 'idle' ? reopens : null, (ask) => {
    setReopens(null);
    void review.open(ask);
  });

  function reviewClose(share = part) {
    if (!market || share === null) return;
    setProblem(null);
    held.current = { position, asOf: figuresAsOf };
    void review.open({ market, part: share });
  }

  function hold(which: HoldPart) {
    if (!market || closeSlippageBps === null) return;
    if (closeStillAsked({ owner, elsewhere: null, id: closeIdOf(position) })) return reviewClose(HOLD_PERCENT[which]);
    const signsAlone = () => signingNow.current?.live != null;
    void closeByHold({ owner, position, market, part: which, closeSlippageBps, venue, run, signsAlone, onDone });
  }

  function whyNotHeld(which: HoldPart): WhyNotHeld | null {
    if (holdToClose === false) return 'off';
    if (holdToClose === 'unread') return 'settings';
    if (!signing?.live) return 'session';
    if (old || quiet) return 'old';
    if (read !== null && settledId !== read.clientOrderId) return 'asked';
    if (closeSlippageBps === null) return 'limit';
    if (which === 'close' && part !== 100) return 'custom';
    if (!market) return 'small';
    const size = closeAmount({ position, market }, HOLD_PERCENT[which]);
    return parseAmount(size) <= 0n || underSmallestOrder(market, { size, markPrice: position.markPrice }) ? 'small' : null;
  }

  function closeAll(market: VenueMarket) {
    review.close();
    setPercent('100');
    void review.open({ market, part: 100 });
  }

  async function readReview(
    market: VenueMarket,
    part: number,
    { position, asOf: positionAsOf }: typeof held.current,
  ): Promise<CloseFacts | null> {
    const kept = draft.current;
    if (!kept?.mayRest || kept.part !== part || kept.size !== position.size)
      draft.current = {
        part,
        size: position.size,
        id: draftId(),
        mayRest: false,
        price: bestPricesNow(venue, market).then((best) => closePrice({ position, market }, best, closeSlippageBps)),
      };
    const { id, price, mayRest: sentBefore } = draft.current!;
    const intent = closeOrder({ owner, position, market, part, id, price: await price });
    const { amount } = intent;
    waitStop.current?.abort();
    const stop = new AbortController();
    waitStop.current = stop;
    const again = review.shown !== null;
    const maxMs = again ? 0 : CLOSE_HOLD_WAIT_MAX_MS;
    const preview = await venue.preview(owner, intent, { onWait: setWaiting, signal: stop.signal, maxMs });
    if (stop.signal.aborted) return null;
    setWaiting(null);
    const held = !preview.ok && (heldReadSeconds(preview) !== null || (again && !preview.code));
    const small = underSmallestOrder(market, { size: amount, markPrice: position.markPrice });
    if (!preview.ok && !held && !small) {
      setProblem(t('Close refused', { detail: preview.message }));
      return null;
    }
    const { baseAsset: asset, quoteAsset: quote } = market;
    return {
      market,
      part,
      sentBefore,
      small,
      intent,
      position,
      positionAsOf,
      preview: preview.ok ? preview.data : null,
      asset,
      quote,
    };
  }
  const facts = review.shown ?? review.leaving;
  const refused = problem ?? (facts ? null : review.problem);
  const tooSmall = facts?.small ? { ...smallestWords(facts.small), part: facts.part } : null;
  const wholeOnly = tooSmall !== null && tooSmall.part < 100;
  useWhenSet(asked?.percent ?? null, () => reviewClose());
  const dismiss = () => {
    review.close();
    asked?.onClose();
  };

  const fee = (value: AsOf<VenuePreview>['value']['venueFee'] | undefined) =>
    value?.known ? `${shown(amountAtStep(value.value.amount, value.value.asset))} ${value.value.asset}` : v('Not known');

  const notes = (
    <>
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
      {refused ? (
        <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-close-refused">
          {refused}
        </p>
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
            draft.current = null;
            setSettledId(read.clientOrderId);
            onDone();
          }}
        />
      ) : null}
    </>
  );
  const linesOf = ({ intent, asset, quote, preview }: CloseFacts) => ({
    size: `${shown(displayAmount(intent.amount))} ${asset}`,
    side: t('Close review side value', { side: word(v, 'side', intent.side) }),
    worst: `${displayAmount(intent.price)} ${quote}`,
    venueFee: fee(preview?.value.venueFee),
    builderFee: fee(preview?.value.builderFee),
  });
  const now = facts && linesOf(facts);
  const was = onDeskNow && review.was ? linesOf(review.was) : null;
  const sameClose = was !== null && was.size === now?.size && was.side === now.side;
  const sheet =
    facts && now ? (
      <Sheet key="review" open title={t('Close review title', { symbol: facts.intent.symbol })} onClose={dismiss} closeButton={false}>
        <div className="lt-stack" data-testid="venue-close-review">
          {review.changed ? (
            <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-changed">
              {v(sameClose ? 'Price changed' : 'Review changed')}
            </p>
          ) : null}
          {review.problem ? (
            <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-problem">
              {review.problem}
            </p>
          ) : null}
          <dl className="lt-kv">
            <div>
              <dt>{t('Close review size')}</dt>
              <dd className="lt-num" data-line="close-size" data-value={facts.intent.amount}>
                <Changed was={was?.size} now={now.size} />
              </dd>
            </div>
            <div>
              <dt>{t('Close review side')}</dt>
              <dd data-line="close-side" data-value={facts.intent.side}>
                <Changed was={was?.side} now={now.side} />
              </dd>
            </div>
            <div>
              <dt>{t('Close review worst')}</dt>
              <dd className="lt-num" data-line="worst-price" data-value={facts.intent.price}>
                <Changed was={was?.worst} now={now.worst} />
              </dd>
            </div>
            <div>
              <dt>{v('Venue fee')}</dt>
              <dd className="lt-num" data-line="venue-fee">
                <Changed was={was?.venueFee} now={now.venueFee} />
              </dd>
            </div>
            <div>
              <dt>{v('Our builder fee')}</dt>
              <dd className="lt-num" data-line="builder-fee">
                <Changed was={was?.builderFee} now={now.builderFee} />
              </dd>
            </div>
          </dl>
          {tooSmall ? (
            <p
              className={wholeOnly ? 'lt-callout lt-callout-bad' : 'lt-callout lt-callout-warn'}
              role="alert"
              data-testid="venue-close-too-small"
            >
              {t(wholeOnly ? 'Close part small' : 'Close whole small', {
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
          {wholeOnly ? null : <SessionFirst />}
          <div className="lt-actions">
            <Button
              tone="secondary"
              data-autofocus={onDeskNow ? '' : undefined}
              onKeyDown={onDeskNow ? aHeldKeyPressesNothing : undefined}
              onClick={dismiss}
            >
              {v('Cancel')}
            </Button>
            {wholeOnly ? (
              <Button tone="primary" disabled={review.stage !== 'idle'} onClick={() => closeAll(facts.market)}>
                {t('Close whole instead')}
              </Button>
            ) : sessionFirst ? null : (
              <ConfirmKey
                phase={review.phase}
                words={t('Close confirm')}
                busy={review.stage === 'checking' || review.stage === 'sending'}
                disabled={!review.armed}
                onClick={() => void review.confirm()}
              />
            )}
          </div>
        </div>
      </Sheet>
    ) : null;
  if (asked)
    return (
      <div data-testid="venue-close-asked" ref={leaves}>
        {sheet ?? (
          <Sheet
            key="notes"
            open
            title={t('Close review title', { symbol: position.symbol })}
            onClose={dismiss}
            closeLabel={ui('closeDialog')}
            closeLang={uiLanguage('closeDialog')}
          >
            <div className="lt-stack">{notes}</div>
          </Sheet>
        )}
      </div>
    );

  if (onDeskNow) {
    const words = { symbol: position.symbol, side: word(v, 'side', position.side).toLowerCase() };
    const waits = holdWaits(heldNow);
    const busy = market === null || waiting !== null || reading;
    const keyFor = (which: HoldPart) => {
      const size = market ? closeAmount({ position, market }, HOLD_PERCENT[which]) : position.size;
      return {
        amount: `${shown(displayAmount(size))} ${market?.baseAsset ?? ''}`,
        about: `${position.symbol} ${words.side}`,
        why: whyNotHeld(which),
        what: `${position.side}:${position.size}`,
        held: { here: heldNow?.part === which ? heldNow : null, waits },
        onHold: () => hold(which),
      };
    };
    return (
      <div className="lt-stack" data-testid="venue-close" ref={leaves}>
        <span className="pd-percent" ref={percentBox}>
          <TextField
            label={t('Close percent', { symbol: position.symbol })}
            inputMode="numeric"
            aria-label={t('Close percent', { symbol: position.symbol })}
            value={percent}
            onChange={setPercent}
            aria-invalid={part === null || undefined}
            hint={part === null ? t('Close percent range') : undefined}
          />
          <span aria-hidden="true">{k('Percent')}</span>
          {part === null ? (
            <KeyHint anchor={percentBox} testId="close-percent-range" tone="warn">
              <p aria-hidden="true">{t('Close percent range')}</p>
            </KeyHint>
          ) : null}
        </span>
        <HoldKey
          {...keyFor('close')}
          words={part === null ? k('Close plain') : k('Close', { percent: String(part) })}
          disabled={busy || part === null}
          onPress={() => reviewClose()}
        />
        <HoldKey
          {...keyFor('half')}
          words={k('Half')}
          name={k('Half on', words)}
          disabled={busy}
          onPress={() => reviewClose(HOLD_PERCENT.half)}
        />
        <div className="pd-close-notes">{notes}</div>
        {sheet}
      </div>
    );
  }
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
      <Button tone="secondary" disabled={market === null || part === null || waiting !== null || reading} onClick={() => reviewClose()}>
        {part === null ? t('Close button no percent') : t('Close button', { percent: String(part) })}
      </Button>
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
            { key: 'market', label: v('Market'), cell: (r) => r.symbol },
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

export function RecentOrders(props: {
  owner: string;
  fills: readonly VenueFill[] | null;
  markets?: readonly VenueMarket[];
  panel?: BlotterDesk & {
    venueName: string;
    asset: string;
  };
  past?: { filter: HistoryFilter; at: HTMLElement | null };
}) {
  const status = useDeskStatus();
  const docked = useAppProduct() === 'desktop';
  if (!docked || !props.panel || !status) return <RecentOrdersList {...props} work={null} />;
  return (
    <WorkResting owner={props.owner} status={status}>
      {(work) => <RecentOrdersList {...props} work={work} />}
    </WorkResting>
  );
}

function RecentOrdersList({
  owner,
  fills,
  markets = NO_MARKETS,
  panel,
  past,
  work,
}: Parameters<typeof RecentOrders>[0] & { work: RestingWork | null }) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const v = venueCopy.useCopy().t;
  const time = useEventTime();
  const { timeZone } = usePreferences();
  const h = historyCopy.useCopy().t;
  const lines = exitLinesCopy.useCopy().t;
  const venue = useVenueApi();
  const summit = useOnDesk();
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
      cell: (r) => {
        const limit = recentOrderLimitPrice(r.order);
        return shown(
          limit === null || !summit ? displayAmount(limit) : priceAtTick(limit, markets.find((m) => m.symbol === r.order.symbol)?.tickSize),
        );
      },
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
    ...(panel?.placeAgain || work
      ? [
          {
            key: 'again',
            label: '',
            cell: (r: VenueOrderHistoryEntry) => {
              if (work && restsOnVenue(r.order)) return work.keysOf(r.order);
              const fill = placeAgainFill(r.order);
              const press = fill ? (panel?.placeAgain?.(r.order, fill) ?? null) : null;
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
            cellMarks: (r: VenueOrderHistoryEntry) => ({ 'data-cell': work && restsOnVenue(r.order) ? 'actions' : 'again' }),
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
      {work?.foot}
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
                  : t('Settlement position value', { side: t(`side_${s.side}`), size: shown(onDesk(displayAmount(s.size), s.size)) }),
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

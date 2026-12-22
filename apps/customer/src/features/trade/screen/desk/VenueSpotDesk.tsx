import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import './exchange-desk.css';
import './venue-widgets.css';
import { usePreferences } from '../../../../shared/preferences';
import { maintenanceOf } from '../../../../shared/market-maintenance';
import { useVenueBest } from '../../venue/live-reads';
import { answerIsYoungerThan } from '../../venue/shared-read';
import { saidBy } from '../../venue/last-said';
import { LastSaidLine } from '../../venue/LastSaidLine';
import { draftId, keys, type OrderIntent, type VenueMarket, type VenueOrder, type VenueUp } from '../../venue-api';
import { ReadProblem, heldKeys, heldTags, useOwner, useVenueAccount, useVenueActions, word, type ActionResult } from '../../venue/VenueKit';
import { SpotAccount } from './SpotAccount';
import { SubAccountsPanel } from '../../venue/SubAccounts';
import { venueCopy } from '../../venue/venue-copy';
import { Button } from '@intafaced/ui/lit';
import { SelectField } from '@intafaced/ui/lit/templates';
import { useDeviceSetting } from '../../hooks';
import { ChartTrade, clickAmountOk, type ChartPick, type RefusedChartType } from './ChartTrade';
import { OneClickBar, cancelOutcome, type CancelOutcome } from './OneClick';
import type { LadderPick } from './OrderFlow';
import { DEFAULT_DOM, isDomSetting, type DomSetting } from './order-flow';
import { flowCopy } from './order-flow-copy';
import { useInstantPlacement } from './instant';
import { VenueOrderFlow } from './VenueOrderFlow';
import { flowMarketOf, shownMarketAt } from './venue-flow';
import { spotVenueCopy } from './venue-copy';
import { VenueChartOrders } from './VenueChartOrders';
import type { ChartOrderHost } from '../../../charts';
import { WorkbenchLink } from './ChartPanel';
import { VenueMarketRules } from './VenueMarketRules';
import {
  OTHER_ORDER_TYPES,
  pendingOrders,
  slippageLimit,
  type DepositRoute,
  type PendingOrder,
  type VenueOrderType,
  type VenueSide,
} from './venue-desk';
import { useTradeAccess } from './venue-access';
import { usePublicStep } from '../../venue/public-reads';
import { useSpotDefaults } from './use-spot-defaults';
import { useStandingOrder } from '../perps/ticket-defaults';
import { FeeCurrencyRow } from './VenueReviewRows';
import { DepositDialog, VenueAccountPanel, WithdrawalTracker, WithdrawDialog, flattenable } from './VenueAccountPanel';
import { CONDITIONAL_SIZE_ID } from './VenueConditionalOrders';
import { SpotTicket, type SpotTicketState } from './SpotTicket';
import type { AtOnce, TicketHandle } from './VenueSideForm';
import { useTicketRates } from './use-ticket-rates';
import { venueMaintenanceLine } from './VenueDeskTicker';
import { PendingCheck } from './VenuePending';
import { finishedSpotOrders, useCancelledOrders, useFilledOrders } from './venue-order-reads';
import type { DeskFrame } from '../futures/VenueFuturesDesk';
import type { TicketFill } from '../futures/VenueTicket';
import { SpotDeskFrame, SpotTables } from './VenueSpotParts';
import { useOrderDrop } from '../futures/order-drop';
import type { CancelTerms } from '../futures/stop-cover';
import { useAppProduct } from '@intafaced/ui/product';
import { openDeskOn } from './ticket-handoff';
import { chartsHref } from '../../../charts';
import { navigate } from '../../../../app/location';

const BEST_PRICE_HOLDS_MS = 20_000;

export function VenueSpotDesk({
  status,
  market,
  markets = [market],
  frame,
}: {
  status: VenueUp;
  market: VenueMarket;
  markets?: readonly VenueMarket[];
  frame: DeskFrame;
}) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const owner = useOwner();
  const account = useVenueAccount(owner);
  const { run, resend, keptSignature } = useVenueActions(owner);
  const known = useTradeAccess();
  const held = usePublicStep() !== 'verify' ? undefined : known === 'review' ? 'review' : 'verify';
  const access = held ?? known;
  const desktop = useAppProduct() === 'desktop';
  const [ticketNow, setTicketNow] = useState<SpotTicketState>({ side: 'buy', type: 'limit', conditional: null });
  const [typeChosenOn, setTypeChosenOn] = useState<string | null>(null);
  const standing = useStandingOrder('spot', market.symbol, market.orderTypes);
  const standingType = desktop && typeChosenOn !== market.symbol ? standing.type : null;
  const { side: ticketSide } = ticketNow;
  const type = standingType ?? ticketNow.type;
  const defaults = useSpotDefaults(market);
  const [tab, setTab] = useState<'open' | 'history' | 'positions'>('open');
  const [lastResult, setLastResult] = useState<ActionResult | null>(null);
  const [cancelledKeys, setCancelledKeys] = useState<Array<{ key: string; clientOrderId: string }>>([]);
  const [cancelledElsewhere, setCancelledElsewhere] = useState<string[]>([]);
  const [dialog, setDialog] = useState<'deposit' | 'withdraw' | null>(null);
  const [withdrawalNonce, setWithdrawalNonce] = useState<string | null>(null);
  const [editing, setEditing] = useState<VenueOrder | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const buyHandle = useRef<TicketHandle>(null);
  const sellHandle = useRef<TicketHandle>(null);
  const openTicket = useRef<(() => void) | null>(null);
  const placedKeys = useMemo(() => (owner ? heldKeys(owner) : null), [owner]);
  const pendingStore = useMemo(() => (owner ? pendingOrders(owner) : null), [owner]);
  const [pendingOf, setPendingOf] = useState(() => ({ store: pendingStore, list: pendingStore?.list() ?? [] }));
  if (pendingOf.store !== pendingStore) setPendingOf({ store: pendingStore, list: pendingStore?.list() ?? [] });
  const pending = pendingOf.store === pendingStore ? pendingOf.list : (pendingStore?.list() ?? []);
  const setPending = (list: PendingOrder[]) => setPendingOf({ store: pendingStore, list });
  const [found, setFound] = useState<string | null>(null);
  const [settledKeys, setSettledKeys] = useState<string[]>([]);
  const tags = useMemo(() => (owner ? heldTags(owner) : null), [owner]);
  const tagOf = (clientOrderId: string) => tags?.get(clientOrderId);
  const best = useVenueBest(market.symbol);
  const cancelled = useCancelledOrders(owner, [
    ...cancelledKeys,
    ...cancelledElsewhere.map((clientOrderId) => ({ key: '', clientOrderId })),
  ]);
  const filledIds = [
    ...new Set([
      ...(account.fills.data ? account.fills.data.value : [])
        .filter((f) => f.symbol === market.symbol && f.venueClientOrderId)
        .sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt))
        .map((f) => f.venueClientOrderId!),
      ...(placedKeys?.ids() ?? []),
    ]),
  ];
  const filled = useFilledOrders(owner, filledIds, account.openOrders.data?.value ?? null, cancelledKeys);
  const finished = finishedSpotOrders([...cancelled, ...filled], markets);
  const cap = best.data?.slippageCapBps ?? null;
  const spreadSet = best.data?.spreadLimitBps?.known === true;
  const capSet = cap?.known === true && spreadSet;
  const openingWindowEndsMs = market.openingWindowEndsAt ? Date.parse(market.openingWindowEndsAt) : Number.NaN;
  const openingWindowActive = !Number.isNaN(openingWindowEndsMs) && openingWindowEndsMs > Date.now();
  const higherRisk = market.zone === 'higher_risk';
  const maintenance = maintenanceOf(market.upcomingMaintenance);
  const marketDisabledReason =
    market.status === 'limit_only'
      ? t('Mode limit only reason')
      : openingWindowActive
        ? t('Opening window reason')
        : higherRisk
          ? t('Higher risk zone reason')
          : null;
  const offeredTypes = market.orderTypes.filter(
    (x): x is VenueOrderType => (x === 'limit' || x === 'market') && !(x === 'market' && marketDisabledReason !== null),
  );
  const activeType: VenueOrderType = offeredTypes.includes(type) ? type : 'limit';
  const { rates, feeLine } = useTicketRates(market, status);
  async function cancel(order: VenueOrder, terms: CancelTerms = {}): Promise<CancelOutcome> {
    if (!order.venueClientOrderId) return 'refused';
    const key = placedKeys?.get(order.venueClientOrderId) ?? cancelledKeys.find((c) => c.clientOrderId === order.venueClientOrderId)?.key;
    if (!key) {
      if (!owner || (status.cancelsPerAction ?? 0) < 1) return 'refused';
      const id = order.venueClientOrderId;
      const batch = await run(
        { kind: 'cancel_orders', orders: [{ symbol: order.symbol, venueClientOrderId: id }] },
        { actionKey: keys.cancelBatch(owner, `one-${draftId()}`), ...terms },
      );
      setLastResult(batch);
      if (batch.kind === 'outcome' && batch.outcome.accepted) setCancelledElsewhere((now) => (now.includes(id) ? now : [...now, id]));
      account.reload();
      return cancelOutcome(batch);
    }
    const answer = await run({ kind: 'cancel_order', symbol: order.symbol, clientOrderKey: key }, terms);
    setLastResult(answer);
    if (answer.kind === 'outcome' && answer.outcome.accepted)
      setCancelledKeys((now) => (now.some((c) => c.key === key) ? now : [...now, { key, clientOrderId: order.venueClientOrderId! }]));
    account.reload();
    return cancelOutcome(answer);
  }
  const keepTypeShown = () => {
    if (standingType === null) return;
    setTypeChosenOn(market.symbol);
    setTicketNow((now) => ({ ...now, type: activeType }));
  };
  const drop = useOrderDrop({ owner, markets, send: cancel });
  const { timeZone, quickSizes } = usePreferences();
  const [dom, setDom] = useDeviceSetting<DomSetting>('trade-desk-dom', DEFAULT_DOM, isDomSetting);
  const [domRevealed, setDomRevealed] = useState(false);
  const toggleDom = () => {
    if (!dom.open) setDomRevealed(true);
    setDom((now) => ({ ...now, open: !now.open }));
  };
  const closeDom = () => setDom((now) => ({ ...now, open: false }));
  const instant = useInstantPlacement();
  const oneClickNow = useRef({ on: false, owner, symbol: market.symbol });
  oneClickNow.current = { on: instant.on, owner, symbol: market.symbol };
  const sendingAtOnceFor = useRef<string | null>(null);
  const [clicked, setClicked] = useState({ symbol: market.symbol, amount: '' });
  const clickAmount = clicked.symbol === market.symbol ? clicked.amount : '';
  const setClickAmount = (amount: string) => setClicked({ symbol: market.symbol, amount });
  const bestBid = best.data?.value.bid ?? null;
  const bestAsk = best.data?.value.ask ?? null;
  const shownStep = shownMarketAt(market, bestBid ?? bestAsk).tickSize;
  const shown = useMemo(() => ({ ...market, tickSize: shownStep }), [market, shownStep]);
  const flowMarket = useMemo(() => flowMarketOf(shown), [shown]);
  const hasBest = best.data !== null;
  const reference = useMemo(() => (hasBest ? { bestBid, bestAsk } : null), [hasBest, bestBid, bestAsk]);
  const worstOf = (side: VenueSide) => (cap?.known ? slippageLimit(side, best.data?.value ?? null, cap.value, market.tickSize) : null);
  const handles = { buy: buyHandle, sell: sellHandle };
  const ticketOn = (side: VenueSide, kind: VenueOrderType = activeType): TicketHandle | null => {
    flushSync(() => {
      setTicketNow({ side, type: kind, conditional: null });
      if (kind !== activeType) setTypeChosenOn(market.symbol);
    });
    return handles[side].current;
  };
  const pick = (side: VenueSide, kind: VenueOrderType, price: string, amount: string, atOnce: AtOnce | null = null): boolean => {
    if (!offeredTypes.includes(kind)) return false;
    if (atOnce && sendingAtOnceFor.current !== null && sendingAtOnceFor.current === owner) return false;
    const ticket = ticketOn(side, kind);
    const sending = ticket?.pick({
      type: kind,
      price: kind === 'limit' ? price : '',
      amount,
      worst: kind === 'market' ? worstOf(side) : null,
      atOnce,
    });
    if (sending) {
      sendingAtOnceFor.current = owner;
      void sending.finally(() => {
        if (sendingAtOnceFor.current === owner) sendingAtOnceFor.current = null;
      });
    }
    return ticket !== null;
  };
  const oneClick = (oldPrice: boolean): AtOnce | null =>
    instant.on
      ? {
          oldPrice,
          stillOn: () => {
            const now = oneClickNow.current;
            return now.on && now.owner === owner && now.symbol === market.symbol;
          },
        }
      : null;
  const bestIsOld = () => !answerIsYoungerThan(best.data, BEST_PRICE_HOLDS_MS);
  const fillTicket = (side: VenueSide, fill: TicketFill): boolean => {
    if (fill.price && fill.review !== false) return pick(side, 'limit', fill.price, fill.size);
    if (fill.price && !offeredTypes.includes('limit')) return false;
    const ticket = ticketOn(side, fill.price ? 'limit' : activeType);
    if (fill.price) ticket?.price(fill.price);
    if (fill.size.trim() !== '') ticket?.amount(fill.size);
    return ticket !== null;
  };
  const onLadderPick = (p: LadderPick) =>
    pick(p.side, 'limit', p.price, clickAmountOk(clickAmount, market.lotSize) ? clickAmount.trim() : '', oneClick(p.old !== false));
  const onChartTrade = (p: ChartPick) => pick(p.side, p.type, p.price, p.amount, oneClick(bestIsOld()));
  const onPickPrice = (at: string) => {
    if (!offeredTypes.includes('limit')) return;
    ticketOn(ticketSide, 'limit');
    buyHandle.current?.price(at);
    sellHandle.current?.price(at);
  };
  const chartPlaced = (intent: OrderIntent, answer: ActionResult) => {
    if ((answer.kind === 'outcome' || answer.kind === 'unknown') && answer.clientOrderId)
      placedKeys?.set(answer.clientOrderId, intent.clientOrderKey);
    account.reload();
  };
  const freeOf = (asset: string) =>
    owner && account.balances.data ? (account.balances.data.value.find((b) => b.asset === asset)?.free ?? '0') : null;
  const freeBase = freeOf(market.baseAsset);
  const closable = freeBase === null ? null : (flattenable(freeBase, market.lotSize) ?? '');
  const notOffered: RefusedChartType[] = OTHER_ORDER_TYPES.filter((x) => !market.orderTypes.includes(x)).map((x) => ({
    id: x,
    label: word(v, 'type', x),
    reason: `${word(v, 'type', x)}: ${v('Not offered')}`,
    code: 'trade.venue.not_offered',
  }));
  const f = flowCopy.useCopy().t;
  const placed = (intent: OrderIntent, answer: ActionResult, tag: string) => {
    if ((answer.kind === 'outcome' || answer.kind === 'unknown') && answer.clientOrderId) {
      placedKeys?.set(answer.clientOrderId, intent.clientOrderKey);
      if (tag) tags?.set(answer.clientOrderId, tag);
    }
    if (answer.kind === 'unknown' && answer.clientOrderId && pendingStore) {
      const signature = keptSignature(intent.clientOrderKey) ?? pendingStore.list().find((p) => p.key === intent.clientOrderKey)?.signature;
      pendingStore.add({ clientOrderId: answer.clientOrderId, key: intent.clientOrderKey, intent, ...(signature ? { signature } : {}) });
      setPending(pendingStore.list());
      setFound(null);
    } else {
      const answeredId = answer.kind === 'outcome' ? answer.clientOrderId : null;
      const wasPending = answeredId ? pendingStore?.list().find((p) => p.clientOrderId === answeredId) : undefined;
      if (answer.kind === 'outcome' && wasPending && pendingStore) {
        pendingStore.remove(wasPending.clientOrderId);
        setPending(pendingStore.list());
        setSettledKeys((now) => [...now, wasPending.key]);
        const status = answer.outcome.accepted ? answer.outcome.order?.status : undefined;
        if (status) setFound(t('Pending found', { id: wasPending.clientOrderId, status: word(v, 'status', status) }));
      }
      setLastResult(answer);
    }
    account.reload();
    if (answer.kind === 'outcome' && answer.outcome.accepted) {
      setTab('open');
      setTypeChosenOn(null);
    }
  };
  const onFound = (entry: PendingOrder, order: VenueOrder) => {
    pendingStore?.remove(entry.clientOrderId);
    setPending(pendingStore?.list() ?? []);
    setSettledKeys((now) => [...now, entry.key]);
    setFound(t('Pending found', { id: entry.clientOrderId, status: word(v, 'status', order.status) }));
    account.reload();
  };
  const sendAgain = async (entry: PendingOrder) =>
    placed(
      entry.intent,
      await resend(entry.intent, entry.signature ? { signature: entry.signature } : {}),
      tagOf(entry.clientOrderId) ?? '',
    );
  const route: DepositRoute | null = status.deposit ?? null;
  const spotMarkets = markets.filter((m) => m.kind === 'spot');
  const chartMarket =
    spotMarkets.length > 1 ? (
      <SelectField
        label={f('Chart market')}
        value={market.symbol}
        onChange={(symbol) => openDeskOn({ kind: 'spot', symbol }, 'spot')}
        options={spotMarkets.map((m) => m.symbol)}
      />
    ) : null;
  const domKey = (
    <Button size="sm" aria-pressed={dom.open} data-testid="dk-open-dom" onClick={toggleDom}>
      {dom.open ? f('Close DOM') : f('Open DOM')}
    </Button>
  );
  const chartTrade = (
    <ChartTrade
      market={flowMarket}
      reference={reference}
      amount={clickAmount}
      onAmount={setClickAmount}
      onTrade={onChartTrade}
      refused={notOffered}
    />
  );
  const chartOrders = (host: ChartOrderHost | null, on: VenueMarket) =>
    held ? null : (
      <VenueChartOrders
        key={on.symbol}
        host={host}
        market={on}
        venueName={status.venue.displayName}
        movesPostOnly={status.replacedOrdersPostOnly === true}
        owner={owner}
        openOrders={saidBy(account.openOrders).data?.value ?? null}
        run={run}
        resend={(intent) => resend(intent)}
        onPlaced={chartPlaced}
        onChanged={account.reload}
      />
    );
  const domPanel = dom.open ? (
    <VenueOrderFlow
      market={shown}
      openOrders={saidBy(account.openOrders).data?.value ?? null}
      zone={timeZone}
      setting={dom}
      onSetting={setDom}
      onPick={onLadderPick}
      onClose={closeDom}
      instant={instant.on}
      oneClick={
        <OneClickBar
          market={flowMarket}
          instant={instant}
          zone={timeZone}
          presets={quickSizes}
          clickAmount={clickAmount}
          onAmount={setClickAmount}
          free={owner ? closable : null}
          bestBid={bestBid}
          onCloseAll={(amount, price) => pick('sell', 'limit', price, amount, oneClick(bestIsOld()))}
        />
      }
      cancelOne={(order) => cancel(order)}
      onCancelled={account.reload}
      reveal={domRevealed}
    />
  ) : null;
  const maintenanceLine = venueMaintenanceLine(maintenance, t);
  const maintenanceNote =
    maintenance && maintenanceLine ? (
      <p className="lt-note" role="status" data-testid="dk-maintenance">
        {maintenanceLine}
        {maintenance.endsAt === null ? ` · ${t('End time not set')}` : ''}
      </p>
    ) : null;
  const ticket = (
    <SpotTicket
      desktop={desktop}
      market={market}
      status={status}
      owner={owner}
      state={{ ...ticketNow, type: activeType }}
      onState={(change) => {
        if (change.type) setTypeChosenOn(market.symbol);
        setTicketNow((now) => ({ ...now, ...change }));
      }}
      offered={offeredTypes}
      marketOff={marketDisabledReason}
      free={{ buy: freeOf(market.quoteAsset), sell: freeBase }}
      defaults={defaults}
      standing={standing}
      onTyped={keepTypeShown}
      worstOf={worstOf}
      handles={handles}
      maintenance={maintenanceNote}
      facts={{
        protectionBps: cap?.known ? cap.value : null,
        access,
        account,
        bid: bestBid,
        ask: bestAsk,
        capSet,
        run,
        onPlaced: placed,
        waiting: pending.length > 0,
        settledKeys,
        rates,
        oneClickOn: instant.on,
      }}
    />
  );
  const flattenTo = (amount: string, left: string) => ticketOn('sell', 'market')?.flatten(amount, worstOf('sell'), left);
  const balances = saidBy(account.balances);
  const accountFacts = {
    market,
    balances: balances.data,
    onDeposit: () => setDialog('deposit'),
    onWithdraw: () => setDialog('withdraw'),
    onFlatten: flattenTo,
    withdrawal: owner && withdrawalNonce ? <WithdrawalTracker owner={owner} nonce={withdrawalNonce} /> : null,
  };
  const balancesUnread = (
    <>
      <ReadProblem failure={account.balances.failure} venueName={status.venue.displayName} kept={balances.data !== null} />
      {balances.quiet ? <LastSaidLine of={balances.data} /> : null}
    </>
  );
  const subAccounts = owner ? (
    <SubAccountsPanel owner={owner} status={status} balances={account.balances.data} run={run} onMoved={account.reload} />
  ) : null;
  const accountPanel = desktop ? (
    <SpotAccount
      {...accountFacts}
      owner={owner}
      access={held}
      unread={balancesUnread}
      subAccounts={subAccounts}
      fees={<FeeCurrencyRow />}
    />
  ) : (
    <>
      <FeeCurrencyRow />
      {balancesUnread}
      <VenueAccountPanel status={status} {...accountFacts} />
      {subAccounts}
    </>
  );
  const pendingPart =
    owner && pending.length > 0 ? (
      <section className="lt-panel" data-testid="venue-pending" aria-label={t('Pending title')}>
        <h2 className="lt-panel-title">{t('Pending title')}</h2>
        {pending.map((entry) => (
          <PendingCheck key={entry.clientOrderId} owner={owner} entry={entry} onFound={onFound} onSendAgain={sendAgain} />
        ))}
        <p className="lt-note" role="status">
          {t('Pending wait')}
        </p>
      </section>
    ) : found ? (
      <p className="lt-note" role="status" data-testid="venue-pending-found">
        {found}
      </p>
    ) : null;
  const rules = <VenueMarketRules market={market} venueName={status.venue.displayName} />;
  const orderReads = { status, market, markets, owner, account, run, cancel: drop.cancel, finished, tagOf };
  const bottom = (
    <SpotTables
      orders={orderReads}
      onTrade={() => {
        flushSync(() => openTicket.current?.());
        ticketOn(ticketSide);
      }}
      tab={tab}
      setTab={setTab}
      lastResult={lastResult}
      editing={editing}
      setEditing={setEditing}
      selected={selected}
      setSelected={setSelected}
    />
  );
  const dialogs = (
    <>
      {drop.review}
      {dialog === 'deposit' && owner ? (
        <DepositDialog
          route={route}
          owner={owner}
          venueName={status.venue.displayName}
          onMoved={account.reload}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'withdraw' && owner ? (
        <WithdrawDialog
          owner={owner}
          status={status}
          onClose={() => setDialog(null)}
          onSigned={(nonce) => {
            setWithdrawalNonce(nonce);
            account.reload();
          }}
        />
      ) : null}
    </>
  );
  return (
    <SpotDeskFrame
      frame={frame}
      access={held}
      orders={orderReads}
      shown={shown}
      keys={{
        openTicket,
        side: ticketSide,
        on: ticketOn,
        offeredTypes,
        bestBid,
        bestAsk,
        worstOf,
        fill: fillTicket,
        size: (at) => handles[ticketSide].current?.sizeKey(at),
        focus: () => (ticketNow.conditional ? document.getElementById(CONDITIONAL_SIZE_ID)?.focus() : handles[ticketSide].current?.focus()),
      }}
      feeLine={feeLine}
      timeZone={timeZone}
      pending={pendingPart}
      account={accountPanel}
      chart={{
        tools: (
          <>
            {chartMarket}
            <WorkbenchLink symbol={market.symbol} />
            {domKey}
          </>
        ),
        below: (
          <div className="lt-stack">
            {chartTrade}
            {domPanel}
          </div>
        ),
        items: [
          { key: 'dom', label: dom.open ? f('Close DOM') : f('Open DOM'), onSelect: toggleDom, testId: 'dk-open-dom' },
          {
            key: 'full-chart',
            label: f('Full chart'),
            onSelect: () => navigate(chartsHref(market.symbol.replace('/', '-'))),
            testId: 'dk-open-workbench',
          },
        ],
        domOpen: dom.open,
        onPickPrice,
      }}
      stripTools={
        <>
          <WorkbenchLink symbol={market.symbol} />
          {domKey}
        </>
      }
      chartOrders={chartOrders}
      ticket={ticket}
      tables={bottom}
      rules={rules}
      dialogs={dialogs}
    />
  );
}

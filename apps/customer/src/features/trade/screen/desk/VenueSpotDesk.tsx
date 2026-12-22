import { ActionLimitWarning } from '../../account/AccountMode';
import { useMemo, useRef, useState } from 'react';
import './exchange-desk.css';
import './venue-widgets.css';
import { usePreferences } from '../../../../shared/preferences';
import { maintenanceOf } from '../../../../shared/market-maintenance';
import { useVenueBest } from '../../venue/live-reads';
import { draftId, keys, type OrderIntent, type VenueMarket, type VenueOrder, type VenueUp } from '../../venue-api';
import {
  ReadProblem,
  VenueHeader,
  heldKeys,
  heldTags,
  useOwner,
  useVenueAccount,
  useVenueActions,
  word,
  type ActionResult,
} from '../../venue/VenueKit';
import { SubAccountsPanel } from '../../venue/SubAccounts';
import { venueCopy } from '../../venue/venue-copy';
import { deskCopy } from './copy';
import { Button, DateInput } from '@intafaced/ui/lit';
import { DeskTemplate, SelectField, TabPanel, Tabs } from '@intafaced/ui/lit/templates';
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
import { VenueMarketPanel } from './VenueMarketData';
import { VenueChartOrders } from './VenueChartOrders';
import type { ChartOrderHost } from '../../../charts';
import { WorkbenchLink } from './ChartPanel';
import { NotOfferedTypes, TicketSideSwitch, VenueSelfTradeSelect, VenueTifSelect } from './VenueOrderOptions';
import { VenueConditionalOrders } from './VenueConditionalOrders';
import { VenueMarketRules } from './VenueMarketRules';
import { expiryIsFuture, expiryOf } from './tif';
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
import { useSpotDefaults } from './use-spot-defaults';
import { FeeCurrencyRow } from './VenueReviewRows';
import { DepositDialog, VenueAccountPanel, WithdrawalTracker, WithdrawDialog, flattenable } from './VenueAccountPanel';
import { VenueSideForm, type TicketHandle } from './VenueSideForm';
import { useTicketRates } from './use-ticket-rates';
import { VenueDeskTicker, venueMaintenanceLine } from './VenueDeskTicker';
import { PendingCheck } from './VenuePending';
import { finishedSpotOrders, useCancelledOrders, useFilledOrders } from './venue-order-reads';
import type { DeskFrame } from '../futures/VenueFuturesDesk';
import { SpotDeskFrame, SpotTables } from './VenueSpotParts';
import { navigate } from '../../../../app/location';

export function VenueSpotDesk({
  status,
  market,
  markets = [market],
  frame,
}: {
  status: VenueUp;
  market: VenueMarket;
  markets?: readonly VenueMarket[];
  frame?: DeskFrame;
}) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const d = deskCopy.useCopy().t;
  const owner = useOwner();
  const account = useVenueAccount(owner);
  const { run, resend, keptSignature } = useVenueActions(owner);
  const access = useTradeAccess();
  const [type, setType] = useState<VenueOrderType>('limit');
  const [ticketSide, setTicketSide] = useState<VenueSide>(() =>
    new URLSearchParams(location.search).get('side') === 'sell' ? 'sell' : 'buy',
  );
  const { tif, setTif, sizeUnit } = useSpotDefaults(market);
  const [expiry, setExpiry] = useState('');
  const expireAt = tif === 'GTD' && expiryIsFuture(expiry, Date.now()) ? expiryOf(expiry) : null;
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
  const flattenHandle = sellHandle;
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
  async function cancel(order: VenueOrder): Promise<CancelOutcome> {
    if (!order.venueClientOrderId) return 'refused';
    const key = placedKeys?.get(order.venueClientOrderId) ?? cancelledKeys.find((c) => c.clientOrderId === order.venueClientOrderId)?.key;
    if (!key) {
      if (!owner || (status.cancelsPerAction ?? 0) < 1) return 'refused';
      const id = order.venueClientOrderId;
      const batch = await run(
        { kind: 'cancel_orders', orders: [{ symbol: order.symbol, venueClientOrderId: id }] },
        { actionKey: keys.cancelBatch(owner, `one-${draftId()}`), removesStop: true },
      );
      setLastResult(batch);
      if (batch.kind === 'outcome' && batch.outcome.accepted) setCancelledElsewhere((now) => (now.includes(id) ? now : [...now, id]));
      account.reload();
      return cancelOutcome(batch);
    }
    const answer = await run({ kind: 'cancel_order', symbol: order.symbol, clientOrderKey: key });
    setLastResult(answer);
    if (answer.kind === 'outcome' && answer.outcome.accepted)
      setCancelledKeys((now) => (now.some((c) => c.key === key) ? now : [...now, { key, clientOrderId: order.venueClientOrderId! }]));
    account.reload();
    return cancelOutcome(answer);
  }
  const { timeZone, quickSizes } = usePreferences();
  const [dom, setDom] = useDeviceSetting<DomSetting>('trade-desk-dom', DEFAULT_DOM, isDomSetting);
  const [domRevealed, setDomRevealed] = useState(false);
  const toggleDom = () => {
    if (!dom.open) setDomRevealed(true);
    setDom((now) => ({ ...now, open: !now.open }));
  };
  const closeDom = () => setDom((now) => ({ ...now, open: false }));
  const instant = useInstantPlacement();
  const [clickAmount, setClickAmount] = useState('');
  const bestBid = best.data?.value.bid ?? null;
  const bestAsk = best.data?.value.ask ?? null;
  const shownStep = shownMarketAt(market, bestBid ?? bestAsk).tickSize;
  const shown = useMemo(() => ({ ...market, tickSize: shownStep }), [market, shownStep]);
  const flowMarket = useMemo(() => flowMarketOf(shown), [shown]);
  const hasBest = best.data !== null;
  const reference = useMemo(() => (hasBest ? { bestBid, bestAsk } : null), [hasBest, bestBid, bestAsk]);
  const pick = (side: VenueSide, kind: VenueOrderType, price: string, amount: string, instantOk = true) => {
    if (!offeredTypes.includes(kind)) return;
    setType(kind);
    setTicketSide(side);
    const worstNow = kind === 'market' && cap?.known ? slippageLimit(side, best.data?.value ?? null, cap.value, market.tickSize) : null;
    (side === 'buy' ? buyHandle : sellHandle).current?.pick({
      type: kind,
      price: kind === 'limit' ? price : '',
      amount,
      worst: worstNow,
      instant: instantOk && instant.on && kind === 'limit',
    });
  };
  const onLadderPick = (p: LadderPick) =>
    pick(p.side, 'limit', p.price, clickAmountOk(clickAmount, market.lotSize) ? clickAmount.trim() : '');
  const onChartTrade = (p: ChartPick) => pick(p.side, p.type, p.price, p.amount);
  const onPickPrice = (at: string) =>
    offeredTypes.includes('limit') && (setType('limit'), buyHandle.current?.price(at), sellHandle.current?.price(at));
  const chartPlaced = (intent: OrderIntent, answer: ActionResult) => {
    if ((answer.kind === 'outcome' || answer.kind === 'unknown') && answer.clientOrderId)
      placedKeys?.set(answer.clientOrderId, intent.clientOrderKey);
    account.reload();
  };
  const freeBase = account.balances.data?.value.find((b) => b.asset === market.baseAsset)?.free ?? null;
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
    if (answer.kind === 'outcome' && answer.outcome.accepted) setTab('open');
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
        onChange={(symbol) => navigate(`/trade/spot/${symbol}`)}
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
  const chartOrders = (host: ChartOrderHost | null) => (
    <VenueChartOrders
      host={host}
      market={market}
      venueName={status.venue.displayName}
      movesPostOnly={status.replacedOrdersPostOnly === true}
      owner={owner}
      openOrders={account.openOrders.data?.value ?? null}
      run={run}
      resend={(intent) => resend(intent)}
      onPlaced={chartPlaced}
      onChanged={account.reload}
    />
  );
  const domPanel = dom.open ? (
    <VenueOrderFlow
      market={shown}
      openOrders={account.openOrders.data?.value ?? null}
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
          onCloseAll={(amount, price) => pick('sell', 'limit', price, amount)}
        />
      }
      cancelOne={cancel}
      onCancelled={account.reload}
      reveal={domRevealed}
    />
  ) : null;
  const chartColumn = (
    <div data-testid="venue-centre" className="lt-stack">
      <VenueMarketPanel
        market={shown}
        onPickPrice={onPickPrice}
        venueName={status.venue.displayName}
        chartTools={
          <div className="lt-row lt-row-end">
            {chartMarket}
            <WorkbenchLink symbol={market.symbol} />
            {domKey}
          </div>
        }
        chartTrade={chartTrade}
        chartOrders={chartOrders}
      />
      {domPanel}
    </div>
  );
  const maintenanceLine = venueMaintenanceLine(maintenance, t);
  const ticket = (
    <div className="lt-stack">
      <div data-testid="dk-order" className="lt-panel">
        {maintenance && maintenanceLine ? (
          <p className="lt-note" role="status" data-testid="dk-maintenance">
            {maintenanceLine}
            {maintenance.endsAt === null ? ` · ${t('End time not set')}` : ''}
          </p>
        ) : null}
        <TicketSideSwitch side={ticketSide} onSide={setTicketSide} />
        <div className="lt-panel-head">
          <Tabs
            id="venue-type"
            label={t('Order type')}
            items={offeredTypes.map((x) => ({ value: x, label: x === 'limit' ? d('Limit') : d('Market') }))}
            value={activeType}
            onChange={(value) => setType(value as VenueOrderType)}
          />
          <NotOfferedTypes market={market} marketDisabledReason={marketDisabledReason} />
        </div>
        <div className="lt-row">
          {activeType === 'limit' ? <VenueTifSelect market={market} tif={tif} onTif={setTif} /> : null}
          {activeType === 'limit' && tif === 'GTD' ? (
            <label className="lt-field">
              <span>{t('Expires')}</span>
              <DateInput
                type="datetime-local"
                value={expiry}
                onChange={(event) => setExpiry(event.target.value)}
                aria-label={t('Expires')}
                aria-invalid={expiry !== '' && expireAt === null}
              />
              {expiry !== '' && expireAt === null ? (
                <span className="lt-note lt-note-bad" role="note">
                  {t('Expiry past')}
                </span>
              ) : null}
            </label>
          ) : null}
          <VenueSelfTradeSelect market={market} />
        </div>
        <TabPanel id="venue-type" value={activeType} current={activeType}>
          <div className="lt-stack">
            {(['buy', 'sell'] as const).map((side) => (
              <VenueSideForm
                key={`${side}:${owner ?? ''}`}
                hidden={side !== ticketSide}
                side={side}
                type={activeType}
                tif={activeType === 'limit' ? tif : 'GTC'}
                expireAt={expireAt}
                protectionBps={cap?.known ? cap.value : null}
                market={market}
                status={status}
                owner={owner}
                access={access}
                account={account}
                worst={
                  activeType === 'market' && cap?.known ? slippageLimit(side, best.data?.value ?? null, cap.value, market.tickSize) : null
                }
                bid={bestBid}
                ask={bestAsk}
                sizeUnit={sizeUnit}
                capSet={capSet}
                run={run}
                onPlaced={placed}
                waiting={pending.length > 0}
                settledKeys={settledKeys}
                handle={side === 'sell' ? sellHandle : buyHandle}
                rates={rates}
              />
            ))}
          </div>
        </TabPanel>
      </div>
      <VenueConditionalOrders market={market} owner={owner} venueName={status.venue.displayName} />
    </div>
  );
  const accountPanel = (
    <>
      <FeeCurrencyRow />
      <ReadProblem failure={account.balances.failure} venueName={status.venue.displayName} />
      <VenueAccountPanel
        status={status}
        market={market}
        balances={account.balances.data}
        onDeposit={() => setDialog('deposit')}
        onWithdraw={() => setDialog('withdraw')}
        onFlatten={(amount, left) => {
          setType('market');
          setTicketSide('sell');
          flattenHandle.current?.flatten(
            amount,
            cap?.known ? slippageLimit('sell', best.data?.value ?? null, cap.value, market.tickSize) : null,
            left,
          );
        }}
        withdrawal={owner && withdrawalNonce ? <WithdrawalTracker owner={owner} nonce={withdrawalNonce} /> : null}
      />
      {owner && <SubAccountsPanel owner={owner} status={status} balances={account.balances.data} run={run} onMoved={account.reload} />}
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
  const accountSide = (
    <div className="lt-stack" data-testid="venue-side">
      {accountPanel}
      {pendingPart}
      {rules}
    </div>
  );
  const orderReads = { status, market, markets, owner, account, run, cancel, finished, tagOf };
  const bottom = (
    <SpotTables
      orders={orderReads}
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
  if (frame)
    return (
      <SpotDeskFrame
        frame={frame}
        orders={orderReads}
        keys={{
          openTicket,
          side: ticketSide,
          setSide: setTicketSide,
          setType,
          offeredTypes,
          bestBid,
          bestAsk,
          worstOf: (side) => (cap?.known ? slippageLimit(side, best.data?.value ?? null, cap.value, market.tickSize) : null),
          handles: { buy: buyHandle, sell: sellHandle },
          fill: (side, fill) =>
            fill.price
              ? pick(side, 'limit', fill.price, fill.size, false)
              : (side === 'buy' ? buyHandle : sellHandle).current?.amount(fill.size),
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
          onPickPrice,
        }}
        chartOrders={chartOrders}
        ticket={ticket}
        tables={bottom}
        rules={rules}
        dialogs={dialogs}
      />
    );
  return (
    <div className="xd" data-testid="if-desk" data-market={market.symbol} data-venue="on">
      <DeskTemplate
        title={d('Spot desk')}
        mode="pro"
        state={{ kind: 'ready' }}
        instrument={
          <>
            <VenueHeader status={status} title={t('Spot on venue', { symbol: market.symbol })} feeLine={feeLine} />
            <VenueDeskTicker market={market} timeZone={timeZone} />
            <ActionLimitWarning venueName={status.venue.displayName} />
          </>
        }
        chart={chartColumn}
        ticket={ticket}
        orders={
          <div className="xd-under">
            {bottom}
            {accountSide}
          </div>
        }
      />
      {dialogs}
    </div>
  );
}

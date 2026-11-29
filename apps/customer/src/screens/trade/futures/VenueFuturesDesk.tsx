import { ActionLimitWarning } from '../../../features/trade';
import { useCallback, useMemo, useRef, useState } from 'react';
import { DeskTemplate } from '@intafaced/ui/lit/templates';
import { VenueMarketPanel } from '../desk/VenueMarketData';
import '../desk/exchange-desk.css';
import { Button } from '@intafaced/ui/lit';
import { displayAmount, parseAmount } from '../../../shared/money';
import type { VenueMode } from '../../../features/trade/use-venue-mode';
import { usePolled } from '../../../features/protocol/wallet/use-polled';
import {
  canonicalDecimal,
  draftId,
  keys,
  leverageBpsOf,
  leverageTimes,
  type MaybeKnown,
  type VenueGatedContract,
  type VenueMarginMode,
  type VenueMarket,
  type VenuePosition,
  type VenueSession,
  type VenueMarketEvent,
  type VenueUp,
} from '../../../features/trade/venue-api';
import {
  AsOfLine,
  BalancesPanel,
  Known,
  OutcomeLine,
  ReadProblem,
  TestMark,
  VENUE_POLL_MS,
  VenueFrame,
  VenueHeader,
  WalletBar,
  heldKeys,
  DeskSigningContext,
  keepsDraft,
  useAsOfText,
  useOwner,
  useVenueAccount,
  useVenueActions,
  useVenueApi,
  word,
  type ActionResult,
  type RunAction,
} from '../../../features/trade/venue/VenueKit';
import { VenueSessionPanel, useDeskSession } from '../../../features/trade/venue/VenueSession';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { venueSelfTrade } from '../desk/venue-desk';
import { useApi } from '../../../features/session';
import { readRateCosts } from '../../../features/developers';
import { useResource } from '../../../shared/resource';
import { VenueRoutes } from './VenueRoutes';
import { FlattenHold } from './VenueFlatten';
import { VenueCollateral, VenueTiers } from './VenueRisk';
import { RiskStrip } from './RiskStrip';
import { ExitLines } from './ExitLines';
import { feeBasis, netAt } from './exit-figures';
import { useBreakeven } from './use-breakeven';
import { positionLines, type PositionLine } from './risk-strip';
import type { ChartOrderLine } from '../chart/PriceChart';
import { TicketPreview } from './TicketPreview';
import { VenueAccount as VenueAccountPanel } from './VenueAccount';
import { intervalText } from './venue-funding-logic';
import { Ticket, percentOf } from './VenueTicket';
import { Blotter, closeWorstPrice } from './VenueBlotter';
import { localeTime } from '@intafaced/i18n/display';

export { percentOf, totalToCommit } from './VenueTicket';
export { closeMarketPrice, closeWorstPrice } from './VenueBlotter';

const MODES: readonly VenueMarginMode[] = ['isolated', 'cross'];

/** The futures desk in venue mode: every perpetual the venue lists, on the customer's own venue account. */
export function VenueFuturesDesk({ mode, symbol }: { mode: Extract<VenueMode, { mode: 'on' }>; symbol: string | null }) {
  return (
    <VenueFrame mode={mode}>
      <Desk status={mode.status} requested={symbol} />
    </VenueFrame>
  );
}

function Desk({ status, requested }: { status: Extract<VenueMode, { mode: 'on' }>['status']; requested: string | null }) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const markets = usePolled((signal) => venue.markets(signal), 'venue-markets', 5_000);
  if (!status.available) {
    return (
      <div data-testid="if-futures" className="lt-stack" data-venue="on">
        <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-down">
          {v('Venue unavailable', { detail: status.refusal.detail })}
        </p>
      </div>
    );
  }
  const perps = (markets.data?.value ?? []).filter((m) => m.kind === 'perpetual');
  const down = markets.failure?.code === 'trade.venue.venue_down';
  const head = (
    <>
      <VenueHeader status={status} title={t('Futures on venue')} />
      <ActionLimitWarning venueName={status.venue.displayName} />
      {down || markets.failure ? <ReadProblem failure={markets.failure} venueName={status.venue.displayName} /> : null}
    </>
  );
  if (markets.data && perps.length > 0)
    return (
      <div data-testid="if-futures" className="xd" data-venue="on">
        <Contracts status={status} perps={perps} requested={requested} head={head} />
      </div>
    );
  return (
    <div data-testid="if-futures" className="lt-stack" data-venue="on">
      {head}
      {/* The contracts band: its titles and lists keep the desk's inner margin. */}
      <div className="lt-stack">
        {markets.data && perps.length === 0 ? (
          <section className="lt-panel" aria-label={t('Contracts')} data-testid="venue-contracts">
            <h2 className="lt-panel-title">{t('Contracts')}</h2>
            <div data-testid="venue-no-contract">
              <p>{t('No contract')}</p>
              <p className="lt-quiet">{t('No contract reason', { venue: status.venue.displayName })}</p>
            </div>
          </section>
        ) : null}
        <GatedList status={status} />
      </div>
    </div>
  );
}

/**
 * J-derivatives-01 #2: every contract marked open or blocked for this account, with each reason as svc-trade's gated list
 * names it (the region and level gate, our builder fee, our listing, the venue's own state). It reads on its own, so a
 * person the region or level gate blocks still sees why. Drawn as one compact strip so the order ticket stays above the fold.
 */
function GatedList({ status }: { status: VenueUp }) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const asOfText = useAsOfText();
  const gated = usePolled((signal) => venue.gatedList(signal), 'venue-gated-list', 5_000);
  const rows: VenueGatedContract[] = gated.data?.value ?? [];
  return (
    <section className="lt-panel" aria-label={t('Gated list')} data-testid="venue-gated-list">
      <div className="lt-row lt-row-between">
        <h2 className="lt-panel-title">
          {t('Gated list')} <TestMark test={status.test} />
        </h2>
        {gated.data ? (
          <p className="lt-quiet" data-testid="venue-gated-as-of">
            {asOfText(gated.data.asOf)}
          </p>
        ) : null}
      </div>
      <ReadProblem failure={gated.failure} venueName={status.venue.displayName} />
      <ul className="lt-toolbar">
        {rows.map((c) => (
          <li key={c.symbol} data-testid="venue-gate" data-symbol={c.symbol} data-open={c.open ? 'true' : 'false'}>
            <strong>{c.symbol}</strong> <span data-testid="venue-gate-state">{c.open ? t('Gated open') : t('Gated blocked')}</span>
            {c.blockers.length > 0 ? (
              <ul className="lt-stack-tight">
                {c.blockers.map((b) => (
                  <li key={b.code} data-code={b.code}>
                    {b.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The perps desk (desk A, the owner's pick): the contract and its figures across the
 * top, the venue's chart beside its book and tape, the ticket down the right in its own scroll, the positions and orders
 * under the chart. A venue that is down is named above; its controls still answer, each with the venue's typed refusal
 * and nothing sent.
 */
function Contracts({
  status,
  perps,
  requested,
  head,
}: {
  status: VenueUp;
  perps: VenueMarket[];
  requested: string | null;
  head: React.ReactNode;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const [chosen, setChosen] = useState<string>(perps.find((m) => m.symbol === requested)?.symbol ?? perps[0]!.symbol);
  const market = perps.find((m) => m.symbol === chosen) ?? perps[0]!;
  const owner = useOwner();
  const account = useVenueAccount(owner, { positions: true });
  // A venue whose orders a trading session's key signs (status `tradesSignedBy`): the desk signs with this tab's live key.
  const session = useDeskSession(owner, status);
  const { run, resend } = useVenueActions(owner, session.signing);
  // A venue a session key signs, with no live session in this tab: nothing can be sent until one starts.
  const needsSession = session.on && session.signing.live === null;
  const flattenKeys = useMemo(() => (owner ? heldKeys(owner) : null), [owner]);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const ticketRef = useRef<HTMLDivElement | null>(null);
  // A phone's Long and Short bar only brings the ticket into view: while any of the ticket is on screen it is not drawn,
  // so it never covers the ticket's own controls.
  const [ticketShown, setTicketShown] = useState(false);
  const watchTicket = useCallback((el: HTMLDivElement | null) => {
    ticketRef.current = el;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver((entries) => setTicketShown(entries.some((e) => e.isIntersecting)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // J-derivatives-32: every stop and target in dollars after the venue's fee and ours, from the venue's own figures.
  const positionsNow = account.positions.data?.value ?? [];
  const ordersNow = account.openOrders.data?.value ?? [];
  const fillsNow = account.fills.data?.value ?? [];
  const basisOf = (p: VenuePosition) =>
    feeBasis(
      p,
      fillsNow,
      perps.find((m) => m.symbol === p.symbol),
      status,
    );
  const netFor = (p: VenuePosition, price: string) => netAt(p, price, basisOf(p));
  const breakeven = useBreakeven(owner ?? '', account.reload);
  const held = positionsNow.find((p) => p.symbol === market.symbol && parseAmount(p.size) > 0n) ?? null;
  // A phone: the ticket is far below the chart, so Long and Short wait at the bottom and bring it into view.
  const toTicket = (s: 'buy' | 'sell') => {
    setSide(s);
    ticketRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  return (
    <DeskSigningContext.Provider value={session.signing}>
      <DeskTemplate
        title={t('Futures on venue')}
        mode="pro"
        state={{ kind: 'ready' }}
        instrument={
          <div className="lt-stack-tight">
            {head}
            <div className="xd-top">
              <ul className="xd-contracts" aria-label={t('Contracts')} data-testid="venue-contract-list">
                {perps.map((m) => (
                  <li key={m.symbol}>
                    <Button
                      tone="secondary"
                      aria-pressed={m.symbol === market.symbol}
                      aria-label={t('Contract on venue', { symbol: m.symbol, venue: status.venue.displayName })}
                      onClick={() => setChosen(m.symbol)}
                    >
                      <span className="xd-tile-symbol">{m.symbol}</span>
                      <span className="lt-num xd-tile-price">{m.mark.known ? displayAmount(m.mark.value) : '—'}</span>
                    </Button>
                  </li>
                ))}
                {/* One TEST mark for the whole list, not one per contract. */}
                <li>
                  <TestMark test={status.test} />
                </li>
              </ul>
              <div className="xd-risk-row">
                <RiskStrip positions={positionsNow} orders={ordersNow} quote={market.quoteAsset} netAt={netFor} />
                {breakeven.note ? (
                  <p
                    className={breakeven.note.tone === 'good' ? 'lt-note lt-note-good' : 'lt-note lt-note-bad'}
                    role="status"
                    data-testid="breakeven-note"
                    data-tone={breakeven.note.tone}
                    data-code={breakeven.note.code ?? undefined}
                  >
                    {breakeven.note.text}
                  </p>
                ) : null}
                {owner ? (
                  <FlattenHold
                    positions={account.positions.data?.value ?? []}
                    orders={account.openOrders.data?.value ?? []}
                    markets={perps}
                    owner={owner}
                    run={run}
                    closeSlippageBps={status.closeSlippageBps ?? null}
                    closeWorst={closeWorstPrice}
                    cancelsPerAction={status.cancelsPerAction ?? null}
                    heldKey={(id) => flattenKeys?.get(id)}
                    venueName={status.venue.displayName}
                    onSettled={account.reload}
                  />
                ) : null}
              </div>
            </div>
          </div>
        }
        chart={
          <VenueMarketPanel
            key={`m:${market.symbol}`}
            market={market}
            test={status.test}
            venueName={status.venue.displayName}
            collapsibleBookTape
            chartOrders={
              owner
                ? (host) => (
                    <ExitLines
                      host={host}
                      market={market}
                      owner={owner}
                      position={held}
                      openOrders={ordersNow}
                      basis={held ? basisOf(held) : null}
                      movesInPlace={status.movesTriggersInPlace === true}
                      breakeven={(symbol) => void breakeven.run(symbol)}
                      breakevenBusy={breakeven.busy}
                      onChanged={account.reload}
                    />
                  )
                : undefined
            }
            chartLines={positionLines(
              account.positions.data?.value.find((p) => p.symbol === market.symbol),
              account.openOrders.data?.value ?? [],
            )
              // With a wallet, the stop and target are the draggable lines the venue holds (ExitLines), drawn once.
              .filter((line) => !owner || (line.kind !== 'stop' && line.kind !== 'target'))
              .map((line) =>
                chartLineOf(
                  line,
                  t,
                  account.positions.data?.value.find((p) => p.symbol === market.symbol),
                ),
              )}
          />
        }
        ticket={
          <div className="lt-stack" ref={watchTicket}>
            {/* No wallet yet: the order form with its one step, connecting it; then the wallet. Connected: the ticket
                comes first, the wallet under it; with no live trading session on a venue a session signs, starting one
                comes first and the ticket waits for it. */}
            {owner ? null : <TicketPreview status={status} market={market} side={side} setSide={setSide} />}
            {owner ? null : <WalletBar />}
            {owner && needsSession ? <VenueSessionPanel session={session} owner={owner} status={status} /> : null}
            {owner ? (
              <Ticket
                key={`t:${market.symbol}`}
                status={status}
                market={market}
                owner={owner}
                account={account}
                run={run}
                resend={resend}
                side={side}
                setSide={setSide}
                disabled={needsSession}
              />
            ) : null}
            {owner ? <WalletBar /> : null}
            {owner && !needsSession ? <VenueSessionPanel session={session} owner={owner} status={status} /> : null}
            {owner && market.marginAccount?.known ? (
              <MarketMarginStep key={`mm:${market.symbol}`} market={market} owner={owner} run={run} test={status.test} />
            ) : null}
            {owner ? <MarginStep key={market.symbol} market={market} owner={owner} run={run} test={status.test} disabled={false} /> : null}
            <ReadProblem failure={account.balances.failure} venueName={status.venue.displayName} />
            {owner ? <BalancesPanel balances={account.balances.data} test={status.test} /> : null}
            {owner ? (
              <VenueCollateral market={market} venueName={status.venue.displayName} balances={account.balances.data} test={status.test} />
            ) : null}
          </div>
        }
        orders={
          <div className="xd-under">
            <div className="lt-stack">
              {owner ? (
                <Blotter
                  status={status}
                  market={market}
                  owner={owner}
                  account={account}
                  run={run}
                  onBreakeven={(symbol) => void breakeven.run(symbol)}
                  breakevenBusy={breakeven.busy}
                />
              ) : null}
              {owner && status.routes ? <PrimaryLeverageRoutes symbol={market.symbol} owner={owner} side={side} run={run} /> : null}
              {owner ? <VenueAccountPanel status={status} owner={owner} /> : null}
            </div>
            <div className="lt-stack">
              {/* The contract's fixed specs sit under the positions: the top of the desk is for prices and risk. */}
              <ContractStrip market={market} test={status.test} />
              <GatedList status={status} />
              <MarketRules market={market} venueName={status.venue.displayName} test={status.test} />
              <VenueTiers market={market} venueName={status.venue.displayName} test={status.test} />
            </div>
          </div>
        }
      />
      {/* Sticky over the page's foot: marked as covering the bottom, so a control scrolled or focused into view clears it. */}
      {ticketShown ? null : (
        <div className="xd-phone-bar" role="group" aria-label={t('Ticket')} data-testid="venue-phone-bar" data-obscures="bottom">
          <Button tone="up" onClick={() => toTicket('buy')}>
            {t('Long')}
          </Button>
          <Button tone="down" onClick={() => toTicket('sell')}>
            {t('Short')}
          </Button>
        </div>
      )}
    </DeskSigningContext.Provider>
  );
}

/** The venues strip, with the leverage the person set on the primary venue for "set here" on the others (J-derivatives-28). */
function PrimaryLeverageRoutes({ symbol, owner, side, run }: { symbol: string; owner: string; side: 'buy' | 'sell'; run: RunAction }) {
  const venue = useVenueApi();
  const lev = usePolled((signal) => venue.leverage(owner, symbol, signal), `lev:${owner}:${symbol}`, VENUE_POLL_MS);
  return <VenueRoutes symbol={symbol} owner={owner} side={side} run={run} leverage={lev.data?.value ?? null} />;
}

function ContractStrip({ market, test }: { market: VenueMarket; test: boolean }) {
  const { t } = futuresVenueCopy.useCopy();
  const funding = market.funding.known ? market.funding.value : null;
  return (
    <section className="lt-panel" aria-label={t('Contract strip')} data-testid="venue-contract-strip">
      <h2 className="lt-panel-title">
        {market.symbol} <TestMark test={test} />
      </h2>
      <dl className="lt-kv">
        <div>
          <dt>{t('Family')}</dt>
          <dd data-testid="venue-family">{t('family_perpetual')}</dd>
        </div>
        <div>
          <dt>{t('Settle asset')}</dt>
          <dd data-testid="venue-settle-asset">{market.quoteAsset}</dd>
        </div>
        <div>
          <dt>{t('Contract size')}</dt>
          <dd className="lt-num" data-testid="venue-contract-size">
            {market.contractSize.known
              ? t('Contract size value', { size: market.contractSize.value, base: market.baseAsset })
              : t('Not published')}
          </dd>
        </div>
        <div>
          <dt>{t('Lot size')}</dt>
          <dd className="lt-num">{t('Lot size value', { lot: market.lotSize, base: market.baseAsset })}</dd>
        </div>
        <div>
          <dt>{t('Tick size')}</dt>
          <dd className="lt-num">{market.tickSize}</dd>
        </div>
        <div>
          <dt>{t('Max leverage')}</dt>
          <dd className="lt-num" data-testid="venue-max-leverage">
            {market.maxLeverageBps === null ? <Known value={{ known: false }} /> : `${leverageTimes(market.maxLeverageBps)}x`}
          </dd>
        </div>
        <div>
          <dt>{t('Mark price')}</dt>
          <dd className="lt-num" data-testid="venue-mark" data-value={market.mark.known ? market.mark.value : undefined}>
            {market.mark.known ? displayAmount(market.mark.value) : t('Not published')}
          </dd>
        </div>
        <div>
          <dt>{t('Funding')}</dt>
          <dd data-testid="venue-funding" data-rate={funding?.rate}>
            {funding ? (
              <>
                <span className="lt-num" data-testid="venue-funding-rate">
                  {t('Funding rate value', { percent: percentOf(funding.rate), every: intervalText(funding.intervalSeconds) })}
                </span>{' '}
                {t('Funding next')}{' '}
                <time dateTime={funding.nextFundingAt} data-testid="venue-funding-next">
                  {localeTime(new Date(funding.nextFundingAt), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
                </time>
              </>
            ) : (
              t('Not published')
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

/**
 * The order rate that applies on a venue market (J-derivatives-04 #7). The venue publishes none to this desk, so the
 * limit in force is the INTAFACED edge's own per-address limit, read from the edge as it enforces it, and the row says
 * so; an edge with its limiter off says that no limit of ours applies. Never "unlimited", never a typed figure.
 */
function OrderRate() {
  const { t } = futuresVenueCopy.useCopy();
  const api = useApi();
  const read = useResource((signal) => readRateCosts(api, signal), 'edge-rate-costs').resource;
  if (read.status === 'loading')
    return (
      <dd data-testid="venue-order-rate" data-state="loading">
        {t('rate_loading')}
      </dd>
    );
  const limit = read.status === 'ready' ? read.data.edgeLimit : undefined;
  if (limit === undefined)
    return (
      <dd data-testid="venue-order-rate" data-state="unknown">
        {t('rate_edge_unknown')}
      </dd>
    );
  if (limit === null)
    return (
      <dd data-testid="venue-order-rate" data-state="edge-off">
        {t('rate_edge_off')}
      </dd>
    );
  const window =
    limit.windowMs % 1000 === 0 ? t('window_seconds', { n: String(limit.windowMs / 1000) }) : t('window_ms', { n: String(limit.windowMs) });
  return (
    <dd data-testid="venue-order-rate" data-state="edge" data-max={limit.max} data-window-ms={limit.windowMs}>
      {t('rate_edge', { max: String(limit.max), window })}
    </dd>
  );
}

/**
 * The market's own published rules, read from the venue (J-derivatives-21 #1, #4): who lists it, the oracle and mark
 * rules it is priced by, its trading hours, and its price feed's state with the venue's rule while it is stale. Each is
 * the venue's text as published, or "not published by this venue"; nothing here is ours, and nothing claims a
 * protection the venue does not give.
 */
function MarketRules({ market, venueName, test }: { market: VenueMarket; venueName: string; test: boolean }) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const text = (value: MaybeKnown<string>) => (value.known ? value.value : t('Not published'));
  const feed = market.feed.known ? market.feed.value : null;
  const selfTrade = venueSelfTrade(market);
  return (
    <section className="lt-panel" aria-label={t('Market rules', { symbol: market.symbol })} data-testid="venue-market-rules">
      <h2 className="lt-panel-title">
        {t('Market rules', { symbol: market.symbol })} <TestMark test={test} />
      </h2>
      {feed?.state === 'stale' ? (
        <p role="status" data-testid="venue-feed-stale">
          {t('Feed stale notice', {
            venue: venueName,
            symbol: market.symbol,
            rule: feed.staleRule.known ? feed.staleRule.value : t('Not published'),
          })}
        </p>
      ) : null}
      <dl className="lt-kv">
        <div>
          <dt>{t('Listed by')}</dt>
          <dd data-testid="venue-listing" data-listing={market.listedBy.known ? market.listedBy.value.kind : 'unknown'}>
            {market.listedBy.known ? t(`listing_${market.listedBy.value.kind}`, { name: market.listedBy.value.name }) : t('Not published')}
          </dd>
        </div>
        <div>
          <dt>{t('Oracle rule')}</dt>
          <dd data-testid="venue-oracle-rule">{text(market.oracleRule)}</dd>
        </div>
        <div>
          <dt>{t('Mark rule')}</dt>
          <dd data-testid="venue-mark-rule">{text(market.markRule)}</dd>
        </div>
        <div>
          <dt>{t('Trading hours')}</dt>
          <dd data-testid="venue-trading-hours">{text(market.tradingHours)}</dd>
        </div>
        <div>
          <dt>{t('Price feed')}</dt>
          <dd data-testid="venue-feed-state" data-state={feed?.state ?? 'unknown'}>
            {feed ? (
              <>
                {t(feed.state === 'stale' ? 'feed_stale' : 'feed_live')}{' '}
                <time dateTime={feed.lastOracleUpdateAt} data-testid="venue-feed-updated">
                  {feed.lastOracleUpdateAt}
                </time>
              </>
            ) : (
              t('Not published')
            )}
          </dd>
        </div>
        <div>
          <dt>{t('Stale rule')}</dt>
          <dd data-testid="venue-stale-rule">{feed ? text(feed.staleRule) : t('Not published')}</dd>
        </div>
        <div>
          <dt>{t('Self trade rule')}</dt>
          <dd data-testid="venue-self-trade-rule" data-mode={selfTrade ?? 'unknown'}>
            {selfTrade ? word(v, 'stp', selfTrade) : t('Not published')}
          </dd>
        </div>
        <div>
          <dt>{t('Order rate')}</dt>
          <OrderRate />
        </div>
        {market.openInterest?.known ? (
          <>
            <div>
              <dt>{t('Open interest')}</dt>
              <dd className="lt-num" data-testid="venue-open-interest">
                {t('Open interest value', { size: market.openInterest.value.size, base: market.baseAsset })}
              </dd>
            </div>
            <div>
              <dt>{t('Open interest cap')}</dt>
              <dd className="lt-num" data-testid="venue-open-interest-cap">
                {market.openInterest.value.capSize === null
                  ? t('Open interest no cap')
                  : market.listedBy.known && market.listedBy.value.kind === 'venue'
                    ? t('Open interest venue cap value', { cap: market.openInterest.value.capSize, base: market.baseAsset })
                    : t('Open interest cap value', { cap: market.openInterest.value.capSize, base: market.baseAsset })}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      {market.session.known ? <SessionRules session={market.session.value} symbol={market.symbol} venueName={venueName} /> : null}
      {market.lastEvent?.known ? <MarketEvent event={market.lastEvent.value} symbol={market.symbol} venueName={venueName} /> : null}
    </section>
  );
}

/**
 * The latest deployer's halt or split the venue reports on the market (J-derivatives-27 #9 #10): when, the price it
 * settled every position at, that it cancelled every order, and whether and when it reopened. The venue's report; the
 * app adds no protection of its own.
 */
function MarketEvent({ event, symbol, venueName }: { event: VenueMarketEvent; symbol: string; venueName: string }) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <div
      role="status"
      data-testid="venue-market-event"
      data-kind={event.kind}
      data-at={event.eventAt}
      data-price={event.settlementPrice}
      data-reopened={event.reopenedAt ?? ''}
    >
      {event.kind === 'deployer_halt' ? (
        <>
          <p data-testid="venue-market-event-words">
            {t('event_deployer_halt', { venue: venueName, symbol, at: event.eventAt, price: event.settlementPrice })}
          </p>
          <p data-testid="venue-market-event-state">
            {event.reopenedAt === null
              ? t('event_halt_open', { symbol })
              : t('event_halt_reopened', { symbol, reopened: event.reopenedAt })}
          </p>
        </>
      ) : (
        <p data-testid="venue-market-event-words">
          {t('event_split', {
            venue: venueName,
            symbol,
            ratio: event.splitRatio ?? '',
            at: event.eventAt,
            price: event.settlementPrice,
            reopened: event.reopenedAt ?? '',
          })}
        </p>
      )}
    </div>
  );
}

/**
 * A stock perpetual's home market, read from the venue (J-derivatives-27 #4): whether it is open now, and the venue's own
 * off-hours mode, band, leverage, reopen time and refusal rule, each in its words or "not published by this venue".
 */
function SessionRules({ session, symbol, venueName }: { session: VenueSession; symbol: string; venueName: string }) {
  const { t } = futuresVenueCopy.useCopy();
  const text = (value: MaybeKnown<string>) => (value.known ? value.value : t('Not published'));
  const closed = session.state === 'off_hours';
  return (
    <div data-testid="venue-session" data-state={session.state}>
      {closed ? (
        <p role="status" data-testid="venue-off-hours">
          {t('Off-hours notice', { venue: venueName, home: session.homeMarket, symbol, rule: text(session.offHoursRule) })}
        </p>
      ) : null}
      <dl className="lt-kv">
        <div>
          <dt>{t('Home market')}</dt>
          <dd data-testid="venue-home-market">{t(closed ? 'session_off_hours' : 'session_open', { home: session.homeMarket })}</dd>
        </div>
        <div>
          <dt>{t('Off-hours mode')}</dt>
          <dd data-testid="venue-off-hours-mode">{text(session.offHoursMode)}</dd>
        </div>
        <div>
          <dt>{t('Off-hours band')}</dt>
          <dd data-testid="venue-off-hours-band">{text(session.offHoursBand)}</dd>
        </div>
        <div>
          <dt>{t('Off-hours leverage')}</dt>
          <dd className="lt-num" data-testid="venue-off-hours-leverage">
            {session.offHoursMaxLeverageBps === null
              ? t('Not published')
              : t('Off-hours leverage times', { times: String(leverageTimes(session.offHoursMaxLeverageBps)) })}
          </dd>
        </div>
        <div>
          <dt>{t('Reopens')}</dt>
          <dd data-testid="venue-reopens">
            {!closed ? (
              t('Reopens while open')
            ) : session.reopensAt === null ? (
              t('Not published')
            ) : (
              <time dateTime={session.reopensAt}>{session.reopensAt}</time>
            )}
          </dd>
        </div>
        <div>
          <dt>{t('Off-hours rule')}</dt>
          <dd data-testid="venue-off-hours-rule">{text(session.offHoursRule)}</dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * The margin account a market's deployer keeps for it, apart from the main account (J-derivatives-27 #7): its name,
 * collateral asset and margin mode as the deployer set them, the person's balance in it as the venue reports it, and a
 * move in or out that the person's own wallet signs on the main account. Nothing moves without that signature.
 */
function MarketMarginStep({ market, owner, run, test }: { market: VenueMarket; owner: string; run: RunAction; test: boolean }) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const read = usePolled((signal) => venue.marketMargin(owner, market.symbol, signal), `mm:${owner}:${market.symbol}`, VENUE_POLL_MS);
  const rule = market.marginAccount?.known ? market.marginAccount.value : null;
  const [amount, setAmount] = useState('');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const draft = useRef(draftId());
  if (!rule) return null;

  async function move(direction: 'into_market' | 'out_of_market') {
    setProblem(null);
    let value: string;
    try {
      value = canonicalDecimal(amount);
      if (parseAmount(value) <= 0n) throw new Error('not above zero');
    } catch {
      return setProblem(t('Market margin amount invalid'));
    }
    const answer = await run({
      kind: 'market_margin_transfer',
      symbol: market.symbol,
      direction,
      asset: rule!.collateralAsset,
      amount: value,
      moveKey: keys.marketMargin(owner, market.symbol, direction, draft.current),
    });
    setResult(answer);
    if (!keepsDraft(answer)) draft.current = draftId();
    read.reload();
  }

  const held = read.data?.value ?? null;
  return (
    <section className="lt-panel" aria-label={t('Market margin')} data-testid="venue-market-margin">
      <h2 className="lt-panel-title">
        {t('Market margin')} <TestMark test={test} />
      </h2>
      <p data-testid="venue-market-margin-note">{t('Market margin note', { name: rule.name, symbol: market.symbol })}</p>
      <ReadProblem failure={read.failure} venueName={rule.name} />
      <dl className="lt-kv">
        <div>
          <dt>{t('Market margin name')}</dt>
          <dd data-testid="venue-market-margin-name">{rule.name}</dd>
        </div>
        <div>
          <dt>{t('Market margin collateral')}</dt>
          <dd data-testid="venue-market-margin-collateral">{rule.collateralAsset}</dd>
        </div>
        <div>
          <dt>{t('Market margin mode')}</dt>
          <dd data-testid="venue-market-margin-mode" data-mode={rule.marginMode}>
            {t(`mode_${rule.marginMode}`)}
          </dd>
        </div>
        <div>
          <dt>{t('Market margin free')}</dt>
          <dd className="lt-num" data-testid="venue-market-margin-free">
            {held ? held.free : ''}
          </dd>
        </div>
        <div>
          <dt>{t('Market margin used')}</dt>
          <dd className="lt-num" data-testid="venue-market-margin-used">
            {held ? held.locked : ''}
          </dd>
        </div>
        <div>
          <dt>{t('Market margin total')}</dt>
          <dd className="lt-num" data-testid="venue-market-margin-total">
            {held ? held.total : ''}
          </dd>
        </div>
      </dl>
      {read.data ? <AsOfLine asOf={read.data.asOf} /> : null}
      <label className="lt-field">
        <span>{t('Market margin amount', { asset: rule.collateralAsset })}</span>
        <input
          inputMode="decimal"
          aria-label={t('Market margin amount', { asset: rule.collateralAsset })}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <Button tone="secondary" onClick={() => void move('into_market')}>
        {t('Market margin in')}
      </Button>
      <Button tone="secondary" onClick={() => void move('out_of_market')}>
        {t('Market margin out')}
      </Button>
      {problem ? (
        <p className="lt-callout lt-callout-bad" role="alert">
          {problem}
        </p>
      ) : null}
      <OutcomeLine result={result} owner={owner} />
    </section>
  );
}

/** The margin step: the modes the venue offers for this contract, the others listed as not offered, and a signed leverage setting. */
function MarginStep({
  market,
  owner,
  run,
  test,
  disabled,
}: {
  market: VenueMarket;
  owner: string;
  run: RunAction;
  test: boolean;
  disabled: boolean;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const current = usePolled((signal) => venue.leverage(owner, market.symbol, signal), `lev:${owner}:${market.symbol}`, VENUE_POLL_MS);
  const [mode, setMode] = useState<VenueMarginMode>(market.marginModes[0] ?? 'isolated');
  const [times, setTimes] = useState('10');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const draft = useRef(draftId());

  async function sign() {
    setProblem(null);
    const n = Number(times);
    // Only the shape is checked here. The cap is the venue's: a leverage above it is sent to the venue's prepare, which
    // refuses it on its face, naming its cap, before the wallet is asked (nothing is signed or changed).
    if (!Number.isInteger(n) || n < 1) return setProblem(t('Leverage whole'));
    const bps = leverageBpsOf(n);
    const answer = await run(
      { kind: 'update_leverage', symbol: market.symbol, leverageBps: bps, marginMode: mode },
      { actionKey: keys.leverage(owner, market.symbol, mode, bps, draft.current) },
    );
    setResult(answer);
    if (!keepsDraft(answer)) draft.current = draftId();
    current.reload();
  }

  const set = current.data?.value ?? null;
  return (
    <section className="lt-panel" aria-label={t('Margin step')} data-testid="venue-margin">
      <h2 className="lt-panel-title">
        {t('Margin step')} <TestMark test={test} />
      </h2>
      <div role="radiogroup" aria-label={t('Margin mode')}>
        {MODES.map((m) => {
          const offered = market.marginModes.includes(m);
          return (
            <label key={m} className="lt-field" data-mode={m} data-offered={offered ? 'true' : 'false'}>
              <input
                type="radio"
                name={`mode-${market.symbol}`}
                value={m}
                checked={mode === m}
                disabled={!offered}
                onChange={() => setMode(m)}
              />
              <span>
                {t(`mode_${m}`)}
                {offered ? '' : ` · ${v('Not offered')}`}
              </span>
            </label>
          );
        })}
      </div>
      <p data-testid="venue-leverage-current">
        {set
          ? t('Leverage set', { times: String(leverageTimes(set.leverageBps)), mode: t(`mode_${set.marginMode}`) })
          : current.data
            ? t('Leverage not set')
            : ''}
      </p>
      <label className="lt-field">
        <span>{t('Leverage x')}</span>
        <input inputMode="numeric" aria-label={t('Leverage x')} value={times} onChange={(e) => setTimes(e.target.value)} />
      </label>
      <Button tone="secondary" disabled={disabled} onClick={() => void sign()}>
        {t('Sign leverage')}
      </Button>
      {problem ? (
        <p className="lt-callout lt-callout-bad" role="alert">
          {problem}
        </p>
      ) : null}
      <OutcomeLine result={result} owner={owner} />
    </section>
  );
}

/** A position line in the chart's words: "Long 0.25 · +285.00", "Stop −260.00", "Target +890.00", "Liquidation, est.". */
function chartLineOf(
  line: PositionLine,
  t: ReturnType<typeof futuresVenueCopy.useCopy>['t'],
  position: VenuePosition | undefined,
): ChartOrderLine {
  const signed = (v: string | null) => (v === null ? '' : `${v.startsWith('-') ? '' : '+'}${displayAmount(v, 2)}`);
  const side = position?.side === 'short' ? 'sell' : 'buy';
  if (line.kind === 'entry')
    return {
      price: line.price,
      side,
      tone: 'neutral',
      dashed: false,
      title: t('Line entry', {
        side: t(position?.side === 'short' ? 'side_short' : 'side_long'),
        size: position?.size ?? '',
        result: signed(line.result),
      }),
    };
  if (line.kind === 'liquidation') return { price: line.price, side, tone: 'neutral', title: t('Line liquidation') };
  return {
    price: line.price,
    side,
    tone: line.kind === 'stop' ? 'down' : 'up',
    dashed: false,
    title: t(line.kind === 'stop' ? 'Line stop' : 'Line target', { result: signed(line.result) }),
  };
}

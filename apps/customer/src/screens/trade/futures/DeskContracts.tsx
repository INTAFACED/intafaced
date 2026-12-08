import { useCallback, useContext, useMemo, useState } from 'react';
import { navigate } from '../../../app/location';
import { lazyPart } from '../../../shared/lazy-room';
import { afterPrice } from '../../../shared/after-price';
import { useWhenSet } from '../../../shared/outside';
import { VerifyFirstNote } from '../../../shared/verify-first';
import { venueMarketNamed } from '../desk/market';
import { usePublicStep } from '../../../features/trade/venue/public-reads';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import type { VenueIntent, VenueMarket, VenueOrder, VenueUp } from '../../../features/trade/venue-api';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import {
  DeskSigningContext,
  WalletBar,
  heldKeys,
  reloadVenueAccount,
  useOwner,
  useOwnMadeWalletConnectedOnEveryDevice,
  useVenueActions,
  useVenueApi,
  type ActionResult,
  type RunAction,
} from '../../../features/trade/venue/VenueKit';
import { ApproveDeskSheet, VenueSessionPanel, useDeskSession } from '../../../features/trade/venue/VenueSession';
import { betaRooms } from '../../../app/beta-volt';
import { ChartLookContext } from '../../charts/chart-look';
import { DeskEmpty } from '../perps/desk-empty';
import { VenueDeadMan } from '../desk/VenueDeadMan';
import { futuresVenueCopy } from './venue-copy';
import { VenueTiers } from './VenueRisk';
import { withOwnRates, type FeeWait } from './own-rates';
import { useBreakeven } from './use-breakeven';
import { NextStep, SignInStep } from './NextStep';
import { deskCopy } from './desk-copy';
import { TicketPreview } from './TicketPreview';
import { EntryExits } from './EntryExits';
import type { TicketFill } from './VenueTicket';
import { limitTimeInForce, ticketTimeInForce, useDeskView, type DeskEvents } from './desk-view';
import type { AccountNow, ChartLayers, DeskFrame } from './desk-parts';
import { FrameHost } from './desk-layers';
import { GatedList } from './GatedList';
import { useTicketKeys } from './ticket-keys';
import { chartLayersOf } from './chart-layers';
import {
  AccountRow,
  BetaMoveFromReads,
  BlotterRead,
  FillSounds,
  PrimaryLeverageRoutes,
  RecentOrdersRead,
  TicketBalances,
  TicketRead,
  UnlistedNotice,
  type AccountRowBase,
  preloadBlotter,
} from './desk-reads';
import { MarginStep, MarketMarginStep } from './VenueFuturesDesk';

// Parts of panels a first open does not draw before the chart (the account, every venue's positions, the contract's
// rules): each loads when its panel is drawn, behind the panel's Suspense (LayoutPanel), once the chart has its first
// answer (after-price.ts).
const AllVenuesPositions = lazyPart(
  afterPrice(() => import('../../../features/trade/positions/AllVenuesPositions').then((m) => ({ default: m.AllVenuesPositions }))),
);
const VenueAccountPanel = lazyPart(afterPrice(() => import('./VenueAccount').then((m) => ({ default: m.VenueAccount }))));
const ContractStrip = lazyPart(afterPrice(() => import('./VenueContractRules').then((m) => ({ default: m.ContractStrip }))));
const MarketRules = lazyPart(afterPrice(() => import('./VenueContractRules').then((m) => ({ default: m.MarketRules }))));

/** Loads every part above, so a test draws the desk as a browser does once they have arrived. */
export const preloadDeskParts = () =>
  Promise.all([...[AllVenuesPositions, VenueAccountPanel, ContractStrip, MarketRules].map((part) => part.preload()), preloadBlotter()]);

/** Tells the desk what an order came to; any other action's answer is its own panel's alone. */
function tellAnswer(events: DeskEvents | undefined, intent: VenueIntent, answer: Promise<ActionResult>): Promise<ActionResult> {
  if (events && (intent.kind === 'place_order' || intent.kind === 'place_orders')) void answer.then(events.answered, () => undefined);
  return answer;
}

/**
 * The perps desk: its market, its signing and its widgets, handed to the frame as parts. A venue that is down is
 * named above; its controls still answer, each with the venue's typed refusal and nothing sent.
 */
export function Contracts({
  status,
  listing,
  perps: listedPerps,
  requested,
  header,
  alerts,
  frame,
  ordersWait = false,
}: {
  status: VenueUp;
  listing: VenueMarket[];
  perps: VenueMarket[];
  requested: string | null;
  header: React.ReactNode;
  alerts: React.ReactNode;
  frame: DeskFrame;
  /** The listing is the venue's public one, specs alone (PublicListingDesk): no new order is offered until the full list reads. */
  ordersWait?: boolean;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const desk = deskCopy.useCopy().t;
  const listed = (symbol: string | null) => venueMarketNamed(listedPerps, symbol)?.symbol;
  const [chosen, setChosen] = useState<string>(listed(requested) ?? listedPerps[0]!.symbol);
  const [unlisted, setUnlisted] = useState<string | null>(requested !== null && !listed(requested) ? requested : null);
  const [addressed, setAddressed] = useState(requested);
  if (addressed !== requested) {
    setAddressed(requested);
    if (requested !== null && !listed(requested)) {
      setUnlisted(requested);
      setChosen(listedPerps[0]!.symbol);
    } else if (requested !== chosen) {
      setUnlisted(null);
      setChosen(listed(requested) ?? listedPerps[0]!.symbol);
    }
  }
  if (!listed(chosen)) {
    setUnlisted(chosen);
    setChosen(listedPerps[0]!.symbol);
  }
  const addressTo = (symbol: string, replace = false) => {
    const search = new URLSearchParams(location.search);
    search.set('symbol', symbol);
    navigate(`${location.pathname}?${search.toString()}${location.hash}`, replace);
  };
  const choose = (symbol: string) => {
    setChosen(symbol);
    setUnlisted(null);
    addressTo(symbol);
  };
  const shownSymbol = (listedPerps.find((m) => m.symbol === chosen) ?? listedPerps[0]!).symbol;
  useWhenSet(requested !== null && listed(requested) !== requested ? shownSymbol : null, (symbol) => addressTo(symbol, true));
  useOwnMadeWalletConnectedOnEveryDevice();
  const step = usePublicStep();
  const unverified = step !== null;
  const connected = useOwner();
  const owner = unverified ? null : connected;
  const { perps, feeWait } = useOwnRates(listedPerps, owner, status.venue.id);
  const market = perps.find((m) => m.symbol === shownSymbol) ?? perps[0]!;
  const { hideBalances, events, orders: orderDefaults } = useDeskView();
  // The time in force chosen on the ticket, kept for the market it was chosen on: the ticket (keyed by symbol) starts
  // again from the saved default on another market, and the book's Long limit key reads the same one.
  const [tifChoice, chooseTifOn] = useState<{ symbol: string; tif: VenueTimeInForce } | null>(null);
  const chosenTif = tifChoice?.symbol === market.symbol ? tifChoice.tif : null;
  const limitTifOn = (shown: VenueMarket) =>
    shown.symbol === market.symbol
      ? ticketTimeInForce(chosenTif, orderDefaults, shown.timeInForce)
      : limitTimeInForce(orderDefaults, shown.timeInForce);
  const reloadAccount = useCallback(() => reloadVenueAccount(owner, { positions: true }), [owner]);
  const entryExits = owner ? <EntryExits owner={owner} /> : null;
  useWhenSet(events ?? null, (desk) => desk.ready());
  const fillSounds = owner && events ? <FillSounds owner={owner} events={events} /> : null;
  // A venue whose orders a trading session's key signs (status `tradesSignedBy`): the desk signs with this tab's live key.
  const session = useDeskSession(owner, status);
  const actions = useVenueActions(owner, session.signing);
  const run: RunAction = (intent, opts) => tellAnswer(events, intent, actions.run(intent, opts));
  const resend: typeof actions.resend = (intent, opts) => tellAnswer(events, intent, actions.resend(intent, opts));
  // A venue a session key signs, with no live session in this tab: nothing can be sent until one starts.
  const needsSession = session.on && session.signing.live === null;
  const flattenKeys = useMemo(() => (owner ? heldKeys(owner) : null), [owner]);
  const breakeven = useBreakeven(owner ?? '', reloadAccount, session.signing);
  const { side, setSide, ticketRef, openTicket, takeTicket, flattenHold, keys, toTicketOn, toTicketField, waitsWhy } = useTicketKeys(
    market,
    choose,
    ordersWait,
  );
  const placeAgain = (order: VenueOrder, fill: TicketFill) => {
    if (ordersWait) return null;
    const listed = perps.find((m) => m.symbol === order.symbol);
    return listed ? () => toTicketOn(listed)(order.side, fill) : null;
  };
  const unlistedNotice = unlisted ? <UnlistedNotice owner={owner} unlisted={unlisted} shown={market.symbol} /> : null;
  const riskRow: AccountRowBase = {
    status,
    perps,
    market,
    owner,
    run,
    heldKey: (id: string) => flattenKeys?.get(id),
    onSettled: reloadAccount,
    flattenHold,
  };
  const look = useContext(ChartLookContext);
  const layersFor = (shown: VenueMarket, now: AccountNow): ChartLayers =>
    chartLayersOf(shown, now, { owner, perps, status, breakeven, reloadAccount, look, t, toTicketOn, keys, side, limitTifOn });
  const ticket =
    step === 'sign-in' ? (
      <div className="lt-stack" ref={ticketRef}>
        <SignInStep why={desk('Sign in ticket reason', { contract: market.symbol })} testId="venue-ticket-sign-in" />
      </div>
    ) : unverified ? (
      <div className="lt-stack" ref={ticketRef}>
        <VerifyFirstNote />
      </div>
    ) : ordersWait ? (
      <div className="lt-stack" ref={ticketRef} data-testid="venue-ticket-waits">
        <p className="lt-quiet" ref={waitsWhy} tabIndex={-1}>
          {t('Ticket waits for markets')}
        </p>
        <WalletBar />
        {owner ? <VenueSessionPanel session={session} owner={owner} status={status} /> : null}
      </div>
    ) : (
      <div className="lt-stack" ref={ticketRef}>
        {/* No wallet yet: the order form with its one step, connecting it; then the wallet. Connected: the ticket
          comes first, the wallet and the trading session under it; with none live on a venue a session signs, the
          first order asks for it (ApproveDeskSheet). */}
        {owner ? null : (
          <TicketPreview key={`p:${market.symbol}`} status={status} market={market} side={side} setSide={setSide} handle={takeTicket} />
        )}
        {owner ? null : <WalletBar />}
        {owner ? (
          <TicketRead
            key={`t:${market.symbol}`}
            status={status}
            market={market}
            owner={owner}
            run={run}
            resend={resend}
            side={side}
            setSide={setSide}
            chosenTif={chosenTif}
            chooseTif={(tif) => chooseTifOn({ symbol: market.symbol, tif })}
            approval={
              owner && needsSession
                ? (cancel) => <ApproveDeskSheet session={session} owner={owner} status={status} onClose={cancel} />
                : null
            }
            feeWait={feeWait}
            handle={takeTicket}
          />
        ) : null}
        {owner ? <WalletBar /> : null}
        {owner ? <VenueSessionPanel session={session} owner={owner} status={status} /> : null}
        {owner && market.marginAccount?.known ? (
          <MarketMarginStep key={`mm:${market.symbol}`} market={market} owner={owner} run={run} test={status.test} />
        ) : null}
        {owner ? <MarginStep key={market.symbol} market={market} owner={owner} run={run} test={status.test} disabled={false} /> : null}
        {owner ? <TicketBalances owner={owner} market={market} status={status} hidden={hideBalances} /> : null}
      </div>
    );
  const blotterProps = (wallet: string) => ({
    status,
    market,
    perps,
    owner: wallet,
    run,
    onBreakeven: (symbol: string) => void breakeven.run(symbol, 'row'),
    breakevenBusy: breakeven.busy,
    breakevenNote: (symbol: string) => breakeven.noteAt('row', symbol),
    desk: { onTrade: toTicketField, allVenues: <AllVenuesPositions status={status} run={run} /> },
  });
  const question = betaRooms() ? <BetaMoveFromReads owner={owner} /> : null;
  const blotter = (
    <div className="lt-stack">
      {owner ? (
        <BlotterRead {...blotterProps(owner)} />
      ) : (
        <section className="lt-panel pd-blotter" aria-label={t('Positions')}>
          <h2 className="lt-panel-title">{t('Positions')}</h2>
          <DeskEmpty kind="positions" text={t('Positions show here')} asset={market.baseAsset} onTrade={toTicketField} />
          {/* J-derivatives-04 #5: cancel-on-disconnect is on the desk before a wallet is connected too, saying what it needs
              or that this venue doesn't offer it. */}
          <VenueDeadMan status={status} owner={null} run={run} />
        </section>
      )}
      {owner && status.routes ? <PrimaryLeverageRoutes symbol={market.symbol} owner={owner} side={side} run={run} /> : null}
      {owner ? <VenueAccountPanel status={status} owner={owner} /> : null}
    </div>
  );
  const specs = (
    <div className="lt-stack">
      {/* The contract's fixed specs sit under the positions: the top of the desk is for prices and risk. */}
      <ContractStrip market={market} test={status.test} />
      <GatedList status={status} />
      <MarketRules market={market} venueName={status.venue.displayName} test={status.test} />
      <VenueTiers market={market} venueName={status.venue.displayName} test={status.test} />
    </div>
  );
  return (
    <DeskSigningContext.Provider value={session.signing}>
      <FrameHost
        frame={frame}
        parts={{
          kind: 'perpetual',
          status,
          market,
          perps,
          choose,
          header,
          alerts: (
            <>
              {alerts}
              {unlistedNotice}
              {entryExits}
            </>
          ),
          listing,
          owner,
          totals: <AccountRow {...riskRow} />,
          layersFor,
          toTicketOn,
          ticket,
          nextStep: <NextStep owner={owner} />,
          openTicket,
          keys,
          blotter,
          orders: owner ? <BlotterRead {...blotterProps(owner)} only="orders" /> : null,
          recentOrders: owner ? (
            <RecentOrdersRead
              owner={owner}
              test={status.test}
              panel={{ venueName: status.venue.displayName, asset: market.baseAsset, onTrade: toTicketField, placeAgain }}
            />
          ) : null,
          specs,
          question,
        }}
      />
      {fillSounds}
    </DeskSigningContext.Provider>
  );
}

/** How often the desk reads the account's fee rates: a tier moves with days of volume, not seconds. */
const FEE_TIER_POLL_MS = 60_000;
const FEE_TIER_RETRY_MS = 10_000;

/**
 * The listed perpetuals with the person's own fee rates where the listing names none (`own-rates.ts`): read from the
 * venue's `/fee-tier` answer for their address, the same read the account panel's fees tab shares.
 */
function useOwnRates(perps: VenueMarket[], owner: string | null, venueId: string): { perps: VenueMarket[]; feeWait: FeeWait | null } {
  const venue = useVenueApi();
  const needed = owner !== null && perps.some((m) => !m.makerFeeBps.known || !m.takerFeeBps.known);
  const tier = useVenueRead(
    (signal) => (needed && owner ? venue.feeTier(owner, signal, venueId) : Promise.resolve(null)),
    needed ? `acct-tier:${venueId}:${owner}` : 'acct-tier:off',
    FEE_TIER_POLL_MS,
    undefined,
    FEE_TIER_RETRY_MS,
  );
  const own = needed ? (tier.data?.value.account?.perpetual ?? null) : null;
  const priced = useMemo(() => withOwnRates(perps, own), [perps, own]);
  return { perps: priced, feeWait: needed && tier.data === null ? { detail: tier.failure?.message || null } : null };
}

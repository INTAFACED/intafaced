import { useCallback, useContext, useMemo, useState } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { navigate } from '../../../../app/location';
import { movedOn } from '../../../../shared/asked-now';
import { lazyPart } from '../../../../shared/lazy-room';
import { useWhenSet } from '../../../../shared/outside';
import { VerifyFirstNote } from '../../../../shared/verify-first';
import { venueMarketNamed } from '../desk/venue-market-named';
import { usePublicStep } from '../../venue/public-reads';
import { usePublicState, useWithPublicTiers } from '../../venue/public-figures';
import { useVenueRead } from '../../venue/shared-read';
import type { VenueIntent, VenueMarket, VenueOrder, VenueUp } from '../../venue-api';
import type { VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import {
  WalletBar,
  heldKeys,
  reloadVenueAccount,
  useOwner,
  useOwnMadeWalletConnectedOnEveryDevice,
  useVenueActions,
  useVenueApi,
  type ActionResult,
  type RunAction,
} from '../../venue/VenueKit';
import { ApproveDeskSheet, DeskSessionScope, VenueSessionPanel, useDeskSession } from '../../venue/VenueSession';
import { SessionLeaveGuard } from '../../venue/SessionOffer';
import { betaRooms } from '../../../../app/beta-volt';
import { ChartLookContext } from '../../../charts';
import { DeskEmpty } from '../perps/desk-empty';
import { VenueDeadMan } from '../desk/VenueDeadMan';
import { futuresVenueCopy } from './venue-copy';
import { VenueTiers } from './VenueRisk';
import { withOwnRates, type FeeWait } from './own-rates';
import { useBreakeven } from './use-breakeven';
import { BreakevenReview } from './BreakevenReview';
import { NextStep, SignInStep } from './NextStep';
import { deskCopy } from './desk-copy';
import { TicketPreview } from './TicketPreview';
import { EntryExits } from './EntryExits';
import { FiredExits } from './FiredExits';
import { BEFORE_WALLET } from './access-draft';
import { KeptOrder } from './KeptOrder';
import type { TicketFill } from './VenueTicket';
import { limitTimeInForce, ticketTimeInForce, useDeskView, type DeskEvents } from './desk-view';
import type { AccountNow, ChartLayers, DeskFrame } from './desk-parts';
import { FrameHost } from './desk-layers';
import { GatedList } from './GatedList';
import { useTicketKeys } from './ticket-keys';
import { useInstantPlacement } from '../desk/instant';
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
import { MarketMarginStep } from './MarketMarginStep';
import { OwnWait, ReadingRows } from './OwnWait';
import { deskName } from '../../venue/desk-name';

const AllVenuesPositions = lazyPart(() => import('../../positions/AllVenuesPositions').then((m) => ({ default: m.AllVenuesPositions })));
const VenueAccountPanel = lazyPart(() => import('./VenueAccount').then((m) => ({ default: m.VenueAccount })));
const ContractStrip = lazyPart(() => import('./VenueContractRules').then((m) => ({ default: m.ContractStrip })));
const MarketRules = lazyPart(() => import('./VenueContractRules').then((m) => ({ default: m.MarketRules })));
const PublicRules = lazyPart(() => import('./VenueContractRules').then((m) => ({ default: m.PublicRules })));

const preloadAccountParts = () => Promise.all([preloadBlotter(), VenueAccountPanel.preload(), ContractStrip.preload()]);

export const preloadDeskParts = () =>
  Promise.all([
    ...[AllVenuesPositions, VenueAccountPanel, ContractStrip, MarketRules, PublicRules].map((part) => part.preload()),
    preloadBlotter(),
  ]);

function tellAnswer(events: DeskEvents | undefined, intent: VenueIntent, answer: Promise<ActionResult>): Promise<ActionResult> {
  if (events && (intent.kind === 'place_order' || intent.kind === 'place_orders')) void answer.then(events.answered, () => undefined);
  return answer;
}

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
  const market = useWithPublicTiers(perps.find((m) => m.symbol === shownSymbol) ?? perps[0]!);
  const publicOnly = usePublicState(market.symbol) !== null;
  const { hideBalances, events, orders: orderDefaults } = useDeskView();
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
  const session = useDeskSession(owner, status);
  const actions = useVenueActions(owner, session.signing);
  const run: RunAction = (intent, opts) => tellAnswer(events, intent, actions.run(intent, opts));
  const resend: typeof actions.resend = (intent, opts) => tellAnswer(events, intent, actions.resend(intent, opts));
  const needsSession = session.on && session.signing.live === null;
  const flattenKeys = useMemo(() => (owner ? heldKeys(owner) : null), [owner]);
  const breakeven = useBreakeven(owner ?? '', reloadAccount, session.signing, (symbol) => perps.find((m) => m.symbol === symbol));
  const { side, setSide, ticketRef, openTicket, takeTicket, flattenHold, keys, toTicketOn, reviewTicket, toTicketField, waitsWhy } =
    useTicketKeys(market, choose, owner, ordersWait);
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
  const desktop = useAppProduct() === 'desktop';
  const oneClick = useInstantPlacement('perpetual', desktop && owner !== null);
  useWhenSet(desktop && !unverified && !owner ? 'before-the-wallet' : null, () => void preloadAccountParts().catch(() => undefined));
  const preview = (
    <TicketPreview key={`p:${market.symbol}`} status={status} market={market} side={side} setSide={setSide} handle={takeTicket} />
  );
  const ticket =
    desktop && unverified ? (
      <div className="lt-stack" ref={ticketRef}>
        {preview}
      </div>
    ) : step === 'sign-in' ? (
      <div className="lt-stack" ref={ticketRef}>
        <SignInStep why={desk('Sign in ticket reason', { contract: deskName(market.symbol) })} testId="venue-ticket-sign-in" />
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
        {owner ? null : preview}
        {owner || desktop ? null : <WalletBar />}
        {owner ? (
          <TicketRead
            key={`t:${status.venue.id}:${owner.toLowerCase()}:${market.symbol}`}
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
                ? (cancel, byKey) => <ApproveDeskSheet session={session} owner={owner} status={status} byKey={byKey} onClose={cancel} />
                : null
            }
            feeWait={feeWait}
            oneClick={oneClick}
            handle={takeTicket}
          />
        ) : null}
        {owner ? <WalletBar /> : null}
        {owner ? <VenueSessionPanel session={session} owner={owner} status={status} standing={desktop} /> : null}
        {owner && market.marginAccount?.known ? (
          <MarketMarginStep key={`mm:${market.symbol}`} market={market} owner={owner} run={run} />
        ) : null}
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
    desk: {
      onTrade: toTicketField,
      placeAgain,
      allVenues: (
        <OwnWait reading={<ReadingRows of="positions" venueName={status.venue.displayName} />}>
          <AllVenuesPositions status={status} run={run} />
        </OwnWait>
      ),
    },
  });
  const question = betaRooms() ? <BetaMoveFromReads owner={owner} /> : null;
  const blotter = (
    <div className="lt-stack">
      {owner ? (
        <BlotterRead {...blotterProps(owner)} />
      ) : (
        <section className="lt-panel pd-blotter" aria-label={t('Positions')}>
          <h2 className="lt-panel-title">{t('Positions')}</h2>
          <DeskEmpty kind="positions" text={t('Positions show here')} asset={deskName(market.baseAsset)} onTrade={toTicketField} />
          <VenueDeadMan status={status} owner={null} run={run} />
        </section>
      )}
      {owner && status.routes ? <PrimaryLeverageRoutes symbol={market.symbol} owner={owner} side={side} run={run} /> : null}
      {owner ? (
        <OwnWait>
          <VenueAccountPanel status={status} owner={owner} />
        </OwnWait>
      ) : null}
    </div>
  );
  const specs =
    desktop && publicOnly ? (
      <div className="lt-stack">
        <OwnWait>
          <PublicRules market={market} venueName={status.venue.displayName} />
        </OwnWait>
        {market.marginTiers ? <VenueTiers market={market} venueName={status.venue.displayName} /> : null}
        <GatedList status={status} />
      </div>
    ) : (
      <div className="lt-stack">
        <OwnWait>
          <ContractStrip market={market} />
        </OwnWait>
        <GatedList status={status} />
        <OwnWait>
          <MarketRules market={market} venueName={status.venue.displayName} />
        </OwnWait>
        <VenueTiers market={market} venueName={status.venue.displayName} />
      </div>
    );
  return (
    <DeskSessionScope session={session} owner={owner} status={status}>
      <FrameHost
        frame={frame}
        parts={{
          kind: 'perpetual',
          status,
          market,
          perps,
          choose: (symbol) => {
            movedOn();
            choose(symbol);
          },
          header,
          alerts: (
            <>
              <div className="pd-passing">{alerts}</div>
              {unlistedNotice}
              {entryExits}
              {owner && desktop ? <FiredExits owner={owner} /> : null}
              {desktop ? <KeptOrder owner={owner ?? BEFORE_WALLET} venue={status.venue} symbol={market.symbol} /> : null}
            </>
          ),
          listing,
          owner,
          totals: <AccountRow {...riskRow} />,
          layersFor,
          toTicketOn,
          reviewTicket,
          ticket,
          nextStep: <NextStep owner={owner} />,
          openTicket,
          keys,
          blotter,
          orders: owner ? <BlotterRead {...blotterProps(owner)} only="orders" /> : null,
          recentOrders: owner ? (
            <RecentOrdersRead
              owner={owner}
              markets={perps}
              panel={{ venueName: status.venue.displayName, asset: deskName(market.baseAsset), onTrade: toTicketField, placeAgain }}
            />
          ) : null,
          specs,
          question,
        }}
      />
      {fillSounds}
      {desktop ? <SessionLeaveGuard /> : null}
      {breakeven.review.shown ? <BreakevenReview review={breakeven.review} shown={breakeven.review.shown} /> : null}
    </DeskSessionScope>
  );
}

const FEE_TIER_POLL_MS = 60_000;
const FEE_TIER_RETRY_MS = 10_000;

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

import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { PortalContainer } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../../../features/trade/venue-api';
import { WithLayers, type DeskParts } from '../../futures/VenueFuturesDesk';
import { perpsCopy } from '../copy';
import { collateralOf } from '../day-results';
import { AccountDailyLoss, AccountInfo } from '../DeskAccount';
import { DeskMarkets } from '../DeskMarkets';
import type { DeskOptions } from '../options-state';
// The panel bodies' styles stay with the desk, in the order their imports put them, so a body that loads later changes
// nothing else's look: closed trades' chart (DeskPnl), then the asset's, options' and scanner's panels
import '../../../charts/charts.css';
import '../redesign-panels.css';
import '../scanner.css';
import '../options.css';
import { SocialPanel } from '../DeskSocial';
import { BookColumn } from '../PerpsChart';
import { PanelKeysProvider } from '../panel-keys';
import { withSettings } from '../layouts';
import { isRecent } from './panel-names';
import { lazyPart } from '../../../../shared/lazy-room';
import { afterPrice } from '../../../../shared/after-price';
import { useMediaQuery } from '../../../../shared/outside';
import { WIDE } from './frame-fit';

// The bodies a layout holds only when the person adds their panel load when one is first drawn; until then the panel holds
// its place (WhenNear.tsx). The account's bodies beside the chart (its orders, its result, its closed trades) also
// wait for the chart's first answer (after-price.ts); the scanner, asset and options bodies may be a layout's first view, with
// no chart to answer, and do not.
const DeskScanner = lazyPart(() => import('../DeskScanner').then((m) => ({ default: m.DeskScanner })));
const DeskAsset = lazyPart(() => import('../DeskAsset').then((m) => ({ default: m.DeskAsset })));
const OptionChain = lazyPart(() => import('../DeskOptions').then((m) => ({ default: m.OptionChain })));
const OptionPayoff = lazyPart(() => import('../DeskOptions').then((m) => ({ default: m.OptionPayoff })));
const AccountPnl = lazyPart(afterPrice(() => import('../DeskPnl').then((m) => ({ default: m.AccountPnl }))));
const ClosedTrades = lazyPart(afterPrice(() => import('../DeskPnl').then((m) => ({ default: m.ClosedTrades }))));
const VenueOrdersPanel = lazyPart(
  afterPrice(() => import('../../../../features/trade/orders/VenueOrders').then((m) => ({ default: m.VenueOrdersPanel }))),
);
/** An option contract's chart (the Options layout's chart panel once a contract is picked; LayoutPanel.tsx). */
export const ContractChart = lazyPart(() => import('../ContractChart').then((m) => ({ default: m.ContractChart })));

/** Loads every body that loads on first draw (a test that draws the desk as a browser does once they arrived). */
export const preloadPanelBodies = () =>
  Promise.all(
    [DeskScanner, DeskAsset, OptionChain, OptionPayoff, AccountPnl, ClosedTrades, VenueOrdersPanel, ContractChart].map((part) =>
      part.preload(),
    ),
  );

/** What a panel of the layout holds under its head, by the panel's type. */
export function PanelBody({
  parts,
  options,
  desk,
  panel,
  shown,
  layer,
  setDesk,
  keys,
  bar,
  choose,
  bookId,
  totals,
  totalsHere,
  ordersAt,
  orderShown,
}: {
  parts: DeskParts;
  options: DeskOptions;
  desk: DeskWorkspaceV2;
  panel: DeskPanel;
  /** The market the panel shows, through its link group. */
  shown: VenueMarket;
  layer: React.RefObject<HTMLDivElement | null>;
  setDesk: (next: DeskWorkspaceV2) => void;
  keys: HTMLElement | null;
  bar: HTMLElement | null;
  choose: (symbol: string) => void;
  bookId: string;
  totals: React.ReactNode;
  totalsHere: React.ReactNode;
  ordersAt: string | null;
  orderShown: string | null;
}) {
  const { t } = perpsCopy.useCopy();
  const wide = useMediaQuery(WIDE);
  return panel.type === 'watchlist' ? (
    <PortalContainer container={layer}>
      <DeskMarkets
        status={parts.status}
        listing={parts.listing}
        perps={parts.perps}
        market={parts.market}
        choose={parts.choose}
        kind={parts.kind}
        keys={keys}
        list={typeof panel.settings.list === 'string' ? panel.settings.list : undefined}
        showList={(list) => setDesk(withSettings(desk, panel.id, { list }))}
      />
    </PortalContainer>
  ) : panel.type === 'scanner' ? (
    <PortalContainer container={layer}>
      <DeskScanner
        status={parts.status}
        perps={parts.perps}
        market={parts.market}
        choose={choose}
        keys={keys}
        kept={panel.settings.scan}
        keep={(scan) => setDesk(withSettings(desk, panel.id, { scan }))}
      />
    </PortalContainer>
  ) : panel.type === 'asset' ? (
    <DeskAsset test={parts.status.test} market={shown} toTicket={parts.toTicketOn(shown)} />
  ) : panel.type === 'positions' ? (
    <PanelKeysProvider value={keys}>
      {parts.blotter}
      {totalsHere}
      {parts.header}
      {wide ? parts.ticker : null}
      {parts.specs}
    </PanelKeysProvider>
  ) : panel.type === 'pnl' ? (
    <AccountPnl
      status={parts.status}
      owner={parts.owner}
      asset={collateralOf(parts.listing)}
      view={panel.settings.view === 'calendar' ? 'calendar' : 'lines'}
      showView={(view) => setDesk(withSettings(desk, panel.id, { view }))}
    />
  ) : panel.type === 'closed-trades' ? (
    <ClosedTrades status={parts.status} owner={parts.owner} />
  ) : panel.type === 'option-chain' ? (
    <OptionChain
      options={options}
      under={shown}
      choose={(base) => {
        const next = parts.perps.find((m) => m.baseAsset === base);
        if (next) choose(next.symbol);
      }}
      bar={bar}
      layer={layer}
      kept={panel.settings.chain}
      keep={(chain) => setDesk(withSettings(desk, panel.id, { chain }))}
    />
  ) : panel.type === 'option-payoff' ? (
    <OptionPayoff options={options} />
  ) : panel.type === 'social' ? (
    <SocialPanel />
  ) : ordersAt !== null ? (
    <>
      <VenueOrdersPanel path={ordersAt} owner={parts.owner} status={parts.status} order={orderShown} />
      {totals}
    </>
  ) : panel.type === 'orders' ? (
    <>
      {(isRecent(desk, panel) ? parts.recentOrders : parts.orders) ?? <p className="lt-note">{t('Orders no wallet')}</p>}
      {totalsHere}
    </>
  ) : panel.type === 'account' ? (
    parts.account ? (
      parts.account(totals)
    ) : (
      <AccountInfo
        status={parts.status}
        owner={parts.owner}
        nextStep={parts.nextStep}
        figures={totals}
        warning={<AccountDailyLoss owner={parts.owner} />}
      />
    )
  ) : panel.type === 'depth' || panel.type === 'tape' ? (
    <WithLayers parts={parts} shown={shown}>
      {(layers) => (
        <BookColumn
          id={bookId}
          market={shown}
          venueName={parts.status.venue.displayName}
          layers={layers}
          only={panel.type === 'depth' ? 'book' : 'tape'}
        />
      )}
    </WithLayers>
  ) : (
    <>
      {parts.ticket}
      {totalsHere}
    </>
  );
}

/** The panel that holds the risk totals and the flatten hold: the account's, else the first of these the desk has. */
export const totalsHost = (desk: DeskWorkspaceV2) =>
  ['account', 'positions', 'order-entry', 'orders'].flatMap((type) => desk.panels.filter((panel) => panel.type === type))[0];

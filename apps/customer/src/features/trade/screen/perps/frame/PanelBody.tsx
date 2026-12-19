import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { PortalContainer } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../../venue-api';
import { WithLayers, type DeskParts } from '../../futures/VenueFuturesDesk';
import { perpsCopy } from '../copy';
import { collateralOf } from '../day-results';
import { AccountDailyLoss, AccountInfo } from '../DeskAccount';
import { DeskMarkets } from '../DeskMarkets';
import type { DeskOptions } from '../options-state';
import '../../../../../shared/charts.css';
import '../redesign-panels.css';
import '../scanner.css';
import '../options.css';
import { SocialPanel } from '../DeskSocial';
import { PaperOptionPositions } from '../PaperOptionPositions';
import { BookColumn } from '../PerpsChart';
import { PanelKeysProvider } from '../panel-keys';
import { has, withSettings } from '../layouts';
import { DeckOrders } from './DeckOrders';
import { foldedInto } from './desk-fold';
import { isRecent } from './panel-names';
import { lazyPart } from '../../../../../shared/lazy-room';

const DeskScanner = lazyPart(() => import('../DeskScanner').then((m) => ({ default: m.DeskScanner })));
const DeskAsset = lazyPart(() => import('../DeskAsset').then((m) => ({ default: m.DeskAsset })));
const OptionChain = lazyPart(() => import('../DeskOptions').then((m) => ({ default: m.OptionChain })));
const OptionPayoff = lazyPart(() => import('../DeskOptions').then((m) => ({ default: m.OptionPayoff })));
const AccountPnl = lazyPart(() => import('../DeskPnl').then((m) => ({ default: m.AccountPnl })));
const ClosedTrades = lazyPart(() => import('../DeskPnl').then((m) => ({ default: m.ClosedTrades })));
const VenueOrdersPanel = lazyPart(() => import('../../../orders/VenueOrders').then((m) => ({ default: m.VenueOrdersPanel })));
export const ContractChart = lazyPart(() => import('../ContractChart').then((m) => ({ default: m.ContractChart })));

export const preloadPanelBodies = () =>
  Promise.all(
    [DeskScanner, DeskAsset, OptionChain, OptionPayoff, AccountPnl, ClosedTrades, VenueOrdersPanel, ContractChart].map((part) =>
      part.preload(),
    ),
  );

export function PanelBody({
  parts,
  options,
  desk,
  drawn,
  wide,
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
  drawn: DeskWorkspaceV2;
  wide: boolean;
  panel: DeskPanel;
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
  const noWallet = <p className="lt-note">{t('Orders no wallet')}</p>;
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
    <DeskAsset market={shown} toTicket={parts.toTicketOn(shown)} />
  ) : panel.type === 'positions' ? (
    <PanelKeysProvider value={keys}>
      {parts.blotter}
      {parts.kind === 'spot' ? null : <PaperOptionPositions />}
      {totalsHere}
      {parts.header}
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
    <PanelKeysProvider value={keys}>
      {wide && deckOrders(drawn, panel) ? (
        <DeckOrders open={parts.orders ?? noWallet} history={parts.recentOrders ?? noWallet} />
      ) : (
        ((isRecent(drawn, panel) ? parts.recentOrders : parts.orders) ?? noWallet)
      )}
      {totalsHere}
    </PanelKeysProvider>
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
          docked={wide ? bookDockOf(desk, drawn, panel) : null}
        />
      )}
    </WithLayers>
  ) : (
    <>
      {wide && !parts.account && !has(drawn, 'account') ? <div className="account-step">{parts.nextStep}</div> : null}
      {parts.ticket}
      {totalsHere}
    </>
  );
}

export const bookDockOf = (saved: DeskWorkspaceV2, drawn: DeskWorkspaceV2, panel: DeskPanel): 'alone' | 'with-tape' =>
  panel.type === 'depth' && foldedInto(saved, drawn, panel)?.type === 'tape' ? 'with-tape' : 'alone';

export const deckOrders = (drawn: DeskWorkspaceV2, panel: DeskPanel) => isRecent(drawn, panel) && panel.settings.foldsInto === 'positions';

export const totalsHost = (desk: DeskWorkspaceV2) =>
  ['account', 'positions', 'order-entry', 'orders'].flatMap((type) => desk.panels.filter((panel) => panel.type === type))[0];

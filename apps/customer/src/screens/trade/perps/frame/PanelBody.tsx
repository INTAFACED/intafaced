import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { afterPrice } from '../../../../shared/after-price';
import { PortalContainer } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../../../features/trade/venue-api';
import { WithLayers, type DeskParts } from '../../futures/VenueFuturesDesk';
import { perpsCopy } from '../copy';
import { collateralOf } from '../day-results';
import type { DeskOptions } from '../DeskOptions';
import { BookColumn } from '../PerpsChart';
import { PanelKeysProvider } from '../panel-keys';
import { withSettings } from '../layouts';
import { isRecent } from './panel-names';
import { useMediaQuery } from '../../../../shared/outside';
import { WIDE } from './frame-fit';

import { lazy, Suspense } from 'react';

// Panels a layout may not hold load when one is drawn, not with the desk (project proof: the phone's first price).
const AccountDailyLoss = lazy(afterPrice(() => import('../DeskAccount').then((m) => ({ default: m.AccountDailyLoss }))));
const AccountInfo = lazy(afterPrice(() => import('../DeskAccount').then((m) => ({ default: m.AccountInfo }))));
const DeskMarkets = lazy(afterPrice(() => import('../DeskMarkets').then((m) => ({ default: m.DeskMarkets }))));
const AccountPnl = lazy(afterPrice(() => import('../DeskPnl').then((m) => ({ default: m.AccountPnl }))));
const ClosedTrades = lazy(afterPrice(() => import('../DeskPnl').then((m) => ({ default: m.ClosedTrades }))));
const DeskAsset = lazy(afterPrice(() => import('../DeskAsset').then((m) => ({ default: m.DeskAsset }))));
const OptionChain = lazy(afterPrice(() => import('../DeskOptions').then((m) => ({ default: m.OptionChain }))));
const OptionPayoff = lazy(afterPrice(() => import('../DeskOptions').then((m) => ({ default: m.OptionPayoff }))));
const DeskScanner = lazy(afterPrice(() => import('../DeskScanner').then((m) => ({ default: m.DeskScanner }))));
const SocialPanel = lazy(afterPrice(() => import('../DeskSocial').then((m) => ({ default: m.SocialPanel }))));
const VenueOrdersPanel = lazy(
  afterPrice(() => import('../../../../features/trade/orders/VenueOrders').then((m) => ({ default: m.VenueOrdersPanel }))),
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
  const body =
    panel.type === 'watchlist' ? (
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
  return <Suspense fallback={null}>{body}</Suspense>;
}

/** The panel that holds the risk totals and the flatten hold: the account's, else the first of these the desk has. */
export const totalsHost = (desk: DeskWorkspaceV2) =>
  ['account', 'positions', 'order-entry', 'orders'].flatMap((type) => desk.panels.filter((panel) => panel.type === type))[0];

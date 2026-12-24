import { Suspense } from 'react';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { PortalContainer } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../../venue-api';
import { WithLayers, type DeskParts } from '../../futures/VenueFuturesDesk';
import { perpsCopy } from '../copy';
import { collateralOf } from '../day-results';
import { AccountDailyLoss, AccountInfo } from '../DeskAccount';
import { DeskMarkets } from '../DeskMarkets';
import { pnlViewOf } from '../pnl-view';
import type { DeskOptions } from '../options-state';
import '../../../../../shared/charts.css';
import '../redesign-panels.css';
import { BookColumn } from '../PerpsChart';
import { Depth } from '../../summit/Depth';
import { useSummit } from '../../summit/summit-context';
import { PanelKeysProvider } from '../panel-keys';
import { withSettings } from '../layouts';
import { isRecent } from './panel-names';
import { lazyPart } from '../../../../../shared/lazy-room';

const DeskScanner = lazyPart(() => import('../DeskScanner').then((m) => ({ default: m.DeskScanner })));
const DeskAsset = lazyPart(() => import('../DeskAsset').then((m) => ({ default: m.DeskAsset })));
const OptionChain = lazyPart(() => import('../DeskOptions').then((m) => ({ default: m.OptionChain })));
const OptionPayoff = lazyPart(() => import('../DeskOptions').then((m) => ({ default: m.OptionPayoff })));
const AccountPnl = lazyPart(() => import('../DeskPnl').then((m) => ({ default: m.AccountPnl })));
const ClosedTrades = lazyPart(() => import('../DeskPnl').then((m) => ({ default: m.ClosedTrades })));
const VenueOrdersPanel = lazyPart(() => import('../../../orders/VenueOrders').then((m) => ({ default: m.VenueOrdersPanel })));
const SocialPanel = lazyPart(() => import('../DeskSocial').then((m) => ({ default: m.SocialPanel })));
const PaperOptionPositions = lazyPart(() => import('../PaperOptionPositions').then((m) => ({ default: m.PaperOptionPositions })));
const DepthTape = lazyPart(() => import('../../summit/DepthTape').then((m) => ({ default: m.DepthTape })));
export const ContractChart = lazyPart(() => import('../ContractChart').then((m) => ({ default: m.ContractChart })));

export const preloadPanelBodies = () =>
  Promise.all(
    [
      DeskScanner,
      DeskAsset,
      OptionChain,
      OptionPayoff,
      AccountPnl,
      ClosedTrades,
      VenueOrdersPanel,
      SocialPanel,
      PaperOptionPositions,
      DepthTape,
      ContractChart,
    ].map((part) => part.preload()),
  );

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
  const summit = useSummit();
  return panel.type === 'watchlist' ? (
    <PortalContainer container={layer}>
      <DeskMarkets
        status={parts.status}
        listing={parts.listing}
        perps={parts.perps}
        market={shown}
        choose={choose}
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
      {parts.kind === 'spot' ? null : (
        <Suspense fallback={null}>
          <PaperOptionPositions />
        </Suspense>
      )}
      {totalsHere}
      {parts.header}
      {parts.specs}
    </PanelKeysProvider>
  ) : panel.type === 'pnl' ? (
    <AccountPnl
      status={parts.status}
      owner={parts.owner}
      asset={collateralOf(parts.listing)}
      view={pnlViewOf(panel.settings.view)}
      showView={(view) => setDesk(withSettings(desk, panel.id, { view }))}
    />
  ) : panel.type === 'closed-trades' ? (
    <ClosedTrades status={parts.status} owner={parts.owner} perps={parts.perps} />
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
    <Suspense fallback={null}>
      <SocialPanel />
    </Suspense>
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
      {(layers) => {
        const column = { id: bookId, market: shown, venueName: parts.status.venue.displayName, layers };
        if (!summit)
          return <BookColumn {...column} only={panel.type === 'depth' ? 'book' : 'tape'} spot={shown.kind === 'spot' ? {} : undefined} />;
        return (
          <PortalContainer container={layer}>
            {panel.type === 'depth' ? (
              <Depth
                {...column}
                kept={panel.settings.depth}
                keep={(next) => setDesk(withSettings(desk, panel.id, { depth: { ...next } }))}
              />
            ) : (
              <Suspense fallback={null}>
                <DepthTape
                  {...column}
                  kept={panel.settings.tape}
                  keep={(next) => setDesk(withSettings(desk, panel.id, { tape: { ...next } }))}
                />
              </Suspense>
            )}
          </PortalContainer>
        );
      }}
    </WithLayers>
  ) : (
    <>
      {parts.ticket}
      {totalsHere}
    </>
  );
}

export const totalsHost = (desk: DeskWorkspaceV2) =>
  ['account', 'positions', 'order-entry', 'orders'].flatMap((type) => desk.panels.filter((panel) => panel.type === type))[0];

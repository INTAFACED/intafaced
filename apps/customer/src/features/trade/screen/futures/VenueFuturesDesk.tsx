import { ActionLimitWarning } from '../../account/AccountMode';
import { useMemo, useRef, useState } from 'react';
import { DeskTemplate, Skeleton } from '@intafaced/ui/lit/templates';
import { useVenueMarketStates, useVenueTickers, type VenueMarketStates } from '../../../../data';
import { isVerifyFirst } from '../../../../shared/api';
import '../desk/venue-widgets.css';
import { Button, Field } from '@intafaced/ui/lit';
import { parseAmount } from '../../../../shared/money';
import type { VenueMode } from '../../use-venue-mode';
import { publicMarkets, UnverifiedContext } from '../../venue/public-reads';
import { useVenueRead } from '../../venue/shared-read';
import { canonicalDecimal, draftId, isNotOffered, keys, type VenueMarket, type VenueUp } from '../../venue-api';
import {
  AsOfLine,
  OutcomeLine,
  ReadProblem,
  VENUE_POLL_MS,
  VenueFrame,
  VenueHeader,
  keepsDraft,
  useVenueApi,
  type ActionResult,
  type RunAction,
} from '../../venue/VenueKit';
import { useSaidForTheDesk } from '../../venue/read-problem';
import { venueCopy } from '../../venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { Contracts } from './DeskContracts';
import { GatedList } from './GatedList';
import { EmptyBook, EmptyChart, EmptyContract, EmptyTicket } from './EmptyDesk';
import { deskCopy } from './desk-copy';
import type { DeskFrame } from './desk-parts';

export { totalToCommit } from './VenueTicket';
export { closeMarketPrice, closeWorstPrice } from './close-prices';
export type { ChartLayers, DeskFrame, DeskKeys, DeskParts, SpotChart } from './desk-parts';
export { FrameHost, WithLayers } from './desk-layers';

export function VenueFuturesDesk({
  mode,
  symbol,
  frame,
}: {
  mode: Extract<VenueMode, { mode: 'on' }>;
  symbol: string | null;
  frame: DeskFrame;
}) {
  return (
    <VenueFrame mode={mode}>
      <Desk status={mode.status} requested={symbol} frame={frame} />
    </VenueFrame>
  );
}

function Desk({
  status,
  requested,
  frame,
}: {
  status: Extract<VenueMode, { mode: 'on' }>['status'];
  requested: string | null;
  frame: DeskFrame;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const markets = useVenueRead((signal) => venue.markets(signal), 'venue-markets', 5_000);
  const lastListing = useRef<VenueMarket[] | null>(null);
  if (markets.data) lastListing.current = markets.data.value;
  const kept = lastListing.current;
  const listing = markets.data?.value ?? (kept && markets.failure ? kept.map(withoutFigures) : null);
  const saidAbove = useSaidForTheDesk(markets.failure);
  if (!status.available) {
    return (
      <div data-testid="if-futures" className="lt-stack" data-venue="on">
        <p className="lt-callout lt-callout-bad" role="alert" data-testid="venue-down">
          {v('Venue unavailable', { detail: status.refusal.detail })}
        </p>
      </div>
    );
  }
  const perps = (listing ?? []).filter((m) => m.kind === 'perpetual');
  const down = markets.failure?.code === 'trade.venue.venue_down';
  const header = <VenueHeader status={status} title={t('Futures on venue')} />;
  const unread = !markets.data && !kept && markets.failure !== null && !isVerifyFirst(markets.failure);
  const alerts = (
    <>
      <ActionLimitWarning venueName={status.venue.displayName} />
      {down || markets.failure ? <ReadProblem failure={markets.failure} venueName={status.venue.displayName} /> : null}
      {markets.failure && !isVerifyFirst(markets.failure) && (unread || !saidAbove) ? (
        <MarketsUnread degraded={unread} reload={markets.reload} />
      ) : null}
    </>
  );
  if (listing && perps.length > 0)
    return (
      <div data-testid="if-futures" className="xd" data-venue="on">
        <Contracts status={status} listing={listing} perps={perps} requested={requested} header={header} alerts={alerts} frame={frame} />
      </div>
    );
  const refused = (
    <div data-testid="if-futures" className="lt-stack" data-venue="on">
      {header}
      {alerts}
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
  if (!markets.data && !markets.failure)
    return (
      <div data-testid="if-futures" className="lt-stack" data-venue="on">
        {alerts}
        <div role="status" aria-busy="true" data-testid="venue-markets-reading">
          <Skeleton shape="chart" />
        </div>
      </div>
    );
  if (!markets.data && markets.failure && isVerifyFirst(markets.failure))
    return <UnverifiedDesk status={status} requested={requested} frame={frame} header={header} refused={refused} />;
  if (!markets.data)
    return (
      <PublicListingDesk
        status={status}
        requested={requested}
        frame={frame}
        header={header}
        alerts={alerts}
        refused={
          <div data-testid="if-futures" className="lt-stack" data-venue="on">
            {alerts}
            <GatedList status={status} />
          </div>
        }
      />
    );
  return refused;
}

function MarketsUnread({ degraded, reload }: { degraded: boolean; reload: () => void }) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <div className="vr-problem lt-row" role="status" data-testid="venue-markets-unread">
      <p className="lt-quiet">{t(degraded ? 'Markets unread degraded' : 'Markets unread kept')}</p>
      <Button tone="secondary" onClick={reload} data-testid="venue-markets-retry">
        {t('Markets try again')}
      </Button>
    </div>
  );
}

function PublicListingDesk({
  status,
  requested,
  frame,
  header,
  alerts,
  refused,
}: {
  status: VenueUp;
  requested: string | null;
  frame: DeskFrame;
  header: React.ReactNode;
  alerts: React.ReactNode;
  refused: React.ReactNode;
}) {
  const states = useVenueMarketStates();
  const tickers = useVenueTickers();
  if (states.status === 'loading')
    return (
      <div data-testid="if-futures" className="lt-stack" data-venue="on">
        {alerts}
        <div role="status" aria-busy="true" data-testid="venue-markets-reading">
          <Skeleton shape="chart" />
        </div>
      </div>
    );
  const listing = states.status === 'ready' ? publicMarkets(states.data, tickers.status === 'ready' ? tickers.data : null) : [];
  const perps = listing.filter((m) => m.kind === 'perpetual');
  if (perps.length === 0) return refused;
  return (
    <div data-testid="if-futures" className="xd" data-venue="on" data-listing="public">
      <Contracts
        status={status}
        listing={listing}
        perps={perps}
        requested={requested}
        header={header}
        alerts={alerts}
        frame={frame}
        ordersWait
      />
    </div>
  );
}

function UnverifiedDesk({
  status,
  requested,
  frame,
  header,
  refused,
}: {
  status: VenueUp;
  requested: string | null;
  frame: DeskFrame;
  header: React.ReactNode;
  refused: React.ReactNode;
}) {
  const states = useVenueMarketStates();
  const tickers = useVenueTickers();
  if (states.status === 'loading')
    return (
      <div role="status" aria-busy="true">
        <Skeleton shape="chart" />
      </div>
    );
  const listing = states.status === 'ready' ? publicMarkets(states.data, tickers.status === 'ready' ? tickers.data : null) : [];
  const perps = listing.filter((m) => m.kind === 'perpetual');
  if (perps.length === 0) return refused;
  return (
    <UnverifiedContext.Provider value="verify">
      <div data-testid="if-futures" className="xd" data-venue="on">
        <Contracts status={status} listing={listing} perps={perps} requested={requested} header={header} alerts={null} frame={frame} />
      </div>
    </UnverifiedContext.Provider>
  );
}

export function SignedOutVenueDesk({
  states,
  requested,
  frame,
}: {
  states: VenueMarketStates;
  requested: string | null;
  frame: DeskFrame;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const status = useMemo(() => publicStatusOf(states), [states]);
  const tickers = useVenueTickers();
  const listing = publicMarkets(states, tickers.status === 'ready' ? tickers.data : null);
  const perps = listing.filter((m) => m.kind === 'perpetual');
  if (perps.length === 0) return <NoPublicContract />;
  return (
    <VenueFrame mode={{ mode: 'on', status, reload: () => undefined }}>
      <UnverifiedContext.Provider value="sign-in">
        <div data-testid="if-futures" className="xd" data-venue="public">
          <Contracts
            status={status}
            listing={listing}
            perps={perps}
            requested={requested}
            header={<VenueHeader status={status} title={t('Futures on venue')} />}
            alerts={null}
            frame={frame}
          />
        </div>
      </UnverifiedContext.Provider>
    </VenueFrame>
  );
}

function NoPublicContract() {
  const { t } = deskCopy.useCopy();
  return (
    <div data-screen="futures" data-venue="public">
      <DeskTemplate
        title={t('Futures desk')}
        mode="pro"
        state={{ kind: 'ready' }}
        instrument={<EmptyContract />}
        chart={<EmptyChart />}
        book={<EmptyBook />}
        ticket={<EmptyTicket signIn />}
      />
    </div>
  );
}

function publicStatusOf(states: VenueMarketStates): VenueUp {
  const { venue, test, label } = states.value;
  return {
    enabled: true,
    available: true,
    venue: { id: venue.id, displayName: venue.displayName, proofLevel: test ? 'simulator' : 'live' },
    test,
    ...(label ? { label } : {}),
    chainId: null,
    builder: null,
  };
}

function withoutFigures(market: VenueMarket): VenueMarket {
  return {
    ...market,
    mark: { known: false },
    funding: { known: false },
    feed: { known: false },
    ...(market.openInterest ? { openInterest: { known: false } } : {}),
    ...(market.priceBand ? { priceBand: { known: false } } : {}),
  };
}

export function MarketMarginStep({ market, owner, run }: { market: VenueMarket; owner: string; run: RunAction }) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const read = useVenueRead((signal) => venue.marketMargin(owner, market.symbol, signal), `mm:${owner}:${market.symbol}`, VENUE_POLL_MS);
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
  const refused = isNotOffered(read.failure);
  return (
    <section className="lt-panel" aria-label={t('Market margin')} data-testid="venue-market-margin">
      <h2 className="lt-panel-title">{t('Market margin')}</h2>
      <p data-testid="venue-market-margin-note">{t('Market margin note', { name: rule.name, symbol: market.symbol })}</p>
      {refused ? (
        <p className="lt-quiet" data-line="not-published">
          {t('Market margin not published')}
        </p>
      ) : (
        <ReadProblem failure={read.failure} venueName={rule.name} />
      )}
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
      <AsOfLine of={read.data} />
      {read.data ? (
        <>
          <Field
            label={t('Market margin amount', { asset: rule.collateralAsset })}
            aria-label={t('Market margin amount', { asset: rule.collateralAsset })}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Button tone="secondary" onClick={() => void move('into_market')}>
            {t('Market margin in')}
          </Button>
          <Button tone="secondary" onClick={() => void move('out_of_market')}>
            {t('Market margin out')}
          </Button>
        </>
      ) : null}
      {problem ? (
        <p className="lt-callout lt-callout-bad" role="alert">
          {problem}
        </p>
      ) : null}
      <OutcomeLine result={result} owner={owner} />
    </section>
  );
}

import { ActionLimitWarning } from '../../../features/trade';
import { useRef, useState } from 'react';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { useVenueMarketStates, useVenueTickers } from '../../../data';
import { isVerifyFirst } from '../../../shared/api';
import '../desk/venue-widgets.css';
import { Button } from '@intafaced/ui/lit';
import { parseAmount } from '../../../shared/money';
import type { VenueMode } from '../../../features/trade/use-venue-mode';
import { publicMarkets, UnverifiedContext } from '../../../features/trade/venue/public-reads';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import {
  canonicalDecimal,
  draftId,
  keys,
  leverageBpsOf,
  leverageTimes,
  type VenueMarginMode,
  type VenueMarket,
  type VenueUp,
} from '../../../features/trade/venue-api';
import {
  AsOfLine,
  OutcomeLine,
  ReadProblem,
  TestMark,
  VENUE_POLL_MS,
  VenueFrame,
  VenueHeader,
  keepsDraft,
  useVenueApi,
  type ActionResult,
  type RunAction,
} from '../../../features/trade/venue/VenueKit';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { Contracts } from './DeskContracts';
import { GatedList } from './GatedList';
import type { DeskFrame } from './desk-parts';

export { percentOf, totalToCommit } from './VenueTicket';
export { closeMarketPrice, closeWorstPrice } from './VenueBlotter';
export type { AccountNow, ChartLayers, DeskFrame, DeskKeys, DeskParts, SpotChart } from './desk-parts';
export { FrameHost, WithLayers } from './desk-layers';

const MODES: readonly VenueMarginMode[] = ['isolated', 'cross'];

/** The futures desk in venue mode: every perpetual the venue lists, on the customer's own venue account. */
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
      {markets.failure && !isVerifyFirst(markets.failure) ? <MarketsUnread degraded={unread} reload={markets.reload} /> : null}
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

/**
 * The markets read's failure, said plainly with Try again. `degraded`: nothing was kept from an earlier answer, so
 * the desk stands on the venue's public market list (PublicListingDesk), its positions, orders, Close and Cancel kept, and
 * new orders wait for the list.
 */
function MarketsUnread({ degraded, reload }: { degraded: boolean; reload: () => void }) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <div className="lt-row" role="status" data-testid="venue-markets-unread">
      <p className="lt-quiet">{t(degraded ? 'Markets unread degraded' : 'Markets unread kept')}</p>
      <Button tone="secondary" onClick={reload} data-testid="venue-markets-retry">
        {t('Markets try again')}
      </Button>
    </div>
  );
}

/**
 * The desk whose own markets read failed with nothing kept: the frame drawn from the venue's public market list
 * (`/venue/market-states`, the specs alone), so the positions and open orders stay with their Close and Cancel keys, and
 * the ticket waits for the full list. `refused` while the public list doesn't answer either.
 */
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

/**
 * The desk for a person who has not verified their identity: the venue's public markets, chart and book, with trading closed
 * and verification as the next step. `refused` while the public markets don't answer.
 */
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
    <UnverifiedContext.Provider value={true}>
      <div data-testid="if-futures" className="xd" data-venue="on">
        <Contracts status={status} listing={listing} perps={perps} requested={requested} header={header} alerts={null} frame={frame} />
      </div>
    </UnverifiedContext.Provider>
  );
}

/** A market with every live figure taken out: its specs alone, for a desk whose markets read has gone stale. */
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

/**
 * The margin account a market's deployer keeps for it, apart from the main account (J-derivatives-27 #7): its name,
 * collateral asset and margin mode as the deployer set them, the person's balance in it as the venue reports it, and a
 * move in or out that the person's own wallet signs on the main account. Nothing moves without that signature.
 */
export function MarketMarginStep({ market, owner, run, test }: { market: VenueMarket; owner: string; run: RunAction; test: boolean }) {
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
      <AsOfLine of={read.data} />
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
export function MarginStep({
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
  const current = useVenueRead((signal) => venue.leverage(owner, market.symbol, signal), `lev:${owner}:${market.symbol}`, VENUE_POLL_MS);
  const [mode, setMode] = useState<VenueMarginMode>(market.marginModes[0] ?? 'isolated');
  const [times, setTimes] = useState('10');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const draft = useRef(draftId());

  const cap = market.maxLeverageBps;
  const typed = Number(times);
  const typedBps = Number.isInteger(typed) && typed >= 1 ? leverageBpsOf(typed) : null;

  async function sign() {
    setProblem(null);
    setResult(null);
    if (typedBps === null) return setProblem(t('Leverage whole'));
    const bps = typedBps;
    // Above the cap the venue publishes for this market: refused here, naming the cap, before a session, the wallet or
    // the venue is asked. The venue's prepare still refuses it on its face if the cap moved since it was read.
    if (cap !== null && bps > cap)
      return setProblem(
        t('Leverage above cap', { times: String(leverageTimes(bps)), cap: String(leverageTimes(cap)), symbol: market.symbol }),
      );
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
      <p className="lt-hint" data-line="cap" data-testid="venue-leverage-cap">
        {cap === null
          ? t('Leverage cap none', { symbol: market.symbol })
          : t('Leverage cap', { times: String(leverageTimes(cap)), symbol: market.symbol })}
      </p>
      {typedBps !== null && (cap === null || typedBps <= cap) ? (
        <MarginDifference owner={owner} symbol={market.symbol} leverageBps={typedBps} mode={mode} />
      ) : null}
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

/**
 * What signing this leverage would do to the open position's margin on this market, by the venue's own rule, stated
 * before anything is signed (J-derivatives-05 #4). With no open position no margin moves, and nothing is shown; a venue
 * that states no difference says so.
 */
function MarginDifference({
  owner,
  symbol,
  leverageBps,
  mode,
}: {
  owner: string;
  symbol: string;
  leverageBps: number;
  mode: VenueMarginMode;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const read = useVenueRead(
    (signal) => venue.leverageChange(owner, { symbol, leverageBps, marginMode: mode }, signal),
    `levchg:${owner}:${symbol}:${mode}:${leverageBps}`,
    VENUE_POLL_MS,
  );
  if (read.failure)
    return read.failure.code === 'trade.venue.not_offered' ? (
      <p className="lt-hint" data-testid="venue-leverage-difference" data-line="no-difference">
        {t('Leverage no difference', { symbol })}
      </p>
    ) : null;
  const change = read.data?.value;
  if (!change || /^0(\.0*)?$/.test(change.positionSize)) return null;
  const diff = change.difference;
  return (
    <div data-testid="venue-leverage-difference">
      <dl>
        <dt>{t('Leverage margin now')}</dt>
        <dd className="lt-num" data-line="margin-now">
          {change.marginNow}
        </dd>
        <dt>{t('Leverage margin after', { times: String(leverageTimes(change.leverageBps)) })}</dt>
        <dd className="lt-num" data-line="margin-after">
          {change.marginAfter}
        </dd>
      </dl>
      <p data-line="difference" data-difference={diff}>
        {/^0(\.0*)?$/.test(diff)
          ? t('Leverage margin same')
          : diff.startsWith('-')
            ? t('Leverage margin released', { amount: diff.slice(1) })
            : t('Leverage margin posted', { amount: diff })}
      </p>
    </div>
  );
}

/** A position line in the chart's words: "Long 0.25 · +285.00", "Stop −260.00", "Target +890.00", "Liquidation, est.". */

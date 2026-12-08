import { displayAmount } from '../../../shared/money';
import {
  leverageTimes,
  type MaybeKnown,
  type VenueMarket,
  type VenueMarketEvent,
  type VenueSession,
} from '../../../features/trade/venue-api';
import { Known, TestMark, word } from '../../../features/trade/venue/VenueKit';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { venueSelfTrade } from '../desk/venue-desk';
import { useApi } from '../../../features/session';
import { readRateCosts } from '../../../features/developers';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import { useResource } from '../../../shared/resource';
import { intervalText } from './venue-funding-logic';
import { percentOf } from './percent-digits';
import { stepAt } from '../perps/price-step';
import { localeTime } from '@intafaced/i18n/display';

function builderDeployed(market: VenueMarket): boolean {
  return market.listedBy.known && market.listedBy.value.kind === 'hip3';
}

/** The contract's fixed specs: family, settle asset, sizes, max leverage, mark and funding. */
export function ContractStrip({ market, test }: { market: VenueMarket; test: boolean }) {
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
          <dd data-testid="venue-family">{t(builderDeployed(market) ? 'family_builder_perpetual' : 'family_perpetual')}</dd>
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
          <dd className="lt-num" data-testid="venue-tick-size">
            <TickSize market={market} />
          </dd>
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
    limit.windowMs % 1000 === 0
      ? t('window_seconds', { count: String(limit.windowMs / 1000) })
      : t('window_ms', { count: String(limit.windowMs) });
  return (
    <dd data-testid="venue-order-rate" data-state="edge" data-max={limit.max} data-window-ms={limit.windowMs}>
      {t('rate_edge', { count: String(limit.max), window })}
    </dd>
  );
}

/**
 * The market's own published rules, read from the venue (J-derivatives-21 #1, #4): who lists it, the oracle and mark
 * rules it is priced by, its trading hours, and its price feed's state with the venue's rule while it is stale. Each is
 * the venue's text as published, or "not published by this venue"; nothing here is ours, and nothing claims a
 * protection the venue does not give.
 */
export function MarketRules({ market, venueName, test }: { market: VenueMarket; venueName: string; test: boolean }) {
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
      {market.session.known ? (
        <SessionRules session={market.session.value} symbol={market.symbol} venueName={venueName} />
      ) : builderDeployed(market) ? (
        <SessionUnknown symbol={market.symbol} venueName={venueName} />
      ) : null}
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

function SessionUnknown({ symbol, venueName }: { symbol: string; venueName: string }) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <div data-testid="venue-session" data-state="unknown">
      <p role="status" data-testid="venue-session-unknown">
        {t('Session unknown notice', { venue: venueName, symbol })}
      </p>
      <dl className="lt-kv">
        <div>
          <dt>{t('Home market')}</dt>
          <dd data-testid="venue-home-market">{t('Not published')}</dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * A stock perpetual's home market, read from the venue (J-derivatives-27 #4): whether it is open now, and the venue's own
 * off-hours mode, band, leverage, reopen time and refusal rule, each in its words or "not published by this venue".
 */
function SessionRules({ session, symbol, venueName }: { session: VenueSession; symbol: string; venueName: string }) {
  const { timeZone } = usePreferences();
  const { t } = futuresVenueCopy.useCopy();
  const text = (value: MaybeKnown<string>) => (value.known ? value.value : t('Not published'));
  const closed = session.state !== 'open';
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
              <time dateTime={session.reopensAt}>{stamp(session.reopensAt, timeZone)}</time>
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
 * The market's finest tick and, where the venue caps a price's significant figures, that cap and the step it leaves at
 * the mark: a tick alone reads finer than the venue takes.
 */
function TickSize({ market }: { market: VenueMarket }) {
  const { t } = futuresVenueCopy.useCopy();
  const figures = market.priceSignificantFigures;
  if (!figures) return <>{market.tickSize}</>;
  const mark = market.mark.known ? market.mark.value : null;
  const step = stepAt(market.tickSize, figures, mark);
  return (
    <>
      {step === null || mark === null
        ? t('Tick size figures', { tick: market.tickSize, count: String(figures) })
        : t('Tick size figures at mark', { tick: market.tickSize, count: String(figures), step, mark: displayAmount(mark) })}
    </>
  );
}

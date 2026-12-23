import { displayAmount } from '../../../../shared/money';
import { priceAtTick } from '../../venue/own-step';
import { leverageTimes, type MaybeKnown, type VenueMarket, type VenueMarketEvent, type VenueSession } from '../../venue-api';
import { Known, word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { futuresVenueCopy } from './venue-copy';
import { venueSelfTrade } from '../desk/venue-desk';
import { useApi } from '../../../session';
import { readRateCosts } from '../../../developers';
import { usePreferences } from '../../../../shared/preferences';
import { clockTime, stamp } from '../../../../shared/time';
import { useResource } from '../../../../shared/resource';
import { usePublicStep } from '../../venue/public-reads';
import { usePublicState } from '../../venue/public-figures';
import { intervalText } from './venue-funding-logic';
import { percentOf } from './VenueTicket';
import { stepAt } from '../perps/price-step';
import { Stamp } from '../../../../shared/Stamp';
import { deskName } from '../../venue/desk-name';

const HOUR_SECONDS = 3_600;

function builderDeployed(market: VenueMarket): boolean {
  return market.listedBy.known && market.listedBy.value.kind === 'hip3';
}

export function ContractStrip({ market }: { market: VenueMarket }) {
  const { timeZone } = usePreferences();
  const { t } = futuresVenueCopy.useCopy();
  const funding = market.funding.known ? market.funding.value : null;
  return (
    <section className="lt-panel" aria-label={t('Contract strip')} data-testid="venue-contract-strip">
      <h2 className="lt-panel-title">{deskName(market.symbol)}</h2>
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
              ? t('Contract size value', { size: market.contractSize.value, base: deskName(market.baseAsset) })
              : t('Not published')}
          </dd>
        </div>
        <div>
          <dt>{t('Lot size')}</dt>
          <dd className="lt-num">{t('Lot size value', { lot: market.lotSize, base: deskName(market.baseAsset) })}</dd>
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
            {market.mark.known ? priceAtTick(market.mark.value, market.tickSize) : t('Not published')}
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
                  {clockTime(funding.nextFundingAt, timeZone)}
                </time>
              </>
            ) : (
              t(!market.funding.known && market.funding.unread ? 'Funding unread' : 'Not published')
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

const REST_OF_RULES = { 'sign-in': 'Rest of rules sign-in', verify: 'Rest of rules verify', unread: 'Rest of rules unread' } as const;

export function PublicRules({ market, venueName }: { market: VenueMarket; venueName: string }) {
  const { t } = futuresVenueCopy.useCopy();
  const state = usePublicState(market.symbol);
  const step = usePublicStep() ?? 'unread';
  const facts = [
    { name: t('Settle asset'), value: market.quoteAsset },
    { name: t('Lot size'), value: t('Lot size value', { lot: market.lotSize, base: deskName(market.baseAsset) }) },
    { name: t('Tick size'), value: market.tickSize },
    { name: t('Max leverage'), value: market.maxLeverageBps === null ? null : `${leverageTimes(market.maxLeverageBps)}x` },
    { name: t('Mark price'), value: market.mark.known ? priceAtTick(market.mark.value, market.tickSize) : null },
    {
      name: t('Funding'),
      value: state?.funding1h ? t('Funding rate value', { percent: percentOf(state.funding1h), every: intervalText(HOUR_SECONDS) }) : null,
    },
    { name: t('Open interest'), value: state?.openInterest ? `${displayAmount(state.openInterest)} ${market.quoteAsset}` : null },
  ];
  return (
    <section className="lt-panel" aria-label={t('Contract strip')} data-testid="venue-public-rules">
      <h2 className="lt-panel-title">{deskName(market.symbol)}</h2>
      <dl className="lt-kv">
        {facts.map(({ name, value }) =>
          value === null ? null : (
            <div key={name}>
              <dt>{name}</dt>
              <dd className="lt-num">{value}</dd>
            </div>
          ),
        )}
      </dl>
      {market.session.known ? <SessionRules session={market.session.value} symbol={market.symbol} venueName={venueName} /> : null}
      <p className="lt-quiet" data-testid="venue-rest-of-rules" data-step={step}>
        {t(REST_OF_RULES[step], { symbol: deskName(market.symbol) })}
      </p>
    </section>
  );
}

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

function openInterestCapNote(market: VenueMarket, t: ReturnType<typeof futuresVenueCopy.useCopy>['t']): string {
  const cap = market.openInterest?.known ? market.openInterest.value.capNotional : undefined;
  if (cap === undefined) return t('Open interest no cap');
  return cap.known ? t('Open interest cap worth', { cap: displayAmount(cap.value), quote: market.quoteAsset }) : t('Not published');
}

export function MarketRules({ market, venueName }: { market: VenueMarket; venueName: string }) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const text = (value: MaybeKnown<string>) => (value.known ? value.value : t('Not published'));
  const feed = market.feed.known ? market.feed.value : null;
  const selfTrade = venueSelfTrade(market);
  return (
    <section className="lt-panel" aria-label={t('Market rules', { symbol: deskName(market.symbol) })} data-testid="venue-market-rules">
      <h2 className="lt-panel-title">{t('Market rules', { symbol: deskName(market.symbol) })}</h2>
      {feed?.state === 'stale' ? (
        <p role="status" data-testid="venue-feed-stale">
          {t('Feed stale notice', {
            venue: venueName,
            symbol: deskName(market.symbol),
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
                  <Stamp at={feed.lastOracleUpdateAt} />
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
                {t('Open interest value', { size: market.openInterest.value.size, base: deskName(market.baseAsset) })}
              </dd>
            </div>
            <div>
              <dt>{t('Open interest cap')}</dt>
              <dd className="lt-num" data-testid="venue-open-interest-cap">
                {market.openInterest.value.capSize === null
                  ? openInterestCapNote(market, t)
                  : market.listedBy.known && market.listedBy.value.kind === 'venue'
                    ? t('Open interest venue cap value', { cap: market.openInterest.value.capSize, base: deskName(market.baseAsset) })
                    : t('Open interest cap value', { cap: market.openInterest.value.capSize, base: deskName(market.baseAsset) })}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      {market.session.known ? (
        <SessionRules session={market.session.value} symbol={market.symbol} venueName={venueName} />
      ) : builderDeployed(market) ? (
        <SessionUnknown symbol={market.symbol} venueName={venueName} hoursKnown={market.tradingHours.known} />
      ) : null}
      {market.lastEvent?.known ? <MarketEvent event={market.lastEvent.value} symbol={market.symbol} venueName={venueName} /> : null}
    </section>
  );
}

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
            {t('event_deployer_halt', { venue: venueName, symbol: deskName(symbol), at: event.eventAt, price: event.settlementPrice })}
          </p>
          <p data-testid="venue-market-event-state">
            {event.reopenedAt === null
              ? t('event_halt_open', { symbol: deskName(symbol) })
              : t('event_halt_reopened', { symbol: deskName(symbol), reopened: event.reopenedAt })}
          </p>
        </>
      ) : (
        <p data-testid="venue-market-event-words">
          {t('event_split', {
            venue: venueName,
            symbol: deskName(symbol),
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

function SessionUnknown({ symbol, venueName, hoursKnown }: { symbol: string; venueName: string; hoursKnown: boolean }) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <div data-testid="venue-session" data-state="unknown">
      <p role="status" data-testid="venue-session-unknown">
        {t(hoursKnown ? 'Session unknown today notice' : 'Session unknown notice', { venue: venueName, symbol: deskName(symbol) })}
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

function SessionRules({ session, symbol, venueName }: { session: VenueSession; symbol: string; venueName: string }) {
  const { timeZone } = usePreferences();
  const { t } = futuresVenueCopy.useCopy();
  const text = (value: MaybeKnown<string>) => (value.known ? value.value : t('Not published'));
  const closed = session.state !== 'open';
  const by = session.schedule?.publishedBy;
  const homeState = closed ? 'session_off_hours' : 'session_open';
  return (
    <div data-testid="venue-session" data-state={session.state}>
      {closed ? (
        <p role="status" data-testid="venue-off-hours">
          {by === undefined
            ? t('Off-hours notice', {
                venue: venueName,
                home: session.homeMarket,
                symbol: deskName(symbol),
                rule: text(session.offHoursRule),
              })
            : t('Off-hours scheduled notice', { venue: venueName, home: session.homeMarket, symbol: deskName(symbol), by })}
        </p>
      ) : null}
      <dl className="lt-kv">
        <div>
          <dt>{t('Home market')}</dt>
          <dd data-testid="venue-home-market">
            {by === undefined ? t(homeState, { home: session.homeMarket }) : t(`${homeState}_scheduled`, { home: session.homeMarket, by })}
          </dd>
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

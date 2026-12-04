// volt-room: /home
import { Suspense, useMemo } from 'react';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, ChevronRight, Eye, EyeOff, QrCode, Send, TrendingUp } from 'lucide-react';
import { ActionButton, ActionRow, Button, Fold, PageColumn, PageGrid, Surface } from '@intafaced/ui/lit';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { commandCopy } from './command-copy';
import { standingCopy } from '../../money';
import { ValueChart, ValueRanges, useValueRange } from './ValueChart';
import { AgentSection, LevelsSection, OpenPositions } from './HomeRail';
import { HomeMarkets } from './HomeMarkets';
import { clockTime } from './clock';
import { homeCopy } from './copy';
import {
  computeMovers,
  dec,
  fmtChangeLine,
  isHiddenPath,
  useActivity,
  useFavorites,
  listedCount,
  useMarketCatalogue,
  useMovers,
  moneyUnitOf,
  useHomePortfolio,
  DerivedTotalTag,
  useSparklines,
  type Loadable,
  type HomePortfolio,
} from './deps';
import { balanceRefusal } from './balance-refusal';
import { ChangeText, HeroFigure, StateBlock } from './volt-parts';
import { listings, topCards, topMovers, withPerpetuals } from './select';
import { GetStarted, NextStepHead } from './GetStarted';
import { RecentActivity } from './RecentActivity';
import { useRecentActivityLimit } from './recent-activity-limit';
import { classifyRefusal } from '../../../data/refusal-codes';
import { StandingFigure, StandingScope, StandingSpendable, useHomeStanding, useLaunchVenue } from './HomeStanding';
import { useNeedsYou, WorkList } from './WorkList';
import { TotalFigure, TotalUnitNote } from './TotalFigure';
import { HOME_LINKS } from './links';
import { useStartedTile } from './started-data';

import { CustomiseHome } from './CustomiseHome';
import { HomeNotices } from './Notices';
import { HomeInbox } from './HomeInbox';
import { BackupReminder } from './BackupReminder';
import { useHomeLayout } from './tiles-data';
import { shownTiles, type HomeTileId } from './tiles';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { lazyRoom } from '../../../shared/lazy-room';
import { TestBuildTag } from './TestBuildTag';
import { useSession } from '../../session';
import './home-desk.css';

// Pro Home carries Trade's client; Simple Home (the default) does not load it.
const HomePro = lazyRoom(() => import('./HomePro').then((module) => ({ default: module.HomePro })));

/**
 * Simple Home's keys (the owner's Home A): Deposit leads as the one main key, then Withdraw, Convert and Trade. An empty
 * account gets what it can do first (Deposit, Receive, Buy); a paused account only Receive.
 */
const ACTIONS = [
  { label: 'Deposit', href: HOME_LINKS.deposit, icon: ArrowDownToLine },
  { label: 'Withdraw', href: '/uc/withdraw', icon: ArrowUpFromLine },
  { label: 'Convert', href: '/trade/convert', icon: ArrowLeftRight },
  { label: 'Trade', href: '/trade/buy', icon: TrendingUp },
  { label: 'Buy', href: '/trade/buy', icon: TrendingUp },
  { label: 'Send', href: '/pay/send', icon: Send },
  { label: 'Receive', href: '/pay/receive', icon: QrCode },
] as const;

type ActionLabel = (typeof ACTIONS)[number]['label'];

/** Which keys make sense for the account: nothing to spend, nothing to trade, or a paused account. */
type ActionMode = 'normal' | 'empty' | 'noMarkets' | 'emptyNoMarkets' | 'refused';
const ACTIONS_FOR: Record<ActionMode, readonly ActionLabel[]> = {
  normal: ['Deposit', 'Withdraw', 'Convert', 'Trade'],
  empty: ['Deposit', 'Receive', 'Buy'],
  noMarkets: ['Deposit', 'Withdraw', 'Send', 'Receive'],
  emptyNoMarkets: ['Deposit', 'Receive'],
  refused: ['Receive'],
};

function ActionKeys({ loading, mode, mainElsewhere = false }: { loading: boolean; mode: ActionMode; mainElsewhere?: boolean }) {
  const { t } = commandCopy.useCopy();
  const live = ACTIONS_FOR[mode]
    .map((label) => ACTIONS.find((action) => action.label === label)!)
    .filter((action) => !isHiddenPath(action.href.split('?')[0]!));
  return (
    <nav data-testid="home-actions" aria-label={t('Trade')} data-count={live.length}>
      {loading ? (
        <Skeleton shape="keys" count={4} />
      ) : (
        <ActionRow>
          {live.map((action, index) => {
            const Icon = action.icon;
            return (
              <ActionButton
                key={action.label}
                icon={<Icon />}
                label={t(action.label)}
                primary={index === 0 && mode !== 'refused' && !mainElsewhere}
                href={action.href}
              />
            );
          })}
        </ActionRow>
      )}
    </nav>
  );
}

/** The one disclosure behind the info key beside the total: closed by default, its lines kept in the page. */

/** The rule the total follows, first inside "How this is worked out". */
function HowLead() {
  const { t } = homeCopy.useCopy();
  return <p className="lt-hint">{t('Total value rule')}</p>;
}

/** Today's change in the launch model: the same valuation as the total, from price moves. Nothing when it isn't known. */
function StandingChange({ hidden }: { hidden: boolean }) {
  const { t } = commandCopy.useCopy();
  const standing = useHomeStanding();
  const valuation = standing?.valuation ?? null;
  if (!standing || standing.totalUsd === null) return null;
  if (!valuation || valuation.change24hUsd === null)
    return (
      <p data-testid="home-change" className="hm-change">
        <span className="lt-hint">{t('Change not known')}</span>
      </p>
    );
  return (
    <p data-testid="home-change" className="hm-change">
      <ChangeText value={fmtChangeLine(valuation.change24hUsd, valuation.change24hPct)} hidden={hidden} suffix={t('today')} />
    </p>
  );
}

function Balance({ portfolio, hidden }: { portfolio: Loadable<HomePortfolio>; hidden: boolean }) {
  const standing = standingCopy.useCopy();
  const { t } = homeCopy.useCopy();
  const { timeZone, displayCurrency } = usePreferences();

  if (portfolio.status === 'loading')
    return (
      <div aria-busy="true" aria-label={t('Est. total value')}>
        <div data-testid="home-total">
          <Skeleton shape="figure" />
        </div>
        <div data-testid="home-change">
          <Skeleton shape="text" count={1} />
        </div>
      </div>
    );

  if (portfolio.status === 'error')
    return <StateBlock kind="error" title={t('Couldn’t load your balance')} onRetry={portfolio.retry} retryLabel={t('Try again')} />;

  if (portfolio.status === 'refused') {
    // The raw service code never reaches the screen: only a short reference a customer can quote to support.
    const copy = balanceRefusal(portfolio.code);
    return <StateBlock kind="refused" title={copy.title} body={copy.body} code={copy.reference} action={copy.action} />;
  }

  const empty = portfolio.status === 'empty' || portfolio.data.holdings.length === 0;
  if (empty)
    return (
      <>
        <div data-testid="home-total">
          {/* The balance call answered with no assets, so zero is correct here and only here. */}
          <HeroFigure value="0.00" decimals={2} prefix="$" hidden={hidden} />
        </div>
        <p data-testid="home-note" className="lt-hint">
          {t('No crypto yet')}
        </p>
        <Fold title={standing.t('Worked out')} data-testid="home-worked-out">
          <HowLead />
        </Fold>
      </>
    );

  const data = portfolio.data;
  const since = data.windowStart ?? null;
  const changeLabel =
    since !== null
      ? t('Since {time}', { time: clockTime(since, timeZone) })
      : data.source === 'derived'
        ? t('Today, from price moves')
        : t('Today');
  const unpriced = data.unpriced.length;
  // A cash-only account has no price moves: "$0.00 (0.00%) Today" would say nothing (critic M9).
  const hasCrypto = (dec(data.cryptoUsd) ?? 0n) > 0n;
  return (
    <>
      <div data-testid="home-total" className="lt-actions">
        <TotalFigure data={data} displayCurrency={displayCurrency} hidden={hidden} pro={false} />
        <TestBuildTag />
      </div>
      {data.change24hUsd !== null && hasCrypto ? (
        <p data-testid="home-change">
          <ChangeText value={fmtChangeLine(data.change24hUsd, data.change24hPct)} hidden={hidden} suffix={changeLabel} />
        </p>
      ) : null}
      <TotalUnitNote data={data} displayCurrency={displayCurrency} hidden={hidden} className="lt-hint" testId="home-note" />
      <Fold title={standing.t('Worked out')} data-testid="home-worked-out">
        <HowLead />
        {data.source === 'derived' ? (
          <p className="lt-hint">
            {t('Today change rule')} <DerivedTotalTag source={data.source} className="lt-hint" />
          </p>
        ) : null}
        {unpriced > 0 ? (
          <p data-testid="home-unpriced-note" className="lt-hint">
            {unpriced === 1 ? t('Asset not counted') : t('Assets not counted', { count: unpriced })}{' '}
            {t('Not counted list', { assets: data.unpriced.join(', ') })}
          </p>
        ) : null}
      </Fold>
    </>
  );
}

/**
 * Simple Home (UI-SPEC 5.1): the owner's Home A, arranged on every build as the desk of docked panels the owner picked
 * (home-desk.css). Pro mode draws `HomePro` instead; see `Home` below.
 */
function HomeSimple() {
  const { t } = homeCopy.useCopy();
  const command = commandCopy.useCopy();
  const { hideBalances, displayCurrency } = usePreferences();
  const portfolio = useHomePortfolio(moneyUnitOf(displayCurrency));
  // The one markets catalogue, as Markets reads it: with the venue on, its markets at its prices.
  const catalogue = useMarketCatalogue();
  const { markets, perpetuals, tickers, source } = catalogue;
  const ownMovers = useMovers(6);
  const { userId } = useSession();
  const activity = useActivity();
  const activityLimit = useRecentActivityLimit();
  // The launch model: with the user-venue door on, the total is where the person stands, as Assets shows it.
  const launch = useLaunchVenue();
  const { favorites } = useFavorites(userId);

  const spot = useMemo(() => (markets.status === 'ready' ? listings(markets.data) : []), [markets]);
  const openPerpetuals = useMemo(
    () => (perpetuals.status === 'ready' && !isHiddenPath('/trade/futures') ? perpetuals.data.filter((market) => market.orderable) : []),
    [perpetuals],
  );
  const all = useMemo(() => withPerpetuals(spot, openPerpetuals), [spot, openPerpetuals]);
  const tickerData = tickers.status === 'ready' ? tickers.data : undefined;
  const favoriteItems = useMemo(() => {
    const orderable = markets.status === 'ready' ? markets.data.filter((market) => market.orderable) : [];
    return favorites.flatMap((symbol) => {
      const market = orderable.find((candidate) => candidate.symbol === symbol);
      if (market) return [{ base: market.base, symbol, market }];
      const perpetual = openPerpetuals.find((candidate) => candidate.symbol === symbol);
      return perpetual ? [{ base: perpetual.base, symbol, market: perpetual, perp: true }] : [];
    });
  }, [markets, openPerpetuals, favorites]);
  const popular = favoriteItems.length === 0;
  // Popular on Home A's table: the busiest markets.
  const popularRows = useMemo(() => topCards(all, tickerData, 8), [all, tickerData]);

  const baseOf = useMemo(() => {
    const map = new Map(all.map((item) => [item.symbol, item.base]));
    if (markets.status === 'ready') for (const market of markets.data) if (!map.has(market.symbol)) map.set(market.symbol, market.base);
    return (symbol: string) => map.get(symbol) ?? null;
  }, [all, markets]);
  const moverItems = useMemo(() => {
    const listed = all.map((item) => item.market);
    const own = ownMovers.status === 'ready' && markets.status === 'ready' ? ownMovers.data : null;
    const movers = source === 'venue' ? computeMovers(tickerData ?? {}, listed, 6) : own;
    return movers ? topMovers([...movers.gainers, ...movers.losers], baseOf, 6) : [];
  }, [source, all, tickerData, ownMovers, markets, baseOf]);
  const moverListings = useMemo(() => moverItems.flatMap((m) => all.filter((item) => item.base === m.base).slice(0, 1)), [moverItems, all]);
  // "No orderable markets": Markets, Top movers and Watchlist are omitted, not shown empty.
  const answered = markets.status === 'empty' || markets.status === 'ready';
  const noMarkets = answered && spot.length === 0;
  const marketsLoading = markets.status === 'loading';
  const marketsBroken = markets.status === 'error' || markets.status === 'refused';
  const showMarkets = !answered || all.length > 0;

  // On the launch model the bank refuses an account that has not asked for it yet: there is simply nothing in it.
  const noBankYet = launch !== null && portfolio.status === 'refused' && classifyRefusal(portfolio.code) === 'verify';
  const accountEmpty = noBankYet || portfolio.status === 'empty' || (portfolio.status === 'ready' && portfolio.data.holdings.length === 0);
  const actionMode: ActionMode =
    portfolio.status === 'refused' && !noBankYet
      ? 'refused'
      : accountEmpty
        ? noMarkets
          ? 'emptyNoMarkets'
          : 'empty'
        : noMarkets && portfolio.status === 'ready'
          ? 'noMarkets'
          : 'normal';

  const home = useHomeLayout();
  const main = shownTiles(home.layout, 'simple', 'main');
  const side = shownTiles(home.layout, 'simple', 'side');
  const started = useStartedTile(side.includes('started'));
  const startedOpen = side.includes('started') && started.show;
  // What "Needs you" shows, so the inbox row is never a notice it already carries.
  const [range, setRange] = useValueRange();
  const shown = new Set<HomeTileId>([...main, ...side]);
  const [needsYou, setNeedsYou] = useNeedsYou(shown.has('work'));

  // The total, its label and the value over time: the panel Home A leads with. The eye, the key to "How this is worked
  // out" and Assets stay beside the label (J-home-ia-01).
  const hero = (
    <Surface className="hm-hero" data-testid="home-hero">
      <div className="hm-hero-top">
        <div className="hm-hero-figure">
          <div data-testid="home-label" className="hm-label">
            <span>{command.t(launch ? 'Net worth wallet venue' : 'Net worth')}</span>
            <Button
              tone="quiet"
              onClick={() => savePreferences({ hideBalances: !hideBalances })}
              aria-label={hideBalances ? t('Show balances') : t('Hide balances')}
            >
              {hideBalances ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            </Button>
            {isHiddenPath('/money') ? null : (
              <a className="hm-link" href="/money">
                {t('Assets')}
                <ChevronRight size={14} aria-hidden="true" />
              </a>
            )}
          </div>
          {launch ? (
            <StandingFigure hidden={hideBalances} headline change={<StandingChange hidden={hideBalances} />} foldLead={<HowLead />} />
          ) : (
            <Balance portfolio={portfolio} hidden={hideBalances} />
          )}
        </div>
        {portfolio.status === 'refused' ? null : <ValueRanges range={range} onRange={setRange} />}
      </div>
      {portfolio.status === 'refused' ? null : <ValueChart range={range} hidden={hideBalances} />}
      <ActionKeys loading={portfolio.status === 'loading'} mode={actionMode} mainElsewhere={startedOpen} />
    </Surface>
  );

  const marketsPanel = showMarkets ? (
    <MarketsPanel
      watch={popular ? popularRows : favoriteItems}
      popular={popular}
      movers={moverListings}
      // The same count Markets shows: open spot markets and the venue's perpetuals.
      count={listedCount(catalogue)}
      tickers={tickers}
      loading={marketsLoading}
      broken={marketsBroken}
      retry={markets.status === 'error' ? markets.retry : undefined}
    />
  ) : null;

  // Your next step heads the rail (the family picture): Get started's next open step, or, with none, its progress and
  // what needs the person.
  const nextStep =
    startedOpen || shown.has('work') ? (
      <section className="hm-rail-sec hm-next" data-testid="home-next" aria-label={command.t('Your next step')}>
        {startedOpen ? (
          <GetStarted steps={started.steps} onHide={started.hide} main />
        ) : (
          <NextStepHead steps={shown.has('started') ? started.steps : []} />
        )}
        {shown.has('work') ? <WorkList hidden={hideBalances} onShown={setNeedsYou} quietTitle /> : null}
      </section>
    ) : null;

  return (
    <StandingScope status={launch}>
      <div data-testid="if-home" className="hm" data-lit-segmented="compact">
        {/* The room's name for screen readers and the page outline: Home A draws no title row. */}
        <h1 data-sr-only="">{t('Home')}</h1>
        <PageGrid layout="split" className="hm-desk">
          <PageColumn span="all" className="hm-band">
            <HomeNotices />
            <HomeInbox needsYou={needsYou} />
            <BackupReminder />
          </PageColumn>
          <PageColumn className="hm-main">
            {hero}
            <div className="hm-centre" data-testid="home-centre">
              {shown.has('markets') ? marketsPanel : null}
              <OpenPositions hidden={hideBalances} />
              {shown.has('activity') ? (
                <div className="hm-rail-sec hm-activity">
                  <RecentActivity activity={activity} limit={activityLimit} hidden={hideBalances} />
                </div>
              ) : null}
            </div>
          </PageColumn>
          <PageColumn className="hm-side" data-testid="home-side">
            {nextStep}
            <AgentSection />
            <LevelsSection hidden={hideBalances} />
            {/* Spendable now, Locked in trades and Pay yourself (J-bank-31). */}
            <StandingSpendable hidden={hideBalances} panel="hm-rail-sec hm-spendable" fold />
            <div className="hm-rail-foot">
              <CustomiseHome home={home} mode="simple" />
            </div>
          </PageColumn>
        </PageGrid>
      </div>
    </StandingScope>
  );
}

/** The markets panel: the watchlist (or the busiest markets) and the biggest movers, each with its last day's line. */
function MarketsPanel({ watch, movers, ...rest }: Omit<Parameters<typeof HomeMarkets>[0], 'sparklines'>) {
  const symbols = useMemo(() => [...new Set([...watch, ...movers].map((item) => item.symbol))], [watch, movers]);
  const sparklines = useSparklines(symbols);
  return <HomeMarkets {...rest} watch={watch} movers={movers} sparklines={sparklines} />;
}

/** The layout preference decides which Home is drawn (UI-SPEC 3.3); a switch in the top bar flips it at once. */
export default function Home() {
  const { layoutMode } = usePreferences();
  return layoutMode === 'pro' ? (
    <Suspense fallback={<Skeleton shape="rows" />}>
      <HomePro />
    </Suspense>
  ) : (
    <HomeSimple />
  );
}

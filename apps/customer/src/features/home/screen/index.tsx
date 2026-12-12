import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { Col, Figures, Grid, IconKey, QuickActions, Tag, type QuickAction } from '@intafaced/ui/app';
import { Skeleton } from '@intafaced/ui/lit/templates';
import { AppScope } from '../../../shared/app-system';
import { navigate } from '../../../app/location';
import { isTestBuild } from '../../../shared/test-build';
import { commandCopy } from './command-copy';
import { MoveMoneySheet, standingCopy, type MoveStart } from '../../money';
import { ValueChart, ValueRanges, useValueRange } from './ValueChart';
import { OpenPositions, PositionsPreview } from './HomeRail';
import { HomeMarkets } from './HomeMarkets';
import { ActivityPanel } from './ActivityPanel';
import { clockTime } from './clock';
import { homeCopy } from './copy';
import {
  computeMovers,
  dec,
  fmtChangeLine,
  fmtUsd,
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
  roundScaled,
  toFixedString,
  type Loadable,
  type HomePortfolio,
} from './deps';
import { balanceRefusal } from './balance-refusal';
import { listings, topCards, topMovers, withPerpetuals } from './select';
import { GetStarted, NextStepHead } from './GetStarted';
import { useRecentActivityLimit } from './recent-activity-limit';
import { classifyRefusal } from '../../../data/refusal-codes';
import { StandingFigure, StandingScope, StandingSpendable, useHomeStanding, useLaunchVenue } from './HomeStanding';
import { useNeedsYou, WorkList } from './WorkList';
import { TotalUnitNote } from './TotalFigure';
import { useStartedTile } from './started-data';
import { CustomiseHome } from './CustomiseHome';
import { HomeNotices } from './Notices';
import { HomeInbox } from './HomeInbox';
import { BackupReminder } from './BackupReminder';
import { useHomeLayout } from './tiles-data';
import { shownTiles, type HomeTileId } from './tiles';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { lazyRoom } from '../../../shared/lazy-room';
import { useSession } from '../../session';
import { AppHeroFigure, AppState, Shown } from './app-parts';
import { Arrival, useArriving } from './Arrival';

const HomePro = lazyRoom(() => import('./HomePro').then((module) => ({ default: module.HomePro })));

type ActionId = 'deposit' | 'withdraw' | 'pay' | 'trade';
type ActionMode = 'normal' | 'new' | 'refused';
const ACTIONS_FOR: Record<ActionMode, readonly ActionId[]> = {
  normal: ['deposit', 'withdraw', 'pay', 'trade'],
  new: ['deposit', 'trade'],
  refused: ['deposit'],
};
const DESK = '/trade';

function HomeActions({ mode, onMove }: { mode: ActionMode; onMove: (start: MoveStart) => void }) {
  const { t } = commandCopy.useCopy();
  const all: Record<ActionId, QuickAction<ActionId>> = {
    deposit: { id: 'deposit', label: t('Deposit'), icon: 'deposit', onPress: () => onMove('deposit') },
    withdraw: { id: 'withdraw', label: t('Withdraw'), icon: 'withdraw', onPress: () => onMove('withdraw') },
    pay: { id: 'pay', label: t('Pay yourself'), icon: 'pay', onPress: () => onMove('pay') },
    trade: { id: 'trade', label: t('Trade'), icon: 'trade', onPress: () => navigate(DESK) },
  };
  const live = ACTIONS_FOR[mode].filter((id) => id !== 'trade' || !isHiddenPath(DESK)).map((id) => all[id]);
  return (
    <div data-testid="home-actions" data-count={live.length}>
      <QuickActions actions={live} lime="deposit" />
    </div>
  );
}

function HowLead() {
  const { t } = homeCopy.useCopy();
  return <p className="app-pline">{t('Total value rule')}</p>;
}

function WorkedOut({ children }: { children: ReactNode }) {
  const standing = standingCopy.useCopy();
  return (
    <details data-testid="home-worked-out" className="app-label app-t2">
      <summary>{standing.t('Worked out')}</summary>
      {children}
    </details>
  );
}

function ChangeLine({ value, when, hidden, testId }: { value: string | null; when: ReactNode; hidden: boolean; testId?: string }) {
  const trend =
    value === null || hidden ? '' : value.startsWith('−') || value.startsWith('-') ? ' app-down' : value.startsWith('+') ? ' app-gain' : '';
  return (
    <p data-testid={testId} className="app-balance__change">
      <span data-slot="change-text" className={`app-num${trend}`}>
        {hidden ? '••••' : (value ?? '—')}
      </span>
      <span className="app-balance__when">{when}</span>
    </p>
  );
}

function StandingChange({ hidden }: { hidden: boolean }) {
  const { t } = commandCopy.useCopy();
  const standing = useHomeStanding();
  const valuation = standing?.valuation ?? null;
  if (!standing || standing.totalUsd === null) return null;
  if (!valuation || valuation.change24hUsd === null)
    return (
      <p data-testid="home-change" className="app-balance__change">
        <span className="app-balance__when">{t('Change not known')}</span>
      </p>
    );
  return (
    <ChangeLine
      testId="home-change"
      value={fmtChangeLine(valuation.change24hUsd, valuation.change24hPct)}
      when={t('today')}
      hidden={hidden}
    />
  );
}

function rounded(value: string | null, places: number): string | null {
  const parsed = dec(value);
  return parsed === null ? null : toFixedString(roundScaled(parsed, places), places);
}

function Balance({ portfolio, hidden }: { portfolio: Loadable<HomePortfolio>; hidden: boolean }) {
  const { t } = homeCopy.useCopy();
  const { timeZone, displayCurrency } = usePreferences();

  if (portfolio.status === 'loading')
    return (
      <div aria-busy="true" aria-label={t('Est. total value')}>
        <div data-testid="home-total" className="app-hero">
          <AppHeroFigure value={null} decimals={2} prefix="$" hidden={false} />
        </div>
      </div>
    );

  if (portfolio.status === 'error')
    return <AppState kind="error" title={t('Couldn’t load your balance')} onRetry={portfolio.retry} retryLabel={t('Try again')} />;

  if (portfolio.status === 'refused') {
    const copy = balanceRefusal(portfolio.code);
    return <AppState kind="refused" title={copy.title} body={copy.body} code={copy.reference} action={copy.action} />;
  }

  const empty = portfolio.status === 'empty' || portfolio.data.holdings.length === 0;
  if (empty)
    return (
      <>
        <div data-testid="home-total" className="app-hero">
          <AppHeroFigure value="0.00" decimals={2} prefix="$" hidden={hidden} />
        </div>
        <p data-testid="home-note" className="app-balance__change">
          <span className="app-balance__when">{t('No crypto yet')}</span>
        </p>
        <WorkedOut>
          <HowLead />
        </WorkedOut>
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
  const hasCrypto = (dec(data.cryptoUsd) ?? 0n) > 0n;
  const inBtc = displayCurrency === 'BTC' && data.btc != null && data.btc.total !== null;
  return (
    <>
      <div data-testid="home-total" className="app-hero">
        {inBtc ? (
          <AppHeroFigure value={rounded(data.btc!.total, 8)} decimals={8} prefix="₿" hidden={hidden} />
        ) : (
          <AppHeroFigure value={rounded(data.totalUsd, 2)} decimals={2} prefix="$" hidden={hidden} />
        )}
      </div>
      {data.change24hUsd !== null && hasCrypto ? (
        <ChangeLine testId="home-change" value={fmtChangeLine(data.change24hUsd, data.change24hPct)} when={changeLabel} hidden={hidden} />
      ) : null}
      <TotalUnitNote data={data} displayCurrency={displayCurrency} hidden={hidden} className="app-balance__when" testId="home-note" />
      <WorkedOut>
        <HowLead />
        {data.source === 'derived' ? (
          <p className="app-pline">
            {t('Today change rule')} <DerivedTotalTag source={data.source} className="app-t3" />
          </p>
        ) : null}
        {unpriced > 0 ? (
          <p data-testid="home-unpriced-note" className="app-pline">
            {unpriced === 1 ? t('Asset not counted') : t('Assets not counted', { count: unpriced })}{' '}
            {t('Not counted list', { assets: data.unpriced.join(', ') })}
          </p>
        ) : null}
      </WorkedOut>
    </>
  );
}

function StandingStrip({ hidden }: { hidden: boolean }) {
  const { t } = commandCopy.useCopy();
  const standing = useHomeStanding();
  if (!standing) return null;
  const NAMES = { wallet: t('Your wallet'), venue: t('Trading account'), partner: t('Spendable now') } as const;
  const items = (['wallet', 'venue', 'partner'] as const).flatMap((id) => {
    const part = standing.parts.find((p) => p.id === id);
    if (!part) return [];
    const value = part.state === 'read' && part.valueUsd !== null ? fmtUsd(part.valueUsd) : null;
    return [{ label: NAMES[id], value: <Shown value={value} hidden={hidden} /> }];
  });
  return items.length > 0 ? <Figures items={items} label={t('Where it sits')} /> : null;
}

function useIsNew(launch: boolean, portfolio: Loadable<HomePortfolio>, noBankYet: boolean): boolean {
  const standing = useHomeStanding();
  if (launch)
    return standing !== null && standing.parts.length > 0 && standing.parts.every((p) => p.state === 'read' && p.rows.length === 0);
  return noBankYet || portfolio.status === 'empty' || (portfolio.status === 'ready' && portfolio.data.holdings.length === 0);
}

function HomeSimple() {
  const { t } = homeCopy.useCopy();
  const command = commandCopy.useCopy();
  const { hideBalances, displayCurrency } = usePreferences();
  const portfolio = useHomePortfolio(moneyUnitOf(displayCurrency));
  const catalogue = useMarketCatalogue();
  const { markets, perpetuals, tickers, source } = catalogue;
  const ownMovers = useMovers(6);
  const { userId } = useSession();
  const activity = useActivity();
  const activityLimit = useRecentActivityLimit();
  const launch = useLaunchVenue();
  const { favorites } = useFavorites(userId);
  const [move, setMove] = useState<MoveStart | null>(null);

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
  const answered = markets.status === 'empty' || markets.status === 'ready';
  const marketsLoading = markets.status === 'loading';
  const marketsBroken = markets.status === 'error' || markets.status === 'refused';
  const showMarkets = !answered || all.length > 0;

  const noBankYet = launch !== null && portfolio.status === 'refused' && classifyRefusal(portfolio.code) === 'verify';
  const fresh = useIsNew(launch !== null, portfolio, noBankYet);
  const refused = launch === null && portfolio.status === 'refused' && !noBankYet;
  const actionMode: ActionMode = refused ? 'refused' : fresh ? 'new' : 'normal';
  const arriving = useArriving(fresh);

  const home = useHomeLayout();
  const main = shownTiles(home.layout, 'simple', 'main');
  const side = shownTiles(home.layout, 'simple', 'side');
  const started = useStartedTile(side.includes('started'));
  const startedOpen = side.includes('started') && started.show;
  const [range, setRange] = useValueRange();
  const shown = new Set<HomeTileId>([...main, ...side]);
  const [needsYou, setNeedsYou] = useNeedsYou(shown.has('work'));
  const toggleHidden = () => savePreferences({ hideBalances: !hideBalances });

  const hero = (
    <section
      className={`app-panel app-heropanel${hideBalances ? ' app-hidden' : ''}`}
      data-testid="home-hero"
      aria-label={command.t('Your balance')}
    >
      <div className="app-balance">
        <div data-testid="home-label" className="app-balance__label">
          <span>{command.t('Total balance')}</span>
          {launch === null && isTestBuild() ? (
            <span data-testid="home-total-test">
              <Tag test>{t('TEST')}</Tag>
            </span>
          ) : null}
          <IconKey
            icon="eye"
            label={hideBalances ? t('Show balances') : t('Hide balances')}
            pressed={hideBalances}
            onPress={toggleHidden}
          />
          {isHiddenPath('/money') ? null : (
            <a className="app-link" href="/money">
              {t('Assets')}
            </a>
          )}
        </div>
        {launch ? (
          <StandingFigure hidden={hideBalances} headline change={<StandingChange hidden={hideBalances} />} foldLead={<HowLead />} />
        ) : (
          <Balance portfolio={portfolio} hidden={hideBalances} />
        )}
        {fresh && launch ? (
          <p className="app-balance__change" data-testid="home-new-line">
            <span className="app-balance__when">{command.t(arriving ? 'Funds on the way' : 'Nothing here yet')}</span>
          </p>
        ) : null}
      </div>
      {refused || fresh ? null : <ValueRanges range={range} onRange={setRange} />}
      {fresh ? null : <StandingStrip hidden={hideBalances} />}
      {refused || fresh ? null : (
        <div className="app-chartwrap app-bleed">
          <ValueChart range={range} />
        </div>
      )}
    </section>
  );

  const marketsPanel =
    showMarkets && shown.has('markets') ? (
      <MarketsPanel
        watch={popular ? popularRows : favoriteItems}
        popular={popular}
        movers={moverListings}
        count={listedCount(catalogue)}
        tickers={tickers}
        loading={marketsLoading}
        broken={marketsBroken}
        retry={markets.status === 'error' ? markets.retry : undefined}
      />
    ) : null;

  const nextStep =
    startedOpen || shown.has('work') ? (
      <section className="app-panel" data-testid="home-next" aria-label={command.t('Your next step')}>
        {startedOpen ? (
          <GetStarted steps={started.steps} onHide={started.hide} main />
        ) : (
          <NextStepHead steps={shown.has('started') ? started.steps : []} />
        )}
        {shown.has('work') ? <WorkList hidden={hideBalances} onShown={setNeedsYou} quietTitle /> : null}
      </section>
    ) : null;

  const activityPanel = shown.has('activity') ? <ActivityPanel activity={activity} limit={activityLimit} hidden={hideBalances} /> : null;
  const actions = <HomeActions mode={actionMode} onMove={setMove} />;

  return (
    <StandingScope status={launch}>
      <div data-testid="if-home" className="hm-app" data-new={fresh || undefined}>
        <AppScope>
          <h1 data-sr-only="">{t('Home')}</h1>
          <Grid>
            <Col span={12} stack>
              <HomeNotices />
              <HomeInbox needsYou={needsYou} />
            </Col>
            {fresh ? (
              <>
                <Col span={8} stack="col">
                  {hero}
                  {arriving ? <Arrival item={arriving} /> : null}
                  {nextStep}
                  <PositionsPreview />
                </Col>
                <Col span={4} stack="col">
                  {actions}
                  {marketsPanel}
                  {activityPanel}
                </Col>
              </>
            ) : (
              <>
                <Col span={8}>{hero}</Col>
                <Col span={4} stack="col">
                  {actions}
                  <BackupReminder />
                  {nextStep}
                  {marketsPanel}
                </Col>
                <Col span={8}>
                  <OpenPositions hidden={hideBalances} />
                </Col>
                <Col span={4} stack="col">
                  {activityPanel}
                  <StandingSpendable hidden={hideBalances} panel="app-panel" fold />
                </Col>
              </>
            )}
            <Col span={12}>
              <CustomiseHome home={home} mode="simple" />
            </Col>
          </Grid>
          {move ? <MoveMoneySheet start={move} onClose={() => setMove(null)} /> : null}
        </AppScope>
      </div>
    </StandingScope>
  );
}

function MarketsPanel({ watch, movers, ...rest }: Omit<Parameters<typeof HomeMarkets>[0], 'sparklines'>) {
  const symbols = useMemo(() => [...new Set([...watch, ...movers].map((item) => item.symbol))], [watch, movers]);
  const sparklines = useSparklines(symbols);
  return <HomeMarkets {...rest} watch={watch} movers={movers} sparklines={sparklines} />;
}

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

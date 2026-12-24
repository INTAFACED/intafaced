import { DESK_PATH } from '../../../app/way-in';
import { APP_LINKS } from '../../../app/app-links';
import { HOME_LINKS } from './links';
import { Suspense, useMemo, useState, type ReactNode } from 'react';
import {
  AreaKey,
  Key,
  ChipGroup,
  useAppProduct,
  Col,
  Ledger,
  LedgerLine,
  PanelLink,
  Grid,
  IconKey,
  ActionBar,
  HeroBalance,
  Sheet,
  Skel,
  type QuickAction,
} from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { navigate } from '../../../app/location';
import { isTestBuild } from '../../../shared/test-build';
import { commandCopy } from './command-copy';
import type { DrawnFace, MoveStart } from '../../money';
import { lazyPart, STAY_ON_PAGE } from '../../../shared/lazy-room';

const MoveMoneySheet = lazyPart(() => import('../../money/move/MoveMoneySheet').then((m) => ({ default: m.MoveMoneySheet })), STAY_ON_PAGE);
import { BalanceHistory, PeriodCaption, PeriodChange, TradingProfit, ValueChart, ValueRanges, useValueRange } from './ValueChart';
import { OpenPositions, PositionsPreview } from './HomeRail';
import { HomeMarkets } from './HomeMarkets';
import { ActivityPanel } from './ActivityPanel';
import { clockTime } from './clock';
import { homeCopy } from './copy';
import {
  dec,
  isHiddenPath,
  marketName,
  num,
  sharedNames,
  useMarketCatalogue,
  moneyUnitOf,
  useHomePortfolio,
  DerivedTotalTag,
  type Loadable,
  type HomePortfolio,
  type TickerRow,
} from './deps';
import { balanceRefusal, verifyFirst } from './balance-refusal';
import { listings, whatsMoving, withPerpetuals, type Listing, type Moving } from './select';
import { GetStarted } from './GetStarted';
import { NextStep, NextSteps } from './NextStep';
import { useRecentActivityLimit } from './recent-activity-limit';
import {
  ConnectCard,
  ConnectKeys,
  StandingFigure,
  StandingScope,
  StandingSpendable,
  useHomeSpendable,
  useHomeValuationUnavailable,
  useHomeOwner,
  useHomeStanding,
  useHomeStart,
  useLaunchVenue,
} from './HomeStanding';
import { useNeedsYou, WorkListView } from './WorkList';
import { useWorkList } from './work-list-data';
import { TotalUnitNote } from './TotalFigure';
import { useStartedTile } from './started-data';
import { useCustomiseHome } from './CustomiseHome';
import { HomeNotices } from './Notices';
import { useLatestNotice } from './HomeInbox';
import { useBackupReminder } from './BackupReminder';
import { useHomeLayout } from './tiles-data';
import { isHidden, orderedPanels, type HomePanelId, type HomeTileId } from './tiles';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { HeroNumber } from '../../../shared/hero-number';
import { AppState, Shown, moveText, trendOf } from './app-parts';
import { Arrival, useArriving } from './Arrival';
import '@intafaced/ui/app/parts-home.css';
import './command.css';
import { HomeDesk, type DeskView } from './HomeDesk';
import { PracticeMark } from '../../../shared/PracticeMark';
import { usePractice } from '../../../shared/practice';

type ActionId = 'deposit' | 'withdraw' | 'pay' | 'trade';
type ActionMode = 'normal' | 'new' | 'refused' | 'verify';
const ACTIONS_FOR: Record<ActionMode, readonly ActionId[]> = {
  normal: ['deposit', 'withdraw', 'pay', 'trade'],
  new: ['deposit', 'trade'],
  refused: ['deposit'],
  verify: [],
};
/** Practice money can't come or go, so trading is what there is to do; the others say why they can't. */
const PRACTICE_ACTIONS: Record<ActionMode, readonly ActionId[]> = {
  normal: ['trade', 'deposit', 'withdraw', 'pay'],
  new: ['trade', 'deposit'],
  refused: ['deposit'],
  verify: [],
};

function HomeActions({ mode, onMove, inline }: { inline?: boolean; mode: ActionMode; onMove: (start: MoveStart) => void }) {
  const { t } = commandCopy.useCopy();
  const actionsFor = usePractice() ? PRACTICE_ACTIONS : ACTIONS_FOR;
  const all: Record<ActionId, QuickAction<ActionId>> = {
    deposit: { id: 'deposit', label: t('Deposit'), icon: 'deposit', onPress: () => onMove('deposit') },
    withdraw: { id: 'withdraw', label: t('Withdraw'), icon: 'withdraw', onPress: () => onMove('withdraw') },
    pay: { id: 'pay', label: t('Pay yourself'), icon: 'pay', onPress: () => onMove('pay') },
    trade: { id: 'trade', label: t('Trade'), icon: 'trade', onPress: () => navigate(APP_LINKS.trade) },
  };
  const live = actionsFor[mode].filter((id) => id !== 'trade' || !isHiddenPath(APP_LINKS.trade)).map((id) => all[id]);
  if (live.length === 0) return null;
  return (
    <div data-testid="home-actions" data-count={live.length}>
      {inline ? (
        live.map((action) => (
          <Key key={action.id} type="button" variant="quiet" onPress={action.onPress}>
            {action.label}
          </Key>
        ))
      ) : (
        <ActionBar actions={live} />
      )}
    </div>
  );
}

function ChangeLine({
  usd,
  pct,
  when,
  hidden,
  testId,
}: {
  usd: string | null;
  pct: string | null;
  when: ReactNode;
  hidden: boolean;
  testId: string;
}) {
  const trend = hidden ? 'flat' : trendOf(usd);
  return (
    <p data-testid={testId} className="app-balance__change">
      <span data-slot="change-text" className={`app-num${trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : ''}`}>
        {hidden ? '••••' : (moveText(pct, usd) ?? '—')}
      </span>
      <span className="app-balance__when">{when}</span>
    </p>
  );
}

function StandingChange({ hidden }: { hidden: boolean }) {
  const { t } = commandCopy.useCopy();
  const home = homeCopy.useCopy();
  const { timeZone } = usePreferences();
  const desktop = useAppProduct() === 'desktop';
  const standing = useHomeStanding();
  const valuation = standing?.valuation ?? null;
  if (hidden) return <ChangeLine testId="home-change" usd={null} pct={null} when={null} hidden />;
  if (!standing || standing.totalUsd === null || (valuation && (dec(valuation.cryptoUsd) ?? 0n) <= 0n)) return null;
  if (!valuation || valuation.change24hUsd === null)
    return (
      <p data-testid="home-change" className="app-balance__change">
        <span className="app-balance__when">{t('Change not known')}</span>
      </p>
    );
  return (
    <ChangeLine
      testId="home-change"
      usd={valuation.change24hUsd}
      pct={valuation.change24hPct}
      when={
        valuation.windowStart == null
          ? desktop
            ? t('Spot day')
            : home.t('Price moves 24h')
          : home.t('Since {time}', { time: clockTime(valuation.windowStart, timeZone) })
      }
      hidden={hidden}
    />
  );
}

function Balance({ portfolio, hidden, drawn }: { portfolio: Loadable<HomePortfolio>; hidden: boolean; drawn: DrawnFace }) {
  const { t } = homeCopy.useCopy();
  const command = commandCopy.useCopy();
  const { timeZone, displayCurrency } = usePreferences();
  const face = (figure: ReactNode, under: ReactNode = null, lines: ReactNode = null) => (
    <div className="hm-where">
      {drawn.head(isTestBuild())}
      {figure}
      {under}
      {drawn.sheet(lines)}
    </div>
  );
  const total = (figure: ReactNode) => (
    <div data-testid="home-total" className="app-hero">
      {figure}
    </div>
  );

  if (portfolio.status === 'loading')
    return face(
      <div aria-busy="true" aria-label={t('Est. total value')}>
        {total(<HeroNumber value={null} unit="usd" hidden={false} />)}
      </div>,
    );

  if (portfolio.status === 'error')
    return face(<AppState kind="error" title={t('Couldn’t load your balance')} onRetry={portfolio.retry} retryLabel={t('Try again')} />);

  if (portfolio.status === 'refused' && verifyFirst(portfolio.code))
    return face(
      <AppState
        kind="refused"
        title={t('Balance verify first')}
        body={null}
        action={{ label: t('Verify now'), href: HOME_LINKS.verification, main: true }}
      />,
    );

  if (portfolio.status === 'refused') {
    const copy = balanceRefusal(portfolio.code);
    return face(<AppState kind="refused" title={copy.title} body={copy.body} code={copy.reference} action={copy.action} />);
  }

  if (hidden)
    return face(
      total(<HeroNumber value={null} unit="usd" hidden />),
      <ChangeLine testId="home-change" usd={null} pct={null} when={null} hidden />,
    );
  const empty = portfolio.status === 'empty' || portfolio.data.holdings.length === 0;
  if (empty)
    return face(
      total(drawn.figure({ value: '0', unit: 'usd' })),
      <p data-testid="home-note" className="app-balance__change">
        <span className="app-balance__when">{command.t('Nothing here yet')}</span>
      </p>,
      <p className="app-label app-t2">{t('No crypto yet')}</p>,
    );

  const data = portfolio.data;
  const since = data.windowStart ?? null;
  const unpriced = data.unpriced.length;
  const hasCrypto = (dec(data.cryptoUsd) ?? 0n) > 0n;
  const inBtc = displayCurrency === 'BTC' && data.btc != null && data.btc.total !== null;
  const value = inBtc ? data.btc!.total : data.totalUsd;
  return face(
    total(value === null ? <HeroNumber value={null} unit="usd" hidden={hidden} /> : drawn.figure({ value, unit: inBtc ? 'btc' : 'usd' })),
    <>
      {data.change24hUsd !== null && hasCrypto ? (
        <ChangeLine
          testId="home-change"
          usd={data.change24hUsd}
          pct={data.change24hPct}
          when={since !== null ? t('Since {time}', { time: clockTime(since, timeZone) }) : t('Price moves 24h')}
          hidden={hidden}
        />
      ) : null}
      <TotalUnitNote data={data} displayCurrency={displayCurrency} hidden={hidden} className="app-balance__when" testId="home-note" />
    </>,
    <>
      {data.source === 'derived' ? (
        <p className="app-label app-t2">
          {t('Today change rule')} <DerivedTotalTag source={data.source} className="app-t3" />
        </p>
      ) : null}
      {!hidden && unpriced > 0 ? (
        <p data-testid="home-unpriced-note" className="app-label app-t2">
          {unpriced === 1 ? t('Asset not counted') : t('Assets not counted', { count: unpriced })}{' '}
          {t('Not counted list', { assets: data.unpriced.join(', ') })}
        </p>
      ) : null}
    </>,
  );
}

function StandingStrip({ hidden, onSpendable, inline }: { hidden: boolean; onSpendable: () => void; inline?: boolean }) {
  const { t } = commandCopy.useCopy();
  const standing = useHomeStanding();
  const spendable = useHomeSpendable();
  const valuationUnavailable = useHomeValuationUnavailable();
  const home = homeCopy.useCopy();
  if (!standing) return null;
  const wallet = dec(standing.parts.find((p) => p.id === 'wallet')?.valueUsd);
  const venue = dec(standing.parts.find((p) => p.id === 'venue')?.valueUsd);
  const split =
    !hidden &&
    !standing.reading &&
    standing.parts.every((part) => (part.state !== 'unread' || part.unopened) && part.missing.length === 0) &&
    wallet !== null &&
    venue !== null &&
    wallet >= 0n &&
    venue >= 0n &&
    wallet + venue > 0n
      ? (wallet * 10000n) / (wallet + venue)
      : null;
  const items = (['wallet', 'venue'] as const).flatMap((id) => {
    const part = standing.parts.find((p) => p.id === id);
    if (!part) return [];
    const word =
      part.state === 'unread' || (part.rows.length === 0 && part.missing.length + part.elsewhere.length > 0)
        ? t('Not read')
        : part.state === 'reading'
          ? t('Reading')
          : part.rows.length > 0 && part.valueUsd === null
            ? t('Not valued')
            : null;
    if (inline) {
      const value = (
        <>
          <span>{id === 'wallet' ? t('Your wallet') : t('Trading account')}</span>
          <strong>{!hidden && word ? word : <Shown value={num.money(part.valueUsd)} hidden={hidden} />}</strong>
        </>
      );
      return [
        isHiddenPath('/money') ? (
          <div key={id}>{value}</div>
        ) : (
          <a key={id} href={id === 'wallet' ? '/money?at=wallet' : '/money?at=trading'}>
            {value}
          </a>
        ),
      ];
    }
    return [
      <LedgerLine
        key={id}
        icon={id === 'wallet' ? 'wallet' : 'trade'}
        href={isHiddenPath('/money') ? undefined : id === 'wallet' ? '/money?at=wallet' : '/money?at=trading'}
        label={id === 'wallet' ? t('Your wallet') : t('Trading account')}
        value={!hidden && word ? <span className="app-t2">{word}</span> : <Shown value={num.money(part.valueUsd ?? '0')} hidden={hidden} />}
      />,
    ];
  });
  if (!items.length && !spendable && !valuationUnavailable && !hidden) return null;
  const showSpendable = hidden || spendable || valuationUnavailable;
  const reading = spendable?.parts.some((part) => part.state === 'reading');
  if (inline)
    return (
      <section className="trace-sources" aria-label={t('Where it sits')}>
        <div className="trace-split">
          {items}
          {split !== null && (
            <svg role="img" aria-label={t('Priced split')} viewBox="0 0 10000 4" preserveAspectRatio="none">
              <rect width={String(split)} height="4" />
              <rect x={String(split)} width={String(10000n - split)} height="4" />
            </svg>
          )}
        </div>
        {showSpendable && (
          <Key variant="quiet" type="button" data-testid="home-spendable" onPress={onSpendable} disabled={hidden}>
            <span>{t('Spendable now')}</span>
            <strong>
              {hidden || spendable?.total != null ? (
                <Shown value={num.money(spendable?.total)} hidden={hidden} />
              ) : !spendable ? (
                home.t('View sources')
              ) : reading ? (
                t('Reading')
              ) : (
                t('Not read')
              )}
            </strong>
          </Key>
        )}
      </section>
    );
  return (
    <Ledger
      id="home-money-title"
      title={t('Where it sits')}
      action={isHiddenPath('/money') ? undefined : <PanelLink href="/money">{home.t('Assets')}</PanelLink>}
    >
      {showSpendable && (
        <LedgerLine
          label={t('Spendable now')}
          icon="money"
          triggerTestId="home-spendable"
          onPress={hidden ? undefined : onSpendable}
          value={
            hidden ? (
              <Shown value={null} hidden />
            ) : spendable?.total != null ? (
              <Shown value={num.money(spendable.total)} hidden={false} />
            ) : (
              <span className="app-t2">{!spendable ? home.t('View sources') : reading ? t('Reading') : t('Not read')}</span>
            )
          }
        />
      )}
      {items}
    </Ledger>
  );
}

function movedMost(all: Listing[], { gainers, losers }: Moving, tickers: Record<string, TickerRow> | undefined): string | null {
  const far = (item: Listing | undefined) => {
    const change = item ? dec(tickers?.[item.symbol]?.changePct24h ?? null) : null;
    return change === null ? 0n : change < 0n ? -change : change;
  };
  const most = far(losers[0]) > far(gainers[0]) ? losers[0] : gainers[0];
  if (!most) return null;
  const name = marketName(most.symbol);
  return sharedNames(all.map((item) => item.symbol)).has(name) ? most.symbol : name;
}

function useHomeReads() {
  const { displayCurrency, hideBalances } = usePreferences();
  const portfolio = useHomePortfolio(moneyUnitOf(displayCurrency));
  const catalogue = useMarketCatalogue();
  const { markets, perpetuals, tickers } = catalogue;
  const activityLimit = useRecentActivityLimit();
  const spot = useMemo(() => (markets.status === 'ready' ? listings(markets.data) : []), [markets]);
  const openPerpetuals = useMemo(
    () => (perpetuals.status === 'ready' && !isHiddenPath('/trade/futures') ? perpetuals.data.filter((market) => market.orderable) : []),
    [perpetuals],
  );
  const all = useMemo(() => withPerpetuals(spot, openPerpetuals), [spot, openPerpetuals]);
  const tickerData = tickers.status === 'ready' ? tickers.data : undefined;
  const moving = useMemo(() => whatsMoving(all, tickerData, 8), [all, tickerData]);
  const answered = markets.status === 'empty' || markets.status === 'ready';
  const marketsLoading = markets.status === 'loading' || (markets.status === 'ready' && tickers.status === 'loading');
  const marketsBroken = markets.status === 'error' || markets.status === 'refused';
  const showMarkets = !answered || all.length > 0;

  const home = useHomeLayout();
  const customise = useCustomiseHome(home);
  const shows = (id: HomeTileId) => !isHidden(home.layout, id);
  const started = useStartedTile(!hideBalances && shows('started'));
  const [needsYou, setNeedsYou] = useNeedsYou(shows('work'));
  const work = useWorkList();
  const backup = useBackupReminder();
  const notice = useLatestNotice(needsYou);
  return {
    portfolio,
    source: catalogue.source,
    markets,
    listed: all,
    tickers,
    moving,
    busiest: movedMost(all, moving, tickerData),
    marketsLoading,
    marketsBroken,
    showMarkets,
    activityLimit,
    home,
    customise,
    shows,
    started,
    setNeedsYou,
    work,
    backup,
    notice,
  };
}

function useOpened() {
  const [move, setMove] = useState<MoveStart | null>(null);
  const [where, setWhere] = useState(false);
  const [spending, setSpending] = useState(false);
  const [spent, setSpent] = useState(false);
  const [range, setRange] = useValueRange();
  const [view, setView] = useState<DeskView>('exposure');
  return { move, setMove, where, setWhere, spending, setSpending, spent, setSpent, range, setRange, view, setView };
}

export default function Home() {
  const launch = useLaunchVenue();
  const reads = useHomeReads();
  const opened = useOpened();
  return (
    <StandingScope status={launch}>
      <HomeFace launch={launch} opened={opened} {...reads} />
    </StandingScope>
  );
}

function HomeFace({
  launch,
  portfolio,
  source,
  markets,
  listed,
  tickers,
  moving,
  busiest,
  marketsLoading,
  marketsBroken,
  showMarkets,
  activityLimit,
  home,
  customise,
  shows,
  started,
  setNeedsYou,
  work,
  backup,
  notice,
  opened,
}: ReturnType<typeof useHomeReads> & { launch: ReturnType<typeof useLaunchVenue>; opened: ReturnType<typeof useOpened> }) {
  const { t } = homeCopy.useCopy();
  const command = commandCopy.useCopy();
  const { hideBalances } = usePreferences();
  const { move, setMove, where, setWhere, spending, setSpending, spent, setSpent, range, setRange, view, setView } = opened;
  const desktop = useAppProduct() === 'desktop';
  const [profit, setProfit] = useState(false);
  const start = useHomeStart();
  const networkUnread = useHomeStanding()?.parts.some((part) => part.elsewhere.length > 0) ?? false;
  const owner = useHomeOwner();
  const fresh =
    !hideBalances &&
    (launch
      ? start.state === 'new'
      : portfolio.status === 'empty' || (portfolio.status === 'ready' && portfolio.data.holdings.length === 0));
  const refused = launch === null && portfolio.status === 'refused';
  const setup = fresh || refused;
  const historyRoom = desktop && !setup;
  const actionMode: ActionMode = refused ? (verifyFirst(portfolio.code) ? 'verify' : 'refused') : fresh ? 'new' : 'normal';
  const arriving = useArriving(fresh);
  const toggleHidden = () => savePreferences({ hideBalances: !hideBalances });
  const next = {
    work: shows('work') ? work.list : null,
    retry: work.retry,
    hidden: hideBalances,
    backup,
    notice,
    steps: started.show ? started.steps : [],
    onAll: () => setWhere(true),
    connect: start.connect && !historyRoom && !desktop ? <ConnectCard /> : null,
  };

  const drawn: DrawnFace = {
    head: (_test) => (
      <div data-testid="home-label" className="app-balance__label">
        <AreaKey onPress={() => setWhere(true)}>{command.t('Total balance')}</AreaKey>
        <PracticeMark />
        {fresh ? null : (
          <IconKey
            icon="eye"
            label={hideBalances ? t('Show balances') : t('Hide balances')}
            pressed={hideBalances}
            onPress={toggleHidden}
          />
        )}
      </div>
    ),
    figure: ({ value, unit }) => <HeroNumber value={value} unit={unit} hidden={hideBalances} />,
    sheet: (lines) => {
      const content = (
        <div className="app-grid">
          <section className="app-grid" aria-label={command.t('How this is worked out')}>
            {lines}
            <p className="app-label app-t2">{t('Total value rule')}</p>
            {isHiddenPath('/money') ? null : (
              <a className="app-link" href="/money">
                {t('Assets')}
              </a>
            )}
          </section>
          {shows('work') ? <WorkListView hidden={hideBalances} onShown={setNeedsYou} read={work} /> : null}
          {started.show && !(desktop && setup) ? (
            <GetStarted steps={started.steps} onHide={started.hide} connect={next.connect ? <ConnectKeys variant="lime" /> : null} main />
          ) : null}
          {customise}
        </div>
      );
      return where ? (
        <Sheet title={command.t('Where you stand')} testId="home-where" test={false} onClose={() => setWhere(false)}>
          {content}
        </Sheet>
      ) : (
        <div data-testid="home-where" hidden>
          {content}
        </div>
      );
    },
  };

  const panels: Record<HomePanelId, ReactNode> = {
    work: fresh ? (
      <NextSteps {...next} busiest={busiest} desk={isHiddenPath(DESK_PATH) ? null : DESK_PATH} started={desktop && started.show} />
    ) : (
      <NextStep {...next} part={historyRoom ? 'start' : 'all'} />
    ),
    markets:
      showMarkets && shows('markets') ? (
        <HomeMarkets
          source={source}
          moving={moving}
          tall={fresh}
          tickers={tickers}
          loading={marketsLoading}
          broken={marketsBroken}
          retry={markets.status === 'error' ? markets.retry : undefined}
        />
      ) : null,
    activity: shows('activity') ? <ActivityPanel venue={launch} limit={activityLimit} hidden={hideBalances} /> : null,
  };
  const order = orderedPanels(home.layout);
  const [first, second, third] = order.map((id) => panels[id]);
  const stepsInHero = fresh && order[0] === 'work';

  const figure = (
    <div>
      {launch ? (
        <StandingFigure
          hidden={hideBalances}
          drawn={drawn}
          change={
            historyRoom && !hideBalances ? (
              <PeriodCaption range={range} fallback={<StandingChange hidden={false} />} />
            ) : (
              <StandingChange hidden={hideBalances} />
            )
          }
        />
      ) : (
        <Balance portfolio={portfolio} hidden={hideBalances} drawn={drawn} />
      )}
      {fresh && launch && (arriving || !networkUnread) ? (
        <p className="app-balance__change" data-testid="home-new-line">
          <span className="app-balance__when">
            {command.t(arriving ? 'Funds on the way' : start.connect ? 'Wallet not counted' : 'Nothing here yet')}
          </span>
        </p>
      ) : null}
    </div>
  );
  const hero = (
    <HeroBalance masked={hideBalances} testId="home-hero" label={command.t('Your balance')}>
      {figure}
      {refused || fresh ? null : (
        <BalanceHistory range={range}>
          <ValueRanges range={range} onRange={setRange} />
          <div className="app-history">
            <ValueChart range={range} hidden={hideBalances} />
          </div>
        </BalanceHistory>
      )}
      {fresh && arriving ? <Arrival item={arriving} /> : null}
      {stepsInHero ? first : null}
      <HomeActions mode={actionMode} onMove={setMove} />
    </HeroBalance>
  );

  return (
    <div
      data-testid="if-home"
      className="hm-app"
      data-new={fresh || undefined}
      data-order={order.join() === 'work,markets,activity' ? 'drawn' : 'own'}
    >
      <AppScope>
        <h1 data-sr-only="">{t('Home')}</h1>
        {desktop ? (
          <BalanceHistory range={range} enabled={!setup}>
            <HomeDesk
              view={view}
              setView={setView}
              figure={!setup && launch && profit && !hideBalances ? null : figure}
              hidden={hideBalances}
              portfolio={portfolio}
              launch={launch}
              source={source}
              listed={listed}
              tickers={tickers}
              ranges={<ValueRanges range={range} onRange={setRange} />}
              series={
                launch && !hideBalances ? (
                  <ChipGroup
                    label={command.t('Chart series')}
                    chosen={profit ? 'profit' : 'balance'}
                    options={[
                      { id: 'balance', label: command.t('Account value') },
                      { id: 'profit', label: command.t('Profit tab') },
                    ]}
                    onChoose={(next) => setProfit(next === 'profit')}
                  />
                ) : null
              }
              chart={
                launch && profit && !hideBalances ? (
                  <TradingProfit
                    range={range}
                    hidden={false}
                    control={<IconKey icon="eye" label={t('Hide balances')} pressed={false} onPress={toggleHidden} />}
                  />
                ) : (
                  <ValueChart range={range} hidden={hideBalances} />
                )
              }
              statement={<PeriodChange range={range} hidden={hideBalances} />}
              actions={<HomeActions inline mode={actionMode} onMove={setMove} />}
              balances={
                <StandingStrip
                  inline
                  hidden={hideBalances}
                  onSpendable={() => {
                    setSpent(true);
                    setSpending(true);
                  }}
                />
              }
              connect={launch && !owner ? <ConnectCard /> : null}
              notices={
                <>
                  <HomeNotices />
                  {!setup && <NextStep {...next} part="waiting" />}
                </>
              }
              setup={
                setup
                  ? {
                      refused,
                      arrival: fresh && arriving ? <Arrival item={arriving} /> : null,
                      steps: started.show ? (
                        <GetStarted steps={started.steps} onHide={started.hide} connect={null} main moving={busiest} />
                      ) : null,
                      positions: fresh ? <PositionsPreview /> : <OpenPositions hidden={hideBalances} />,
                    }
                  : null
              }
              panels={order.map((id) => ({ id, node: panels[id] }))}
              suggested={listed.some((item) => item.base === 'BTC') ? 'BTC' : (moving.volume[0]?.base ?? null)}
            />
          </BalanceHistory>
        ) : (
          <Grid>
            <Col span={12} stack>
              <HomeNotices />
            </Col>
            <Col span={7} stack="col">
              {hero}
              {fresh ? null : (
                <StandingStrip
                  hidden={hideBalances}
                  onSpendable={() => {
                    setSpent(true);
                    setSpending(true);
                  }}
                />
              )}
              {fresh ? <PositionsPreview /> : <OpenPositions hidden={hideBalances} />}
            </Col>
            <Col span={5} stack="col">
              {stepsInHero ? null : first}
              {second}
              {third}
            </Col>
          </Grid>
        )}
        {spent && spending ? (
          <Sheet title={command.t('Spendable now')} testId="home-spendable-sheet" test={false} onClose={() => setSpending(false)}>
            <StandingSpendable hidden={hideBalances} waiting={<Skel rows={3} label={command.t('Spendable now')} />} />
          </Sheet>
        ) : null}
        {move ? (
          <Suspense fallback={null}>
            <MoveMoneySheet start={move} onClose={() => setMove(null)} />
          </Suspense>
        ) : null}
      </AppScope>
    </div>
  );
}

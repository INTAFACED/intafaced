import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { AreaKey, Col, Figures, Grid, IconKey, QuickActions, Tag, type QuickAction } from '@intafaced/ui/app';
import { Sheet, Skeleton } from '@intafaced/ui/lit/templates';
import { AppScope } from '../../../shared/app-system';
import { navigate } from '../../../app/location';
import { isTestBuild } from '../../../shared/test-build';
import { commandCopy } from './command-copy';
import { MoveMoneySheet, type DrawnFace, type MoveStart } from '../../money';
import { ValueChart, ValueRanges, useValueRange } from './ValueChart';
import { OpenPositions, PositionsPreview } from './HomeRail';
import { HomeMarkets } from './HomeMarkets';
import { ActivityPanel } from './ActivityPanel';
import { clockTime } from './clock';
import { homeCopy } from './copy';
import {
  dec,
  isHiddenPath,
  useActivity,
  useMarketCatalogue,
  moneyUnitOf,
  useHomePortfolio,
  DerivedTotalTag,
  roundScaled,
  toFixedString,
  type Loadable,
  type HomePortfolio,
  type TickerRow,
} from './deps';
import { balanceRefusal } from './balance-refusal';
import { listings, whatsMoving, withPerpetuals, type Listing, type Moving } from './select';
import { GetStarted } from './GetStarted';
import { NextStep, NextSteps } from './NextStep';
import { useRecentActivityLimit } from './recent-activity-limit';
import { classifyRefusal } from '../../../data/refusal-codes';
import { StandingFigure, StandingScope, StandingSpendable, useHomeSpendable, useHomeStanding, useLaunchVenue } from './HomeStanding';
import { useNeedsYou, WorkListView } from './WorkList';
import { useWorkList } from './work-list-data';
import { TotalUnitNote } from './TotalFigure';
import { useStartedTile } from './started-data';
import { CustomiseHome } from './CustomiseHome';
import { HomeNotices } from './Notices';
import { useLatestNotice } from './HomeInbox';
import { useBackupReminder } from './BackupReminder';
import { useHomeLayout } from './tiles-data';
import { shownTiles, type HomeTileId } from './tiles';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { lazyRoom } from '../../../shared/lazy-room';
import { AppHeroFigure, AppState, Shown, moveText, plainUsd, trendOf } from './app-parts';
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
  const standing = useHomeStanding();
  const valuation = standing?.valuation ?? null;
  if (!standing || standing.totalUsd === null) return null;
  if (!valuation || valuation.change24hUsd === null)
    return (
      <p data-testid="home-change" className="app-balance__change">
        <span className="app-balance__when">{t('Change not known')}</span>
      </p>
    );
  return <ChangeLine testId="home-change" usd={valuation.change24hUsd} pct={valuation.change24hPct} when={t('today')} hidden={hidden} />;
}

function rounded(value: string | null, places: number): string | null {
  const parsed = dec(value);
  return parsed === null ? null : toFixedString(roundScaled(parsed, places), places);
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
        {total(<AppHeroFigure value={null} decimals={2} prefix="$" hidden={false} />)}
      </div>,
    );

  if (portfolio.status === 'error')
    return face(<AppState kind="error" title={t('Couldn’t load your balance')} onRetry={portfolio.retry} retryLabel={t('Try again')} />);

  if (portfolio.status === 'refused') {
    const copy = balanceRefusal(portfolio.code);
    return face(<AppState kind="refused" title={copy.title} body={copy.body} code={copy.reference} action={copy.action} />);
  }

  const empty = portfolio.status === 'empty' || portfolio.data.holdings.length === 0;
  if (empty)
    return face(
      total(drawn.figure({ value: '0.00', unit: 'USD' })),
      <p data-testid="home-note" className="app-balance__change">
        <span className="app-balance__when">{command.t('Nothing here yet')}</span>
      </p>,
      <p className="lt-hint">{t('No crypto yet')}</p>,
    );

  const data = portfolio.data;
  const since = data.windowStart ?? null;
  const unpriced = data.unpriced.length;
  const hasCrypto = (dec(data.cryptoUsd) ?? 0n) > 0n;
  const inBtc = displayCurrency === 'BTC' && data.btc != null && data.btc.total !== null;
  const value = inBtc ? rounded(data.btc!.total, 8) : rounded(data.totalUsd, 2);
  return face(
    total(
      value === null ? (
        <AppHeroFigure value={null} decimals={2} prefix="$" hidden={hidden} />
      ) : (
        drawn.figure({ value, unit: inBtc ? 'BTC' : 'USD' })
      ),
    ),
    <>
      {data.change24hUsd !== null && hasCrypto ? (
        <ChangeLine
          testId="home-change"
          usd={data.change24hUsd}
          pct={data.change24hPct}
          when={since !== null ? t('Since {time}', { time: clockTime(since, timeZone) }) : command.t('today')}
          hidden={hidden}
        />
      ) : null}
      <TotalUnitNote data={data} displayCurrency={displayCurrency} hidden={hidden} className="app-balance__when" testId="home-note" />
    </>,
    <>
      {data.source === 'derived' ? (
        <p className="lt-hint">
          {t('Today change rule')} <DerivedTotalTag source={data.source} className="app-t3" />
        </p>
      ) : null}
      {unpriced > 0 ? (
        <p data-testid="home-unpriced-note" className="lt-hint">
          {unpriced === 1 ? t('Asset not counted') : t('Assets not counted', { count: unpriced })}{' '}
          {t('Not counted list', { assets: data.unpriced.join(', ') })}
        </p>
      ) : null}
    </>,
  );
}

function StandingStrip({ hidden, onSpendable }: { hidden: boolean; onSpendable: () => void }) {
  const { t } = commandCopy.useCopy();
  const standing = useHomeStanding();
  const spendable = useHomeSpendable();
  if (!standing) return null;
  const items = (['wallet', 'venue'] as const).flatMap((id) => {
    const part = standing.parts.find((p) => p.id === id);
    if (!part) return [];
    const word =
      part.state === 'unread'
        ? t('Not read')
        : part.state === 'reading'
          ? t('Reading')
          : part.rows.length > 0 && part.valueUsd === null
            ? t('Not valued')
            : null;
    return [
      {
        label: id === 'wallet' ? t('Your wallet') : t('Trading account'),
        ...(id === 'venue' ? { phoneLabel: t('Trading') } : {}),
        value: word ? <span className="app-t2">{word}</span> : <Shown value={plainUsd(part.valueUsd ?? '0')} hidden={hidden} />,
      },
    ];
  });
  if (spendable) {
    const reading = spendable.parts.some((part) => part.state === 'reading');
    const figure =
      spendable.total === null ? (
        <span className="app-t2">{reading ? t('Reading') : t('Not read')}</span>
      ) : (
        <Shown value={plainUsd(spendable.total)} hidden={hidden} />
      );
    items.push({
      label: t('Spendable now'),
      value: hidden ? (
        figure
      ) : (
        <AreaKey testId="home-spendable" onPress={onSpendable}>
          <span data-sr-only="">{t('Spendable now')} </span>
          {figure}
        </AreaKey>
      ),
    });
  }
  return items.length > 0 ? <Figures items={items} label={t('Where it sits')} /> : null;
}

function movedMost({ gainers, losers }: Moving, tickers: Record<string, TickerRow> | undefined): string | null {
  const far = (item: Listing | undefined) => {
    const change = item ? dec(tickers?.[item.symbol]?.changePct24h ?? null) : null;
    return change === null ? 0n : change < 0n ? -change : change;
  };
  const most = far(losers[0]) > far(gainers[0]) ? losers[0] : gainers[0];
  return most?.symbol ?? null;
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
  const { markets, perpetuals, tickers } = catalogue;
  const activity = useActivity();
  const activityLimit = useRecentActivityLimit();
  const launch = useLaunchVenue();
  const [move, setMove] = useState<MoveStart | null>(null);
  const [where, setWhere] = useState(false);
  const [spending, setSpending] = useState(false);
  const [spent, setSpent] = useState(false);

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
  const work = useWorkList();
  const backup = useBackupReminder();
  const notice = useLatestNotice(needsYou, true);
  const next = {
    work: shown.has('work') ? work.list : null,
    retry: work.retry,
    hidden: hideBalances,
    backup,
    notice,
    steps: startedOpen ? started.steps : [],
    onAll: () => setWhere(true),
  };

  const drawn: DrawnFace = {
    head: (test) => (
      <div data-testid="home-label" className="app-balance__label">
        <AreaKey onPress={() => setWhere(true)}>{command.t('Total balance')}</AreaKey>
        {test ? (
          <span data-testid={launch ? 'standing-test' : 'home-total-test'}>
            <Tag test>{t('TEST')}</Tag>
          </span>
        ) : null}
        {fresh && !hideBalances ? null : (
          <IconKey
            icon="eye"
            label={hideBalances ? t('Show balances') : t('Hide balances')}
            pressed={hideBalances}
            onPress={toggleHidden}
          />
        )}
      </div>
    ),
    figure: ({ value, unit }) => (
      <AppHeroFigure
        value={value}
        decimals={unit === 'BTC' ? 8 : 2}
        prefix={unit === 'BTC' ? '₿' : '$'}
        unit={unit}
        hidden={hideBalances}
      />
    ),
    sheet: (lines) => (
      <Sheet open={where} title={command.t('Where you stand')} testId="home-where" onClose={() => setWhere(false)}>
        <div className="lt-stack">
          <section className="lt-stack lt-stack-tight" aria-label={command.t('How this is worked out')}>
            {lines}
            <p className="lt-hint">{t('Total value rule')}</p>
            {isHiddenPath('/money') ? null : (
              <a className="lt-link" href="/money">
                {t('Assets')}
              </a>
            )}
          </section>
          {shown.has('work') ? <WorkListView hidden={hideBalances} onShown={setNeedsYou} read={work} /> : null}
          {startedOpen ? <GetStarted steps={started.steps} onHide={started.hide} main /> : null}
          <CustomiseHome home={home} mode="simple" />
        </div>
      </Sheet>
    ),
  };

  const hero = (
    <section
      className={`app-panel app-heropanel${hideBalances ? ' app-hidden' : ''}`}
      data-testid="home-hero"
      aria-label={command.t('Your balance')}
    >
      <div className="app-balance">
        {launch ? (
          <StandingFigure hidden={hideBalances} drawn={drawn} change={<StandingChange hidden={hideBalances} />} />
        ) : (
          <Balance portfolio={portfolio} hidden={hideBalances} drawn={drawn} />
        )}
        {fresh && launch ? (
          <p className="app-balance__change" data-testid="home-new-line">
            <span className="app-balance__when">{command.t(arriving ? 'Funds on the way' : 'Nothing here yet')}</span>
          </p>
        ) : null}
      </div>
      {refused || fresh ? null : <ValueRanges range={range} onRange={setRange} />}
      {fresh ? null : (
        <StandingStrip
          hidden={hideBalances}
          onSpendable={() => {
            setSpent(true);
            setSpending(true);
          }}
        />
      )}
      {refused || fresh ? null : (
        <div className="app-chartwrap app-bleed">
          <ValueChart range={range} hidden={hideBalances} />
        </div>
      )}
      {fresh && arriving ? <Arrival item={arriving} /> : null}
      {fresh ? <NextSteps {...next} busiest={movedMost(moving, tickerData)} desk={isHiddenPath(DESK) ? null : DESK} /> : null}
    </section>
  );

  const marketsPanel =
    showMarkets && shown.has('markets') ? (
      <HomeMarkets
        source={catalogue.source}
        moving={moving}
        tall={fresh}
        tickers={tickers}
        loading={marketsLoading}
        broken={marketsBroken}
        retry={markets.status === 'error' ? markets.retry : undefined}
      />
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
            </Col>
            {fresh ? (
              <>
                <Col span={8} stack="col">
                  {hero}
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
                  <NextStep {...next} />
                  {marketsPanel}
                </Col>
                <Col span={8}>
                  <OpenPositions hidden={hideBalances} />
                </Col>
                <Col span={4} stack="col">
                  {activityPanel}
                </Col>
              </>
            )}
          </Grid>
          {spent ? (
            <Sheet open={spending} title={command.t('Spendable now')} testId="home-spendable-sheet" onClose={() => setSpending(false)}>
              <StandingSpendable hidden={hideBalances} waiting={<Skeleton shape="rows" />} />
            </Sheet>
          ) : null}
          {move ? <MoveMoneySheet start={move} onClose={() => setMove(null)} /> : null}
        </AppScope>
      </div>
    </StandingScope>
  );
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

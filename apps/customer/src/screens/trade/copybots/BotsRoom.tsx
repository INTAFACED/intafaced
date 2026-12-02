import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  KeyValue,
  Page,
  PageHeader,
  PageSection,
  Table,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  type BadgeTone,
  type TableColumn,
} from '@intafaced/ui';
import { navigate } from '../../../app/location';
import { LiveDeployWizard } from '../../../features/quant/LiveDeploy';
import { usePortfolio } from '../../../data';
import { useApi, useSession } from '../../../features/session/session';
import { createTradeApi } from '../../../features/trade/trade-api';
import { displayAmount } from '../../../shared/money';
import { BOT_LIST_MAX, BOT_LIST_PAGE, createRoomApi, type BotListRow, type StudioStrategy } from './api';
import { BOT_TONE, BOT_WORD, BotDetail, percentFilled, type Algo, type Progress } from './BotDetail';
import { botName } from './bot-name';
import { roomCopy } from './copy';
import { algoServiceId, useWriteGuard, type Failure } from './guard';
import { useLive } from './live';
import { AccountBadge, Freshness, InfoNote, ModeNav, PendingBanner, RefusalNote } from './parts';
import { TwapWizard, type BotKind } from './TwapWizard';
import { GRID_TONE, GRID_WORD, GridRoom } from './GridRoom';
import { WebhooksRoom } from './WebhooksRoom';
import { SignalsRoom } from './SignalsRoom';
import { RecurringRoom } from './RecurringBuy';
import type { GridBot } from './api';
import { roomRefusal } from './refusals';
import { localeDateTime } from '@intafaced/i18n/display';

type TabId = 'catalogue' | 'paper';
const TABS: readonly TabId[] = ['catalogue', 'paper'];
const SETUP_KINDS: readonly BotKind[] = ['twap', 'vwap', 'pov'];

/** A bot's kind as the hub and My bots name it. */
interface CatalogueRow {
  id: 'twap' | 'vwap' | 'pov' | 'grid' | 'dca' | 'studio';
  name: string;
  does: string;
  needs: string;
}
const CATALOGUE: readonly CatalogueRow[] = [
  {
    id: 'twap',
    name: 'Time-weighted (TWAP)',
    does: 'Splits one order into equal slices over a set time',
    needs: 'Market, side, amount, run time, gap between slices',
  },
  {
    id: 'vwap',
    name: 'Volume-weighted (VWAP)',
    does: 'Sizes slices to follow the market’s usual trading volume',
    needs: 'Same as TWAP, plus enough volume history',
  },
  {
    id: 'pov',
    name: 'Participation (POV)',
    does: 'Trades a fixed share of the market’s live volume',
    needs: 'Same as TWAP, plus a volume share',
  },
  {
    id: 'grid',
    name: 'Grid',
    does: 'Buys low and sells high inside a price range',
    needs: 'Market, investment, a price range and a grid count',
  },
  {
    id: 'dca',
    name: 'Recurring buy (DCA)',
    does: 'Buys a fixed amount on a schedule',
    needs: 'An amount, a schedule, and USDC on your own venue account. Set it up from a coin page.',
  },
  {
    id: 'studio',
    name: 'Strategy from Quant Studio',
    does: 'Runs your own rules on paper, with no money',
    needs: 'A saved strategy in Quant Studio',
  },
];

/** Each bot type in the hub, its own room or setup, and the name the hub gives it. */
const TYPE_LINK: Record<CatalogueRow['id'], { name: string; href: string }> = {
  twap: { name: 'Time-weighted (TWAP)', href: '/trade/bots?setup=twap' },
  vwap: { name: 'Volume-weighted (VWAP)', href: '/trade/bots?setup=vwap' },
  pov: { name: 'Participation (POV)', href: '/trade/bots?setup=pov' },
  grid: { name: 'Spot grid', href: '/trade/bots/grid' },
  dca: { name: 'Recurring buy (DCA)', href: '/trade/bots/dca' },
  studio: { name: 'Strategy from Quant Studio', href: '/trade/bots?tab=paper' },
};

type OpenBot = { algo: Algo | null; progress: Progress | null; failure: Failure | null };

const UNKNOWN_KIND = { title: 'Trading bots', reason: 'No bot type has that address.' };

export function BotsRoom({ path }: { path: string }) {
  const pathname = new URL(path, 'http://x').pathname.replace(/\/+$/, '');
  if (pathname === TYPE_LINK.grid.href) return <GridRoom path={path} />;
  // The recurring buy (J-copy-bots-otc-16): its rules and their share pages.
  if (pathname === TYPE_LINK.dca.href || pathname.startsWith(`${TYPE_LINK.dca.href}/`)) return <RecurringRoom path={path} />;
  if (pathname === '/trade/bots/webhooks') return <WebhooksRoom />;
  // The deploy wizard of a saved Quant Studio strategy (AL-live-02): `/trade/bots/new?from=<strategyId>`.
  if (pathname === '/trade/bots/new') return <LiveDeployWizard path={path} />;
  if (pathname === '/trade/bots/signals' || pathname.startsWith('/trade/bots/signals/')) return <SignalsRoom path={path} />;
  // Only grid and the recurring buy have rooms of their own; any other /trade/bots/<kind> is an address with no bot type behind it.
  if (pathname.startsWith('/trade/bots/')) return <ParkedBotRoom title={UNKNOWN_KIND.title} reason={UNKNOWN_KIND.reason} />;
  return <BotsHub path={path} />;
}

function ParkedBotRoom({ title, reason }: { title: string; reason: string }) {
  const { t } = roomCopy.useCopy();
  return (
    <Page width="full" className="cb-page" landmark={false}>
      <ModeNav />
      <PageHeader title={t(title as 'Spot grid')} description={t('This bot can’t be set up here.')} />
      <EmptyState
        variant="refused"
        title={t('Not available')}
        reason={t(reason as 'Spot grid')}
        action={{ label: t('Back to Bots'), href: '/trade/bots', variant: 'secondary' }}
      />
    </Page>
  );
}

function BotsHub({ path }: { path: string }) {
  const { t } = roomCopy.useCopy();
  const transport = useApi();
  const { session, userId } = useSession();
  const api = useMemo(() => createRoomApi(transport), [transport]);
  const tradeApi = useMemo(() => createTradeApi(transport), [transport]);
  const params = new URL(path, 'http://x').searchParams;
  const requested = params.get('tab');
  const tab: TabId = TABS.find((id) => id === requested) ?? 'catalogue';
  // Each change reads the address as it is now, so one never undoes another (a create opens its bot, then the wizard
  // closes) and the tab survives opening and closing a bot.
  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [name, value] of Object.entries(patch))
      if (value === null) next.delete(name);
      else next.set(name, value);
    const query = next.toString();
    if (query === new URLSearchParams(window.location.search).toString()) return;
    navigate(query ? `/trade/bots?${query}` : '/trade/bots', true);
  };
  const setTab = (id: string) => go({ tab: id });

  const policy = useLive((signal) => api.algoPolicy(signal), 'bots-policy', 60_000);
  const pauses = useLive((signal) => api.platformPauses(signal), 'bots-platform-pauses', 30_000);
  const markets = useLive((signal) => tradeApi.markets(signal), 'bots-markets', 300_000);
  const studio = useLive((signal) => api.studio(signal), 'bots-studio', 60_000);
  // The grid service answers for this person: below the owner's verification level (or with none set) it refuses.
  const gridSetup = useLive(
    (signal) => (session ? api.gridSetup(signal) : Promise.resolve({ ok: true as const, data: null })),
    `bots-grid-setup:${session ? (userId ?? 'in') : 'out'}`,
    60_000,
  );
  const grids = useLive(
    (signal) => (session ? api.gridList(signal) : Promise.resolve({ ok: true as const, data: [] as GridBot[] })),
    `bots-grids:${session ? (userId ?? 'in') : 'out'}`,
    10_000,
  );
  // My bots is the service's own list of this person's bots, so a new browser shows the same bots.
  const [mineLimit, setMineLimit] = useState(BOT_LIST_PAGE);
  const mine = useLive(
    (signal) => (session ? api.algoList(mineLimit, signal) : Promise.resolve({ ok: true as const, data: { rows: [], nextCursor: null } })),
    // The limit stays out of the key: showing more is a reload of the same list, so the rows on screen stay.
    `bots-mine:${session ? (userId ?? 'in') : 'out'}`,
    10_000,
  );
  const moreMine = mine.data?.nextCursor != null;
  const showMoreMine = () => {
    setMineLimit((n) => Math.min(n + BOT_LIST_PAGE, BOT_LIST_MAX));
    mine.reload();
  };
  const openId = params.get('bot');
  const setOpenId = (id: string | null) => go({ bot: id });
  // An ID the service refused is not polled again; Retry reads it once more.
  const [refusedId, setRefusedId] = useState<string | null>(null);
  const opened = useLive<OpenBot | null>(
    async (signal) => {
      if (!openId) return { ok: true, data: null };
      const [algo, progress] = await Promise.all([api.algoGet(openId, signal), api.algoProgress(openId, signal)]);
      return {
        ok: true,
        data: {
          algo: algo.ok ? algo.data : null,
          progress: progress.ok ? progress.data : null,
          failure: algo.ok ? (progress.ok ? null : progress) : algo,
        },
      };
    },
    `bots-open:${openId ?? 'none'}`,
    openId !== null && openId === refusedId ? null : 10_000,
  );
  // Only the service's own answer about this ID (a 4xx) stops the poll; a network error or a 5xx keeps reading.
  const openFailure = opened.data !== null && !opened.data.algo ? opened.data.failure : null;
  const openRefused = openFailure !== null && openFailure.status !== undefined && openFailure.status >= 400 && openFailure.status < 500;
  useEffect(() => {
    setRefusedId(openRefused ? openId : null);
  }, [openRefused, openId]);
  const guard = useWriteGuard();
  const [wizard, setWizard] = useState<{ open: boolean; kind: BotKind }>({ open: false, kind: 'twap' });
  const [byId, setById] = useState('');
  const [checking, setChecking] = useState(false);
  const [verdict, setVerdict] = useState<string | null>(null);

  const spot = (markets.data ?? []).filter((m) => m.spot && m.active && !m.paper && m.orderable);
  // The wizard asks for one asset's balance at a time; the data layer's balance read answers for the asset it is given.
  const balanceOf = useBalanceLookup();

  const open = opened.data;
  const setup = params.get('setup');
  const setupKind = SETUP_KINDS.find((k) => k === setup) ?? null;

  const openById = () => {
    const id = byId.trim();
    if (!id) return;
    setById('');
    setOpenId(id);
  };

  const check = async () => {
    const pending = guard.pending;
    if (!pending) return;
    if (pending.kind !== 'algo') {
      // Another room's unconfirmed request: only its own room can settle it, so nothing is cleared here.
      setVerdict(t('That request belongs to the spot desk or another room. Check it there; it stays locked until then.'));
      return;
    }
    setChecking(true);
    // A create is remembered by the id we chose; the service stores it as algo-<first 8 of your user id>-<that id>.
    const serviceId = algoServiceId(userId ?? null, pending);
    const result = await api.algoGet(serviceId);
    setChecking(false);
    if (result.ok) {
      setVerdict(
        pending.operation
          ? t('That bot is now {state}.', { state: t((BOT_WORD[result.data.status] ?? 'Unknown state') as 'Running') })
          : t('The bot was created. It is in My bots.'),
      );
      mine.reload();
      guard.settle(pending);
    } else if (result.code === 'trade.algo_not_found') {
      setVerdict(t('No bot exists with that request, so it did not go through. You can set it up again.'));
      guard.settle(pending);
    } else {
      setVerdict(t('We could not check right now. Try again in a moment.'));
    }
  };

  // `worded` marks a reason already in customer words (a refusal from refusals.ts), so it is shown as it is.
  const catalogueStatus = (
    row: CatalogueRow,
  ): { tone: BadgeTone; word: string; reason: string | null; ready: boolean; worded?: boolean } => {
    // The platform paused new bots of this type (CB-ops-03): running ones keep running, a new one is refused.
    if (pauses.data?.botTypes.includes(row.id)) {
      const words = roomRefusal({ ok: false, reason: 'forbidden', message: '', code: 'trade.bots_paused_by_platform' });
      return { tone: 'warn', word: words.title, reason: words.body, ready: false, worded: true };
    }
    if (row.id === 'twap' || row.id === 'vwap' || row.id === 'pov') {
      if (!policy.data && policy.status === 'error')
        return { tone: 'warn', word: 'Unknown', reason: 'The bot service did not answer. Try again in a moment.', ready: false };
      if (policy.data && !policy.data.capability.createEnabled)
        return { tone: 'warn', word: 'Switched off', reason: 'New bots can’t be created right now', ready: false };
      if (policy.data?.immatureKinds.some((k) => k === row.id))
        return {
          tone: 'warn',
          word: 'Needs trading history',
          reason: 'Volume history is still short. A slice may be refused when it is due.',
          ready: true,
        };
      return { tone: 'lime', word: policy.data ? 'Ready' : 'Checking', reason: null, ready: true };
    }
    if (row.id === 'studio')
      return { tone: 'warn', word: 'Paper only', reason: 'A strategy can’t trade live. It runs on paper.', ready: true };
    if (row.id === 'grid') {
      if (!session) return { tone: 'neutral', word: 'Sign in', reason: 'Sign in to set up a bot.', ready: false };
      if (gridSetup.failure && !gridSetup.data) {
        const words = roomRefusal(gridSetup.failure);
        return { tone: 'warn', word: words.title, reason: words.title, ready: false, worded: true };
      }
      return { tone: 'lime', word: gridSetup.data ? 'Ready' : 'Checking', reason: null, ready: true };
    }
    // The recurring buy trades on the person's own venue account: it is set up from a coin page.
    if (!session) return { tone: 'neutral', word: 'Sign in', reason: 'Sign in to set up a bot.', ready: false };
    return { tone: 'lime', word: 'Ready', reason: null, ready: true };
  };

  // A setup link opens the wizard only where the catalogue's Set up button would, once the policy has answered; where it
  // can't, the hub says why.
  const setupStatus = setupKind ? catalogueStatus(CATALOGUE.find((row) => row.id === setupKind)!) : null;
  const setupBlocked = !setupStatus
    ? null
    : !session
      ? t('Sign in to set up a bot.')
      : !setupStatus.ready
        ? t('Not available: {reason}', { reason: t((setupStatus.reason ?? setupStatus.word) as 'Ready') })
        : null;
  const setupReady = setupKind !== null && setupBlocked === null && policy.data !== null;
  useEffect(() => {
    if (setupKind && setupReady) setWizard({ open: true, kind: setupKind });
  }, [setupKind, setupReady]);

  const catalogueColumns: TableColumn<CatalogueRow>[] = [
    { id: 'name', header: t('Bot'), value: (r) => t(r.name as 'Grid'), pin: 'start', width: 220 },
    { id: 'does', header: t('What it does'), cell: (r) => <span className="cb-wrap">{t(r.does as 'Grid')}</span>, width: 300 },
    { id: 'needs', header: t('What you provide'), cell: (r) => <span className="cb-wrap">{t(r.needs as 'Grid')}</span>, width: 300 },
    {
      id: 'status',
      header: t('Status'),
      cell: (r) => {
        const s = catalogueStatus(r);
        return (
          <span className="cb-statuscell">
            <Badge tone={s.tone}>{s.worded ? s.word : t(s.word as 'Ready')}</Badge>
            {s.reason && !s.worded ? <small>{t(s.reason as 'Ready')}</small> : null}
          </span>
        );
      },
      width: 260,
    },
    {
      id: 'go',
      header: t('Action'),
      headerLabel: t('Action'),
      cell: (r) => {
        const s = catalogueStatus(r);
        if (r.id === 'studio')
          return (
            <Button variant="secondary" size={28} onClick={() => setTab('paper')}>
              {t('See strategies')}
            </Button>
          );
        // A bot that can't be set up now says so in words a person can read (the status beside it says why); a faded
        // button there was unreadable once the catalogue stacks on a phone.
        if (!s.ready) return <span className="lt-muted">{t('Not available')}</span>;
        if (r.id === 'twap' || r.id === 'vwap' || r.id === 'pov')
          return (
            <Button size={28} disabled={!session} onClick={() => setWizard({ open: true, kind: r.id as BotKind })}>
              {t('Set up')}
            </Button>
          );
        if (r.id === 'grid')
          return (
            <Button size={28} onClick={() => navigate(TYPE_LINK.grid.href)}>
              {t('Set up')}
            </Button>
          );
        // The recurring buy: its room lists the person's rules; a new one is set up from a coin page.
        return (
          <Button size={28} onClick={() => navigate(TYPE_LINK.dca.href)}>
            {t('Set up')}
          </Button>
        );
      },
    },
  ];

  const nameOf = (r: BotListRow) => botName(r.kind, r.market, t);
  const mineColumns: TableColumn<BotListRow>[] = [
    {
      id: 'id',
      header: t('Bot'),
      value: nameOf,
      cell: (r) => <a href={`/trade/bots?${tab === 'catalogue' ? '' : `tab=${tab}&`}bot=${encodeURIComponent(r.id)}`}>{nameOf(r)}</a>,
      pin: 'start',
    },
    { id: 'side', header: t('Side'), value: (r) => (r.side === 'buy' ? t('Buy') : t('Sell')), width: 88 },
    {
      id: 'status',
      header: t('State'),
      cell: (r) => <Badge tone={BOT_TONE[r.status] ?? 'neutral'}>{t((BOT_WORD[r.status] ?? 'Unknown state') as 'Running')}</Badge>,
      width: 140,
    },
    {
      id: 'progress',
      header: t('Filled'),
      value: (r) => percentFilled(r.filledQty, r.totalQty)?.replace('%', '') ?? null,
      numeric: true,
      cell: (r) => percentFilled(r.filledQty, r.totalQty) ?? '—',
      width: 112,
    },
    { id: 'total', header: t('Total'), value: (r) => r.totalQty, numeric: true, cell: (r) => displayAmount(r.totalQty), width: 140 },
    { id: 'created', header: t('Started'), value: (r) => localeDateTime(new Date(r.created)), width: 200 },
    {
      id: 'open',
      header: t('Manage'),
      headerLabel: t('Manage'),
      width: 120,
      cell: (r) => (
        <Button variant="secondary" size={28} onClick={() => setOpenId(r.id)}>
          {t('Manage')}
        </Button>
      ),
    },
  ];

  const gridColumns: TableColumn<GridBot>[] = [
    {
      id: 'id',
      header: t('Bot'),
      value: (r) => t('Spot grid {symbol}', { symbol: r.symbol }),
      cell: (r) => (
        <a href={`${TYPE_LINK.grid.href}?bot=${encodeURIComponent(r.botId)}`}>{t('Spot grid {symbol}', { symbol: r.symbol })}</a>
      ),
      pin: 'start',
      width: 200,
    },
    {
      id: 'status',
      header: t('State'),
      cell: (r) => <Badge tone={GRID_TONE[r.status]}>{t(GRID_WORD[r.status] as 'Stopped')}</Badge>,
      width: 280,
    },
    {
      id: 'range',
      header: t('Range'),
      value: (r) => `${displayAmount(r.lowerPrice)} – ${displayAmount(r.upperPrice)}`,
      numeric: true,
    },
    { id: 'invest', header: t('Investment'), value: (r) => r.investment, numeric: true, cell: (r) => displayAmount(r.investment) },
    { id: 'profit', header: t('Grid profit'), value: (r) => r.gridProfit, numeric: true, cell: (r) => displayAmount(r.gridProfit) },
    { id: 'created', header: t('Started'), value: (r) => localeDateTime(new Date(r.createdAt)), width: 200 },
  ];

  const paperColumns: TableColumn<StudioStrategy>[] = [
    { id: 'name', header: t('Strategy'), value: (r) => r.name, pin: 'start', width: 240 },
    { id: 'label', header: t('Kind'), cell: () => <Badge tone="warn">{t('Paper: not live performance')}</Badge>, width: 280 },
    { id: 'lang', header: t('Language'), value: (r) => r.language },
    { id: 'cash', header: t('Paper cash (TEST)'), value: (r) => r.cash, numeric: true, cell: (r) => displayAmount(r.cash) },
    {
      id: 'dd',
      header: t('Drawdown limit'),
      value: (r) => r.risk.maxDrawdown,
      numeric: true,
      cell: (r) => displayAmount(r.risk.maxDrawdown),
    },
    {
      id: 'not',
      header: t('Largest position'),
      value: (r) => r.risk.maxNotional,
      numeric: true,
      cell: (r) => displayAmount(r.risk.maxNotional),
    },
    { id: 'kill', header: t('Stops at a loss of'), value: (r) => r.risk.kill, numeric: true, cell: (r) => displayAmount(r.risk.kill) },
    {
      id: 'deploy',
      header: t('Live'),
      cell: (r) => (
        <a href={`/trade/bots/new?from=${encodeURIComponent(r.id)}`} data-testid="bots-deploy-live">
          {t('Deploy live')}
        </a>
      ),
      width: 140,
    },
  ];

  const schedulerOff = policy.data !== null && !policy.data.capability.jobsEnabled;
  return (
    <Page width="full" className="cb-page" landmark={false}>
      <ModeNav />
      <PageHeader
        title={t('Bots')}
        description={t('Pick a bot, set its size and limits, see what it will cost before it starts, and stop it any time.')}
        meta={
          <span className="cb-meta">
            <AccountBadge paper={false} />
            <Freshness live={policy} staleAfterMs={180_000} />
          </span>
        }
      />
      <PendingBanner guard={guard} check={() => void check()} checking={checking} verdict={verdict} onDismiss={() => setVerdict(null)} />
      {policy.status === 'error' && policy.failure ? <RefusalNote failure={policy.failure} retry={policy.reload} /> : null}
      {schedulerOff ? (
        <InfoNote tone="warn">
          {t(
            'The scheduler that places slices is switched off in this environment. You can set up and watch bots, but no slice is placed until it runs.',
          )}
        </InfoNote>
      ) : null}

      {setupBlocked ? <InfoNote tone="warn">{setupBlocked}</InfoNote> : null}

      <PageSection title={t('Bot types')} headingLevel={2}>
        <ul className="cb-types" aria-label={t('Bot types')}>
          {CATALOGUE.map((row) => {
            const s = catalogueStatus(row);
            const word = !s.ready
              ? null
              : row.id === 'studio'
                ? t('Available on paper only')
                : s.word === 'Checking'
                  ? t('Checking')
                  : s.reason
                    ? t('Available. {reason}', { reason: t(s.reason as 'Ready') })
                    : t('Available');
            return (
              <li key={row.id}>
                <a href={TYPE_LINK[row.id].href}>{t(TYPE_LINK[row.id].name as 'Spot grid')}</a>
                <span data-testid="bot-type-status">
                  {word ?? t('Not available: {reason}', { reason: s.worded && s.reason ? s.reason : t((s.reason ?? s.word) as 'Ready') })}
                </span>
              </li>
            );
          })}
        </ul>
      </PageSection>

      <PageSection
        title={t('My bots')}
        headingLevel={2}
        actions={
          <span className="cb-meta">
            <Freshness live={mine} staleAfterMs={45_000} />
            <Button variant="ghost" size={28} onClick={mine.reload}>
              {t('Refresh')}
            </Button>
          </span>
        }
      >
        {!session ? (
          <EmptyState
            variant="refused"
            title={t('You are signed out')}
            reason={t('Sign in to see your bots.')}
            action={{ label: t('Sign in'), href: '/login?redirect=%2Ftrade%2Fbots' }}
          />
        ) : (
          <>
            {mine.status === 'ready' && mine.failure ? <RefusalNote failure={mine.failure} retry={mine.reload} /> : null}
            <Table
              label={t('My bots')}
              columns={mineColumns}
              rows={mine.data?.rows ?? []}
              getRowId={(r) => r.id}
              status={mine.status}
              onRetry={mine.reload}
              errorState={mine.failure ? <RefusalNote failure={mine.failure} retry={mine.reload} /> : undefined}
              refreshing={mine.refreshing && mine.data !== null}
              onRowActivate={(r) => setOpenId(r.id)}
              minWidth={940}
              emptyState={
                <EmptyState
                  size="inline"
                  title={t('No bots')}
                  reason={t('Bots you start appear here, on every device you sign in on.')}
                  action={{ label: t('Set up a bot'), href: TYPE_LINK.twap.href, variant: 'secondary' }}
                />
              }
            />
            {grids.failure && !grids.data ? (
              <RefusalNote failure={grids.failure} retry={grids.reload} />
            ) : grids.data && grids.data.length > 0 ? (
              <Table
                label={t('My grid bots')}
                columns={gridColumns}
                rows={grids.data}
                getRowId={(r) => r.botId}
                refreshing={grids.refreshing}
                onRowActivate={(r) => navigate(`${TYPE_LINK.grid.href}?bot=${encodeURIComponent(r.botId)}`)}
                minWidth={940}
              />
            ) : null}
            <InfoNote>{t('My bots lists the bots you started in the last 3 months. Open an older one below with its reference.')}</InfoNote>
            {moreMine ? (
              <div className="lt-actions">
                {mineLimit < BOT_LIST_MAX ? (
                  <Button variant="secondary" onClick={showMoreMine}>
                    {t('Show more bots')}
                  </Button>
                ) : (
                  <InfoNote>{t('These are your {count} newest bots.', { count: String(BOT_LIST_MAX) })}</InfoNote>
                )}
              </div>
            ) : null}
            <form
              className="cb-byid"
              onSubmit={(event) => {
                event.preventDefault();
                openById();
              }}
            >
              <Field label={t('Open a bot that isn’t listed')}>
                <Input kind="text" value={byId} onValueChange={setById} autoComplete="off" />
              </Field>
              <Button type="submit" variant="secondary" disabled={!byId.trim()}>
                {t('Open')}
              </Button>
            </form>
            {open && openRefused && open.failure ? (
              <div className="lt-actions">
                <RefusalNote failure={open.failure} retry={opened.reload} />
                <Button variant="ghost" size={28} onClick={() => setOpenId(null)}>
                  {t('Close')}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </PageSection>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList divider aria-label={t('Bot sections')}>
          <TabsTab value="catalogue">{t('Catalogue')}</TabsTab>
          <TabsTab value="paper">{t('Paper strategies')}</TabsTab>
        </TabsList>

        <TabsPanel value="catalogue">
          <PageSection title={t('Bot catalogue')} headingLevel={2}>
            <Table label={t('Bot catalogue')} columns={catalogueColumns} rows={CATALOGUE} getRowId={(r) => r.id} minWidth={1000} />
            <InfoNote>{t('Bots that are not built show their real status. Nothing here is simulated unless it says Paper.')}</InfoNote>
          </PageSection>
        </TabsPanel>

        <TabsPanel value="paper">
          <PageSection title={t('Paper strategies')} headingLevel={2} actions={<Freshness live={studio} staleAfterMs={180_000} />}>
            <InfoNote>
              {t('Paper strategies use pretend money. Their results are not live performance and are never shown as such.')}
            </InfoNote>
            <Table
              label={t('Paper strategies')}
              columns={paperColumns}
              rows={studio.data?.strategies ?? []}
              getRowId={(r) => r.id}
              status={studio.status === 'loading' ? 'loading' : studio.status === 'error' ? 'error' : 'ready'}
              onRetry={studio.reload}
              errorState={studio.failure ? <RefusalNote failure={studio.failure} retry={studio.reload} /> : undefined}
              minWidth={900}
              emptyState={
                <EmptyState
                  size="inline"
                  title={t('No paper strategies')}
                  reason={t('Write and save a strategy in Quant Studio and it appears here.')}
                  action={{ label: t('Open Quant Studio'), href: '/quant/studio', variant: 'secondary' }}
                />
              }
            />
            <KeyValue
              items={[
                { label: t('Running a strategy live'), value: t('Deploy live opens the deploy wizard, which checks the strategy first') },
                { label: t('Where to write one'), value: t('Quant Studio') },
              ]}
            />
            <div className="lt-actions">
              <Button variant="secondary" render={<a href="/quant/studio" />} nativeButton={false}>
                {t('Open Quant Studio')}
              </Button>
            </div>
          </PageSection>
        </TabsPanel>
      </Tabs>

      <TwapWizard
        open={wizard.open}
        kind={wizard.kind}
        onOpenChange={(o) => {
          setWizard((w) => ({ ...w, open: o }));
          if (!o) go({ setup: null });
        }}
        api={api}
        guard={guard}
        policy={policy.data}
        markets={spot}
        available={balanceOf}
        onCreated={(algo) => {
          mine.reload();
          go({ setup: null, bot: algo.id });
        }}
      />
      <BotDetail
        algo={open?.algo ?? null}
        progress={open?.progress ?? null}
        failure={open?.failure ?? null}
        onClose={() => setOpenId(null)}
        api={api}
        guard={guard}
        onChanged={() => {
          mine.reload();
          opened.reload();
        }}
      />
    </Page>
  );
}

/** Free balance by asset, from the data layer's portfolio read; null while it is unknown. */
function useBalanceLookup() {
  const portfolio = usePortfolio();
  return useCallback(
    (asset: string): string | null => {
      if (portfolio.status === 'empty') return '0';
      if (portfolio.status !== 'ready') return null;
      return portfolio.data.holdings.find((h) => h.asset === asset)?.available ?? '0';
    },
    [portfolio],
  );
}

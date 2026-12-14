import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-tools.css';
import './finder.css';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useApi, useSession } from '../features/session/session';
import {
  ChipGroup,
  Coin,
  DateOrInput,
  Door,
  HIDDEN_MASK,
  Icon,
  IconKey,
  Key,
  Lines,
  PanelLink,
  Sparkline,
  type IconName,
} from '@intafaced/ui/app';
import { SCALE } from '@intafaced/money-math';
import {
  everyMarket,
  marketCoin,
  marketName,
  num,
  UNKNOWN,
  useActivity,
  useFavorites,
  useMarketCatalogue,
  usePortfolio,
  useSparklines,
  useVenueDays,
  useVenueMarketStates,
  type ActivityItem,
  type Decimal,
  type Loadable,
  type MarketRow,
  type PortfolioSummary,
  type TickerRow,
} from '../data';
import { dec, toFixedString, type Scaled } from '../data/decimal';
import { detailHref, groupActivity } from '../features/money';
import { assetName, homeCopy } from '../features/home/screen/copy';
import { dayTime } from '../features/home/screen/clock';
import { usePreferences } from '../shared/preferences';
import { defineCopy } from '../shared/i18n';
import { isHiddenPath } from './feature-registry';
import { navigate } from './location';
import { coinHref, findRoom, roomTitle, roomDescription, roomPath, searchRooms } from './navigation';
import { useHelpResultCap, useHelpSearch, type HelpState } from './search-help';
import { paymentHref, usePaymentSearch, type PaymentState } from './search-payment';
import { shellCopy } from './shell-copy';
import { useTimeout, useWhenSet } from '../shared/outside';
import { useCommittedRef } from '../shared/committed-ref';
import { listings } from '../features/home/screen/select';
import { NOTIFY_NAV_METRICS_SEARCH_MISS } from '@intafaced/contracts/notify-nav-metrics-procedures';

import type { Held, Kind } from './TopSearch';

const finderCopy = defineCopy('customer.finder', {
  'Quick actions': 'Quick actions',
  'Next watchlist page': 'Next watchlist page',
  'Loading markets': 'Loading markets',
  'No live markets available': 'No live markets available',
  Margin: 'Margin',
  Equity: 'Equity',
  'No live price series yet': 'No live price series yet',
  Watchlist: 'Watchlist',
  Jump: 'Jump',
  Actions: 'Actions',
  'Buy crypto': 'Buy crypto',
  'Convert between assets': 'Convert between assets',
  'Deposit, withdraw or send': 'Deposit, withdraw or send',
  'Open trading desk': 'Open trading desk',
  'Open wallet': 'Open wallet',
  'Go to Home': 'Go to Home',
  'Open Money': 'Open Money',
  'Open Account': 'Open Account',
});

type Group = 'Quick actions' | 'Markets' | 'Screens' | 'Help' | 'Your activity' | 'Jump to' | 'Most traded';
const KINDS: readonly { id: Kind; group: Group | null; label: 'All' | Exclude<Group, 'Quick actions' | 'Jump to' | 'Most traded'> }[] = [
  { id: 'all', group: null, label: 'All' },
  { id: 'markets', group: 'Markets', label: 'Markets' },
  { id: 'screens', group: 'Screens', label: 'Screens' },
  { id: 'help', group: 'Help', label: 'Help' },
  { id: 'activity', group: 'Your activity', label: 'Your activity' },
];
const GROUPS: readonly Group[] = ['Markets', 'Screens', 'Help', 'Your activity'];
const START: readonly Group[] = ['Jump to', 'Most traded'];
const QUICK_JUMPS = ['/home', '/trade', '/money', '/wallet'] as const;
const JUMP_TO = ['/home', '/trade', '/money', '/wallet', '/agents', '/fees', '/status', '/developers'] as const;
const RECENT_KEY = 'intafaced.search.recent.v1';
const RECENT_MAX = 4;
const WATCHLIST_PAGE_SIZE = 3;
const WATCHLIST_MAX_PAGES = 3;
const GAUGE_RADIUS = 14;
const GAUGE_CIRC = 88;

interface SlashAction {
  command: string;
  labelKey:
    | 'Buy crypto'
    | 'Convert between assets'
    | 'Deposit, withdraw or send'
    | 'Open trading desk'
    | 'Open wallet'
    | 'Go to Home'
    | 'Open Money'
    | 'Open Account';
  href: string;
  icon: IconName;
  keywords: string;
}

const SLASH_ACTIONS: readonly SlashAction[] = [
  { command: '/buy', labelKey: 'Buy crypto', href: '/trade/buy', icon: 'deposit', keywords: 'buy sell crypto order' },
  { command: '/convert', labelKey: 'Convert between assets', href: '/trade/convert', icon: 'swap', keywords: 'convert swap exchange' },
  { command: '/move', labelKey: 'Deposit, withdraw or send', href: '/money/move', icon: 'send', keywords: 'move deposit withdraw send' },
  { command: '/trade', labelKey: 'Open trading desk', href: '/trade/futures', icon: 'trade', keywords: 'trade desk perps futures' },
  { command: '/wallet', labelKey: 'Open wallet', href: '/wallet', icon: 'wallet', keywords: 'wallet card balance' },
  { command: '/home', labelKey: 'Go to Home', href: '/home', icon: 'home', keywords: 'home portfolio overview' },
  { command: '/money', labelKey: 'Open Money', href: '/money', icon: 'money', keywords: 'money cash funds activity' },
  { command: '/account', labelKey: 'Open Account', href: '/uc/account', icon: 'account', keywords: 'account security settings' },
];

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
const MOD_LABEL = isMac ? '⌘' : 'Ctrl+';

function readRecent(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
function writeRecent(list: readonly string[]): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {}
}

interface MarketView {
  symbol: string;
  name: string;
  coin: string;
  coinName: string;
  quote: string;
  perp: boolean;
  last: Decimal | null;
  price: string | null;
  change: Decimal | null;
  volume: Decimal | null;
  funding: Decimal | null;
  interest: Decimal | null;
  desk: string;
  coinPage: string;
}
interface Row {
  key: string;
  group: Group;
  label: string;
  hint: string;
  href: string;
  icon?: IconName;
  market?: MarketView;
  lang?: string;
  shortcut?: string;
}
const perGroup = 8;
const inAll = 4;
const MISS_SETTLE_MS = 1_200;

const DOOR_ICON: Record<string, IconName> = {
  Trade: 'trade',
  Money: 'money',
  Account: 'account',
  Help: 'help',
  More: 'layers',
  Pay: 'pay',
};
const ACTIVITY_ICON: Partial<Record<ActivityItem['kind'], IconName>> = {
  deposit: 'deposit',
  welcome_funds: 'deposit',
  withdrawal: 'withdraw',
  trade: 'trade',
  convert: 'trade',
  transfer_out: 'send',
  transfer_in: 'receive',
  fee: 'fees',
  payment: 'pay',
};

export default function Finder({
  held,
  helpCap,
  inputRef,
  boxRef,
  triggerRef,
  close,
  closeAndFocus,
}: {
  held: Held;
  helpCap?: number | null;
  inputRef: RefObject<HTMLInputElement | null>;
  boxRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  close: () => void;
  closeAndFocus?: () => void;
}) {
  const { t, requestedLocale } = shellCopy.useCopy();
  const { mode } = useSession();
  const keysRef = useRef<((event: KeyboardEvent) => void) | null>(null);
  const { query, setQuery, active, setActive, kind, setKind, watchPage, setWatchPage, counted } = held;
  const listId = useId();
  useWhenSet(inputRef, (box) => {
    box.current?.focus();
    box.current?.select();
  });
  const pages = useMemo(
    () =>
      searchRooms(query, mode, requestedLocale)
        .slice(0, perGroup)
        .map<Row>((room) => {
          const path = roomPath(room, requestedLocale);
          const hint = path
            ? room.area === 'web3'
              ? `${path} · ${t('Opens to its blockers')}`
              : path
            : roomDescription(room, requestedLocale);
          const door = room.door ?? (room.area === 'web3' ? 'More' : undefined);
          return {
            key: `page:${room.path}`,
            group: 'Screens',
            label: roomTitle(room, requestedLocale),
            hint,
            href: room.path,
            icon: (door && DOOR_ICON[door]) || 'compass',
          };
        }),
    [query, mode, requestedLocale, t],
  );

  const dismissWithFocus = () => {
    if (closeAndFocus) closeAndFocus();
    else {
      close();
      triggerRef.current?.focus();
    }
  };

  const overlay = (
    <div className="finder-portal" data-system="app">
      <div className="finder-scrim" aria-hidden="true" onPointerDown={close} />
      <div
        ref={boxRef}
        className="finder-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('Search')}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            dismissWithFocus();
          }
        }}
      >
        <div className="finder-dialog__rim--gain" aria-hidden="true" />
        <div className="finder-bar">
          <span className="finder-back">
            <IconKey icon="back" label={t('Close search')} onPress={dismissWithFocus} />
          </span>
          <label className="finder-q">
            <Icon name="search" small />
            <DateOrInput
              ref={inputRef}
              type="text"
              name="global-search"
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-label={t('Search markets')}
              aria-activedescendant={`${listId}-${active}`}
              autoComplete="off"
              spellCheck={false}
              placeholder={t('Search markets, screens and help')}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => keysRef.current?.(event)}
            />
            <kbd className="finder-kbd finder-esc">Esc</kbd>
          </label>
        </div>
        <SearchData
          id={listId}
          query={query}
          pages={pages}
          helpCap={helpCap}
          active={active}
          setActive={setActive}
          kind={kind}
          setKind={setKind}
          watchPage={watchPage}
          setWatchPage={setWatchPage}
          setQuery={setQuery}
          inputRef={inputRef}
          keysRef={keysRef}
          close={close}
          counted={counted}
        />
      </div>
    </div>
  );

  return typeof document === 'undefined' ? overlay : createPortal(overlay, document.body);
}

function SearchData({
  helpCap,
  ...props
}: Omit<PanelProps, 'help' | 'payment' | 'activity' | 'portfolio' | 'source' | 'perps' | 'tickers' | 'facts' | 'fromVenue'> & {
  helpCap: number | null | undefined;
}) {
  const catalogue = useMarketCatalogue();
  const markets = useMemo(() => everyMarket(catalogue), [catalogue]);
  const perps = useMemo(
    () => new Set(catalogue.perpetuals.status === 'ready' ? catalogue.perpetuals.data.map((m) => m.symbol) : []),
    [catalogue.perpetuals],
  );
  const venue = useVenueMarketStates();
  const facts = useMemo(() => {
    const out: Record<string, { funding: Decimal | null; interest: Decimal | null }> = {};
    if (venue.status === 'ready')
      for (const m of venue.data.value.markets) out[m.symbol] = { funding: m.funding1h ?? null, interest: m.openInterest ?? null };
    return out;
  }, [venue]);
  const ownerCap = useHelpResultCap(true);
  const help = useHelpSearch(props.query, true, helpCap === undefined ? ownerCap : helpCap);
  const { session, mode, profiles } = useSession();
  const payment = usePaymentSearch(props.query, session && mode === 'Business' ? profiles.active : null);
  return session ? (
    <SignedInData
      {...props}
      help={help}
      payment={payment}
      source={markets}
      perps={perps}
      tickers={catalogue.tickers}
      facts={facts}
      fromVenue={catalogue.source === 'venue'}
    />
  ) : (
    <SearchPanel
      {...props}
      help={help}
      payment={payment}
      activity={null}
      portfolio={null}
      source={markets}
      perps={perps}
      tickers={catalogue.tickers}
      facts={facts}
      fromVenue={catalogue.source === 'venue'}
    />
  );
}

function SignedInData(props: Omit<PanelProps, 'activity' | 'portfolio'>) {
  const activity = useActivity();
  const portfolio = usePortfolio();
  return <SearchPanel {...props} activity={activity} portfolio={portfolio} />;
}

interface PanelProps {
  id: string;
  query: string;
  pages: Row[];
  help: HelpState;
  payment: PaymentState;
  activity: Loadable<{ items: ActivityItem[] }> | null;
  portfolio: Loadable<PortfolioSummary> | null;
  active: number;
  setActive: (index: number) => void;
  kind: Kind;
  setKind: (kind: Kind) => void;
  watchPage: number;
  setWatchPage: (page: number) => void;
  setQuery: (query: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  keysRef: RefObject<((event: KeyboardEvent) => void) | null>;
  close: () => void;
  counted: RefObject<string | null>;
  fromVenue: boolean;
  source: Loadable<MarketRow[]>;
  perps: ReadonlySet<string>;
  tickers: Loadable<Record<string, TickerRow>>;
  facts: Record<string, { funding: Decimal | null; interest: Decimal | null }>;
}

function SearchPanel({
  id,
  query,
  pages,
  help,
  payment,
  activity,
  portfolio,
  active,
  setActive,
  kind,
  setKind,
  watchPage,
  setWatchPage,
  setQuery,
  inputRef,
  keysRef,
  close,
  source,
  perps,
  tickers,
  facts,
  fromVenue,
  counted,
}: PanelProps) {
  const { t } = shellCopy.useCopy();
  const fc = finderCopy.useCopy();
  const names = homeCopy.useCopy();
  const { timeZone, hideBalances } = usePreferences();
  const { session, userId } = useSession();
  const signedIn = Boolean(session);
  const { favorites } = useFavorites(userId);
  const last = tickers.status === 'ready' ? tickers.data : undefined;
  const trimmed = query.trim();
  const isSlash = trimmed.startsWith('/');
  const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  const loading = source.status === 'loading';
  const api = useApi();
  const fits = (text: string) => words.every((word) => text.toLowerCase().includes(word));

  const view = (market: MarketRow): MarketView => {
    const perp = perps.has(market.symbol);
    const ticker = last?.[market.symbol];
    const coinName = assetName(marketCoin(market.base), names) ?? marketCoin(market.base);
    return {
      symbol: market.symbol,
      name: marketName(market.symbol),
      coin: market.base,
      coinName,
      quote: market.quote,
      perp,
      last: ticker?.last ?? null,
      price: ticker?.last ? num.price(ticker.last) : null,
      change: ticker?.changePct24h ?? null,
      volume: ticker?.quoteVolume24h ?? null,
      funding: facts[market.symbol]?.funding ?? null,
      interest: facts[market.symbol]?.interest ?? null,
      desk: perp ? `/trade/futures/${encodeURIComponent(market.symbol)}` : `/trade/spot/${market.symbol.replace('/', '-')}`,
      coinPage: coinHref(market.base, signedIn),
    };
  };

  const quickJumpTargets = QUICK_JUMPS.map((path) => (isHiddenPath(path) ? null : path));

  const slashRows = ((): Row[] => {
    if (!isSlash) return [];
    const needle = trimmed.toLowerCase();
    return SLASH_ACTIONS.filter((item) => {
      const target = item.href === '/trade/futures' && isHiddenPath('/trade/futures') ? '/trade' : item.href;
      if (isHiddenPath(target)) return false;
      const haystack = `${item.command} ${fc.t(item.labelKey)} ${item.keywords}`.toLowerCase();
      return needle === '/' || haystack.includes(needle.slice(1)) || item.command.startsWith(needle);
    }).map<Row>((item) => {
      const target = item.href === '/trade/futures' && isHiddenPath('/trade/futures') ? '/trade' : item.href;
      return {
        key: `slash:${item.command}`,
        group: 'Quick actions',
        label: item.command,
        hint: fc.t(item.labelKey),
        href: target,
        icon: item.icon,
      };
    });
  })();

  const orderedMarkets = ((): MarketView[] => {
    if (source.status !== 'ready') return [];
    const futuresHidden = isHiddenPath('/trade/futures');
    const favoriteSet = new Set(favorites);
    return source.data
      .filter((market) => market.orderable && !(perps.has(market.symbol) && futuresHidden))
      .map((market) => ({
        market,
        fav: favoriteSet.has(market.symbol) || favoriteSet.has(marketCoin(market.base)),
        volume: dec(last?.[market.symbol]?.quoteVolume24h) ?? -1n,
      }))
      .sort((a, b) => {
        if (a.fav !== b.fav) return a.fav ? -1 : 1;
        return b.volume > a.volume ? 1 : b.volume < a.volume ? -1 : 0;
      })
      .map(({ market }) => view(market));
  })();

  const watchPages = useMemo(() => {
    const capped = orderedMarkets.slice(0, WATCHLIST_PAGE_SIZE * WATCHLIST_MAX_PAGES);
    const chunked: MarketView[][] = [];
    for (let i = 0; i < capped.length; i += WATCHLIST_PAGE_SIZE) {
      chunked.push(capped.slice(i, i + WATCHLIST_PAGE_SIZE));
    }
    return chunked;
  }, [orderedMarkets]);

  const pageCount = watchPages.length;
  const currentWatchPage = pageCount > 0 ? ((watchPage % pageCount) + pageCount) % pageCount : 0;
  const pageMarkets = watchPages[currentWatchPage] ?? [];
  const leadMarket = pageMarkets[0] ?? orderedMarkets[0] ?? null;

  const paymentList = ((): Row[] =>
    payment.status === 'ready'
      ? [
          {
            key: `payment:${payment.payment.id}`,
            group: 'Your activity',
            label: payment.payment.id,
            hint: `${payment.payment.amount} ${payment.payment.assetId}`,
            href: paymentHref(payment.payment.id),
            icon: 'pay',
          },
        ]
      : [])();
  const activityList = ((): Row[] => {
    if (!activity || activity.status !== 'ready' || !words.length || isSlash) return [];
    return groupActivity(activity.data.items)
      .groups.filter((group) => fits(`${group.main.asset} ${names.t(`Activity ${group.main.kind}`)}`))
      .slice(0, perGroup)
      .map<Row>((group) => {
        const item = group.main;
        const amount = `${item.direction === 'in' ? '+' : '−'}${num.exact(item.amount)} ${item.asset}`;
        return {
          key: `activity:${group.id}`,
          group: 'Your activity',
          label: `${names.t(`Activity ${item.kind}`)}, ${item.asset}`,
          hint: [dayTime(item.postedAt, timeZone), amount].filter(Boolean).join(' · '),
          href: detailHref(group),
          icon: ACTIVITY_ICON[item.kind] ?? (item.direction === 'in' ? 'receive' : 'send'),
        };
      });
  })();
  const helpList = ((): Row[] => {
    if (help.status === 'idle' || isSlash) return [];
    const articles =
      help.status === 'ready'
        ? help.rows.map<Row>((row) => ({
            key: `help:${row.id}`,
            group: 'Help',
            label: row.title,
            hint: t('Help'),
            href: row.href,
            lang: row.lang,
            icon: 'book',
          }))
        : [];
    return [...articles, { key: 'help:all', group: 'Help', label: t('Open Help'), hint: '', href: '/support', icon: 'help' }];
  })();
  const start = ((): Row[] => {
    if (words.length) return [];
    const jump = JUMP_TO.flatMap((path) => {
      const room = findRoom(path);
      if (!room || room.hidden || isHiddenPath(path)) return [];
      const door = room.door;
      const quickIndex = QUICK_JUMPS.indexOf(path as (typeof QUICK_JUMPS)[number]);
      return [
        {
          key: `jump:${path}`,
          group: 'Jump to' as const,
          label: roomTitle(room),
          hint: door && door !== roomTitle(room) ? (roomPath(room) ?? '') : '',
          href: room.path,
          icon: (door && DOOR_ICON[door]) || ('compass' as const),
          shortcut: quickIndex >= 0 ? `${MOD_LABEL}${quickIndex + 1}` : undefined,
        },
      ];
    });
    const traded = orderedMarkets.slice(0, inAll).map<Row>((shown) => ({
      key: `traded:${shown.symbol}`,
      group: 'Most traded',
      label: shown.name,
      hint: '',
      href: shown.perp ? shown.desk : shown.coinPage,
      market: shown,
    }));
    return [...jump, ...traded];
  })();
  const rows = ((): Row[] => {
    if (!words.length) return [];
    if (isSlash) return slashRows;
    if (source.status !== 'ready') return [...pages, ...helpList, ...paymentList, ...activityList];
    const listed = source.data.filter((market) => market.orderable);
    const futuresHidden = isHiddenPath('/trade/futures');
    const marketRows = listed
      .filter((market) => !(perps.has(market.symbol) && futuresHidden))
      .filter((market) => {
        const coinTitle = assetName(marketCoin(market.base), names) ?? '';
        return fits(`${market.symbol} ${marketName(market.symbol)} ${market.base} ${market.quote} ${coinTitle}`);
      })
      .slice(0, perGroup)
      .map<Row>((market) => {
        const shown = view(market);
        return {
          key: `market:${market.symbol}`,
          group: 'Markets',
          label: shown.name,
          hint: shown.perp ? shown.coinName : `${shown.coinName}, ${t('spot')}`,
          href: shown.perp ? shown.desk : shown.coinPage,
          market: shown,
        };
      });
    const top = marketRows[0]?.market;
    const coins = listings(listed.filter((market) => !perps.has(market.symbol))).filter((listing) => fits(listing.base));
    const coin = top ?? (coins[0] ? view(coins[0].market) : undefined);
    const forCoin: Row[] = coin
      ? [
          ...(top
            ? [
                {
                  key: `desk:${top.symbol}`,
                  group: 'Screens' as const,
                  label: t('Trade {market} on the desk', { market: top.name }),
                  hint: t('Trade'),
                  href: top.desk,
                  icon: 'trade' as const,
                },
              ]
            : []),
          {
            key: `coin:${coin.coin}`,
            group: 'Screens',
            label: coin.coinName,
            hint: t('Coin page'),
            href: coin.coinPage,
            icon: 'compass',
          },
          ...(signedIn
            ? [
                {
                  key: `activity-of:${coin.coin}`,
                  group: 'Screens' as const,
                  label: t('Activity, filtered to {coin}', { coin: coin.coin }),
                  hint: t('Money > Activity'),
                  href: `/money/activity?asset=${encodeURIComponent(coin.coin)}`,
                  icon: 'clock' as const,
                },
              ]
            : []),
        ]
      : [];
    return [...marketRows, ...forCoin, ...pages, ...helpList, ...paymentList, ...activityList];
  })();

  const counts = (() => {
    const n = { all: 0, markets: 0, screens: 0, help: 0, activity: 0 } as Record<Kind, number>;
    for (const row of rows) {
      if (row.key === 'help:all' || row.group === 'Quick actions') continue;
      const foundKind = KINDS.find((item) => item.group === row.group);
      if (!foundKind) continue;
      n[foundKind.id] += 1;
      n.all += 1;
    }
    return n;
  })();
  const kinds = KINDS.filter((k) => k.id !== 'activity' || signedIn);
  const chosen = kinds.some((k) => k.id === kind) ? kind : 'all';
  const shownGroups: readonly Group[] = !words.length
    ? START
    : isSlash
      ? ['Quick actions']
      : GROUPS.filter((group) => chosen === 'all' || KINDS.find((k) => k.id === chosen)?.group === group);
  const visible = !words.length
    ? start
    : isSlash
      ? slashRows
      : shownGroups.flatMap((group) => {
          const inGroup = rows.filter((row) => row.group === group);
          if (chosen !== 'all') return inGroup;
          const cut = inGroup.filter((row) => row.key !== 'help:all').slice(0, inAll);
          return group === 'Help' && inGroup.some((row) => row.key === 'help:all')
            ? [...cut, inGroup.find((row) => row.key === 'help:all')!]
            : cut;
        });

  const found = rows.some((row) => row.key !== 'help:all');
  const settled = !loading && help.status !== 'loading' && payment.status !== 'loading' && words.length > 0;
  const answered =
    (source.status === 'ready' || source.status === 'empty') &&
    (help.status === 'ready' || help.status === 'unset' || help.status === 'idle') &&
    payment.status !== 'failed';
  const missed = !isSlash && !found && settled && answered;
  const missKey = words.join(' ');
  function countMiss() {
    if (counted.current === missKey) return;
    counted.current = missKey;
    void api.call(NOTIFY_NAV_METRICS_SEARCH_MISS, { kind: 'search_miss' }, { bearer: '' }).catch(() => undefined);
  }
  useTimeout(countMiss, missed ? MISS_SETTLE_MS : null, missKey);

  const [recent, setRecent] = useState(readRecent);
  function openPath(href: string) {
    close();
    inputRef.current?.blur();
    navigate(href);
  }
  function choose(row: Row | undefined) {
    if (!row) return;
    if (words.length && !isSlash) writeRecent([trimmed, ...recent.filter((x) => x !== trimmed)]);
    openPath(row.href);
  }
  function pick(next: Kind) {
    setKind(next);
    setActive(0);
    inputRef.current?.focus();
  }
  function cycleWatchPage(delta: number) {
    if (pageCount <= 1) return;
    setWatchPage((currentWatchPage + delta + pageCount) % pageCount);
  }

  const at = Math.min(active, Math.max(0, visible.length - 1));
  function onKeyDown(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && ['1', '2', '3', '4'].includes(event.key)) {
      const target = quickJumpTargets[Number(event.key) - 1];
      if (target) {
        event.preventDefault();
        openPath(target);
      }
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && !words.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        cycleWatchPage(1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        cycleWatchPage(-1);
        return;
      }
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(visible.length ? (at + 1) % visible.length : 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(visible.length ? (at - 1 + visible.length) % visible.length : 0);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (missed) countMiss();
      choose(visible[at]);
    } else if (event.key === 'Tab' && words.length && !isSlash) {
      event.preventDefault();
      const ids = kinds.map((k) => k.id);
      pick(ids[(ids.indexOf(chosen) + (event.shiftKey ? -1 : 1) + ids.length) % ids.length]!);
    }
  }
  useCommittedRef(keysRef, onKeyDown);

  const sparkSymbols = useMemo(() => {
    const out = new Set<string>();
    for (const row of visible) if (row.market) out.add(row.market.symbol);
    if (!words.length && leadMarket) out.add(leadMarket.symbol);
    return [...out];
  }, [visible, words.length, leadMarket]);
  const sparks = useSparklines(fromVenue ? [] : sparkSymbols);
  const days = useVenueDays(fromVenue ? sparkSymbols : []);
  const points = (symbol: string) =>
    fromVenue
      ? days.status === 'ready'
        ? days.data[symbol]?.closes
        : undefined
      : sparks.status === 'ready'
        ? sparks.data[symbol]
        : undefined;

  let index = -1;
  const results = (
    <ul id={id} role="listbox" aria-label={t('Search results')}>
      {shownGroups.map((group) => {
        const inGroup = visible.filter((row) => row.group === group);
        const note = group === 'Help' ? helpNote(help, t) : group === 'Markets' ? marketsNote(source, loading, words.length > 0, t) : null;
        if (!inGroup.length && !note) return null;
        const kindEntry = KINDS.find((k) => k.group === group);
        const all = words.length && kindEntry ? counts[kindEntry.id] : 0;
        const groupLabel = group === 'Quick actions' ? fc.t('Quick actions') : t(group);
        return (
          <li key={group} role="presentation">
            <div className="tb-group-title finder-group" role="presentation">
              {groupLabel}
              {chosen === 'all' && kindEntry && all > inAll && (
                <PanelLink onPress={() => pick(kindEntry.id)}>{t('All {count}', { count: String(all) })}</PanelLink>
              )}
            </div>
            <ul role="presentation" className="app-rows">
              {inGroup.map((row) => {
                index += 1;
                const position = index;
                return (
                  <li
                    key={row.key}
                    id={`${id}-${position}`}
                    role="option"
                    aria-label={row.label}
                    aria-describedby={row.hint && !row.market ? `${id}-${position}-where` : undefined}
                    aria-selected={position === at}
                    className={`tb-option finder-option app-row${row.market ? '' : ' app-row--one'}`}
                    onMouseEnter={() => setActive(position)}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => choose(row)}
                  >
                    {row.market ? (
                      <MarketLine market={row.market} points={points(row.market.symbol)} />
                    ) : (
                      <>
                        <span className="app-row__lead">
                          <Icon name={row.icon ?? 'compass'} small />
                        </span>
                        <span className="app-row__main">
                          <span className="app-row__name" lang={row.lang}>
                            {row.label}
                          </span>
                          {row.hint ? <small className="app-row__sub finder-sub">{row.hint}</small> : null}
                        </span>
                        {row.hint ? (
                          <small className="finder-path" id={`${id}-${position}-where`}>
                            {row.hint}
                          </small>
                        ) : null}
                        {row.shortcut ? <kbd className="finder-kbd">{row.shortcut}</kbd> : null}
                        <span className="app-row__chev" aria-hidden="true">
                          <Icon name="chev" small />
                        </span>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            {note && (
              <p className="tb-empty finder-note" role="status">
                {note}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      {!words.length && (
        <GlanceableWidgets
          loading={loading}
          pageMarkets={pageMarkets}
          pageCount={pageCount}
          currentPage={currentWatchPage}
          onCyclePage={() => cycleWatchPage(1)}
          onOpenMarket={(market) => openPath(market.perp ? market.desk : market.coinPage)}
          portfolio={portfolio}
          hideBalances={hideBalances}
          leadMarket={leadMarket}
          leadPoints={leadMarket ? points(leadMarket.symbol) : undefined}
        />
      )}
      {words.length > 0 && !isSlash && (
        <div className="finder-kinds">
          <ChipGroup
            scroll
            label={t('Kind')}
            chosen={chosen}
            onChoose={pick}
            options={kinds.map((k) => ({ id: k.id, label: t(k.label), count: counts[k.id] }))}
          />
        </div>
      )}
      <div className="finder-body">
        <div data-testid="tb-search-panel" className="tb-search-panel finder-results" role="presentation">
          {!words.length && recent.length > 0 && (
            <div className="finder-recent">
              <div className="tb-group-title finder-group">
                {t('Recent')}
                <PanelLink
                  onPress={() => {
                    writeRecent([]);
                    setRecent([]);
                  }}
                >
                  {t('Clear')}
                </PanelLink>
              </div>
              <div className="finder-chips">
                <ChipGroup
                  quick
                  label={t('Recent')}
                  chosen={null}
                  onChoose={(next) => {
                    setQuery(next);
                    inputRef.current?.focus();
                  }}
                  options={recent.map((item) => ({ id: item, label: item }))}
                />
              </div>
            </div>
          )}
          {results}
          {!found && settled && payment.status !== 'failed' && (
            <div className="finder-none" role="status">
              <span className="finder-none__name">{t('No match.')}</span>
              <span className="finder-none__sub">{t('No results for "{query}"', { query })}</span>
              <span className="finder-none__sub">{t('Try a market like BTC, or a screen like Fees.')}</span>
            </div>
          )}
          {payment.status === 'loading' && (
            <p className="tb-empty finder-note" role="status">
              {t('Looking up the payment')}
            </p>
          )}
          {payment.status === 'failed' && (
            <p className="tb-empty finder-note" role="status">
              {t('The payment lookup did not load.')}
            </p>
          )}
        </div>
        <div className="finder-pane" aria-hidden={visible[at] ? undefined : true}>
          <Preview row={visible[at]} points={visible[at]?.market ? points(visible[at]!.market!.symbol) : undefined} />
        </div>
      </div>
      <div className="finder-foot" aria-hidden="true">
        <span className="finder-foot__item">
          <kbd className="finder-kbd">↑↓</kbd>
          {t('Move')}
        </span>
        <span className="finder-foot__item">
          <kbd className="finder-kbd">Enter</kbd>
          {t('Open')}
        </span>
        <span className="finder-foot__item">
          <kbd className="finder-kbd">{`${MOD_LABEL}1–4`}</kbd>
          {fc.t('Jump')}
        </span>
        <span className="finder-foot__item">
          <kbd className="finder-kbd">/</kbd>
          {fc.t('Actions')}
        </span>
        {!words.length && pageCount > 1 && (
          <span className="finder-foot__item">
            <kbd className="finder-kbd">{`${MOD_LABEL}⇧↑↓`}</kbd>
            {fc.t('Watchlist')}
          </span>
        )}
        <span className="finder-space" />
        <span className="finder-foot__item">
          <kbd className="finder-kbd">Esc</kbd>
          {t('Close')}
        </span>
      </div>
    </>
  );
}

function computeMargin(portfolio: PortfolioSummary): { label: string; pct: number; high: boolean } | null {
  const totalUsd = dec(portfolio.totalUsd);
  if (totalUsd === null || totalUsd <= 0n) return null;
  let committedUsd = 0n;
  for (const holding of portfolio.holdings) {
    const heldTotal = dec(holding.total);
    const heldInOrders = dec(holding.inOrders);
    const heldUsd = dec(holding.usdValue);
    if (heldTotal && heldTotal > 0n && heldInOrders && heldInOrders > 0n && heldUsd && heldUsd > 0n) {
      committedUsd += (heldUsd * heldInOrders) / heldTotal;
    }
  }
  const scaledRatio = (committedUsd * SCALE) / totalUsd;
  const pct = Number(scaledRatio >= SCALE ? 100n : (scaledRatio * 100n) / SCALE);
  return {
    label: num.share(toFixedString(scaledRatio, 6)),
    pct: Math.max(0, Math.min(100, pct)),
    high: pct >= 75,
  };
}

function computeEquity(portfolio: PortfolioSummary, hideBalances: boolean): { label: string; pct: number } | null {
  const totalUsd = dec(portfolio.totalUsd);
  if (totalUsd === null) return null;
  const label = hideBalances ? HIDDEN_MASK : num.money(portfolio.totalUsd);
  if (totalUsd <= 0n) return { label, pct: 0 };
  const cryptoUsd = dec(portfolio.cryptoUsd);
  if (cryptoUsd !== null && cryptoUsd > 0n) {
    const ratio = (cryptoUsd * 100n) / totalUsd;
    return { label, pct: Math.max(12, Math.min(100, Number(ratio))) };
  }
  return { label, pct: 100 };
}

function sparkPath(points: readonly Decimal[]): { line: string; area: string } | null {
  const values = points.map((p) => dec(p)).filter((v): v is Scaled => v !== null);
  if (values.length < 2) return null;
  let lo = values[0]!;
  let hi = values[0]!;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = hi - lo;
  const coords = values.map((v, i) => {
    const x = Math.round((i * 170) / (values.length - 1));
    const y = span === 0n ? 18 : 30 - Number(((v - lo) * 26n) / span);
    return `${x},${y}`;
  });
  const line = coords.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt}`).join(' ');
  return { line, area: `${line} L170,36 L0,36 Z` };
}

function GlanceableWidgets({
  loading,
  pageMarkets,
  pageCount,
  currentPage,
  onCyclePage,
  onOpenMarket,
  portfolio,
  hideBalances,
  leadMarket,
  leadPoints,
}: {
  loading: boolean;
  pageMarkets: readonly MarketView[];
  pageCount: number;
  currentPage: number;
  onCyclePage: () => void;
  onOpenMarket: (market: MarketView) => void;
  portfolio: Loadable<PortfolioSummary> | null;
  hideBalances: boolean;
  leadMarket: MarketView | null;
  leadPoints: readonly Decimal[] | undefined;
}) {
  const fc = finderCopy.useCopy();
  const gradId = useId();
  const readyPortfolio = portfolio?.status === 'ready' ? portfolio.data : null;
  const margin = readyPortfolio ? computeMargin(readyPortfolio) : null;
  const equity = readyPortfolio ? computeEquity(readyPortfolio, hideBalances) : null;
  const marginOffset = margin ? Math.round((GAUGE_CIRC * (100 - margin.pct)) / 100) : GAUGE_CIRC;
  const equityOffset = equity ? Math.round((GAUGE_CIRC * (100 - equity.pct)) / 100) : GAUGE_CIRC;
  const leadTrend = leadMarket ? trendOf(leadMarket.change) : 'flat';
  const leadSpark = leadPoints ? sparkPath(leadPoints) : null;
  const watchQuotes = new Set(pageMarkets.map((market) => market.quote).filter(Boolean));
  const sharedQuote = pageMarkets.length > 0 && watchQuotes.size === 1 ? [...watchQuotes][0]! : null;

  return (
    <div className="finder-widgets" data-testid="finder-widgets">
      <div className="finder-tile finder-tile--watch" data-testid="finder-widget-watchlist" aria-pressed="true">
        <div className="finder-watch__body">
          {sharedQuote && (
            <div className="finder-watch__head">
              <span>{fc.t('Watchlist')}</span>
              <span className="finder-watch__unit">{sharedQuote}</span>
            </div>
          )}
          {pageMarkets.length > 0 ? (
            pageMarkets.map((market) => {
              const trend = trendOf(market.change);
              const baseTicker = marketCoin(market.coin);
              const priceLabel = market.last
                ? sharedQuote
                  ? market.quote === 'USD'
                    ? num.priceUsd(market.last)
                    : num.price(market.last)
                  : num.priceIn(market.last, market.quote)
                : null;
              return (
                <Key key={market.symbol} variant="quiet" aria-label={market.name} onPress={() => onOpenMarket(market)}>
                  <span className="finder-watch__row">
                    <span className="finder-watch__name">
                      <span className="finder-watch__coin">
                        <Coin asset={market.coin} />
                      </span>
                      <span className="finder-watch__ticker">{baseTicker}</span>
                    </span>
                    <span className="finder-watch__end">
                      {priceLabel ? <span className="finder-watch__price">{priceLabel}</span> : null}
                      <span
                        className={`finder-watch__move${
                          trend === 'gain' ? ' finder-watch__move--gain' : trend === 'loss' ? ' finder-watch__move--down' : ''
                        }`}
                      >
                        {changeText(market.change)}
                      </span>
                    </span>
                  </span>
                </Key>
              );
            })
          ) : (
            <p className="finder-widget__empty">{loading ? fc.t('Loading markets') : fc.t('No live markets available')}</p>
          )}
        </div>
        {pageCount > 1 && (
          <Key variant="quiet" data-testid="finder-watchlist-pager" aria-label={fc.t('Next watchlist page')} onPress={onCyclePage}>
            <span className="finder-pager">
              {Array.from({ length: pageCount }, (_, i) => (
                <span key={i} className="finder-pager__dot" data-active={i === currentPage ? 'true' : undefined} aria-hidden="true" />
              ))}
            </span>
          </Key>
        )}
      </div>

      <div className="finder-tile" data-testid="finder-widget-gauges">
        <div className="finder-gauges">
          <div className="finder-gauge">
            <svg className="finder-gauge__svg" viewBox="0 0 36 36" aria-hidden="true">
              <circle className="finder-gauge__track" cx="18" cy="18" r={GAUGE_RADIUS} />
              <circle
                className={`finder-gauge__arc ${margin?.high ? 'finder-gauge__arc--down' : 'finder-gauge__arc--gain'}`}
                cx="18"
                cy="18"
                r={GAUGE_RADIUS}
                strokeDasharray={GAUGE_CIRC}
                strokeDashoffset={marginOffset}
                transform="rotate(-90 18 18)"
              />
            </svg>
            <div className="finder-gauge__meta">
              <span className="finder-gauge__val">{margin ? margin.label : UNKNOWN}</span>
              <span className="finder-gauge__lbl">{fc.t('Margin')}</span>
            </div>
          </div>
          <div className="finder-gauge">
            <svg className="finder-gauge__svg" viewBox="0 0 36 36" aria-hidden="true">
              <circle className="finder-gauge__track" cx="18" cy="18" r={GAUGE_RADIUS} />
              <circle
                className="finder-gauge__arc"
                cx="18"
                cy="18"
                r={GAUGE_RADIUS}
                strokeDasharray={GAUGE_CIRC}
                strokeDashoffset={equityOffset}
                transform="rotate(-90 18 18)"
              />
            </svg>
            <div className="finder-gauge__meta">
              <span className="finder-gauge__val">{equity ? equity.label : UNKNOWN}</span>
              <span className="finder-gauge__lbl">{fc.t('Equity')}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="finder-tile finder-tile--spark" data-testid="finder-widget-sparkline">
        {leadMarket ? (
          <Key variant="quiet" onPress={() => onOpenMarket(leadMarket)}>
            <span className="finder-spark-btn">
              <span className="finder-spark__head">
                <span className="finder-spark__title">{leadMarket.name}</span>
                <span className="finder-spark__nums">
                  {leadMarket.last ? <span>{num.priceIn(leadMarket.last, leadMarket.quote)}</span> : null}
                  <span
                    className={
                      leadTrend === 'gain'
                        ? 'finder-watch__move--gain'
                        : leadTrend === 'loss'
                          ? 'finder-watch__move--down'
                          : 'finder-watch__move'
                    }
                  >
                    {changeText(leadMarket.change)}
                  </span>
                </span>
              </span>
              {leadSpark ? (
                <svg className="finder-spark__svg" viewBox="0 0 170 36" preserveAspectRatio="none" aria-hidden="true">
                  <defs>
                    <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="0%"
                        stopOpacity="0.28"
                        className={
                          leadTrend === 'gain'
                            ? 'finder-spark__stop--gain'
                            : leadTrend === 'loss'
                              ? 'finder-spark__stop--down'
                              : 'finder-spark__stop'
                        }
                      />
                      <stop
                        offset="100%"
                        stopOpacity="0"
                        className={
                          leadTrend === 'gain'
                            ? 'finder-spark__stop--gain'
                            : leadTrend === 'loss'
                              ? 'finder-spark__stop--down'
                              : 'finder-spark__stop'
                        }
                      />
                    </linearGradient>
                  </defs>
                  <line className="finder-spark__base" x1="0" y1="24" x2="170" y2="24" />
                  <path d={leadSpark.area} fill={`url(#${gradId})`} />
                  <path
                    className={`finder-spark__line${
                      leadTrend === 'gain' ? ' finder-spark__line--gain' : leadTrend === 'loss' ? ' finder-spark__line--down' : ''
                    }`}
                    d={leadSpark.line}
                  />
                </svg>
              ) : (
                <span className="finder-widget__empty">{fc.t('No live price series yet')}</span>
              )}
            </span>
          </Key>
        ) : (
          <p className="finder-widget__empty">{loading ? fc.t('Loading markets') : fc.t('No live price series yet')}</p>
        )}
      </div>
    </div>
  );
}

function trendOf(change: Decimal | null): 'gain' | 'loss' | 'flat' {
  const v = dec(change);
  return v === null || v === 0n ? 'flat' : v > 0n ? 'gain' : 'loss';
}
const changeText = (change: Decimal | null) => (change === null ? UNKNOWN : num.move(change));

function MarketLine({ market, points }: { market: MarketView; points: readonly Decimal[] | undefined }) {
  const trend = trendOf(market.change);
  return (
    <>
      <span className="app-row__lead">
        <Coin asset={market.coin} />
      </span>
      <span className="app-row__main">
        <span className="app-row__name">{market.name}</span>
        <span className="app-row__sub">{market.perp ? market.coinName : `${market.coinName}, spot`}</span>
      </span>
      {points && points.length > 1 ? <Sparkline points={points} trend={trend} /> : null}
      <span className="app-row__end finder-end">
        <span className="app-row__value app-num" data-money>
          {market.last ? num.priceIn(market.last, market.quote) : UNKNOWN}
        </span>
        <span className={`app-row__note app-num${trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : ''}`}>
          {changeText(market.change)}
        </span>
      </span>
    </>
  );
}

function Preview({ row, points }: { row: Row | undefined; points: readonly Decimal[] | undefined }) {
  const { t } = shellCopy.useCopy();
  if (!row) return <span className="finder-quiet">{t('Nothing chosen')}</span>;
  const market = row.market;
  if (market) {
    const trend = trendOf(market.change);
    const lines = [
      { label: t('24 h volume'), value: market.volume ? volumeText(market.volume, market.quote) : UNKNOWN },
      { label: t('Funding, 1 h'), value: market.perp ? (market.funding ? fundingText(market.funding) : UNKNOWN) : t('Spot') },
      { label: t('Open interest'), value: market.perp && market.interest ? volumeText(market.interest, market.quote) : UNKNOWN },
    ];
    return (
      <>
        <div className="finder-head">
          <Coin asset={market.coin} />
          <span className="app-row__main">
            <span className="app-row__name">{market.name}</span>
            <span className="app-row__sub">{market.perp ? market.coinName : `${market.coinName}, spot`}</span>
          </span>
        </div>
        <div className="finder-px">
          <span className="finder-fig app-num" data-money>
            {market.last ? (
              market.quote === 'USD' ? (
                num.priceUsd(market.last)
              ) : (
                <>
                  {market.price} <span className="finder-unit">{market.quote}</span>
                </>
              )
            ) : (
              UNKNOWN
            )}
          </span>
          <span className={`app-num${trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : ''}`}>
            {changeText(market.change)} <span className="finder-unit">24 h</span>
          </span>
        </div>
        {points && points.length > 1 ? (
          <div>
            <Sparkline points={points} trend={trend} />
          </div>
        ) : null}
        <Lines lines={lines} />
        <div className="finder-keys">
          <Key variant="grey" href={market.desk}>
            <Icon name="trade" small />
            {t('Trade on the desk')}
          </Key>
          <Door href={market.coinPage}>{t('Open {coin}', { coin: market.coinName })}</Door>
        </div>
      </>
    );
  }
  return (
    <>
      <div className="finder-head">
        <span className="finder-disc">
          <Icon name={row.icon ?? 'compass'} />
        </span>
        <span className="app-row__main">
          <span className="app-row__name" lang={row.lang}>
            {row.label}
          </span>
          {row.hint ? <span className="app-row__sub">{row.hint}</span> : null}
        </span>
      </div>
      <p className="finder-line">
        {row.group === 'Your activity' ? t('Opens this line in Activity, with its receipt.') : t('Opens it here. Press Enter.')}
      </p>
      <div className="finder-keys">
        <Key variant="grey" href={row.href}>
          {t('Open')}
        </Key>
      </div>
    </>
  );
}

function volumeText(value: Decimal, quote: string): string {
  return num.volume(value, quote);
}
const fundingText = (rate: Decimal): string => num.rate(rate);

function marketsNote(
  source: Loadable<MarketRow[]>,
  loading: boolean,
  typed: boolean,
  t: ReturnType<typeof shellCopy.useCopy>['t'],
): string | null {
  if (!typed) return null;
  if (loading) return t('Finding markets');
  if (source.status === 'error') return t('Markets can’t be searched right now. Screens and Help still are.');
  return null;
}

function helpNote(help: HelpState, t: ReturnType<typeof shellCopy.useCopy>['t']): string | null {
  if (help.status === 'loading') return t('Searching Help');
  if (help.status === 'unset') return t('Help articles are hidden: no limit for the number of results is set.');
  if (help.status === 'failed') return t('Help articles did not load.');
  return null;
}

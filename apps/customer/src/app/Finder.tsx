import { DESK_PATH } from './way-in';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-tools.css';
import './finder.css';
import { venueSpark, MarketSpark } from '../shared/MarketSpark';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useApi, useSession } from '../features/session/session';
import {
  ChipGroup,
  Coin,
  SearchInput,
  Door,
  WidgetCard,
  useAppProduct,
  CommandBar,
  Plane,
  Icon,
  IconKey,
  Key,
  Lines,
  PanelLink,
  type IconName,
} from '@intafaced/ui/app';
import { useActivity, type ActivityItem } from '../data/activity';
import { dec } from '../data/decimal';
import { useFavorites } from '../data/favorites';
import { num } from '../data/figures';
import { UNKNOWN } from '../data/format';
import { useSparklines } from '../data/hooks';
import { everyMarket, useMarketCatalogue } from '../data/market-catalogue';
import { marketCoin, marketName } from '../data/market-name';
import type { Decimal, Loadable, MarketRow, TickerRow } from '../data/types';
import { useVenueDays } from '../data/venue-day';
import { useVenueMarketStates } from '../data/venue-market-states';
import { detailHref } from '../features/money/screen/activity-detail';
import { groupActivity } from '../features/money/screen/activity-view';
import { assetName, homeCopy } from '../features/home/screen/copy';
import { dayTime } from '../features/home/screen/clock';
import { copyText } from '../features/pay/screen/share';
import { savePreferences, usePreferences } from '../shared/preferences';
import { defineCopy } from '../shared/i18n';
import { isHiddenPath } from './feature-registry';
import { navigate } from './location';
import { coinHref, findRoom, roomTitle, roomDescription, roomPath, searchRooms } from './navigation';
import { useHelpResultCap, useHelpSearch, type HelpState } from './search-help';
import { paymentHref, usePaymentSearch, type PaymentState } from './search-payment';
import { searchCopy } from './search-copy';
import { useTimeout, useWhenSet } from '../shared/outside';
import { useCommittedRef } from '../shared/committed-ref';
import { listings } from '../features/home/screen/select';
import { NOTIFY_NAV_METRICS_SEARCH_MISS } from '@intafaced/contracts/notify-nav-metrics-procedures';

import type { Held, Kind } from './TopSearch';

const finderCopy = defineCopy('customer.finder', {
  'Hide balances': 'Hide balances',
  'Show balances': 'Show balances',
  'Copy wallet': 'Copy wallet address · {address}',
  Copied: 'Wallet address copied',
  'Copy failed': 'Couldn’t copy. Check clipboard access.',
  Watch: 'Add to watchlist',
  Unwatch: 'Remove from watchlist',
  Run: 'Run',
  Portfolio: 'Portfolio',
  'P&L': 'Open P&L',
  Available: 'Withdrawable',
  'Move money': 'Move money',
  Commands: 'Commands',
  Positions: 'Positions',
  'Find or run': 'Search or type /',
  'Quick actions': 'Quick actions',
  'Next watchlist page': 'Next watchlist page',
  'Loading markets': 'Loading markets',
  'No live markets available': 'No live markets available',
  'Market details': 'Market details',
  Watchlist: 'Watchlist',
  Jump: 'Jump',
  Actions: 'Actions',
  'Buy crypto': 'Buy crypto',
  'Buy spot': 'Buy {asset}',
  'Convert between assets': 'Convert between assets',
  'Deposit, withdraw or send': 'Deposit, withdraw or send',
  'Open trading desk': 'Pro Desk',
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
  { command: '/trade', labelKey: 'Open trading desk', href: DESK_PATH, icon: 'trade', keywords: 'trade desk perps futures' },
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
  change: Decimal | null;
  volume: Decimal | null;
  funding: Decimal | null;
  interest: Decimal | null;
  desk: string;
  coinPage: string;
}
const EMPTY_MARKETS: readonly MarketView[] = [];

type Row = {
  key: string;
  group: Group;
  label: string;
  hint: string;
  icon?: IconName;
  market?: MarketView;
  lang?: string;
  shortcut?: string;
} & ({ href: string } | { run: () => void });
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
  onBuy,
  helpCap,
  inputRef,
  boxRef,
  triggerRef,
  close,
  closeAndFocus,
}: {
  held: Held;
  onBuy?: PanelProps['onBuy'];
  helpCap?: number | null;
  inputRef: RefObject<HTMLInputElement | null>;
  boxRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  close: () => void;
  closeAndFocus?: () => void;
}) {
  const { t, requestedLocale } = searchCopy.useCopy();
  const fc = finderCopy.useCopy();
  const { mode } = useSession();
  const keysRef = useRef<((event: KeyboardEvent) => void) | null>(null);
  const { query, setQuery, active, setActive, kind, setKind, watchPage, setWatchPage, counted } = held;
  const listId = useId();
  useWhenSet(inputRef, (box) => {
    box.current?.focus();
    const end = box.current?.value.length ?? 0;
    if (held.typedEarly.current || box.current?.value === '/') box.current?.setSelectionRange(end, end);
    else box.current?.select();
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
    <div className="finder-portal" data-system="app" data-palette="titanium">
      <div className="finder-scrim" aria-hidden="true" onPointerDown={close} />
      <Plane
        material={location.pathname.startsWith('/trade/') ? 'solid' : 'glass'}
        ref={boxRef}
        className="finder-dialog"
        data-idle={!query.trim() || undefined}
        data-desk={location.pathname.startsWith('/trade/') || undefined}
        role="dialog"
        aria-modal="true"
        aria-label={t('Search')}
        onKeyDown={(event) => {
          if (event.key === 'Tab' && !event.defaultPrevented) {
            const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('input,button:not(:disabled),a[href],summary')].filter(
              (el) => el.tabIndex >= 0 && el.getClientRects().length,
            );
            const edge = event.shiftKey ? stops[0] : stops.at(-1);
            if (edge && event.target === edge) {
              event.preventDefault();
              (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
            }
          }
        }}
      >
        <CommandBar back={<IconKey icon="back" label={t('Close search')} onPress={dismissWithFocus} />}>
          <SearchInput
            ref={inputRef}
            name="global-search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-label={t('Search markets')}
            aria-activedescendant={`${listId}-${active}`}
            placeholder={fc.t('Find or run')}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => keysRef.current?.(event)}
          />
          <kbd className="finder-kbd finder-esc">Esc</kbd>
        </CommandBar>
        <SearchData
          values={held.values}
          onBuy={onBuy}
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
          dismiss={dismissWithFocus}
          counted={counted}
        />
      </Plane>
    </div>
  );

  return typeof document === 'undefined' ? overlay : createPortal(overlay, document.body);
}

function SearchData({
  helpCap,
  ...props
}: Omit<PanelProps, 'help' | 'payment' | 'activity' | 'source' | 'perps' | 'tickers' | 'facts' | 'fromVenue'> & {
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
      source={markets}
      perps={perps}
      tickers={catalogue.tickers}
      facts={facts}
      fromVenue={catalogue.source === 'venue'}
    />
  );
}

function SignedInData(props: Omit<PanelProps, 'activity'>) {
  const activity = useActivity();
  return <SearchPanel {...props} activity={activity} />;
}

interface PanelProps {
  values: Held['values'];
  id: string;
  query: string;
  pages: Row[];
  help: HelpState;
  payment: PaymentState;
  activity: Loadable<{ items: ActivityItem[] }> | null;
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
  dismiss: () => void;
  onBuy?: (asset: string, symbol: string) => void;
  counted: RefObject<string | null>;
  fromVenue: boolean;
  source: Loadable<MarketRow[]>;
  perps: ReadonlySet<string>;
  tickers: Loadable<Record<string, TickerRow>>;
  facts: Record<string, { funding: Decimal | null; interest: Decimal | null }>;
}

function SearchPanel({
  values,
  id,
  query,
  pages,
  help,
  payment,
  activity,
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
  dismiss,
  onBuy,
  source,
  perps,
  tickers,
  facts,
  fromVenue,
  counted,
}: PanelProps) {
  const { t } = searchCopy.useCopy();
  const fc = finderCopy.useCopy();
  const names = homeCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const futures = desktop && location.pathname.startsWith(DESK_PATH);
  const actions = useRef<HTMLDetailsElement>(null);
  const { timeZone, hideBalances } = usePreferences();
  const { session, userId } = useSession();
  const signedIn = Boolean(session);
  const { favorites, toggle } = useFavorites(userId);
  const [copied, setCopied] = useState<{ address: string; success: boolean } | null>(null);
  useTimeout(() => setCopied(null), copied === null ? null : 2000);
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
      change: ticker?.changePct24h ?? null,
      volume: ticker?.quoteVolume24h ?? null,
      funding: facts[market.symbol]?.funding ?? null,
      interest: facts[market.symbol]?.interest ?? null,
      desk: perp ? `${DESK_PATH}/${encodeURIComponent(market.symbol)}` : `/trade/spot/${market.symbol.replace('/', '-')}`,
      coinPage: coinHref(market.base, signedIn),
    };
  };

  const quickJumpTargets = QUICK_JUMPS.map((path) => (isHiddenPath(path) ? null : path));

  const slashRows = ((): Row[] => {
    if (!isSlash) return [];
    const needle = trimmed.toLowerCase();
    const actions: Row[] = [];
    if (signedIn) {
      const label = hideBalances ? '/show' : '/hide';
      if (label.startsWith(needle) && (!hideBalances || needle !== '/'))
        actions.push({
          key: label,
          group: 'Quick actions',
          label,
          icon: hideBalances ? 'eye' : 'eyeoff',
          hint: fc.t(hideBalances ? 'Show balances' : 'Hide balances'),
          run: () => {
            savePreferences({ hideBalances: !hideBalances });
            setQuery('');
            setActive(0);
            dismiss();
          },
        });
      const address = values.wallet;
      if ('/copy'.startsWith(needle) && !hideBalances && address && /^0x[0-9a-f]{40}$/i.test(address) && !/^0x0{40}$/i.test(address)) {
        actions.push({
          key: '/copy',
          group: 'Quick actions',
          label: '/copy',
          icon: 'copy',
          hint: fc.t('Copy wallet', { address: `${address.slice(0, 6)}…${address.slice(-4)}` }),
          run: () => {
            setCopied(null);
            void copyText(address).then((success) => setCopied({ address, success }));
          },
        });
      }
    }
    for (const item of SLASH_ACTIONS) {
      const href = item.href;
      if (isHiddenPath(href)) continue;
      const hint = fc.t(item.labelKey);
      if (!`${item.command} ${hint} ${item.keywords}`.toLowerCase().includes(needle.slice(1))) continue;
      actions.push({ key: item.command, group: 'Quick actions', label: item.command, hint, href, icon: item.icon });
    }
    return actions.sort((a, b) => Number(b.label.startsWith(needle)) - Number(a.label.startsWith(needle)));
  })();

  const orderedMarkets = ((): MarketView[] => {
    if (source.status !== 'ready') return [];
    const futuresHidden = isHiddenPath(DESK_PATH);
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
    const size = signedIn ? 1 : WATCHLIST_PAGE_SIZE;
    const chunked: MarketView[][] = [];
    for (let i = 0; i < capped.length; i += size) {
      chunked.push(capped.slice(i, i + size));
    }
    return chunked;
  }, [orderedMarkets, signedIn]);

  const pageCount = watchPages.length;
  const currentWatchPage = pageCount > 0 ? ((watchPage % pageCount) + pageCount) % pageCount : 0;
  const pageMarkets = watchPages[currentWatchPage] ?? EMPTY_MARKETS;
  const widgetRow = useRef<HTMLDivElement>(null);
  const widgetLinks = () => Array.from(widgetRow.current?.querySelectorAll<HTMLAnchorElement>('a') ?? []);

  const paymentList = ((): Row[] =>
    payment.status === 'ready'
      ? [
          {
            key: `payment:${payment.payment.id}`,
            group: 'Your activity',
            label: payment.payment.id,
            hint: hideBalances ? '••••' : `${payment.payment.amount} ${payment.payment.assetId}`,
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
        const amount = hideBalances ? '••••' : `${item.direction === 'in' ? '+' : '−'}${num.exact(item.amount)} ${item.asset}`;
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
    const futuresHidden = isHiddenPath(DESK_PATH);
    const matchRank = (market: MarketRow) =>
      Number(futures && perps.has(market.symbol) && market.base.toLowerCase() === trimmed.toLowerCase());
    const marketRows = listed
      .filter((market) => !(perps.has(market.symbol) && futuresHidden))
      .filter((market) => {
        const coinTitle = assetName(marketCoin(market.base), names) ?? '';
        return fits(`${market.symbol} ${marketName(market.symbol)} ${market.base} ${market.quote} ${coinTitle}`);
      })
      .sort((a, b) => matchRank(b) - matchRank(a))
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
  function choose(row: Row | undefined, trade = false) {
    if (!row) return;
    if ('run' in row) return row.run();
    if (words.length && !isSlash) writeRecent([trimmed, ...recent.filter((x) => x !== trimmed)]);
    openPath(trade && row.market ? row.market.desk : row.href);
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
  const selected = visible[at];
  const selectedMarket = selected?.market;
  const spotBuy =
    desktop &&
    fromVenue &&
    signedIn &&
    !hideBalances &&
    selectedMarket &&
    !selectedMarket.perp &&
    selectedMarket.quote === 'USDC' &&
    onBuy &&
    !isHiddenPath('/trade/buy')
      ? () => onBuy(selectedMarket.coin, selectedMarket.symbol)
      : null;
  const primary = () => (spotBuy ? spotBuy() : choose(selected, true));
  useWhenSet(visible[at] ? id + '-' + at : null, (selected) => {
    document.getElementById(selected)?.scrollIntoView?.({ block: 'nearest' });
  });
  function showActions(position: number) {
    if (position !== at) flushSync(() => setActive(position));
    if (!actions.current) return;
    actions.current.open = true;
    actions.current.querySelector<HTMLElement>('button, a[href]')?.focus();
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (desktop && selectedMarket && actions.current && event.key === 'Enter' && !event.shiftKey) {
      if (event.altKey) {
        event.preventDefault();
        if (!event.repeat) showActions(at);
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        if (!event.repeat) primary();
        return;
      }
    }
    if (isSlash && event.key === 'Tab' && !event.shiftKey && visible[at] && visible[at]?.label !== trimmed) {
      event.preventDefault();
      setQuery(visible[at]!.label);
      setActive(0);
      return;
    }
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
    if (!words.length && event.key === 'ArrowUp' && at === 0 && widgetLinks().length) {
      event.preventDefault();
      widgetLinks()[0]?.focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(visible.length ? (at + 1) % visible.length : 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(visible.length ? (at - 1 + visible.length) % visible.length : 0);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (event.shiftKey && selectedMarket && signedIn && words.length) return toggle(selectedMarket.symbol);
      if (selected && 'run' in selected && selected.label === '/show' && trimmed.toLowerCase() !== selected.label) {
        setQuery(selected.label);
        return;
      }
      if (missed) countMiss();
      choose(visible[at]);
    }
  }
  useCommittedRef(keysRef, onKeyDown);

  const sparkSymbols = useMemo(() => {
    const out = new Set<string>();
    for (const row of visible) if (row.market) out.add(row.market.symbol);
    if (!words.length) for (const market of pageMarkets) out.add(market.symbol);
    return [...out];
  }, [visible, words.length, pageMarkets]);
  const sparks = useSparklines(fromVenue ? [] : sparkSymbols);
  const days = useVenueDays(fromVenue ? sparkSymbols : []);
  const spark = (symbol: string) => venueSpark(fromVenue && days.status === 'ready' ? days.data[symbol] : undefined);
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
                    data-market={row.market ? row.market.symbol : undefined}
                    onMouseMove={() => {
                      if (at !== position && !actions.current?.open) setActive(position);
                    }}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      if (event.target instanceof Element && event.target.closest('.finder-more')) showActions(position);
                      else choose(row);
                    }}
                  >
                    {row.market ? (
                      <>
                        <MarketLine {...spark(row.market.symbol)} market={row.market} points={points(row.market.symbol)} />
                        {desktop && (
                          <span aria-hidden="true" className="finder-more">
                            •••
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="app-row__lead">
                          <Icon name={row.icon ?? 'compass'} small />
                        </span>
                        <span className="app-row__main">
                          <span className="app-row__name" lang={row.lang}>
                            {row.label}
                          </span>
                          {row.hint ? (
                            <small className="app-row__sub" id={`${id}-${position}-where`}>
                              {row.hint}
                            </small>
                          ) : null}
                        </span>
                        {row.shortcut ? <kbd className="finder-kbd">{row.shortcut}</kbd> : null}
                        <span className="app-row__chev" aria-hidden="true">
                          <Icon name={'run' in row ? 'arrow' : 'chev'} small />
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
        <div
          className="finder-widgets"
          data-testid="finder-widgets"
          ref={widgetRow}
          onKeyDown={(event) => {
            const links = widgetLinks();
            const pos = links.indexOf(event.target as HTMLAnchorElement);
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive(0);
              inputRef.current?.focus();
            } else if (pos >= 0 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
              event.preventDefault();
              const step = event.key === 'ArrowLeft' ? -1 : 1;
              links[(pos + step + links.length) % links.length]?.focus();
            } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey && event.key !== ' ') {
              event.preventDefault();
              setQuery(event.key);
              setActive(0);
              inputRef.current?.focus();
            }
          }}
        >
          <div
            className="app-widgetgrid"
            data-personal={signedIn || undefined}
            role="group"
            aria-label={fc.t('Watchlist')}
            data-testid="finder-widget-watchlist"
          >
            {signedIn && !isHiddenPath('/money') && (
              <WidgetCard
                tone="accent"
                title={
                  <>
                    <Icon name="money" small />
                    {fc.t('Portfolio')}
                  </>
                }
                href="/money"
                onOpen={() => openPath('/money')}
              >
                <strong className="app-num">
                  {hideBalances ? '••••' : values.portfolio != null ? num.money(values.portfolio) : fc.t('Open Money')}
                </strong>
              </WidgetCard>
            )}
            {signedIn && values.available != null && !isHiddenPath('/money/move') ? (
              <WidgetCard
                title={
                  <>
                    <Icon name="withdraw" small />
                    {fc.t('Available')}
                  </>
                }
                href="/money/move"
                onOpen={() => openPath('/money/move')}
              >
                <strong className="app-num">{hideBalances ? '••••' : num.money(values.available)}</strong>
              </WidgetCard>
            ) : (
              signedIn &&
              !isHiddenPath('/trade/positions') && (
                <WidgetCard
                  title={
                    <>
                      <Icon name="pulse" small />
                      {fc.t('P&L')}
                    </>
                  }
                  href="/trade/positions"
                  onOpen={() => openPath('/trade/positions')}
                >
                  <strong
                    className={
                      hideBalances || values.pnl == null
                        ? 'app-num'
                        : trendOf(values.pnl) === 'loss'
                          ? 'app-num app-down'
                          : trendOf(values.pnl) === 'gain'
                            ? 'app-num app-gain'
                            : 'app-num'
                    }
                  >
                    {hideBalances ? '••••' : values.pnl != null ? num.moneyChange(values.pnl) : fc.t('Positions')}
                  </strong>
                </WidgetCard>
              )
            )}
            {pageMarkets.map((market) => {
              const href = market.perp ? market.desk : market.coinPage;
              const history = points(market.symbol);
              const trend = trendOf(market.change);
              return (
                <WidgetCard
                  key={market.symbol}
                  tone="market"
                  title={
                    <>
                      <Coin asset={market.coin} />
                      {market.name}
                    </>
                  }
                  href={href}
                  onOpen={() => openPath(href)}
                >
                  <strong className="app-num">{market.last ? num.priceIn(market.last, market.quote) : UNKNOWN}</strong>
                  <small className={trend === 'gain' ? 'app-gain' : trend === 'loss' ? 'app-down' : undefined}>
                    {changeText(market.change)}
                    {history && history.length > 1 && history.every((p) => p.trim() && Number.isFinite(Number(p))) && (
                      <MarketSpark {...spark(market.symbol)} points={history} trend={trend} />
                    )}
                  </small>
                </WidgetCard>
              );
            })}
            {!pageMarkets.length && (
              <span className="finder-quiet">{loading ? fc.t('Loading markets') : fc.t('No live markets available')}</span>
            )}
            {signedIn && !isHiddenPath('/money/move') && (
              <WidgetCard
                title={
                  <>
                    <Icon name="send" small />
                    {fc.t('Quick actions')}
                  </>
                }
                href="/money/move"
                onOpen={() => openPath('/money/move')}
              >
                <strong>
                  {fc.t('Move money')} <Icon name="chev" small />
                </strong>
              </WidgetCard>
            )}
          </div>
          <div className="finder-tools">
            <Key
              variant="quiet"
              onClick={() => {
                setQuery('/');
                setActive(0);
                inputRef.current?.focus();
              }}
            >
              <kbd className="finder-kbd">/</kbd> {fc.t('Commands')}
            </Key>
            {pageCount > 1 && (
              <Key
                variant="quiet"
                data-testid="finder-watchlist-pager"
                aria-label={fc.t('Next watchlist page')}
                onClick={() => cycleWatchPage(1)}
              >
                {fc.t('Watchlist')} {currentWatchPage + 1} / {pageCount} <Icon name="chev" small />
              </Key>
            )}
          </div>
        </div>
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
          {isSlash && (
            <div role="status" className="finder-feedback">
              {copied === null || copied.address !== values.wallet || !visible.some((row) => row.key === '/copy')
                ? null
                : fc.t(copied.success ? 'Copied' : 'Copy failed')}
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
        {words.length > 0 && selectedMarket && (
          <details ref={actions} className="finder-pane" key={visible[at]?.key}>
            <summary aria-keyshortcuts={desktop ? 'Alt+Enter' : undefined}>
              {desktop ? fc.t('Actions') : fc.t('Market details')} · {selectedMarket.name}
              {desktop && <kbd className="finder-kbd">{isMac ? '⌥' : 'Alt'} ↵</kbd>}
            </summary>
            <div className="finder-actions">
              {spotBuy && (
                <Key variant="grey" onPress={spotBuy}>
                  {fc.t('Buy spot', { asset: selectedMarket.coin })} <kbd className="finder-kbd">{MOD_LABEL}↵</kbd>
                </Key>
              )}
              <Preview market={selectedMarket} onTrade={() => choose(selected, true)} onCoin={() => openPath(selectedMarket.coinPage)} />
              {signedIn && (
                <Key
                  variant="quiet"
                  aria-keyshortcuts="Shift+Enter"
                  aria-pressed={favorites.includes(selectedMarket.symbol)}
                  onClick={() => toggle(selectedMarket.symbol)}
                >
                  <Icon name="star" small />
                  {fc.t(favorites.includes(selectedMarket.symbol) ? 'Unwatch' : 'Watch')} <kbd className="finder-kbd">⇧ Enter</kbd>
                </Key>
              )}
            </div>
          </details>
        )}
      </div>
      <div className="finder-foot" aria-hidden="true">
        {selectedMarket && words.length > 0 ? (
          <span className="finder-foot__item">
            {spotBuy ? fc.t('Buy spot', { asset: selectedMarket.coin }) : t('Trade on the desk')}{' '}
            <kbd className="finder-kbd">{MOD_LABEL}↵</kbd>
          </span>
        ) : (
          <>
            <span className="finder-foot__item">
              <kbd className="finder-kbd">↑↓</kbd>
              {t('Move')}
            </span>
            <span className="finder-foot__item">
              <kbd className="finder-kbd">Enter</kbd>
              {selected && 'run' in selected ? fc.t('Run') : t('Open')}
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
                <kbd className="finder-kbd">{isMac ? '⌘ ⇧ ↑↓' : 'Ctrl ⇧ ↑↓'}</kbd>
                {fc.t('Watchlist')}
              </span>
            )}
          </>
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

function trendOf(change: Decimal | null): 'gain' | 'loss' | 'flat' {
  const v = dec(change);
  return v === null || v === 0n ? 'flat' : v > 0n ? 'gain' : 'loss';
}
const changeText = (change: Decimal | null) => (change === null ? UNKNOWN : num.move(change));

function MarketLine({
  market,
  points,
  times,
  opening,
}: {
  opening?: string;
  times?: readonly number[];
  market: MarketView;
  points: readonly Decimal[] | undefined;
}) {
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
      {points && points.length > 1 ? <MarketSpark opening={opening} times={times} points={points} trend={trend} /> : null}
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

function Preview({ market, onTrade, onCoin }: { market: MarketView; onTrade: () => void; onCoin: () => void }) {
  const { t } = searchCopy.useCopy();
  const lines = [{ label: t('24 h volume'), value: market.volume ? num.volume(market.volume, market.quote) : UNKNOWN }];
  if (market.perp) {
    lines.push(
      { label: t('Funding, 1 h'), value: market.funding ? num.rate(market.funding) : UNKNOWN },
      { label: t('Open interest'), value: market.interest ? num.volume(market.interest, market.quote) : UNKNOWN },
    );
  } else lines.push({ label: t('Kind'), value: t('Spot') });
  return (
    <>
      <Lines lines={lines} />
      <div className="finder-keys">
        <Key variant="grey" href={market.desk} onPress={onTrade}>
          <Icon name="trade" small />
          {t('Trade on the desk')}
        </Key>
        <Door href={market.coinPage} onPress={onCoin}>
          {t('Open {coin}', { coin: market.coinName })}
        </Door>
      </div>
    </>
  );
}

function marketsNote(
  source: Loadable<MarketRow[]>,
  loading: boolean,
  typed: boolean,
  t: ReturnType<typeof searchCopy.useCopy>['t'],
): string | null {
  if (!typed) return null;
  if (loading) return t('Finding markets');
  if (source.status === 'error') return t('Markets can’t be searched right now. Screens and Help still are.');
  return null;
}

function helpNote(help: HelpState, t: ReturnType<typeof searchCopy.useCopy>['t']): string | null {
  if (help.status === 'loading') return t('Searching Help');
  if (help.status === 'unset') return t('Help articles are hidden: no limit for the number of results is set.');
  if (help.status === 'failed') return t('Help articles did not load.');
  return null;
}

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
  BrandMark,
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
import { marketCoin } from '../data/market-name';
import type { Decimal, Loadable, MarketRow } from '../data/types';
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
import { NOTIFY_NAV_METRICS_SEARCH_MISS } from '@intafaced/contracts/notify-nav-metrics-procedures';

import { accountSheetHref } from '../features/trade/screen/perps/account-sheet-address';
import { askDesk } from '../shared/desk-ask';
import { searchAnswerCopy } from './search-answer-copy';
import { answerAsk, cancelRow, type AnswerAct, type AnswerRow, type AnswerWorld, type SpotDraft } from './search-answers';
import { namedCoin, nearestCoin, readLine, type CoinWords, type SearchAsk } from './search-ask';
import { CardRanges, CoinCard } from './search-card';
import type { CardRange } from './search-chart';
import { findMarkets, indexMarkets, mainMarket, type MarketIndex, type MarketView } from './search-markets';
import { ActionMenu, ALT_ENTER, Keys, MOD_KEY, type RowAction } from './search-menu';
import { UnreadMarks } from './search-marks';
import { expand, type Expansion } from './saved-words';
import { savedIn, useSavedWords, WithSavedWords, type KeptWords } from './search-words';
import { useOwnAccount, type OwnFigures } from './search-own';
import { alone, isTrade, orderAsked, stillTyping, unreadIn, type TypedLine } from './search-trade';
import { TradeFigures } from './search-trade-card';
import { useOrderWorld } from '../features/trade/screen/futures/use-order-world';
import { runsOf, sameKeys, settle } from './search-settle';
import type { Held, Kind } from './TopSearch';
import { useStopTyped } from '../shared/draft-stop';
import { rememberRisk } from '../shared/last-risk';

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
  Actions: 'Actions',
  'Buy crypto': 'Buy crypto',
  'Convert between assets': 'Convert between assets',
  'Deposit, withdraw or send': 'Deposit, withdraw or send',
  'Open trading desk': 'Pro Desk',
  'Open wallet': 'Open wallet',
  'Go to Home': 'Go to Home',
  'Open Money': 'Open Money',
  'Open Account': 'Open Account',
  Ask: 'Find a coin, buy, move money, or do anything',
  Understood: 'You mean',
  Price: 'Price',
  'Other markets': 'Other markets',
  Suggestions: 'Suggestions',
  'Your words': 'Your words',
  Try: 'Try',
  Action: 'Action',
  Order: 'Order',
  Position: 'Position',
  'Buy or sell': 'Buy or sell',
  Deposit: 'Deposit',
  'Move between': 'Move between your accounts',
  More: 'More',
  'Tab fills in': 'Tab: go on with “{words}”',
  'Tab moves on': 'Tab: next control',
  Sell: 'Sell',
  'No change known': 'Change unavailable',
  'Close a position': 'Close a position',
  'Cancel orders': 'Cancel an order',
  'Ready to use': 'Ready to use',
  'Position long': '{coin} long',
  'Position short': '{coin} short',
  'Your long': 'Your {coin} long',
  'Your short': 'Your {coin} short',
  'Size and leverage': '{amount} {coin} · {times}',
  'Order to buy': 'Your order to buy {amount} {coin}',
  'Order to sell': 'Your order to sell {amount} {coin}',
  'Waiting at': 'waiting at {price}',
  'On the desk': '{coin} on Pro Desk',
  'Open on the desk': 'Open on Pro Desk',
  'Price and chart': '{coin} price and chart',
  'Did you mean': 'Did you mean this?',
  'Go on': 'Go on',
  Review: 'Review',
  'Fill the ticket': 'Fill in the ticket',
  'Open the alert': 'Open the alert',
  Choose: 'Choose',
  Market: 'Market',
  '24h volume': '24h volume',
  'Max leverage': 'Max leverage',
  Buy: 'Buy',
  'Close half long': 'Close half of your long',
  'Close half short': 'Close half of your short',
  'Close long': 'Close all of your long',
  'Close short': 'Close all of your short',
  Protect: 'Protect it with a stop',
  'Tell me at a price': 'Tell me at a price',
  'Narrow this list': 'Type to narrow this list',
  'No such action': 'No action here has those words.',
  'Try a market': 'Try a market or action',
  'Use example': 'Use example',
});

type OwnGroup = 'Understood' | 'Price' | 'Other markets' | 'Suggestions' | 'Your words' | 'Try';
type Group = 'Quick actions' | 'Markets' | 'Screens' | 'Help' | 'Your activity' | 'Jump to' | 'Most traded' | OwnGroup;
const isOwnGroup = (group: Group): group is OwnGroup =>
  group === 'Understood' ||
  group === 'Price' ||
  group === 'Other markets' ||
  group === 'Suggestions' ||
  group === 'Your words' ||
  group === 'Try';
const KINDS: readonly {
  id: Kind;
  group: Group | null;
  label: 'All' | Exclude<Group, 'Quick actions' | 'Jump to' | 'Most traded' | OwnGroup>;
}[] = [
  { id: 'all', group: null, label: 'All' },
  { id: 'markets', group: 'Markets', label: 'Markets' },
  { id: 'screens', group: 'Screens', label: 'Screens' },
  { id: 'help', group: 'Help', label: 'Help' },
  { id: 'activity', group: 'Your activity', label: 'Your activity' },
];
const GROUPS: readonly Group[] = ['Markets', 'Quick actions', 'Screens', 'Help', 'Your activity'];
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
  tag?: string;
  value?: AnswerRow['value'];
  estimate?: string;
  effect?: AnswerRow['effect'];
  trade?: AnswerRow['trade'];
  offered?: AnswerRow['offered'];
  go?: string;
  completes?: string;
  said?: string;
  card?: boolean;
  actions?: readonly RowAction[];
} & ({ href: string } | { run: () => void });
const perGroup = 8;
const inAll = 4;
const TOP_COINS = 5;
const OWN_ORDERS_SHOWN = 6;
const FIGURES = 4;
const CHOICES_BESIDE_THE_CHART = 3;
const OWN_POSITIONS_IN_FIGURES = 2;
const MISS_SETTLE_MS = 1_200;
const ENOUGH_LETTERS_FOR_AN_ACTION = 3;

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

const stopsIn = (box: Element) =>
  [...box.querySelectorAll<HTMLElement>('input,button:not(:disabled),a[href],summary')].filter(
    (el) => el.tabIndex >= 0 && el.getClientRects().length,
  );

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
  const desktop = useAppProduct() === 'desktop';
  const listId = useId();
  const [headKeys, setHeadKeys] = useState<HTMLElement | null>(null);
  const [marks, setMarks] = useState<HTMLElement | null>(null);
  useWhenSet(inputRef, (box) => {
    box.current?.focus();
    const end = box.current?.value.length ?? 0;
    const picked = held.picked.current;
    if (picked) box.current?.setSelectionRange(held.typedEarly.current ? picked.to : picked.from, picked.to);
    else if (held.typedEarly.current || box.current?.value === '/') box.current?.setSelectionRange(end, end);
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

  const input = (
    <SearchInput
      ref={inputRef}
      name="global-search"
      role="combobox"
      aria-expanded="true"
      aria-controls={listId}
      aria-describedby={`${listId}-say`}
      aria-autocomplete="list"
      aria-label={t('Search markets')}
      placeholder={fc.t(desktop ? 'Ask' : 'Find or run')}
      value={query}
      onChange={(event) => {
        setQuery(event.target.value);
        setActive(0);
      }}
      onScroll={(event) => {
        if (marks) marks.style.translate = `${-event.currentTarget.scrollLeft}px`;
      }}
      onKeyDown={(event) => keysRef.current?.(event)}
    />
  );
  const data = {
    values: held.values,
    onBuy,
    id: listId,
    query,
    pages,
    helpCap,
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
    dismiss: dismissWithFocus,
    counted,
    marks,
    headKeys,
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
            const stops = stopsIn(event.currentTarget);
            const edge = event.shiftKey ? stops[0] : stops.at(-1);
            if (edge && event.target === edge) {
              event.preventDefault();
              (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
            }
          }
        }}
      >
        <CommandBar
          back={<IconKey icon="back" label={t('Close search')} onPress={dismissWithFocus} />}
          end={desktop && <span ref={setHeadKeys} className="finder-headkeys" />}
        >
          {desktop ? (
            <span className="finder-line">
              {input}
              <span className="finder-marks" aria-hidden="true">
                <span ref={setMarks} />
              </span>
            </span>
          ) : (
            <>
              {input}
              <kbd className="finder-kbd finder-esc">Esc</kbd>
            </>
          )}
        </CommandBar>
        {desktop ? <WithSavedWords>{(kept) => <SearchData {...data} kept={kept} />}</WithSavedWords> : <SearchData {...data} kept={null} />}
        {desktop && (
          <div className="finder-close">
            <Key variant="quiet" aria-label={t('Close search')} onClick={dismissWithFocus}>
              <Keys of={['Esc']} />
            </Key>
          </div>
        )}
      </Plane>
    </div>
  );

  return typeof document === 'undefined' ? overlay : createPortal(overlay, document.body);
}

function SearchData({
  helpCap,
  ...props
}: Omit<PanelProps, 'help' | 'payment' | 'activity' | 'source' | 'index' | 'ask' | 'line' | 'word' | 'own' | 'fromVenue'> & {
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
    const out: Record<string, { funding: Decimal | null; interest: Decimal | null; leverage: Decimal | null }> = {};
    if (venue.status === 'ready')
      for (const m of venue.data.value.markets)
        out[m.symbol] = { funding: m.funding1h ?? null, interest: m.openInterest ?? null, leverage: m.maxLeverage ?? null };
    return out;
  }, [venue]);
  const mainList = venue.status === 'ready' ? venue.data.value.venue.displayName : '';
  const desktop = useAppProduct() === 'desktop';
  const { session, mode, profiles, userId } = useSession();
  const signedIn = Boolean(session);
  const { favorites } = useFavorites(userId);
  const { language } = usePreferences();
  const fromVenue = catalogue.source === 'venue';
  const index = useMemo(() => {
    if (markets.status !== 'ready') return null;
    const names = homeCopy.forLocale(language);
    return indexMarkets({
      source: markets.data,
      perps,
      tickers: catalogue.tickers.status === 'ready' ? catalogue.tickers.data : undefined,
      facts,
      mainList,
      favorites,
      futuresHidden: isHiddenPath(DESK_PATH),
      desktop,
      dollar: fromVenue ? VENUE_DOLLAR : null,
      nameOf: (coin) => assetName(coin, names),
      deskOf: (symbol, perp) => (perp ? `${DESK_PATH}/${encodeURIComponent(symbol)}` : `/trade/spot/${symbol.replace('/', '-')}`),
      pageOf: (base) => coinHref(base, signedIn),
    });
  }, [markets, perps, catalogue.tickers, facts, mainList, favorites, fromVenue, language, signedIn, desktop]);
  const saved = savedIn(props.kept);
  const word = useMemo(() => (index ? expand(props.query, saved, index.coins) : null), [index, props.query, saved]);
  const line = useMemo(() => {
    const text = word ? word.text : props.query;
    const read = desktop && index && !text.trim().startsWith('/') && !word?.refused ? readLine(text, index.coins) : null;
    return read && { ...read, text };
  }, [desktop, index, word, props.query]);
  const ask = line?.ask ?? null;
  const ownerCap = useHelpResultCap(true);
  const help = useHelpSearch(word || understood(ask) ? '' : props.query, true, helpCap === undefined ? ownerCap : helpCap);
  const payment = usePaymentSearch(props.query, session && mode === 'Business' ? profiles.active : null);
  const own = useOwnAccount(props.values, desktop && signedIn);
  const panel = {
    ...props,
    help,
    payment,
    source: markets,
    index,
    ask,
    line,
    word,
    own,
    fromVenue,
  };
  return session ? <SignedInData {...panel} /> : <SearchPanel {...panel} activity={null} />;
}

const VENUE_DOLLAR = 'USDC';
const NO_COINS: CoinWords = new Map();
const understood = (ask: SearchAsk | null) =>
  ask !== null &&
  !ask.unread.length &&
  (ask.coin !== null ||
    ask.verb === 'cancel' ||
    ask.verb === 'close' ||
    ask.verb === 'close-all' ||
    ask.verb === 'steps' ||
    ask.verb === 'stop' ||
    (ask.verb === 'alert' && ask.price !== null));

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
  headKeys: HTMLElement | null;
  close: () => void;
  dismiss: () => void;
  onBuy?: (draft: Pick<SpotDraft, 'asset' | 'symbol'> & Partial<SpotDraft>) => void;
  counted: RefObject<string | null>;
  fromVenue: boolean;
  source: Loadable<MarketRow[]>;
  index: MarketIndex | null;
  ask: SearchAsk | null;
  line: TypedLine | null;
  word: Expansion | null;
  kept: KeptWords | null;
  own: OwnFigures;
  marks: HTMLElement | null;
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
  headKeys,
  close,
  dismiss,
  onBuy,
  source,
  index,
  ask,
  line,
  word,
  kept,
  own,
  fromVenue,
  counted,
  marks,
}: PanelProps) {
  const { t } = searchCopy.useCopy();
  const fc = finderCopy.useCopy();
  const names = homeCopy.useCopy();
  const answers = searchAnswerCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const futures = desktop && location.pathname.startsWith(DESK_PATH);
  const actions = useRef<HTMLDetailsElement>(null);
  const { timeZone, hideBalances } = usePreferences();
  const { session, userId } = useSession();
  const signedIn = Boolean(session);
  const { favorites, toggle } = useFavorites(userId);
  const [copied, setCopied] = useState<{ address: string; success: boolean } | null>(null);
  useTimeout(() => setCopied(null), copied === null ? null : 2000);
  const trimmed = query.trim();
  const isSlash = trimmed.startsWith('/');
  const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  const loading = source.status === 'loading';
  const api = useApi();
  const fits = (text: string) => words.every((word) => text.toLowerCase().includes(word));

  const [range, setRange] = useState<CardRange>('1D');
  const [showsMore, setShowsMore] = useState(false);
  const [pickedFor, setPickedFor] = useState<string | null>(null);
  const canBuySpot = desktop && fromVenue && signedIn && !hideBalances && Boolean(onBuy) && !isHiddenPath('/trade/buy');
  function type(text: string) {
    setQuery(text);
    setActive(0);
    inputRef.current?.focus();
  }
  function doAct(act: AnswerAct) {
    switch (act.do) {
      case 'type':
        return type(act.text);
      case 'open':
        return openPath(act.href);
      case 'spot':
        setQuery('');
        return onBuy?.(act.draft);
      case 'desk': {
        setQuery('');
        close();
        inputRef.current?.blur();
        if (traded?.risk && act.ask.kind === 'order' && act.ask.risk) rememberRisk(traded.risk);
        if (!askDesk(act.ask).deskIsOpen) navigate(act.desk);
        return;
      }
      default:
        return act satisfies never;
    }
  }
  const saved = useSavedWords({ kept, coins: index?.coins ?? NO_COINS, query, type, focus: () => inputRef.current?.focus() });
  const goWord = (act: AnswerAct): string => {
    if (act.do === 'type') return fc.t('Go on');
    if (act.do === 'open') return t('Open');
    if (act.do === 'spot') return fc.t('Go on');
    if (act.ask.kind === 'alert') return fc.t('Open the alert');
    if (act.ask.kind === 'cancel') return fc.t('Review');
    if (act.ask.kind === 'close') return fc.t('Review');
    if (act.ask.kind === 'stop') return fc.t(act.ask.price ? 'Review' : 'Go on');
    if (act.ask.kind === 'steps' || act.ask.kind === 'close-all') return fc.t('Review');
    return fc.t(act.ask.size || act.ask.value || act.ask.risk ? 'Review' : 'Fill the ticket');
  };
  const rowOf = (answer: AnswerRow, group: Group): Row => ({
    ...answer,
    group,
    go: answer.offered ? fc.t('Choose') : (answer.go ?? goWord(answer.act)),
    completes: answer.act.do === 'type' ? answer.act.text : word?.text,
    actions: answer.act.do === 'desk' && line ? saved.savable(line) : undefined,
    run: () => doAct(answer.act),
  });
  const actionOf = (answer: AnswerRow): RowAction => ({ ...answer, run: () => doAct(answer.act) });
  const shownMarket = futures ? index?.tradable.find((one) => one.symbol === values.market) : undefined;
  const world: AnswerWorld = {
    here: shownMarket?.coin ?? null,
    markets: index?.tradable ?? [],
    named: index ?? undefined,
    account: own,
    onFutures: futures,
    spotForm: canBuySpot,
    typed: trimmed,
    top: [...new Set(index?.byVolume.map((market) => market.key))].slice(0, TOP_COINS),
    near: (word) => (index ? nearestCoin(word, index.spelled) : null),
    t: answers.t,
  };
  const order = useOrderWorld(orderAsked(ask, world), own.owner);
  const traded = ask && isTrade(ask) ? ask : null;
  const stopOn = index?.tradable.find((one) => one.perp && one.coin === traded?.coin)?.symbol;
  useStopTyped('search', stopOn ?? null, traded?.stop?.in === 'price' ? traded.stop.price : null);
  const stuck = word && (word.refused || !ask || ask.unread.length) ? saved.trouble(word) : null;
  const answer = stuck ? alone(stuck.note, [], stuck.detail) : ask ? answerAsk(ask, { ...world, order, line: line ?? undefined }) : null;
  const unread = line && !word && ask?.unread.length && answer?.note && !stillTyping(line) ? unreadIn(line) : [];
  const cancelOf = (coin: string): RowAction[] => {
    const [cancel] = own.orders ? answerAsk({ verb: 'cancel', coin, side: null, unread: [] }, world).rows : [];
    return cancel ? [actionOf(cancel)] : [];
  };
  const holdingOf = (coin: string): { half: RowAction[]; protect: RowAction[]; whole: RowAction[] } => {
    const position = own.positions?.find((one) => index?.tradable.some((market) => market.symbol === one.symbol && market.coin === coin));
    if (!position) return { half: [], protect: [], whole: [] };
    const long = position.side === 'long';
    const first = (key: string, ask: SearchAsk, label: string, icon: IconName, keys?: readonly string[]): RowAction[] => {
      const [row] = answerAsk(ask, world).rows;
      return row ? [{ key, label, icon, keys, run: () => doAct(row.act) }] : [];
    };
    const close = { verb: 'close', coin, unread: [] } as const;
    return {
      half: first('half', { ...close, percent: 50 }, fc.t(long ? 'Close half long' : 'Close half short'), 'scale', ALT_ENTER),
      protect: first('protect', { verb: 'stop', coin, price: null, unread: [] }, fc.t('Protect'), 'shield'),
      whole: first('whole', { ...close, percent: 100 }, fc.t(long ? 'Close long' : 'Close short'), 'close'),
    };
  };
  const tellMeAt = (coin: string): RowAction => ({
    key: `tell:${coin}`,
    label: fc.t('Tell me at a price'),
    icon: 'bell',
    run: () => type(`tell me when ${coin.toLowerCase()} hits `),
  });

  const quickJumpTargets = QUICK_JUMPS.map((path) => (isHiddenPath(path) ? null : path));

  const slashRows = ((): Row[] => {
    if (!isSlash) return [];
    const needle = trimmed.toLowerCase();
    const actions: Row[] = [];
    if (kept && `${saved.command.label} ${saved.command.hint}`.toLowerCase().includes(needle.slice(1)))
      actions.push({ ...saved.command, group: 'Quick actions' });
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

  const orderedMarkets = index?.byVolume ?? EMPTY_MARKETS;

  const figures = desktop && signedIn && (own.positions !== null || own.ready !== null);
  const heldFigures = figures ? (own.positions ?? []).slice(0, OWN_POSITIONS_IN_FIGURES) : [];
  const showsPortfolio = !figures && signedIn && !isHiddenPath('/money');
  const showsFree = !figures && signedIn && values.available != null && !isHiddenPath('/money/move');
  const showsProfit = !figures && signedIn && !showsFree && !isHiddenPath('/trade/positions');
  const ownFacts = figures ? heldFigures.length + Number(own.ready !== null) : Number(showsPortfolio) + Number(showsFree || showsProfit);
  const marketsAPage = desktop ? FIGURES - ownFacts : signedIn ? 1 : WATCHLIST_PAGE_SIZE;
  const heldSymbols = heldFigures.map((position) => position.symbol).join(' ');
  const watchPages = useMemo(() => {
    const mine = new Set(heldSymbols.split(' '));
    const others = orderedMarkets.filter((market) => !mine.has(market.symbol));
    const capped = others.slice(0, (desktop ? marketsAPage : WATCHLIST_PAGE_SIZE) * WATCHLIST_MAX_PAGES);
    const chunked: MarketView[][] = [];
    for (let i = 0; i < capped.length; i += marketsAPage) {
      const from = desktop ? Math.max(0, Math.min(i, capped.length - marketsAPage)) : i;
      chunked.push(capped.slice(from, from + marketsAPage));
    }
    return chunked;
  }, [orderedMarkets, heldSymbols, marketsAPage, desktop]);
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
    if (desktop && (loading || help.status === 'loading')) return [];
    return [...articles, { key: 'help:all', group: 'Help', label: t('Open Help'), hint: '', href: '/support', icon: 'help' }];
  })();
  const suggestions = ((): Row[] => {
    if (!desktop) return [];
    const every = { group: 'Suggestions', hint: '', tag: fc.t('Action'), go: fc.t('Go on') } as const;
    const typing = (key: string, label: string, icon: IconName, words: string): RowAction => ({ key, label, icon, run: () => type(words) });
    const onDesk = futures ? location.pathname + location.search : DESK_PATH;
    return [
      {
        ...every,
        key: 'do:trade',
        label: fc.t('Buy or sell'),
        icon: 'trade',
        completes: 'buy ',
        run: () => type('buy '),
        actions: [
          { ...typing('buy', fc.t('Buy'), 'deposit', 'buy '), keys: ['↵'] },
          typing('sell', fc.t('Sell'), 'withdraw', 'sell '),
          ...(own.positions?.length ? [typing('close', fc.t('Close a position'), 'scale', 'close')] : []),
          ...(own.orders?.length ? [typing('cancel', fc.t('Cancel orders'), 'close', 'cancel')] : []),
        ],
      },
      ...(isHiddenPath('/money/move')
        ? []
        : [{ ...every, key: 'do:deposit', label: fc.t('Deposit'), icon: 'deposit', said: 'add money', href: '/money/move' } as const]),
      ...(isHiddenPath(DESK_PATH)
        ? []
        : [
            {
              ...every,
              key: 'do:move',
              label: fc.t('Move between'),
              icon: 'swap',
              said: 'transfer',
              href: accountSheetHref(onDesk, true, 'move'),
            } as const,
          ]),
    ];
  })();
  const actionsNamed = suggestions
    .filter(({ label, said = label }) => [label, said].some((name) => name.toLowerCase().startsWith(trimmed.toLowerCase())))
    .map<Row>((row) => ({ ...row, group: 'Quick actions' }));
  const quick = trimmed.length < ENOUGH_LETTERS_FOR_AN_ACTION ? [] : actionsNamed;
  const holdsBack = suggestions.length > 0 && !showsMore && !words.length;
  const start = ((): Row[] => {
    if (words.length) return [];
    if (holdsBack) return suggestions;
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
    return [...suggestions, ...jump, ...traded];
  })();
  const marketRow = (market: MarketView, group: Group = 'Markets'): Row => ({
    key: `market:${market.symbol}`,
    group,
    label: market.name,
    hint: market.perp ? market.coinName : `${market.coinName}, ${t('spot')}`,
    href: market.perp ? market.desk : market.coinPage,
    market,
  });
  const slimRow = (market: MarketView): Row => ({
    ...marketRow(market, 'Other markets'),
    market: undefined,
    icon: 'chart',
    value: { text: market.last ? num.priceIn(market.last, market.quote) : UNKNOWN, trend: 'flat' },
  });
  const roomsOf = (coin: MarketView): Row[] => [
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
  ];
  const matches = useMemo(
    () => (index && !isSlash ? findMarkets(index, trimmed, { ranked: desktop, futuresFirst: futures }) : EMPTY_MARKETS),
    [index, isSlash, trimmed, desktop, futures],
  );
  const cardMarket = ((): MarketView | null => {
    if (!desktop || ask || !index || !matches.length) return null;
    const named = namedCoin(trimmed, index.coins);
    const exact = matches.find((market) => [market.symbol, market.name].some((name) => name.toLowerCase() === trimmed.toLowerCase()));
    if (exact) return exact;
    const only = named ?? matches[0]!.key;
    const ofCoin = matches.filter((market) => market.key === only);
    return named || (trimmed.length > 1 && ofCoin.length === matches.length) ? mainMarket(ofCoin, futures) : null;
  })();
  const ownRowsOf = (market: MarketView): Row[] => {
    const coin = market.key;
    const mine = new Map(index?.tradable.filter((one) => one.coin === coin).map((one) => [one.symbol, one]));
    const word = coin.toLowerCase();
    const positions = (own.positions ?? []).flatMap<Row>((position) => {
      const at = mine.get(position.symbol);
      if (!at) return [];
      return {
        key: `position:${position.symbol}`,
        group: 'Price',
        label: fc.t(position.side === 'long' ? 'Your long' : 'Your short', { coin: market.coinName }),
        hint: own.hidden
          ? '••••'
          : fc.t('Size and leverage', { amount: num.exact(position.size), coin, times: num.times(position.leverageBps) }),
        icon: 'pulse',
        tag: own.hidden ? fc.t('Position') : undefined,
        value: own.hidden ? undefined : { text: num.moneyChange(position.unrealisedPnl), trend: num.trend(position.unrealisedPnl) },
        href: at.desk,
        actions: ((has) => [...has.half, ...has.protect, tellMeAt(coin), ...has.whole])(holdingOf(coin)),
      };
    });
    const orders = (own.orders ?? []).flatMap<Row>((order) => {
      const at = mine.get(order.symbol);
      if (!at || !order.venueClientOrderId) return [];
      const cancel = cancelRow(order, world);
      return {
        key: `order:${order.venueClientOrderId}`,
        group: 'Price',
        label: fc.t(order.side === 'buy' ? 'Order to buy' : 'Order to sell', {
          amount: own.hidden ? '••••' : num.exact(order.remaining),
          coin,
        }),
        hint: fc.t('Waiting at', { price: num.price(order.trigger?.price ?? order.price) }),
        icon: 'clock',
        tag: fc.t('Order'),
        href: at.desk,
        actions: cancel ? [actionOf(cancel)] : [],
      };
    });
    const perp = [...mine.values()].find((one) => one.perp);
    return [
      ...positions,
      ...orders.slice(0, OWN_ORDERS_SHOWN),
      ...(perp
        ? [
            {
              key: `tell:${coin}`,
              group: 'Price' as const,
              label: answers.t('Alert open', { coin: market.coinName }),
              hint: '',
              icon: 'bell' as const,
              tag: fc.t('Action'),
              go: fc.t('Go on'),
              completes: `tell me when ${word} hits `,
              run: () => type(`tell me when ${word} hits `),
            },
          ]
        : []),
      {
        key: `desk:${market.symbol}`,
        group: 'Price',
        label: fc.t('On the desk', { coin: market.coinName }),
        hint: '',
        icon: 'trade',
        tag: fc.t('Action'),
        href: perp?.desk ?? market.desk,
      },
    ];
  };
  const elsewhere = () => [...helpList, ...paymentList, ...activityList];
  const nearby = ((): Row[] => {
    const coin = desktop && index && !ask && !matches.length && !pages.length ? nearestCoin(trimmed, index.spelled) : null;
    const meant = coin && (index?.several.get(coin)?.said ?? index?.tradable.find((one) => one.coin === coin)?.coinName);
    if (!coin || !meant) return [];
    return [
      {
        key: `near:${coin}`,
        group: 'Markets',
        label: meant,
        hint: fc.t('Did you mean'),
        icon: 'chart',
        go: fc.t('Go on'),
        completes: coin.toLowerCase(),
        run: () => type(coin.toLowerCase()),
      },
    ];
  })();
  const rows = ((): Row[] => {
    if (!words.length) return [];
    if (saved.rows) return saved.rows.map((row) => ({ ...row, group: 'Your words' }));
    if (isSlash) return slashRows;
    if (stuck) return stuck.rows.map((row) => ({ ...row, group: 'Try' }));
    if (answer && ask) {
      const seen = ask.coin ? index?.tradable.find((one) => one.coin === ask.coin) : undefined;
      const see: Row[] =
        seen && answer.rows.length <= CHOICES_BESIDE_THE_CHART
          ? [
              {
                key: `see:${seen.coin}`,
                group: 'Understood',
                label: fc.t('Price and chart', { coin: seen.coinName }),
                hint: '',
                icon: 'chart',
                tag: t('Open'),
                go: t('Open'),
                run: () => type(seen.coin.toLowerCase()),
              },
            ]
          : [];
      return [
        ...answer.rows.map((one) => rowOf(one, one.act.do === 'type' ? 'Try' : 'Understood')),
        ...(answer.alone ? [] : see),
        ...(answer.alone || understood(ask) ? [] : [...pages, ...elsewhere()]),
      ];
    }
    const mine = saved.matching(trimmed).map<Row>((row) => ({ ...row, group: 'Your words' }));
    if (source.status !== 'ready') return [...mine, ...quick, ...pages, ...elsewhere()];
    if (cardMarket)
      return [
        { ...marketRow(cardMarket, 'Price'), card: true },
        ...ownRowsOf(cardMarket),
        ...quick,
        ...matches.filter((market) => market.symbol !== cardMarket.symbol).map(slimRow),
        ...mine,
        ...roomsOf(cardMarket),
        ...pages,
        ...elsewhere(),
      ];
    const marketRows = matches.slice(0, perGroup).map((market) => marketRow(market));
    const top = matches[0];
    const forCoin: Row[] = top
      ? [
          {
            key: `desk:${top.symbol}`,
            group: 'Screens',
            label: t('Trade {market} on the desk', { market: top.name }),
            hint: t('Trade'),
            href: top.desk,
            icon: 'trade',
          },
          ...roomsOf(top),
        ]
      : [];
    return [...mine, ...marketRows, ...nearby, ...quick, ...forCoin, ...pages, ...elsewhere()];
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
  const whole = answer !== null || cardMarket !== null;
  const shownGroups: readonly Group[] = !words.length
    ? desktop
      ? ['Suggestions', ...START]
      : START
    : isSlash
      ? ['Quick actions']
      : chosen === 'all'
        ? ['Your words', ...GROUPS]
        : GROUPS.filter((group) => KINDS.find((k) => k.id === chosen)?.group === group);
  const firstOf = (group: Group, most: number) => {
    let left = most;
    return (row: Row) => row.group !== group || row.key === 'help:all' || left-- > 0;
  };
  const found = answer !== null || saved.note !== null || rows.some((row) => row.key !== 'help:all');
  const settled = !loading && help.status !== 'loading' && payment.status !== 'loading' && words.length > 0;
  const answered =
    (source.status === 'ready' || source.status === 'empty') &&
    (help.status === 'ready' || help.status === 'unset' || help.status === 'idle') &&
    payment.status !== 'failed';
  const missed = !isSlash && !found && settled && answered;
  const tries = missed && desktop && index ? sentences(index, own) : [];
  const listed = !words.length
    ? start
    : tries.length || isSlash || saved.rows
      ? rows
      : whole
        ? rows.filter(firstOf('Other markets', inAll)).filter(firstOf('Screens', inAll)).filter(firstOf('Help', inAll))
        : shownGroups.flatMap((group) => {
            const inGroup = rows.filter((row) => row.group === group);
            if (chosen !== 'all') return inGroup;
            const cut = inGroup.filter((row) => row.key !== 'help:all').slice(0, inAll);
            return group === 'Help' && inGroup.some((row) => row.key === 'help:all')
              ? [...cut, inGroup.find((row) => row.key === 'help:all')!]
              : cut;
          });

  const listedKeys = listed.map((row) => row.key);
  const stage = `${chosen} ${trimmed}`;
  const [standing, setStanding] = useState<{ stage: string; keys: readonly string[] }>({ stage, keys: listedKeys });
  const unpicked = answer?.choose === true && pickedFor !== trimmed;
  const settles = desktop && words.length > 0 && !isSlash && standing.stage === stage;
  const keys = settles ? settle(standing.keys, listedKeys, unpicked ? -1 : active - tries.length) : listedKeys;
  if (standing.stage !== stage || !sameKeys(standing.keys, keys)) setStanding({ stage, keys });
  const byKey = new Map(listed.map((row) => [row.key, row]));
  const visible = settles ? keys.flatMap((key) => byKey.get(key) ?? []) : listed;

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

  const stopCount = tries.length + visible.length;
  const cursor = unpicked ? -1 : Math.min(active, Math.max(0, stopCount - 1));
  const example = tries[cursor];
  const at = cursor - tries.length;
  function moveTo(position: number) {
    if (unpicked) setPickedFor(trimmed);
    setActive(position);
  }
  const selected = visible[at];
  const selectedMarket = selected?.market;
  const spotOf = (market: MarketView) =>
    market.perp ? undefined : market.quote === VENUE_DOLLAR ? { asset: market.coin, symbol: market.symbol } : undefined;
  const spotDraft = canBuySpot && selectedMarket ? spotOf(selectedMarket) : undefined;
  const spotBuy = spotDraft && onBuy ? () => onBuy(spotDraft) : null;
  const futuresBuy =
    desktop && signedIn && selectedMarket?.perp
      ? () => doAct({ do: 'desk', desk: selectedMarket.desk, ask: { kind: 'order', symbol: selectedMarket.symbol, side: 'buy' } })
      : null;
  const primary = () => (spotBuy ?? futuresBuy ?? (() => choose(selected, true)))();
  const cursorId = example ? `${id}-try-${cursor}` : selected ? `${id}-${at}` : null;
  useWhenSet(cursorId, (row) => {
    document.getElementById(row)?.scrollIntoView?.({ block: 'nearest' });
  });
  useWhenSet(cursorId ?? '', (row) => {
    if (row) inputRef.current?.setAttribute('aria-activedescendant', row);
    else inputRef.current?.removeAttribute('aria-activedescendant');
  });
  const list = useRef<HTMLDivElement>(null);
  useWhenSet(stage, () => {
    if (list.current) list.current.scrollTop = 0;
  });
  function showActions(position: number) {
    if (position !== at) flushSync(() => moveTo(tries.length + position));
    if (!actions.current) return;
    actions.current.open = true;
    actions.current.querySelector<HTMLElement>('input, button, a[href]')?.focus();
  }
  const menu = ((): { title: string; actions: readonly RowAction[]; facts?: MarketView } | null => {
    if (!desktop || !selected) return null;
    if (selected.key === 'do:trade' && selected.actions) return { title: selected.label, actions: selected.actions };
    const open: RowAction = {
      key: 'open',
      label: selectedMarket ? t('Open {coin}', { coin: selectedMarket.coinName }) : (selected.go ?? t('Open')),
      icon: 'chart',
      keys: ['↵'],
      run: () => choose(selected),
    };
    if (selected.actions) return { title: selected.label, actions: [open, ...selected.actions] };
    if (!selectedMarket) return null;
    const coin = selectedMarket.key;
    const holding = holdingOf(coin);
    const watched = favorites.includes(selectedMarket.symbol);
    const buys = spotBuy ?? futuresBuy;
    return {
      title: selected.card ? selectedMarket.coinName : `${selectedMarket.coinName} ${selectedMarket.name}`,
      facts: selectedMarket,
      actions: [
        open,
        ...(buys ? [{ key: 'buy', label: fc.t('Buy'), icon: 'deposit' as const, keys: [MOD_KEY, '↵'], run: buys }] : []),
        ...holding.half,
        ...holding.protect,
        tellMeAt(coin),
        { key: 'desk', label: fc.t('Open on the desk'), icon: 'trade', run: () => openPath(selectedMarket.desk) },
        ...holding.whole,
        ...cancelOf(coin),
        ...(signedIn
          ? [
              {
                key: 'watch',
                label: fc.t(watched ? 'Unwatch' : 'Watch'),
                icon: 'star' as const,
                keys: ['⇧↵'],
                run: () => {
                  toggle(selectedMarket.symbol);
                  inputRef.current?.focus();
                },
              },
            ]
          : []),
      ],
    };
  })();
  const completion = example ?? (isSlash && selected?.label !== trimmed ? selected?.label : selected?.completes);
  function complete() {
    if (completion) return type(completion);
    const input = inputRef.current;
    const stops = input ? stopsIn(input.closest('.finder-dialog') ?? input) : [];
    stops[stops.indexOf(input!) + 1]?.focus();
  }
  function stepOn() {
    if (holdsBack) setShowsMore(true);
    moveTo(holdsBack ? cursor + 1 : stopCount ? (cursor + 1) % stopCount : 0);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || saved.form) return;
    if (desktop && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (line && !event.repeat) saved.savable(line)[0]?.run();
      return;
    }
    if (desktop && menu && actions.current && event.key === 'Enter' && event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (event.repeat) return;
      const half = menu.actions.find((action) => action.key === 'half');
      return half ? half.run() : showActions(at);
    }
    if (desktop && selectedMarket && actions.current && event.key === 'Enter' && !event.shiftKey && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (!event.repeat) primary();
      return;
    }
    if (completion && event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      return complete();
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
      stepOn();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveTo(stopCount ? (Math.max(cursor, 0) - 1 + stopCount) % stopCount : 0);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (event.shiftKey && selectedMarket && signedIn && (desktop || words.length)) return toggle(selectedMarket.symbol);
      if (selected && 'run' in selected && selected.label === '/show' && trimmed.toLowerCase() !== selected.label) {
        setQuery(selected.label);
        return;
      }
      if (missed) countMiss();
      if (example) type(example);
      else choose(selected);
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

  let drawn = -1;
  const noteOf = (group: Group) =>
    group === 'Help' ? helpNote(help, t) : group === 'Markets' ? marketsNote(source, loading, words.length > 0, t) : null;
  const sections = desktop
    ? runsOf(visible).map((run, order) => ({ ...run, key: `${order}:${run.group}`, note: null }))
    : shownGroups.map((group) => ({ group, key: group, rows: visible.filter((row) => row.group === group), note: noteOf(group) }));
  const lateNotes =
    desktop && words.length && !isSlash && !answer?.alone && !understood(ask)
      ? [noteOf('Markets'), noteOf('Help')].filter((note) => note !== null)
      : [];
  const said = saved.note ?? answer?.note ?? null;
  const labelOf = (group: Group) => (group === 'Quick actions' ? fc.t('Quick actions') : isOwnGroup(group) ? fc.t(group) : t(group));
  const results = (
    <ul id={id} role="listbox" aria-label={t('Search results')}>
      {sections.map(({ group, key, rows: inGroup, note }, order) => {
        if (!inGroup.length && !note) return null;
        const kindEntry = whole ? undefined : KINDS.find((k) => k.group === group);
        const all = words.length && kindEntry ? counts[kindEntry.id] : 0;
        return (
          <li key={key} role="presentation">
            {(said || tries.length) && order === 0 && !inGroup[0]?.offered ? null : (
              <div className={`tb-group-title finder-group${inGroup[0]?.offered ? ' finder-offered' : ''}`} role="presentation">
                {inGroup[0]?.offered
                  ? (['Market', 'Price', '24h volume', 'Max leverage'] as const).map((column) => <span key={column}>{fc.t(column)}</span>)
                  : labelOf(group)}
                {chosen === 'all' && kindEntry && all > inAll && (
                  <PanelLink onPress={() => pick(kindEntry.id)}>{t('All {count}', { count: String(all) })}</PanelLink>
                )}
                {inGroup[0]?.card && fromVenue && <CardRanges range={range} onChoose={setRange} />}
              </div>
            )}
            <ul role="presentation" className="app-rows">
              {inGroup.map((row) => {
                drawn += 1;
                const position = drawn;
                return (
                  <li
                    key={row.key}
                    id={`${id}-${position}`}
                    role="option"
                    aria-label={row.label}
                    aria-describedby={
                      row.market && !row.card
                        ? undefined
                        : [
                            row.hint || row.effect || row.card ? `${id}-${position}-where` : '',
                            row.estimate || row.tag ? `${id}-${position}-tag` : '',
                            row.trade && position === at ? `${id}-${position}-trade` : '',
                          ]
                            .filter(Boolean)
                            .join(' ') || undefined
                    }
                    aria-selected={position === at}
                    className={`tb-option finder-option app-row${row.card ? ' finder-card' : row.offered ? ' finder-offered' : row.market ? '' : ' app-row--one'}${row.estimate ? ' finder-choice' : ''}${row.trade && position === at ? ' finder-trade' : ''}`}
                    data-market={row.market ? row.market.symbol : undefined}
                    onMouseMove={() => {
                      if (at !== position && !unpicked && !actions.current?.open) setActive(tries.length + position);
                    }}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      if (event.target instanceof Element && event.target.closest('.finder-more')) showActions(position);
                      else choose(row);
                    }}
                  >
                    {row.market && row.card && fromVenue ? (
                      <CoinCard
                        market={row.market}
                        day={days.status === 'ready' ? days.data[row.market.symbol] : undefined}
                        dayRead={days.status !== 'loading'}
                        range={range}
                        id={`${id}-${position}-where`}
                      />
                    ) : row.market ? (
                      <>
                        <MarketLine {...spark(row.market.symbol)} market={row.market} points={points(row.market.symbol)} />
                        {desktop && (
                          <span aria-hidden="true" className="finder-more">
                            •••
                          </span>
                        )}
                      </>
                    ) : row.offered ? (
                      <OfferedMarket {...row.offered} tag={row.tag} hint={row.hint} id={`${id}-${position}`} />
                    ) : (
                      <>
                        <span className="app-row__lead">
                          <Icon name={row.icon ?? 'compass'} small />
                        </span>
                        <span className="app-row__main">
                          <span className="app-row__name" lang={row.lang}>
                            {row.label}
                          </span>
                          {row.hint || row.effect ? (
                            <small className="app-row__sub" id={`${id}-${position}-where`}>
                              {row.hint}
                              {row.hint && row.effect ? ' · ' : null}
                              {row.effect ? <span className={row.effect.turns ? 'finder-turns' : undefined}>{row.effect.text}</span> : null}
                            </small>
                          ) : null}
                        </span>
                        {row.shortcut ? <kbd className="finder-kbd">{row.shortcut}</kbd> : null}
                        {row.value ? (
                          <span className={`finder-value app-num${trendClass(row.value.trend)}`} data-money>
                            {row.value.text}
                          </span>
                        ) : row.estimate || row.tag ? (
                          <span className="finder-value finder-tag app-num" id={`${id}-${position}-tag`}>
                            {row.estimate ?? row.tag}
                          </span>
                        ) : tries.length || row.icon === 'arrow' ? null : (
                          <span className="app-row__chev" aria-hidden="true">
                            <Icon name={'run' in row ? 'arrow' : 'chev'} small />
                          </span>
                        )}
                        {row.trade && position === at ? <TradeFigures id={`${id}-${position}-trade`} trade={row.trade} /> : null}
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
      {headKeys &&
        createPortal(
          <>
            {holdsBack && (
              <Key variant="quiet" tabIndex={-1} aria-keyshortcuts="ArrowDown" onClick={() => (stepOn(), inputRef.current?.focus())}>
                {fc.t('More')} <Keys of={['↓']} />
              </Key>
            )}
            <Key
              variant="quiet"
              tabIndex={-1}
              aria-keyshortcuts="Tab"
              aria-label={completion ? fc.t('Tab fills in', { words: completion.trim() }) : fc.t('Tab moves on')}
              onClick={complete}
            >
              <Keys of={['Tab']} />
            </Key>
          </>,
          headKeys,
        )}
      <UnreadMarks into={marks} text={query} spans={unread} />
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
            {heldFigures.map((position) => {
              const market = index?.tradable.find((one) => one.symbol === position.symbol);
              const coin = market?.coin ?? marketCoin(position.symbol);
              const href = market?.desk ?? `${DESK_PATH}/${encodeURIComponent(position.symbol)}`;
              return (
                <WidgetCard
                  key={position.symbol}
                  title={fc.t(position.side === 'long' ? 'Position long' : 'Position short', { coin })}
                  href={href}
                  onOpen={() => openPath(href)}
                >
                  <strong className={`app-num${own.hidden ? '' : trendClass(num.trend(position.unrealisedPnl))}`}>
                    {own.hidden ? '••••' : num.moneyChange(position.unrealisedPnl)}
                  </strong>
                  <small className="app-num">
                    {own.hidden
                      ? '••••'
                      : fc.t('Size and leverage', { amount: num.exact(position.size), coin, times: num.times(position.leverageBps) })}
                  </small>
                </WidgetCard>
              );
            })}
            {figures && own.ready !== null && (
              <WidgetCard title={fc.t('Ready to use')} href="/money" onOpen={() => openPath('/money')}>
                <strong className="app-num">{own.hidden ? '••••' : num.money(own.ready)}</strong>
                <small>{VENUE_DOLLAR}</small>
              </WidgetCard>
            )}
            {showsPortfolio && (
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
            {showsFree && values.available != null ? (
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
              showsProfit && (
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
                    {desktop && market.change === null ? fc.t('No change known') : changeText(market.change)}
                    {history &&
                      history.length > 1 &&
                      !(desktop && market.change === null) &&
                      history.every((p) => p.trim() && Number.isFinite(Number(p))) && (
                        <MarketSpark {...spark(market.symbol)} points={history} trend={trend} />
                      )}
                  </small>
                </WidgetCard>
              );
            })}
            {!pageMarkets.length && (
              <span className="finder-quiet">{loading ? fc.t('Loading markets') : fc.t('No live markets available')}</span>
            )}
            {!desktop && signedIn && !isHiddenPath('/money/move') && (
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
            {!desktop && (
              <Key variant="quiet" onClick={() => type('/')}>
                <kbd className="finder-kbd">/</kbd> {fc.t('Commands')}
              </Key>
            )}
            {pageCount > 1 && !holdsBack && (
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
      {words.length > 0 && !isSlash && !whole && !tries.length && !saved.form && !saved.rows && (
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
        <div data-testid="tb-search-panel" className="tb-search-panel finder-results" role="presentation" ref={list}>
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
          {saved.form}
          {word && !stuck ? saved.means(word) : null}
          {(said || tries.length > 0) && (
            <div className="finder-say" role="status" data-testid="finder-say" id={`${id}-say`}>
              <p>{said ?? t('No results for "{query}"', { query })}</p>
              {!said || (!saved.note && answer?.about) ? (
                <p className="finder-say__about">{answer?.about ?? fc.t('Try a market')}</p>
              ) : null}
              {!saved.note && answer?.detail ? <p className="finder-say__about">{answer.detail}</p> : null}
            </div>
          )}
          {tries.length > 0 && (
            <div className="finder-tries" role="group" aria-label={fc.t('Try')}>
              {tries.map((sentence, position) => (
                <Key
                  key={sentence}
                  id={`${id}-try-${position}`}
                  variant="quiet"
                  data-on={position === cursor || undefined}
                  onMouseMove={() => {
                    if (position !== cursor) setActive(position);
                  }}
                  onClick={() => type(sentence)}
                >
                  <Icon name="arrow" small />
                  {sentence.endsWith(' ') ? `${sentence.trim()}…` : sentence}
                </Key>
              ))}
            </div>
          )}
          {results}
          {lateNotes.map((note) => (
            <p key={note} className="tb-empty finder-note" role="status">
              {note}
            </p>
          ))}
          {!found && settled && payment.status !== 'failed' && !tries.length && (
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
        {!desktop && words.length > 0 && selectedMarket && (
          <details ref={actions} className="finder-pane" key={visible[at]?.key}>
            <summary>
              {fc.t('Market details')} · {selectedMarket.name}
            </summary>
            <div className="finder-actions">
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
      {desktop && !saved.form && (
        <div className="finder-foot">
          <Key variant="quiet" aria-label={fc.t('Commands')} onClick={() => type('/')}>
            <BrandMark size={18} title="" />
          </Key>
          <div className="finder-capsule">
            <span className="finder-foot__go" aria-hidden="true">
              {example
                ? fc.t('Use example')
                : unpicked
                  ? fc.t('Choose')
                  : (selected?.go ?? (selected && 'run' in selected ? fc.t('Run') : t('Open')))}
              <Keys of={unpicked ? ['↑', '↓'] : ['↵']} />
            </span>
            {menu && (
              <ActionMenu
                key={selected?.key}
                menu={actions}
                back={() => inputRef.current?.focus()}
                title={menu.title}
                words={{
                  name: fc.t('Actions'),
                  narrow: fc.t('Narrow this list'),
                  none: fc.t('No such action'),
                }}
                actions={menu.actions}
                facts={menu.facts ? <MenuFacts market={menu.facts} /> : undefined}
              />
            )}
          </div>
        </div>
      )}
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

function OfferedMarket({
  id,
  hint,
  tag,
  ...market
}: NonNullable<AnswerRow['offered']> & { id: string; hint: string; tag: string | undefined }) {
  return (
    <>
      <span aria-hidden="true">
        <span className="app-row__name">
          {market.ticker} <span className="finder-offered__list">{market.list}</span>
        </span>
        <span className="app-row__sub">{[market.plain, tag].filter(Boolean).join(' · ')}</span>
      </span>
      {[market.price, market.volume, market.leverage].map((figure, column) => (
        <span key={column} aria-hidden="true" className="app-num" data-money>
          {figure}
        </span>
      ))}
      <span hidden id={`${id}-where`}>
        {hint}
      </span>
      <span hidden id={`${id}-tag`}>
        {tag}
      </span>
    </>
  );
}

const trendClass = (trend: 'gain' | 'loss' | 'flat') => (trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : '');

function sentences(index: MarketIndex, own: OwnFigures): string[] {
  const word = (symbol: string | undefined) => index.tradable.find((one) => one.symbol === symbol)?.coin.toLowerCase();
  const futuresFirst = [...index.byVolume].sort((a, b) => Number(b.perp) - Number(a.perp));
  const [first, second = first] = [...new Set(futuresFirst.map((market) => market.key.toLowerCase()))];
  if (!first || !second) return [];
  const holding = word(own.positions?.[0]?.symbol);
  const waiting = word(own.orders?.[0]?.symbol);
  return [
    first,
    `buy ${second} $50`,
    ...(holding ? [`sell half my ${holding}`] : []),
    ...(waiting ? [`cancel my ${waiting} orders`] : []),
    ...(futuresFirst[0]?.perp ? [`tell me when ${first} hits `] : []),
  ];
}

function MenuFacts({ market }: { market: MarketView }) {
  const { t } = searchCopy.useCopy();
  if (!market.volume && !market.funding && !market.interest) return null;
  const facts = [
    { label: t('24 h volume'), value: market.volume ? num.volume(market.volume, market.quote) : UNKNOWN },
    ...(market.perp
      ? [
          { label: t('Funding, 1 h'), value: market.funding ? num.rate(market.funding) : UNKNOWN },
          { label: t('Open interest'), value: market.interest ? num.volume(market.interest, market.quote) : UNKNOWN },
        ]
      : [{ label: t('Kind'), value: t('Spot') }]),
  ];
  return (
    <dl className="finder-facts">
      {facts.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="app-num">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Facts({ market }: { market: MarketView }) {
  const { t } = searchCopy.useCopy();
  const lines = [{ label: t('24 h volume'), value: market.volume ? num.volume(market.volume, market.quote) : UNKNOWN }];
  if (market.perp) {
    lines.push(
      { label: t('Funding, 1 h'), value: market.funding ? num.rate(market.funding) : UNKNOWN },
      { label: t('Open interest'), value: market.interest ? num.volume(market.interest, market.quote) : UNKNOWN },
    );
  } else lines.push({ label: t('Kind'), value: t('Spot') });
  return <Lines lines={lines} />;
}

function Preview({ market, onTrade, onCoin }: { market: MarketView; onTrade: () => void; onCoin: () => void }) {
  const { t } = searchCopy.useCopy();
  return (
    <>
      <Facts market={market} />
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
  if (help.status === 'failed') return t('Help articles did not load.');
  if (help.status === 'unset') return t('Help articles are hidden: no limit for the number of results is set.');
  return null;
}

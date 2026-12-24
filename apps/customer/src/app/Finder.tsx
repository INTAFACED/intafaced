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
import { useMarksOldSince } from '../data/venue-marks';
import { OffReference } from '../shared/OffReference';
import { useEntryStops, useTradeFacts } from '../features/trade';
import { entrySays, hrefOfEntry, useEveryEntry, type EveryEntry } from '../features/money';
import { assetName, homeCopy } from '../features/home/screen/copy';
import { dayTime } from '../features/home/screen/clock';
import { copyText } from '../shared/copy-text';
import { savePreferences, usePreferences } from '../shared/preferences';
import { useProduct } from '../shared/product';
import { useSinceClose } from '../shared/since-close';
import { stamp } from '../shared/time';
import { defineCopy } from '../shared/i18n';
import { isHiddenPath } from './feature-registry';
import { navigate } from './location';
import { resolveAlias, coinHref, findRoom, roomNamed, roomTitle, roomDescription, roomPath, searchRooms } from './navigation';
import { useHelpResultCap, useHelpSearch, type HelpState } from './search-help';
import { searchCopy } from './search-copy';
import { useNow, useTimeout, useWhenSet } from '../shared/outside';
import { useCommittedRef } from '../shared/committed-ref';
import { isPersonalText } from '@intafaced/contracts/personal-text';
import { NOTIFY_NAV_METRICS_SEARCH_MISS } from '@intafaced/contracts/notify-nav-metrics-procedures';
import { useToastIfAny } from '@intafaced/ui/lit';
import { createWait, settleFailure, type NewWait } from '../features/notifications';

import { askDesk } from '../shared/desk-ask';
import { pressOneClick } from '../shared/one-click-press';
import { searchAnswerCopy } from './search-answer-copy';
import {
  answerAsk,
  cancelRow,
  enterTakes,
  isMeant,
  type ActAsk,
  type AnswerAct,
  type AnswerRow,
  type AnswerWorld,
  type SpotDraft,
} from './search-answers';
import { moveHref, type MoveAskTab } from '../shared/move-ask';
import { namedCoin, nearestCoin, readAsk, readMove, type SearchAsk } from './search-ask';
import type { SavedLines } from './search-plan';
import { CardRanges, CoinCard } from './search-card';
import type { CardRange } from './search-chart';
import { answerRisk } from './search-hurt';
import { searchHurtCopy } from './search-hurt-copy';
import { findMarkets, indexMarkets, mainMarket, pricesOfCoin, readAt, type MarketIndex, type MarketView } from './search-markets';
import { ActionMenu, ALT_ENTER, Keys, MOD_KEY, type RowAction } from './search-menu';
import { useOwnAccount, useSearchOwner, type OwnFigures } from './search-own';
import { futuresOf } from './search-plan-answers';
import { forgetLine, saveLine, useSavedLines } from './search-saved';
import { useOwnRisk } from '../features/trade';
import { dates } from '../data/dates';
import { runsOf, sameKeys, settle } from './search-settle';
import { deskChart, useBesideChart } from '../shared/desk-preview';
import { useStepsOnChart } from './search-steps';
import type { Held, Kind } from './TopSearch';

const finderCopy = defineCopy('customer.finder', {
  'Hide balances': 'Hide balances',
  'Show balances': 'Show balances',
  'One-click on': 'Turn on one-click trading',
  'One-click off': 'Turn off one-click trading',
  'Copy wallet': 'Copy wallet address · {address}',
  Copied: 'Wallet address copied',
  'Copy failed': 'Couldn’t copy. Check clipboard access.',
  'Walk away': 'Can I walk away?',
  'Walk away from': 'Can {address} be left alone tonight?',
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
  Try: 'Try',
  Action: 'Action',
  Order: 'Order',
  Position: 'Position',
  'Buy or sell': 'Buy or sell',
  Deposit: 'Deposit',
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
  'Price and chart': '{coin}: price and chart',
  'Did you mean': 'Did you mean this?',
  'Go on': 'Go on',
  Review: 'Review',
  'Fill the ticket': 'Fill in the ticket',
  'Let it wait': 'Let it wait',
  'Save it': 'Save',
  'Forget it': 'Forget',
  'Open the alert': 'Open the alert',
  Choose: 'Choose',
  'Keep chart': 'Keep chart',
  Buy: 'Buy',
  'Close half long': 'Close half of your long',
  'Close half short': 'Close half of your short',
  'Close long': 'Close all of your long',
  'Close short': 'Close all of your short',
  Protect: 'Protect it with a stop',
  'Tell me at a price': 'Tell me at a price',
  'Narrow this list': 'Type to narrow this list',
  'No such action': 'No action here has those words.',
  'These work': 'These work:',
  'Ask deposit': 'Deposit USDC',
  'Ask withdraw': 'Withdraw USDC',
  'Ask send': 'Send USDC',
  'Ask deposit amount': 'Deposit {amount} USDC',
  'Ask withdraw amount': 'Withdraw {amount} USDC',
  'Ask send amount': 'Send {amount} USDC',
  'Ask move hint': 'Opens Move money. Nothing moves before your review.',
  Risk: 'What can hurt you',
  'Ask risk': 'What can hurt me?',
});

type OwnGroup = 'Understood' | 'Price' | 'Other markets' | 'Suggestions' | 'Try' | 'Risk';
type Group = 'Quick actions' | 'Markets' | 'Screens' | 'Help' | 'Your activity' | 'Jump to' | 'Most traded' | OwnGroup;
const isOwnGroup = (group: Group): group is OwnGroup =>
  group === 'Understood' ||
  group === 'Price' ||
  group === 'Other markets' ||
  group === 'Suggestions' ||
  group === 'Try' ||
  group === 'Risk';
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

/** The words that call an action, with those of the ones that are made where their figures are. */
const ACTION_WORDS: ReadonlySet<string> = new Set(
  SLASH_ACTIONS.flatMap(({ command, keywords }) => [command.slice(1), ...keywords.split(' ')]).concat(
    'hide',
    'show',
    'copy',
    'walk',
    'one-click',
  ),
);

interface Command {
  command: string;
  name: string;
  /** Other words that find it, beside its command and name. */
  also: string;
  icon: IconName;
  act: { href: string } | { run: () => void };
}
const PLAIN_COMMAND_LETTERS = 2;
/** A page of its own, outside the app: it opens beside the desk, and the address stays behind the #, which no server sees. */
const WALK_AWAY = '/walk-away';
const ADDRESS = /^0x[0-9a-f]{40}$/i;
const MOVE_ICON: Record<MoveAskTab, IconName> = { deposit: 'deposit', withdraw: 'withdraw', send: 'send' };
const nameWords = (one: Command) => `${one.command.slice(1)} ${one.name}`.toLowerCase().split(/\s+/);
/** Whether every typed word begins one of the action's words: "hid" and "balances" both find "Hide balances". */
const findsCommand = (one: Command, words: readonly string[]) => {
  const all = [...nameWords(one), ...one.also.split(' ')];
  return words.every((word) => all.some((mine) => mine.startsWith(word)));
};
/** Whether the action was called by its name ("hide", "copy wallet"), not only found by a word that belongs to it. */
const namesCommand = (one: Command, words: readonly string[]) => {
  const mine = nameWords(one);
  return (words[0] === mine[0] || words[0] === mine[1]) && words.every((word) => mine.includes(word));
};

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
const MOD_LABEL = isMac ? '⌘' : 'Ctrl+';

function readRecent(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && !isPersonalText(x)).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
function writeRecent(list: readonly string[]): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.filter((one) => !isPersonalText(one)).slice(0, RECENT_MAX)));
  } catch {}
}

const opensAt = (market: MarketView): string => (market.perp ? market.desk : (market.coinPage ?? market.desk));
const EMPTY_MARKETS: readonly MarketView[] = [];

type Row = {
  key: string;
  group: Group;
  label: string;
  hint: string;
  icon?: IconName;
  market?: MarketView;
  /** The market that the desk's chart shows while the row is chosen. */
  chart?: string;
  /** The market whose logo leads the row, in place of the icon. */
  coin?: string;
  lang?: string;
  shortcut?: string;
  tag?: string;
  value?: AnswerRow['value'];
  whole?: AnswerRow['whole'];
  go?: string;
  completes?: string;
  card?: boolean;
  /** Its words wrap, and what it does stands at its end under the figure. */
  tall?: boolean;
  actions?: readonly RowAction[];
  /** It hands an order, an exit or a cancel to the desk, whose review sends nothing by itself. */
  asks?: boolean;
} & ({ href: string } | { run: (byKey?: true) => void });
const perGroup = 8;
const inAll = 4;
const STEPS_MOST = 40;
/** Where the service keeps no lines, this many markets are asked for one by one. */
const LINES_ALONE = 8;
const TOP_COINS = 5;
const OWN_ORDERS_SHOWN = 6;
const FIGURES = 4;
const OWN_POSITIONS_IN_FIGURES = 2;
const MISS_SETTLE_MS = 1_200;

const DOOR_ICON: Record<string, IconName> = {
  Trade: 'trade',
  Money: 'money',
  Account: 'account',
  Help: 'help',
  More: 'layers',
  Pay: 'pay',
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
  const desktop = useAppProduct() === 'desktop';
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

  useBesideChart(desktop && location.pathname.startsWith(DESK_PATH), boxRef);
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
            placeholder={fc.t(desktop ? 'Ask' : 'Find or run')}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              held.setOpenedWith(null);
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
          openedWith={held.openedWith}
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

let lastMarketIndex: {
  source: unknown;
  perpsData: unknown;
  tickersData: unknown;
  pricesAt: number | 'reading' | null;
  venueData: unknown;
  favorites: unknown;
  futuresHidden: boolean;
  fromVenue: boolean;
  language: string;
  value: ReturnType<typeof indexMarkets>;
} | null = null;

function SearchData({
  helpCap,
  ...props
}: Omit<
  PanelProps,
  'help' | 'activity' | 'source' | 'index' | 'ask' | 'own' | 'risk' | 'saved' | 'tradeFacts' | 'entryStop' | 'fromVenue'
> & {
  helpCap: number | null | undefined;
}) {
  const catalogue = useMarketCatalogue();
  const markets = useMemo(() => everyMarket(catalogue), [catalogue]);
  const perpsData = catalogue.perpetuals.status === 'ready' ? catalogue.perpetuals.data : null;
  const perps = useMemo(() => new Set(perpsData ? perpsData.map((m) => m.symbol) : []), [perpsData]);
  const venue = useVenueMarketStates();
  const venueData = venue.status === 'ready' ? venue.data : null;
  const facts = useMemo(() => {
    const out: Record<string, { funding: Decimal | null; interest: Decimal | null }> = {};
    if (venueData)
      for (const m of venueData.value.markets) out[m.symbol] = { funding: m.funding1h ?? null, interest: m.openInterest ?? null };
    return out;
  }, [venueData]);
  const desktop = useAppProduct() === 'desktop';
  const { session, userId, mode } = useSession();
  const signedIn = Boolean(session);
  const { favorites } = useFavorites(userId);
  const { language } = usePreferences();
  const fromVenue = catalogue.source === 'venue';
  const marksOldSince = useMarksOldSince();
  const tickersData = catalogue.tickers.status === 'ready' ? catalogue.tickers.data : undefined;
  const pricesAt = readAt(catalogue.tickers, marksOldSince);
  const futuresHidden = isHiddenPath(DESK_PATH);
  const index = useMemo(() => {
    if (markets.status !== 'ready') return null;
    if (
      lastMarketIndex &&
      lastMarketIndex.source === markets.data &&
      lastMarketIndex.perpsData === perpsData &&
      lastMarketIndex.tickersData === tickersData &&
      lastMarketIndex.pricesAt === pricesAt &&
      lastMarketIndex.venueData === venueData &&
      lastMarketIndex.favorites === favorites &&
      lastMarketIndex.futuresHidden === futuresHidden &&
      lastMarketIndex.fromVenue === fromVenue &&
      lastMarketIndex.language === language
    ) {
      return lastMarketIndex.value;
    }
    const names = homeCopy.forLocale(language);
    const built = indexMarkets({
      source: markets.data,
      perps,
      tickers: tickersData,
      pricesAt,
      facts,
      favorites,
      futuresHidden,
      dollar: fromVenue ? VENUE_DOLLAR : null,
      nameOf: (coin) => assetName(coin, names),
      deskOf: (symbol, perp) => (perp ? `${DESK_PATH}/${encodeURIComponent(symbol)}` : `/trade/spot/${symbol.replace('/', '-')}`),
      pageOf: coinHref,
    });
    lastMarketIndex = {
      source: markets.data,
      perpsData,
      tickersData,
      pricesAt,
      venueData,
      favorites,
      futuresHidden,
      fromVenue,
      language,
      value: built,
    };
    return built;
  }, [markets, perpsData, perps, tickersData, pricesAt, venueData, facts, favorites, futuresHidden, fromVenue, language]);
  const saved = useSavedLines();
  const ask = useMemo(() => {
    const opens = (word: string) =>
      ACTION_WORDS.has(word) || searchRooms(word, mode, language).some((room) => roomNamed(room, word, language));
    const read = index && !props.query.trim().startsWith('/') ? readAsk(props.query, index.coins, saved, opens) : null;
    return desktop || read?.verb === 'risk' || read?.verb === 'wait' || read?.verb === 'convert' ? read : null;
  }, [desktop, index, props.query, saved, mode, language]);
  const asksRisk = signedIn && ask?.verb === 'risk';
  const wantsHelp = !understood(ask) && props.query.trim().length >= 2;
  const ownerCap = useHelpResultCap(wantsHelp && helpCap === undefined);
  const help = useHelpSearch(understood(ask) ? '' : props.query, helpCap === undefined ? ownerCap : helpCap);
  const own = useOwnAccount(props.values, signedIn && (desktop || ask !== null), ask?.verb === 'stop' || ask?.verb === 'wait');
  const risk = useOwnRisk(useSearchOwner(props.values), asksRisk);
  const [planned, second] = ask?.verb === 'plan' && ask.coin !== null && index ? futuresOf(ask.coin, index.tradable) : [];
  const tradeFacts = useTradeFacts(planned && !second && signedIn ? planned.symbol : null, own.owner, own.positions);
  const entryStop = useEntryStops(signedIn && ask?.verb === 'breakeven' ? own.owner : null);
  const panel = {
    ...props,
    help,
    source: markets,
    index,
    ask,
    own,
    saved,
    tradeFacts,
    entryStop,
    risk,
    fromVenue,
  };
  return session ? <SignedInData {...panel} /> : <SearchPanel {...panel} activity={null} />;
}

const VENUE_DOLLAR = 'USDC';
const understood = (ask: SearchAsk | null) =>
  ask !== null &&
  !ask.unread.length &&
  (ask.coin !== null ||
    ask.verb === 'cancel' ||
    ask.verb === 'close' ||
    ask.verb === 'stop' ||
    ask.verb === 'plan' ||
    ask.verb === 'breakeven' ||
    ask.verb === 'closeRest' ||
    ask.verb === 'save' ||
    ask.verb === 'forget' ||
    ask.verb === 'saved' ||
    ask.verb === 'risk' ||
    ((ask.verb === 'alert' || ask.verb === 'wait') && ask.price !== null));

const ACTIVITY_SEARCH_DEBOUNCE_MS = 120;

function SignedInData(props: Omit<PanelProps, 'activity'>) {
  const typed = props.query.trim();
  const [asked, setAsked] = useState(false);
  const wantsNow = !asked && props.kind === 'activity';
  const wantsSoon = !asked && !wantsNow && Boolean(typed) && !typed.startsWith('/');
  useWhenSet(wantsNow ? 'activity' : null, () => setAsked(true));
  useTimeout(() => setAsked(true), wantsSoon ? ACTIVITY_SEARCH_DEBOUNCE_MS : null, typed);
  const activity = useEveryEntry(useSearchOwner(props.values), asked);
  return <SearchPanel {...props} activity={activity} />;
}

interface PanelProps {
  values: Held['values'];
  id: string;
  query: string;
  openedWith: string | null;
  pages: Row[];
  help: HelpState;
  activity: EveryEntry | null;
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
  onBuy?: (draft: Pick<SpotDraft, 'asset' | 'symbol'> & Partial<SpotDraft>) => void;
  counted: RefObject<string | null>;
  fromVenue: boolean;
  source: Loadable<MarketRow[]>;
  index: MarketIndex | null;
  ask: SearchAsk | null;
  own: OwnFigures;
  saved: SavedLines;
  tradeFacts: NonNullable<AnswerWorld['facts']>;
  entryStop: NonNullable<AnswerWorld['entryStop']>;
  risk: ReturnType<typeof useOwnRisk>;
}

function SearchPanel({
  values,
  id,
  query,
  openedWith,
  pages,
  help,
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
  index,
  ask,
  own,
  saved,
  tradeFacts,
  entryStop,
  risk,
  fromVenue,
  counted,
}: PanelProps) {
  const { t } = searchCopy.useCopy();
  const fc = finderCopy.useCopy();
  const answers = searchAnswerCopy.useCopy();
  const hurt = searchHurtCopy.useCopy();
  const now = useNow(ask?.verb === 'risk' ? 60_000 : ask?.verb === 'convert' ? 5_000 : null);
  const desktop = useAppProduct() === 'desktop';
  const futures = desktop && location.pathname.startsWith(DESK_PATH);
  /** The desk's chart shows each market as a person steps through the rows. */
  const steps = futures && deskChart() !== null;
  /** The trading desk names its markets without logos, in this window too. */
  const onDesk = useProduct() === 'desk' && desktop;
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
  const toast = useToastIfAny();
  const settingWait = useRef(false);
  const waitRefusal = useRef<string | undefined>(undefined);
  const fits = (text: string) => words.every((word) => text.toLowerCase().includes(word));

  const [range, setRange] = useState<CardRange>('1D');
  const [pickedFor, setPickedFor] = useState<string | null>(null);
  const [moreFor, setMoreFor] = useState<string | null>(null);
  const canBuySpot = desktop && fromVenue && signedIn && !hideBalances && Boolean(onBuy) && !isHiddenPath('/trade/buy');
  function type(text: string) {
    setQuery(text);
    setActive(0);
    inputRef.current?.focus();
  }
  /** Writing an order that waits sends nothing: it is set, and the person is asked when it happens. */
  async function letWait(wait: NewWait) {
    if (settingWait.current || userId === null) return;
    settingWait.current = true;
    if (waitRefusal.current) toast?.close(waitRefusal.current);
    const result = await createWait(api, wait, userId);
    settingWait.current = false;
    if (result.ok) {
      setQuery('');
      close();
      inputRef.current?.blur();
      const { expiresAt } = result.data.alert;
      toast?.add({
        title: answers.t('Now waits'),
        description: answers.t('Now waits until', { when: expiresAt ? stamp(expiresAt, timeZone) : '' }),
      });
      return;
    }
    const settled = settleFailure(result);
    const why =
      settled.kind === 'unknown'
        ? 'Waits unsure'
        : settled.refusal === 'quotaReached'
          ? 'Waits too many'
          : settled.refusal === 'signedOut'
            ? 'Wait sign in'
            : 'Waits refused';
    const title = answers.t(why === 'Waits unsure' ? 'Not sure it waits' : 'Not waiting');
    waitRefusal.current = toast?.add({ title, description: answers.t(why), timeout: 0 });
  }
  function doAct(act: AnswerAct, byKey?: true) {
    switch (act.do) {
      case 'wait':
        return void letWait(act.wait);
      case 'type':
        return type(act.text);
      case 'more':
        return setMoreFor(trimmed);
      case 'open':
        return openPath(act.href);
      case 'spot':
        setQuery('');
        return onBuy?.(act.draft);
      case 'desk': {
        setQuery('');
        close();
        inputRef.current?.blur();
        if (!askDesk(byKey ? { ...act.ask, byKey } : act.ask).deskIsOpen) navigate(act.desk);
        return;
      }
      case 'save': {
        const kept = saveLine(act.name, act.line);
        if (kept) setQuery('');
        return void toast?.add(
          kept
            ? { title: answers.t('Saved', { name: act.name }), description: answers.t('Saved how', { name: act.name }) }
            : { title: answers.t('Not saved') },
        );
      }
      case 'copy':
        return void copyText(act.text).then((ok) => toast?.add({ title: ok ? answers.t('Copied') : fc.t('Copy failed') }));
      case 'forget':
        if (!forgetLine(act.name)) return void toast?.add({ title: answers.t('Not saved') });
        setQuery('');
        return void toast?.add({ title: answers.t('Forgotten', { name: act.name }) });
      default:
        return act satisfies never;
    }
  }
  const goWord = (act: AnswerAct): string => {
    if (act.do === 'type' || act.do === 'more') return fc.t('Go on');
    if (act.do === 'open') return t('Open');
    if (act.do === 'spot') return fc.t('Go on');
    if (act.do === 'wait') return fc.t('Let it wait');
    if (act.do === 'save') return fc.t('Save it');
    if (act.do === 'forget') return fc.t('Forget it');
    if (act.do === 'copy') return answers.t('Copy');
    if (act.ask.kind === 'alert') return fc.t('Open the alert');
    if (act.ask.kind === 'cancel') return fc.t('Review');
    if (act.ask.kind === 'close') return fc.t('Review');
    if (act.ask.kind === 'stop') return fc.t(act.ask.price ? 'Review' : 'Go on');
    if (act.ask.kind !== 'order') return fc.t('Review');
    return fc.t(act.ask.size || act.ask.value || act.ask.risk ? 'Review' : 'Fill the ticket');
  };
  const rowOf = (answer: AnswerRow, group: Group): Row => ({
    ...answer,
    group,
    go: goWord(answer.act),
    completes: answer.act.do === 'type' ? answer.act.text : undefined,
    asks: answer.act.do === 'desk',
    run: (byKey) => doAct(answer.act, byKey),
  });
  const actionOf = (answer: AnswerRow): RowAction => ({ ...answer, run: () => doAct(answer.act) });
  const shownMarket = futures ? index?.tradable.find((one) => one.symbol === values.market) : undefined;
  const world: AnswerWorld = {
    here: shownMarket?.coin ?? null,
    markets: index?.tradable ?? [],
    account: own,
    onFutures: futures,
    spotForm: canBuySpot,
    typed: trimmed,
    signedIn,
    top: [...new Set(index?.byVolume.map((market) => marketCoin(market.coin)))].slice(0, TOP_COINS),
    near: (word) => (index ? nearestCoin(word, index.coins) : null),
    facts: tradeFacts,
    entryStop,
    saved,
    pricesOf: (coin) => (index ? pricesOfCoin(index, coin, futures) : []),
    now: Date.now(),
    t: answers.t,
  };
  const answer = !ask
    ? null
    : ask.verb === 'risk'
      ? answerRisk(ask, { window: world, ...risk, when: (at) => dates.stamp(at, timeZone), now, all: moreFor === trimmed, t: hurt.t })
      : answerAsk(ask, world);
  const cancelOf = (coin: string): RowAction[] => {
    const [cancel] = own.orders ? answerAsk({ verb: 'cancel', coin, side: null, unread: [] }, world).rows : [];
    return cancel ? [actionOf(cancel)] : [];
  };
  const holdingOf = (coin: string): { half: RowAction[]; protect: RowAction[]; whole: RowAction[] } => {
    const position = own.positions?.find((one) => index?.tradable.some((market) => market.symbol === one.symbol && market.coin === coin));
    if (!position) return { half: [], protect: [], whole: [] };
    const long = position.side === 'long';
    const first = (key: string, ask: ActAsk, label: string, icon: IconName, keys?: readonly string[]): RowAction[] => {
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

  const walkAway = ((): Command => {
    const address = ADDRESS.test(trimmed) ? trimmed : null;
    return {
      command: '/walk',
      name: address ? fc.t('Walk away from', { address: `${address.slice(0, 6)}…${address.slice(-4)}` }) : fc.t('Walk away'),
      also: 'leave sleep tonight risk public address hyperliquid',
      icon: 'shield',
      act: {
        run: () => {
          setQuery('');
          dismiss();
          window.open(address ? `${WALK_AWAY}#${address}` : WALK_AWAY, '_blank', 'noopener,noreferrer');
        },
      },
    };
  })();

  const quickJumpTargets = QUICK_JUMPS.map((path) => (isHiddenPath(path) ? null : path));

  const commands = ((): Command[] => {
    const list: Command[] = [];
    if (signedIn) {
      list.push({
        command: hideBalances ? '/show' : '/hide',
        name: fc.t(hideBalances ? 'Show balances' : 'Hide balances'),
        also: '',
        icon: hideBalances ? 'eye' : 'eyeoff',
        act: {
          run: () => {
            savePreferences({ hideBalances: !hideBalances });
            setQuery('');
            setActive(0);
            dismiss();
          },
        },
      });
      if (values.oneClick)
        list.push({
          command: '/one-click',
          name: fc.t(values.oneClick === 'on' ? 'One-click off' : 'One-click on'),
          also: 'one click instant press review',
          icon: 'trade',
          act: {
            run: () => {
              setQuery('');
              close();
              inputRef.current?.blur();
              pressOneClick();
            },
          },
        });
      const address = values.wallet;
      if (!hideBalances && address && ADDRESS.test(address) && !/^0x0{40}$/i.test(address))
        list.push({
          command: '/copy',
          name: fc.t('Copy wallet', { address: `${address.slice(0, 6)}…${address.slice(-4)}` }),
          also: '',
          icon: 'copy',
          act: {
            run: () => {
              setCopied(null);
              void copyText(address).then((success) => setCopied({ address, success }));
            },
          },
        });
    }
    for (const { command, labelKey, href, icon, keywords } of SLASH_ACTIONS)
      if (!isHiddenPath(href)) list.push({ command, name: fc.t(labelKey), also: keywords, icon, act: { href } });
    list.push(walkAway);
    return list;
  })();
  const slashRows = ((): Row[] => {
    if (!isSlash) return [];
    const needle = trimmed.toLowerCase();
    const fitsSlash = (one: Command) =>
      'run' in one.act
        ? one.command.startsWith(needle) && (one.command !== '/show' || needle !== '/')
        : `${one.command} ${one.name} ${one.also}`.toLowerCase().includes(needle.slice(1));
    return commands
      .filter(fitsSlash)
      .map<Row>((one) => ({ key: one.command, group: 'Quick actions', label: one.command, hint: one.name, icon: one.icon, ...one.act }))
      .sort((a, b) => Number(b.label.startsWith(needle)) - Number(a.label.startsWith(needle)));
  })();

  const orderedMarkets = index?.byVolume ?? EMPTY_MARKETS;

  const watchPages = useMemo(() => {
    const capped = orderedMarkets.slice(0, WATCHLIST_PAGE_SIZE * WATCHLIST_MAX_PAGES);
    const size = signedIn ? 1 : WATCHLIST_PAGE_SIZE;
    const chunked: MarketView[][] = [];
    for (let i = 0; i < capped.length; i += size) {
      chunked.push(capped.slice(i, i + size));
    }
    return chunked;
  }, [orderedMarkets, signedIn]);

  const figures = desktop && signedIn && (own.positions !== null || own.ready !== null);
  const heldFigures = figures ? (own.positions ?? []).slice(0, OWN_POSITIONS_IN_FIGURES) : [];
  const pageCount = watchPages.length;
  const currentWatchPage = pageCount > 0 ? ((watchPage % pageCount) + pageCount) % pageCount : 0;
  const heldSymbols = new Set(heldFigures.map((position) => position.symbol));
  const pageMarkets = figures
    ? orderedMarkets
        .filter((market) => !heldSymbols.has(market.symbol))
        .slice(currentWatchPage)
        .slice(0, FIGURES - heldFigures.length - Number(own.ready !== null))
    : (watchPages[currentWatchPage] ?? EMPTY_MARKETS);
  const widgetRow = useRef<HTMLDivElement>(null);
  const widgetLinks = () => Array.from(widgetRow.current?.querySelectorAll<HTMLAnchorElement>('a') ?? []);

  const activityList = ((): Row[] => {
    if (!activity || !words.length || isSlash) return [];
    return activity.entries
      .filter((entry) => fits(`${entrySays(entry, hideBalances)} ${dayTime(entry.at, timeZone) ?? ''}`))
      .slice(0, perGroup)
      .map<Row>((entry) => {
        const asset = entry.coin ?? entry.money.asset;
        return {
          key: `activity:${entry.id}`,
          group: 'Your activity',
          label: entry.title.includes(asset) ? entry.title : `${entry.title}, ${asset}`,
          hint: [dayTime(entry.at, timeZone), entry.status, hideBalances ? '••••' : entry.said].filter(Boolean).join(' · '),
          href: hrefOfEntry(entry),
          icon: entry.icon,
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
  const suggestions = (): Row[] => {
    if (!desktop || !signedIn) return [];
    const tag = fc.t('Action');
    const go = fc.t('Go on');
    return [
      ...[...saved].map(([name, line]) => ({
        key: `own:${name}`,
        group: 'Suggestions' as const,
        label: name,
        hint: line,
        icon: 'star' as const,
        tag: answers.t('Your words'),
        go,
        run: () => type(`${name} `),
      })),
      { key: 'do:trade', group: 'Suggestions', label: fc.t('Buy or sell'), hint: '', icon: 'trade', tag, go, run: () => type('buy ') },
      ...(isHiddenPath('/money/move')
        ? []
        : [
            {
              key: 'do:deposit',
              group: 'Suggestions' as const,
              label: fc.t('Deposit'),
              hint: '',
              icon: 'deposit' as const,
              tag,
              go,
              href: '/money/move',
            },
          ]),
      ...(own.positions?.length
        ? [
            {
              key: 'do:close',
              group: 'Suggestions' as const,
              label: fc.t('Close a position'),
              hint: '',
              icon: 'scale' as const,
              tag,
              go,
              run: () => type('close'),
            },
          ]
        : []),
      ...(own.positions?.length
        ? [
            {
              key: 'do:risk',
              group: 'Suggestions' as const,
              label: fc.t('Ask risk'),
              hint: '',
              icon: 'shield' as const,
              tag,
              go,
              run: () => type('what can hurt me'),
            },
          ]
        : []),
      ...(own.orders?.length
        ? [
            {
              key: 'do:cancel',
              group: 'Suggestions' as const,
              label: fc.t('Cancel orders'),
              hint: '',
              icon: 'close' as const,
              tag,
              go,
              run: () => type('cancel'),
            },
          ]
        : []),
    ];
  };
  const toStep = (): readonly MarketView[] => {
    const all = orderedMarkets.filter((market) => market.perp);
    const here = all.findIndex((market) => market.symbol === values.market);
    return here < STEPS_MOST ? all.slice(0, STEPS_MOST) : [all[here]!, ...all.slice(0, STEPS_MOST - 1)];
  };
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
    const traded = (steps ? toStep() : orderedMarkets.slice(0, inAll)).map<Row>((shown) => ({
      key: `traded:${shown.symbol}`,
      group: 'Most traded',
      label: shown.name,
      hint: '',
      href: opensAt(shown),
      market: shown,
      chart: steps ? shown.symbol : undefined,
    }));
    return steps ? [...traded, ...suggestions(), ...jump] : [...suggestions(), ...jump, ...traded];
  })();
  const marketRow = (market: MarketView, group: Group = 'Markets'): Row => ({
    key: `market:${market.symbol}`,
    group,
    label: market.name,
    hint: market.perp ? market.coinName : `${market.coinName}, ${t('spot')}`,
    href: opensAt(market),
    market,
    chart: steps && market.perp ? market.symbol : undefined,
  });
  const slimRow = (market: MarketView): Row => ({
    ...marketRow(market, 'Other markets'),
    market: undefined,
    coin: market.symbol,
    icon: 'chart',
    value: { text: market.last ? num.priceIn(market.last, market.quote) : UNKNOWN, trend: 'flat' },
  });
  const pageOfCoin = (coin: string) => orderedMarkets.find((one) => one.coin === coin && one.coinPage !== null)?.coinPage;
  const roomsOf = (coin: MarketView, page = pageOfCoin(coin.coin)): Row[] => [
    ...(page
      ? [
          {
            key: `coin:${coin.coin}`,
            group: 'Screens' as const,
            label: coin.coinName,
            hint: t('Coin page'),
            href: page,
            icon: 'compass' as const,
          },
        ]
      : []),
    ...(signedIn
      ? [
          {
            key: `activity-of:${coin.coin}`,
            group: 'Screens' as const,
            label: t('Activity, filtered to {coin}', { coin: coin.coinName }),
            hint: t('Money > Activity'),
            href: `/money/activity?asset=${encodeURIComponent(marketCoin(coin.coin))}`,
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
    const only = named ?? marketCoin(matches[0]!.coin);
    const ofCoin = matches.filter((market) => marketCoin(market.coin) === only);
    return named || (trimmed.length > 1 && ofCoin.length === matches.length) ? mainMarket(ofCoin, futures) : null;
  })();
  const ownRowsOf = (market: MarketView): Row[] => {
    const coin = marketCoin(market.coin);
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
  const elsewhere = () => [...helpList, ...activityList];
  const move = ((): (Row & { sized: boolean }) | null => {
    const asked = isSlash || isHiddenPath('/money/move') ? null : readMove(trimmed);
    if (!asked || (asked.tab === 'send' && isHiddenPath('/wallet/send'))) return null;
    const { tab, amount } = asked;
    return {
      key: `move:${tab}`,
      group: 'Quick actions',
      label: amount === null ? fc.t(`Ask ${tab}`) : fc.t(`Ask ${tab} amount`, { amount: num.exact(amount) }),
      hint: fc.t('Ask move hint'),
      icon: MOVE_ICON[tab],
      href: moveHref(asked),
      sized: amount !== null,
    };
  })();
  const called = ((): Command[] => {
    if (isSlash || trimmed.length < PLAIN_COMMAND_LETTERS) return [];
    if (ADDRESS.test(trimmed)) return [walkAway];
    const listedPages = new Set(pages.slice(0, inAll).map((page) => ('href' in page ? page.href : page.key)));
    return commands
      .filter((one) => findsCommand(one, words) && !(move && one.command === '/move'))
      .filter((one) => !('href' in one.act && listedPages.has(one.act.href)))
      .sort((a, b) => Number(namesCommand(b, words)) - Number(namesCommand(a, words)));
  })();
  const actionRows: Row[] = [
    ...(move ? [move] : []),
    ...called.map<Row>((one) => ({
      key: one.command,
      group: 'Quick actions',
      label: one.name,
      hint: one.command,
      icon: one.icon,
      ...one.act,
    })),
  ];
  const coinNamed = index !== null && namedCoin(trimmed, index.coins) !== null;
  const actionsLead =
    move?.sized === true ||
    (!coinNamed &&
      (move !== null ||
        called.some((one) => namesCommand(one, words)) ||
        ADDRESS.test(trimmed) ||
        (!loading && !ask && !matches.length && !pages.length)));
  const leading = actionsLead ? actionRows : [];
  const trailing = actionsLead ? [] : actionRows;
  const nearby = ((): Row[] => {
    const coin = desktop && index && !ask && !matches.length && !pages.length ? nearestCoin(trimmed, index.coins) : null;
    const market = coin ? index?.tradable.find((one) => one.coin === coin) : undefined;
    if (!coin || !market) return [];
    return [
      {
        key: `near:${coin}`,
        group: 'Markets',
        label: market.coinName,
        hint: fc.t('Did you mean'),
        coin: market.symbol,
        icon: 'chart',
        go: fc.t('Go on'),
        completes: coin.toLowerCase(),
        run: () => type(coin.toLowerCase()),
      },
    ];
  })();
  /** A past trade that was typed by its whole name, which can read like a line. */
  const namesPast = !understood(ask) && activityList.some((row) => row.label.toLowerCase().includes(trimmed.toLowerCase()));
  const rows = ((): Row[] => {
    if (!words.length) return [];
    if (isSlash) return slashRows;
    if (answer && ask) {
      const seen = ask.coin && !answer.reads ? index?.tradable.find((one) => one.coin === ask.coin) : undefined;
      const see: Row[] = seen
        ? [
            {
              key: `see:${seen.coin}`,
              group: 'Understood',
              label: fc.t('Price and chart', { coin: seen.coinName }),
              hint: '',
              coin: seen.symbol,
              icon: 'chart',
              tag: fc.t('Action'),
              go: fc.t('Go on'),
              run: () => type(seen.coin.toLowerCase()),
            },
          ]
        : [];
      const meant = answer.rows.filter(isMeant).map((one) => rowOf(one, 'Understood'));
      const past = understood(ask) ? [] : activityList;
      /** A word kept before it was a page's name still reads its line, and the page stays within reach. */
      const word = trimmed.toLowerCase();
      const placesOfWord = saved.has(word)
        ? [...actionRows, ...pages.filter(({ label }) => label.toLowerCase().split(/\s+/).includes(word))]
        : [];
      return [
        ...(namesPast ? past : []),
        ...(ask.verb === 'risk' && !ask.unread.length
          ? [...answer.rows.map((one) => ({ ...rowOf(one, 'Risk'), tall: true })), ...see]
          : [
              ...meant,
              ...(meant.length ? see : []),
              ...answer.rows.filter((one) => !isMeant(one)).map((one) => rowOf(one, 'Try')),
              ...(meant.length ? [] : see),
            ]),
        ...(understood(ask) ? placesOfWord : [...actionRows, ...pages, ...helpList, ...(namesPast ? [] : past)]),
      ];
    }
    if (source.status !== 'ready') return [...leading, ...pages, ...trailing, ...elsewhere()];
    if (cardMarket)
      return [
        ...leading,
        { ...marketRow(cardMarket, 'Price'), card: true },
        ...ownRowsOf(cardMarket),
        ...trailing,
        ...matches.filter((market) => market.symbol !== cardMarket.symbol).map(slimRow),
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
    return [...leading, ...marketRows, ...nearby, ...forCoin, ...pages, ...trailing, ...elsewhere()];
  })();

  const counts = (() => {
    const n = { all: 0, markets: 0, screens: 0, help: 0, activity: 0 } as Record<Kind, number>;
    for (const row of rows) {
      if (row.key === 'help:all') continue;
      if (row.group === 'Quick actions') n.all += 1;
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
      : chosen !== 'all'
        ? GROUPS.filter((group) => KINDS.find((k) => k.id === chosen)?.group === group)
        : actionsLead
          ? ['Quick actions', ...GROUPS]
          : ['Markets', 'Screens', 'Quick actions', 'Help', 'Your activity'];
  const firstOf = (group: Group, most: number) => {
    let left = most;
    return (row: Row) => row.group !== group || row.key === 'help:all' || left-- > 0;
  };
  const found = answer !== null || rows.some((row) => row.key !== 'help:all');
  const activityReading = words.length > 0 && !isSlash && activity?.state === 'reading';
  const settled = !loading && help.status !== 'loading' && !activityReading && words.length > 0;
  const answered =
    (source.status === 'ready' || source.status === 'empty') &&
    (help.status === 'ready' || help.status === 'unset' || help.status === 'idle');
  const missed = !isSlash && !found && settled && answered;
  /** Then a name that isn't found may still be a market, so the window doesn't say that there is no match. */
  const marketsUnread = source.status === 'error' || source.status === 'refused';
  const tries = missed && desktop && index ? sentences(index, own) : [];
  const listed = !words.length
    ? start
    : tries.length
      ? rows
      : isSlash
        ? slashRows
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
  const onlyHelp = words.length > 0 && !isSlash && !found;
  if (pickedFor !== null && pickedFor !== trimmed) setPickedFor(null);
  /** Where nothing here does what the line says, Enter waits for a person to pick something else. */
  const noAnswer = answer !== null && !namesPast && (ask?.verb === 'risk' ? answer.choose : enterTakes(answer) === null);
  const unpicked = (noAnswer || onlyHelp) && pickedFor !== trimmed;
  /** With "Open Help" alone in the list nothing is chosen yet, so what is found next stands above it, in its own place. */
  const onlyHelpStood = standing.keys.every((key) => key === 'help:all') && pickedFor !== trimmed;
  const settles = desktop && (words.length ? !isSlash : steps) && standing.stage === stage && !onlyHelpStood;
  /** While nothing is typed, the desk's list opens on the market it is on, and `active` counts from there. */
  const homeOf = (list: readonly string[]) => (steps && !words.length ? Math.max(0, list.indexOf(`traded:${values.market}`)) : 0);
  const cursorIn = (list: readonly string[]) => (list.length ? (active + homeOf(list)) % list.length : 0);
  const keys = settles ? settle(standing.keys, listedKeys, unpicked ? -1 : words.length ? active : cursorIn(standing.keys)) : listedKeys;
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
  /** The desk that is open takes another market by its final address: the redirect from the short one would build the whole desk anew. */
  const onThisDesk = (href: string): string => {
    const room = futures && href.startsWith(`${DESK_PATH}/`) ? findRoom(href) : undefined;
    return (room && resolveAlias(room, href)) ?? href;
  };
  function openPath(href: string) {
    close();
    inputRef.current?.blur();
    navigate(onThisDesk(href));
  }
  function choose(row: Row | undefined, trade = false, byKey?: true) {
    if (!row) return;
    if ('run' in row) return row.run(byKey);
    if (words.length && !isSlash && !isPersonalText(trimmed)) writeRecent([trimmed, ...recent.filter((x) => x !== trimmed)]);
    if (row.chart && row.chart === values.market) return dismiss();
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

  const at = unpicked ? -1 : words.length ? Math.min(active, Math.max(0, visible.length - 1)) : cursorIn(keys);
  const selected = visible[at];
  const reading = answer?.reads === true || (loading && words.length > 0 && !isSlash && !selected);
  /** The line Enter was pressed on while its figures were still being read. It goes on once they are here, and never for another line. */
  const [early, setEarly] = useState<string | null>(null);
  if (early !== null && early !== trimmed) setEarly(null);
  useWhenSet(reading || early !== trimmed ? null : early, () => {
    setEarly(null);
    if (selected?.asks) choose(selected, false, true);
  });
  const { stepped, shown: onChart } = useStepsOnChart({
    on: steps,
    openedWith,
    typed: trimmed,
    asks: ask !== null,
    market: selected?.chart ?? null,
  });
  function moveTo(position: number) {
    if (unpicked) setPickedFor(trimmed);
    stepped();
    setActive(words.length || !visible.length ? position : (position - homeOf(keys) + visible.length) % visible.length);
  }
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
  const cursorId = selected ? `${id}-${at}` : null;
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
    if (position !== at) flushSync(() => moveTo(position));
    if (!actions.current) return;
    actions.current.open = true;
    actions.current.querySelector<HTMLElement>('input, button, a[href]')?.focus();
  }
  const menu = ((): { title: string; actions: RowAction[]; facts?: MarketView } | null => {
    if (!desktop || !words.length || !selected) return null;
    const open: RowAction = {
      key: 'open',
      label: selectedMarket ? t('Open {coin}', { coin: selectedMarket.coinName }) : t('Open'),
      icon: 'chart',
      keys: ['↵'],
      run: () => choose(selected),
    };
    if (selected.actions) return { title: selected.label, actions: [open, ...selected.actions] };
    if (!selectedMarket) return null;
    const coin = marketCoin(selectedMarket.coin);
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
  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (early !== null && !['Enter', 'Shift', 'Alt', 'Control', 'Meta'].includes(event.key)) setEarly(null);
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
    if (isSlash && event.key === 'Tab' && !event.shiftKey && visible[at] && visible[at]?.label !== trimmed) {
      event.preventDefault();
      setQuery(visible[at]!.label);
      setActive(0);
      return;
    }
    if (selected?.completes && event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      type(selected.completes);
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
    if (!words.length && !steps && event.key === 'ArrowUp' && at === 0 && widgetLinks().length) {
      event.preventDefault();
      widgetLinks()[0]?.focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveTo(visible.length ? (at + 1) % visible.length : 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      /** Where something is asked, one key picks: ↓ the first answer, and ↑ the last. */
      const askedOf = unpicked && answer ? answer.rows.filter(isMeant).map(({ key }) => key) : [];
      const last =
        steps && !words.length
          ? visible.findLastIndex((row) => row.chart)
          : askedOf.length
            ? visible.findLastIndex(({ key }) => askedOf.includes(key))
            : visible.length - 1;
      moveTo(at > 0 ? at - 1 : Math.max(0, last));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (event.shiftKey && selectedMarket && signedIn && words.length) return toggle(selectedMarket.symbol);
      if (selected?.key === '/show' && words[0] !== (isSlash ? '/show' : 'show')) {
        setQuery(selected.label);
        return;
      }
      if (missed) countMiss();
      if (reading) return setEarly(trimmed);
      choose(selected, false, true);
    }
  }
  useCommittedRef(keysRef, onKeyDown);

  const sparkSymbols = useMemo(() => {
    const out = new Set<string>();
    if (!words.length) for (const market of pageMarkets) out.add(market.symbol);
    for (const row of visible) if (row.market) out.add(row.market.symbol);
    return [...out];
  }, [visible, words.length, pageMarkets]);
  const sparks = useSparklines(fromVenue ? [] : sparkSymbols);
  const days = useVenueDays(fromVenue ? sparkSymbols : [], LINES_ALONE);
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
    group === 'Help'
      ? helpNote(help, t)
      : group === 'Markets'
        ? marketsNote(source, loading, words.length > 0, t)
        : group === 'Your activity'
          ? activityNote(activityReading, activity, t)
          : null;
  const sections =
    desktop || whole
      ? runsOf(visible).map((run, order) => ({ ...run, key: `${order}:${run.group}`, note: null }))
      : shownGroups.map((group) => ({ group, key: group, rows: visible.filter((row) => row.group === group), note: noteOf(group) }));
  const lateNotes =
    desktop && words.length && !isSlash && !understood(ask)
      ? [noteOf('Markets'), noteOf('Help'), noteOf('Your activity')].filter((note) => note !== null)
      : [];
  const labelOf = (group: Group) => (group === 'Quick actions' ? fc.t('Quick actions') : isOwnGroup(group) ? fc.t(group) : t(group));
  const results = (
    <ul id={id} role="listbox" aria-label={t('Search results')}>
      {sections.map(({ group, key, rows: inGroup, note }) => {
        if (!inGroup.length && !note) return null;
        const kindEntry = whole ? undefined : KINDS.find((k) => k.group === group);
        const all = words.length && kindEntry ? counts[kindEntry.id] : 0;
        return (
          <li key={key} role="presentation">
            <div className="tb-group-title finder-group" role="presentation">
              {labelOf(group)}
              {chosen === 'all' && kindEntry && all > inAll && (
                <PanelLink onPress={() => pick(kindEntry.id)}>{t('All {count}', { count: String(all) })}</PanelLink>
              )}
              {inGroup[0]?.card && fromVenue && <CardRanges range={range} onChoose={setRange} />}
            </div>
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
                            row.hint || row.card ? `${id}-${position}-where` : '',
                            row.tall && row.value ? `${id}-${position}-value` : '',
                            row.tag ? `${id}-${position}-tag` : '',
                          ]
                            .filter(Boolean)
                            .join(' ') || undefined
                    }
                    aria-selected={position === at}
                    className={`tb-option finder-option app-row${row.card ? ' finder-card' : row.market ? '' : row.tall ? ' finder-tall' : ' app-row--one'}`}
                    data-market={row.market ? row.market.symbol : undefined}
                    data-whole={row.whole ? '' : undefined}
                    onMouseMove={() => {
                      if (at !== position && !unpicked && !actions.current?.open) moveTo(position);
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
                        logo={!onDesk}
                        day={days.status === 'ready' ? days.data[row.market.symbol] : undefined}
                        dayRead={days.status !== 'loading'}
                        range={range}
                        id={`${id}-${position}-where`}
                      />
                    ) : row.market ? (
                      <>
                        <MarketLine {...spark(row.market.symbol)} market={row.market} logo={!onDesk} points={points(row.market.symbol)} />
                        {desktop && (
                          <span aria-hidden="true" className="finder-more">
                            •••
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="app-row__lead">
                          {row.coin && !onDesk ? <Coin asset={row.coin} /> : <Icon name={row.icon ?? 'compass'} small />}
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
                        {row.tall ? (
                          <span className="app-row__end finder-fix">
                            {row.value ? (
                              <span
                                className={`app-row__value app-num${trendClass(row.value.trend)}`}
                                id={`${id}-${position}-value`}
                                data-money
                              >
                                {row.value.text}
                              </span>
                            ) : null}
                            <span className="finder-fix__do" id={`${id}-${position}-tag`}>
                              {row.tag}
                            </span>
                          </span>
                        ) : row.value ? (
                          <span className={`finder-value app-num${trendClass(row.value.trend)}`} data-money>
                            {row.value.text}
                          </span>
                        ) : row.tag ? (
                          <span className="finder-value finder-tag" id={`${id}-${position}-tag`}>
                            {row.tag}
                          </span>
                        ) : (
                          <span className="app-row__chev" aria-hidden="true">
                            <Icon name={'run' in row ? 'arrow' : 'chev'} small />
                          </span>
                        )}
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
            {!figures && signedIn && !isHiddenPath('/money') && (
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
            {figures ? null : signedIn && values.available != null && !isHiddenPath('/money/move') ? (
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
              const href = opensAt(market);
              const history = points(market.symbol);
              const trend = trendOf(market.change);
              return (
                <WidgetCard
                  key={market.symbol}
                  tone="market"
                  title={
                    <>
                      {!onDesk && <Coin asset={market.symbol} />}
                      {market.name}
                    </>
                  }
                  href={href}
                  onOpen={() => openPath(href)}
                >
                  <strong className="app-num">{market.last ? num.priceIn(market.last, market.quote) : UNKNOWN}</strong>
                  <OffReference off={market.off} />
                  <small className={trend === 'gain' ? 'app-gain' : trend === 'loss' ? 'app-down' : undefined}>
                    {changeText(market.change)}
                    <Since at={market.close?.at} />
                    {!market.close && history && history.length > 1 && history.every((p) => p.trim() && Number.isFinite(Number(p))) && (
                      <MarketSpark {...spark(market.symbol)} points={history} trend={trend} />
                    )}
                  </small>
                </WidgetCard>
              );
            })}
            {!pageMarkets.length && (
              <span className="finder-quiet">{loading ? fc.t('Loading markets') : fc.t('No live markets available')}</span>
            )}
            {!figures && signedIn && !isHiddenPath('/money/move') && (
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
            {pageCount > 1 && !figures && (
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
      {words.length > 0 && !isSlash && !whole && !tries.length && (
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
          {(isSlash || visible.some((row) => row.key === '/copy')) && (
            <div role="status" className="finder-feedback">
              {copied === null || copied.address !== values.wallet || !visible.some((row) => row.key === '/copy')
                ? null
                : fc.t(copied.success ? 'Copied' : 'Copy failed')}
            </div>
          )}
          {(answer?.note || tries.length > 0 || early !== null) && (
            <p className="finder-say" role="status" data-testid="finder-say">
              {early !== null
                ? answers.t('Goes on when read')
                : (answer?.note ?? `${t('No results for "{query}"', { query })} ${fc.t('These work')}`)}
            </p>
          )}
          {tries.length > 0 && (
            <div className="finder-chips">
              <ChipGroup
                quick
                label={fc.t('Try')}
                chosen={null}
                onChoose={type}
                options={tries.map((sentence) => ({ id: sentence, label: sentence.endsWith(' ') ? `${sentence}…` : sentence }))}
              />
            </div>
          )}
          {results}
          {lateNotes.map((note) => (
            <p key={note} className="tb-empty finder-note" role="status">
              {note}
            </p>
          ))}
          {!found && settled && !tries.length && !marketsUnread && (
            <div className="finder-none" role="status">
              <span className="finder-none__name">{t('No match.')}</span>
              <span className="finder-none__sub">{t('No results for "{query}"', { query })}</span>
              <span className="finder-none__sub">{t('Try a market like BTC, or a screen like Fees.')}</span>
            </div>
          )}
        </div>
        {!desktop && words.length > 0 && selectedMarket && (
          <details ref={actions} className="finder-pane" key={visible[at]?.key}>
            <summary>
              {fc.t('Market details')} · {selectedMarket.name}
            </summary>
            <div className="finder-actions">
              <Preview market={selectedMarket} onTrade={() => choose(selected, true)} onCoin={openPath} />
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
      {desktop && (
        <div className="finder-foot">
          <Key variant="quiet" aria-label={fc.t('Commands')} onClick={() => type('/')}>
            <BrandMark size={18} title="" />
          </Key>
          <div className="finder-capsule">
            <span className="finder-foot__go" aria-hidden="true">
              {unpicked
                ? fc.t('Choose')
                : (selected?.go ??
                  (selected?.chart && selected.chart === onChart
                    ? fc.t('Keep chart')
                    : selected && 'run' in selected
                      ? fc.t('Run')
                      : t('Open')))}
              <Keys of={[unpicked ? '↑↓' : '↵']} />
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

/** Beside a US stock's change: the close it counts from. */
function Since({ at }: { at: string | undefined }) {
  const since = useSinceClose()(at);
  return since ? <span className="finder-since"> {since.short}</span> : null;
}

function MarketLine({
  market,
  logo,
  points,
  times,
  opening,
}: {
  opening?: string;
  times?: readonly number[];
  market: MarketView;
  logo: boolean;
  points: readonly Decimal[] | undefined;
}) {
  const trend = trendOf(market.change);
  return (
    <>
      {logo && (
        <span className="app-row__lead">
          <Coin asset={market.symbol} />
        </span>
      )}
      <span className="app-row__main">
        <span className="app-row__name">{market.name}</span>
        <span className="app-row__sub">{market.perp ? market.coinName : `${market.coinName}, spot`}</span>
      </span>
      {points && points.length > 1 ? (
        <MarketSpark opening={market.close?.price ?? opening} times={times} points={points} trend={trend} />
      ) : null}
      <span className="app-row__end finder-end">
        <span className="app-row__value app-num" data-money>
          {market.last ? num.priceIn(market.last, market.quote) : UNKNOWN}
        </span>
        <OffReference off={market.off} />
        <span className={`app-row__note app-num${trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : ''}`}>
          {changeText(market.change)}
          <Since at={market.close?.at} />
        </span>
      </span>
    </>
  );
}

const trendClass = (trend: 'gain' | 'loss' | 'flat') => (trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : '');

function sentences(index: MarketIndex, own: OwnFigures): string[] {
  const word = (symbol: string | undefined) => index.tradable.find((one) => one.symbol === symbol)?.coin.toLowerCase();
  const futuresFirst = [...index.byVolume].sort((a, b) => Number(b.perp) - Number(a.perp));
  const [first, second = first] = [...new Set(futuresFirst.map((market) => marketCoin(market.coin).toLowerCase()))];
  if (!first || !second) return [];
  const holding = word(own.positions?.[0]?.symbol);
  const waiting = word(own.orders?.[0]?.symbol);
  return [
    first,
    `buy ${second} $50`,
    ...(holding ? [`sell half my ${holding}`, 'what can hurt me'] : []),
    ...(waiting ? [`cancel my ${waiting} orders`] : []),
    ...(futuresFirst[0]?.perp ? [`tell me when ${first} hits `, `if ${first} closes the hour below `] : []),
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

function Preview({ market, onTrade, onCoin }: { market: MarketView; onTrade: () => void; onCoin: (page: string) => void }) {
  const { t } = searchCopy.useCopy();
  const page = market.coinPage;
  return (
    <>
      <Facts market={market} />
      <div className="finder-keys">
        <Key variant="grey" href={market.desk} onPress={onTrade}>
          <Icon name="trade" small />
          {t('Trade on the desk')}
        </Key>
        {page && (
          <Door href={page} onPress={() => onCoin(page)}>
            {t('Open {coin}', { coin: market.coinName })}
          </Door>
        )}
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
  if (source.status === 'error' || source.status === 'refused')
    return t('Markets can’t be searched right now. Screens and Help still are.');
  return null;
}

function activityNote(reading: boolean, activity: EveryEntry | null, t: ReturnType<typeof searchCopy.useCopy>['t']): string | null {
  if (reading) return t('Searching your activity');
  return activity?.state === 'part' ? t('Some of your activity did not load.') : null;
}

function helpNote(help: HelpState, t: ReturnType<typeof searchCopy.useCopy>['t']): string | null {
  if (help.status === 'loading') return t('Searching Help');
  if (help.status === 'failed') return t('Help articles did not load.');
  if (help.status === 'unset') return t('Help articles are hidden: no limit for the number of results is set.');
  return null;
}

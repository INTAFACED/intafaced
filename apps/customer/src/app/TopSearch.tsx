import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-tools.css';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useApi, useSession } from '../features/session/session';
import { DateOrInput } from '@intafaced/ui/lit';
import { ChipGroup, Coin, Door, Icon, IconKey, Key, Lines, PanelLink, SearchKey, Sparkline, type IconName } from '@intafaced/ui/app';
import {
  everyMarket,
  marketName,
  num,
  useActivity,
  useMarketCatalogue,
  useSparklines,
  useVenueMarketStates,
  type ActivityItem,
  type Decimal,
  type Loadable,
  type MarketRow,
  type TickerRow,
} from '../data';
import { dec } from '../data/decimal';
import { detailHref, groupActivity } from '../features/money';
import { assetName, homeCopy } from '../features/home/screen/copy';
import { dayTime } from '../features/home/screen/clock';
import { usePreferences } from '../shared/preferences';
import { isHiddenPath } from './feature-registry';
import { navigate, useLocation } from './location';
import { coinHref, findRoom, roomTitle, roomDescription, roomPath, searchRooms } from './navigation';
import { useHelpResultCap, useHelpSearch, type HelpState } from './search-help';
import { paymentHref, usePaymentSearch, type PaymentState } from './search-payment';
import { shellCopy } from './shell-copy';
import { useEventListener, useTimeout, useWhenSet } from '../shared/outside';
import { useCommittedRef } from '../shared/committed-ref';
import { listings } from '../features/home/screen/select';
import { NOTIFY_NAV_METRICS_SEARCH_MISS } from '@intafaced/contracts/notify-nav-metrics-procedures';

type Group = 'Markets' | 'Screens' | 'Help' | 'Your activity' | 'Jump to' | 'Most traded';
type Kind = 'all' | 'markets' | 'screens' | 'help' | 'activity';
const KINDS: readonly { id: Kind; group: Group | null; label: 'All' | Group }[] = [
  { id: 'all', group: null, label: 'All' },
  { id: 'markets', group: 'Markets', label: 'Markets' },
  { id: 'screens', group: 'Screens', label: 'Screens' },
  { id: 'help', group: 'Help', label: 'Help' },
  { id: 'activity', group: 'Your activity', label: 'Your activity' },
];
const GROUPS: readonly Group[] = ['Markets', 'Screens', 'Help', 'Your activity'];
const START: readonly Group[] = ['Jump to', 'Most traded'];
const JUMP_TO = ['/money', '/agents', '/fees', '/status', '/developers'];
const RECENT_KEY = 'intafaced.search.recent.v1';
const RECENT_MAX = 4;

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
}
const perGroup = 8;
const inAll = 4;
const MISS_SETTLE_MS = 1_200;

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);

const typingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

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

export function useHeldSearch() {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [kind, setKind] = useState<Kind>('all');
  const counted = useRef<string | null>(null);
  return { open, setOpen, used, setUsed, query, setQuery, active, setActive, kind, setKind, counted };
}

export function TopSearch({ held, words, helpCap }: { held: ReturnType<typeof useHeldSearch>; words?: string; helpCap?: number | null }) {
  const { t, requestedLocale } = shellCopy.useCopy();
  const { mode } = useSession();
  const inputRef = useRef<HTMLInputElement>(null);
  const keysRef = useRef<((event: KeyboardEvent) => void) | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { open, setOpen, used, setUsed, query, setQuery, active, setActive, kind, setKind, counted } = held;
  const listId = useId();
  useWhenSet(open || null, () => {
    inputRef.current?.focus();
  });
  const passingThrough = useLocation().split('?')[0] === '/';

  function show() {
    if (!open) setKind('all');
    setUsed(true);
    setOpen(true);
  }
  function close() {
    setOpen(false);
  }

  useEventListener<globalThis.KeyboardEvent>(window, 'keydown', (event) => {
    const slash =
      event.key === '/' && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey && !typingTarget(event.target);
    if (slash || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
      event.preventDefault();
      if (open && !slash && inputRef.current === document.activeElement) return close();
      inputRef.current?.focus();
      inputRef.current?.select();
      show();
    }
  });
  useEventListener<PointerEvent>(open ? document : null, 'pointerdown', (event) => {
    if (event.target instanceof Node && !boxRef.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) close();
  });
  useEventListener(open && !passingThrough ? window : null, 'popstate', close);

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

  return (
    <div className="tb-search-host">
      <SearchKey
        ref={triggerRef}
        className="tb-search"
        label={words ?? t('Search markets')}
        words={query || (words ?? t('Search markets'))}
        kbd={isMac ? '⌘K' : 'Ctrl K'}
        expanded={open}
        onPress={() => (open ? inputRef.current?.focus() : show())}
      />
      {used && open && (
        <div className="app-finder-veil" onPointerDown={(event) => event.target === event.currentTarget && close()}>
          <div
            ref={boxRef}
            className="app-finder"
            role="dialog"
            aria-modal="true"
            aria-label={t('Search')}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                close();
                triggerRef.current?.focus();
              }
            }}
          >
            <div className="app-finder__bar">
              <span className="app-finder__back">
                <IconKey icon="back" label={t('Close search')} onPress={close} />
              </span>
              <label className="app-finder__q">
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
                <kbd className="app-finder__esc">Esc</kbd>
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
              setQuery={setQuery}
              inputRef={inputRef}
              keysRef={keysRef}
              close={close}
              counted={counted}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function SearchData({ helpCap, ...props }: Omit<PanelProps, 'help' | 'payment' | 'activity'> & { helpCap: number | null | undefined }) {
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
    <SignedInData {...props} help={help} payment={payment} source={markets} perps={perps} tickers={catalogue.tickers} facts={facts} />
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
    />
  );
}

function SignedInData(props: Omit<Parameters<typeof SearchPanel>[0], 'activity'>) {
  const activity = useActivity();
  return <SearchPanel {...props} activity={activity} />;
}

interface PanelProps {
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
  setQuery: (query: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  keysRef: RefObject<((event: KeyboardEvent) => void) | null>;
  close: () => void;
  counted: RefObject<string | null>;
}

function SearchPanel({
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
  setQuery,
  inputRef,
  keysRef,
  close,
  source,
  perps,
  tickers,
  facts,
  counted,
}: PanelProps & {
  source: Loadable<MarketRow[]>;
  perps: ReadonlySet<string>;
  tickers: Loadable<Record<string, TickerRow>>;
  facts: Record<string, { funding: Decimal | null; interest: Decimal | null }>;
}) {
  const { t } = shellCopy.useCopy();
  const names = homeCopy.useCopy();
  const { timeZone } = usePreferences();
  const signedIn = Boolean(useSession().session);
  const last = tickers.status === 'ready' ? tickers.data : undefined;
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const loading = source.status === 'loading';
  const api = useApi();
  const fits = (text: string) => words.every((word) => text.toLowerCase().includes(word));

  const view = (market: MarketRow): MarketView => {
    const perp = perps.has(market.symbol);
    const ticker = last?.[market.symbol];
    const coinName = assetName(market.base, names) ?? market.base;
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
    if (!activity || activity.status !== 'ready' || !words.length) return [];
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
    if (help.status === 'idle') return [];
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
      return [
        {
          key: `jump:${path}`,
          group: 'Jump to' as const,
          label: roomTitle(room),
          hint: door && door !== roomTitle(room) ? (roomPath(room) ?? '') : '',
          href: room.path,
          icon: (door && DOOR_ICON[door]) || ('compass' as const),
        },
      ];
    });
    const traded =
      source.status === 'ready'
        ? source.data
            .filter((market) => market.orderable && !(perps.has(market.symbol) && isHiddenPath('/trade/futures')))
            .map((market) => ({ market, volume: dec(last?.[market.symbol]?.quoteVolume24h) ?? -1n }))
            .sort((a, b) => (b.volume > a.volume ? 1 : b.volume < a.volume ? -1 : 0))
            .slice(0, inAll)
            .map<Row>(({ market }) => {
              const shown = view(market);
              return {
                key: `traded:${market.symbol}`,
                group: 'Most traded',
                label: shown.name,
                hint: '',
                href: shown.perp ? shown.desk : shown.coinPage,
                market: shown,
              };
            })
        : [];
    return [...jump, ...traded];
  })();
  const rows = ((): Row[] => {
    if (!words.length) return [];
    if (source.status !== 'ready') return [...pages, ...helpList, ...paymentList, ...activityList];
    const listed = source.data.filter((market) => market.orderable);
    const futuresHidden = isHiddenPath('/trade/futures');
    const marketRows = listed
      .filter((market) => !(perps.has(market.symbol) && futuresHidden))
      .filter((market) => fits(`${market.symbol} ${market.base} ${market.quote}`))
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
      if (row.key === 'help:all') continue;
      const k = KINDS.find((kind) => kind.group === row.group)!.id;
      n[k] += 1;
      n.all += 1;
    }
    return n;
  })();
  const kinds = KINDS.filter((k) => k.id !== 'activity' || signedIn);
  const chosen = kinds.some((k) => k.id === kind) ? kind : 'all';
  const shownGroups = words.length
    ? GROUPS.filter((group) => chosen === 'all' || KINDS.find((k) => k.id === chosen)?.group === group)
    : START;
  const visible = !words.length
    ? start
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
  const missed = !found && settled && answered;
  const missKey = words.join(' ');
  function countMiss() {
    if (counted.current === missKey) return;
    counted.current = missKey;
    void api.call(NOTIFY_NAV_METRICS_SEARCH_MISS, { kind: 'search_miss' }, { bearer: '' }).catch(() => undefined);
  }
  useTimeout(countMiss, missed ? MISS_SETTLE_MS : null, missKey);

  const [recent, setRecent] = useState(readRecent);
  function choose(row: Row | undefined) {
    if (!row) return;
    if (words.length) writeRecent([query.trim(), ...recent.filter((x) => x !== query.trim())]);
    close();
    inputRef.current?.blur();
    navigate(row.href);
  }
  function pick(next: Kind) {
    setKind(next);
    setActive(0);
    inputRef.current?.focus();
  }
  const at = Math.min(active, Math.max(0, visible.length - 1));
  function onKeyDown(event: KeyboardEvent) {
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
    } else if (event.key === 'Tab' && words.length) {
      event.preventDefault();
      const ids = kinds.map((k) => k.id);
      pick(ids[(ids.indexOf(chosen) + (event.shiftKey ? -1 : 1) + ids.length) % ids.length]!);
    }
  }
  useCommittedRef(keysRef, onKeyDown);

  const sparkSymbols = visible.flatMap((row) => (row.market ? [row.market.symbol] : []));
  const sparks = useSparklines(sparkSymbols);
  const points = (symbol: string) => (sparks.status === 'ready' ? sparks.data[symbol] : undefined);

  let index = -1;
  const results = (
    <ul id={id} role="listbox" aria-label={t('Search results')}>
      {shownGroups.map((group) => {
        const inGroup = visible.filter((row) => row.group === group);
        const note = group === 'Help' ? helpNote(help, t) : group === 'Markets' ? marketsNote(source, loading, words.length > 0, t) : null;
        if (!inGroup.length && !note) return null;
        const all = words.length ? counts[KINDS.find((k) => k.group === group)!.id] : 0;
        return (
          <li key={group} role="presentation">
            <div className="tb-group-title" role="presentation">
              {t(group)}
              {chosen === 'all' && all > inAll && (
                <PanelLink onPress={() => pick(KINDS.find((k) => k.group === group)!.id)}>
                  {t('All {count}', { count: String(all) })}
                </PanelLink>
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
                    className={`tb-option app-row${row.market ? '' : ' app-row--one'}`}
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
                          {row.hint ? <small className="app-row__sub app-finder__sub">{row.hint}</small> : null}
                        </span>
                        {row.hint ? (
                          <small className="app-finder__path" id={`${id}-${position}-where`}>
                            {row.hint}
                          </small>
                        ) : null}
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
              <p className="tb-empty app-finder__note" role="status">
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
      <div className="app-finder__kinds">
        <ChipGroup
          scroll
          label={t('Kind')}
          chosen={chosen}
          onChoose={pick}
          options={kinds.map((k) => ({ id: k.id, label: t(k.label), count: words.length > 0 ? counts[k.id] : undefined }))}
        />
      </div>
      <div data-testid="tb-search-panel" className="tb-search-panel app-finder__results" role="presentation">
        {!words.length && recent.length > 0 && (
          <div className="app-finder__recent">
            <div className="tb-group-title">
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
            <div className="app-finder__chips">
              <ChipGroup
                quick
                label={t('Recent')}
                chosen={null}
                onChoose={(words) => {
                  setQuery(words);
                  inputRef.current?.focus();
                }}
                options={recent.map((words) => ({ id: words, label: words }))}
              />
            </div>
          </div>
        )}
        {results}
        {!found && settled && payment.status !== 'failed' && (
          <div className="app-finder__none" role="status">
            <span className="app-finder__none-name">{t('No match.')}</span>
            <span className="app-finder__none-sub">{t('No results for "{query}"', { query })}</span>
            <span className="app-finder__none-sub">{t('Try a market like BTC, or a screen like Fees.')}</span>
          </div>
        )}
        {payment.status === 'loading' && (
          <p className="tb-empty app-finder__note" role="status">
            {t('Looking up the payment')}
          </p>
        )}
        {payment.status === 'failed' && (
          <p className="tb-empty app-finder__note" role="status">
            {t('The payment lookup did not load.')}
          </p>
        )}
      </div>
      <div className="app-finder__pane" aria-hidden={visible[at] ? undefined : true}>
        <Preview row={visible[at]} points={visible[at]?.market ? points(visible[at]!.market!.symbol) : undefined} />
      </div>
      <div className="app-finder__foot" aria-hidden="true">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd>
          {t('Move')}
        </span>
        <span>
          <kbd>Enter</kbd>
          {t('Open')}
        </span>
        <span>
          <kbd>Tab</kbd>
          {t('Next kind')}
        </span>
        <span className="app-finder__space" />
        <span>{t('Hidden screens are never results')}</span>
        <span>
          <kbd>Esc</kbd>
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
const changeText = (change: Decimal | null) => (change === null ? '—' : num.percent(change));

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
      <span className="app-row__end app-finder__end">
        <span className="app-row__value app-num" data-money>
          {market.price ?? '—'}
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
  if (!row) return <span className="app-finder__quiet">{t('Nothing chosen')}</span>;
  const market = row.market;
  if (market) {
    const trend = trendOf(market.change);
    const lines = [
      { label: t('24 h volume'), value: market.volume ? volumeText(market.volume, market.quote) : '—' },
      { label: t('Funding, 1 h'), value: market.perp ? (market.funding ? fundingText(market.funding) : '—') : t('Spot') },
      { label: t('Open interest'), value: market.perp && market.interest ? volumeText(market.interest, market.quote) : '—' },
    ];
    return (
      <>
        <div className="app-finder__head">
          <Coin asset={market.coin} />
          <span className="app-row__main">
            <span className="app-row__name">{market.name}</span>
            <span className="app-row__sub">{market.perp ? market.coinName : `${market.coinName}, spot`}</span>
          </span>
        </div>
        <div className="app-finder__px">
          <span className="app-finder__fig app-num" data-money>
            {market.price ?? '—'} <span className="app-finder__unit">{market.quote}</span>
          </span>
          <span className={`app-num${trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : ''}`}>
            {changeText(market.change)} <span className="app-finder__unit">24 h</span>
          </span>
        </div>
        {points && points.length > 1 ? (
          <div className="app-finder__spark">
            <Sparkline points={points} trend={trend} />
          </div>
        ) : null}
        <Lines lines={lines} />
        <div className="app-finder__keys">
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
      <div className="app-finder__head">
        <span className="app-finder__disc">
          <Icon name={row.icon ?? 'compass'} />
        </span>
        <span className="app-row__main">
          <span className="app-row__name" lang={row.lang}>
            {row.label}
          </span>
          {row.hint ? <span className="app-row__sub">{row.hint}</span> : null}
        </span>
      </div>
      <p className="app-finder__line">
        {row.group === 'Your activity' ? t('Opens this line in Activity, with its receipt.') : t('Opens it here. Press Enter.')}
      </p>
      <div className="app-finder__keys">
        <Key variant="grey" href={row.href}>
          {t('Open')}
        </Key>
      </div>
    </>
  );
}

function volumeText(value: Decimal, quote: string): string {
  return `${num.total(value)} ${quote}`;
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

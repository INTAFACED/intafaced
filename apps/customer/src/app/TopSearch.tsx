import { useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useApi, useSession } from '../features/session/session';
import { CoinIcon, DateOrInput } from '@intafaced/ui/lit';
import { everyMarket, fmtPrice, useMarketCatalogue, type Loadable, type MarketRow, type TickerRow } from '../data';
import { assetName, homeCopy } from '../features/home/screen/copy';
import { isHiddenPath } from './feature-registry';
import { navigate } from './location';
import { coinHref, roomTitle, roomDescription, roomPath, searchRooms } from './navigation';
import { useHelpResultCap, useHelpSearch, type HelpState } from './search-help';
import { paymentHref, usePaymentSearch, type PaymentState } from './search-payment';
import { ShellIcon } from './icons';
import { shellCopy } from './shell-copy';
import { usePreferences } from '../shared/preferences';
import { useEventListener, useTimeout } from '../shared/outside';
import { useCommittedRef } from '../shared/committed-ref';
import { isUsdQuote, listings } from '../features/home/screen/select';

type Group = 'Payments' | 'Coins' | 'Markets' | 'Pages' | 'Help';
interface Row {
  key: string;
  group: Group;
  label: string;
  hint: string;
  href: string;
  /** Coins: the ticker, drawn with its icon and plain name. */
  asset?: string;
  /** Right-aligned last price, when the ticker list has one. */
  price?: string;
  /** Language of a Help article's title, when it differs from the page's. */
  lang?: string;
}
const perGroup = 8;
/** How long "No results" stands before the miss is counted, so the words passed while typing are not counted. */
const MISS_SETTLE_MS = 1_200;

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);

/** True when a key press is going into a field, so `/` must stay a character there. */
const typingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * Header search (UI-SPEC 3.1): coins, markets, pages and Help articles, and in a Business profile a merchant payment by its full id
 * (svc-pay `payment.get`, with the session). Ctrl or Cmd K, or `/` outside a field, opens the results. Enter on a coin opens its page;
 * Enter on a market opens the desk in Pro and the coin page in Simple.
 * The markets are the one market catalogue's, spot and perpetual (intafaced issue 12318); a perpetual opens the futures desk.
 */
export function TopSearch({ compact, helpCap }: { compact?: boolean; helpCap?: number | null }) {
  const { t, requestedLocale } = shellCopy.useCopy();
  const { layoutMode } = usePreferences();
  const { mode } = useSession();
  const inputRef = useRef<HTMLInputElement>(null);
  const keysRef = useRef<((event: KeyboardEvent) => void) | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();

  useEventListener<globalThis.KeyboardEvent>(window, 'keydown', (event) => {
    const slash =
      event.key === '/' && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey && !typingTarget(event.target);
    if (slash || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
      setUsed(true);
      setOpen(true);
    }
  });
  useEventListener<PointerEvent>(open ? document : null, 'pointerdown', (event) => {
    if (event.target instanceof Node && !boxRef.current?.contains(event.target)) setOpen(false);
  });
  useEventListener(open ? window : null, 'popstate', () => setOpen(false));

  const pages = useMemo(
    () =>
      searchRooms(query, mode, requestedLocale)
        .slice(0, perGroup)
        .map<Row>((room) => {
          const path = roomPath(room, requestedLocale);
          // Where it lives ("Bank > Earn"); a parked room says it opens to its blockers, which the room itself names live.
          const hint = path
            ? room.area === 'web3'
              ? `${path} · ${t('Opens to its blockers')}`
              : path
            : roomDescription(room, requestedLocale);
          return { key: `page:${room.path}`, group: 'Pages', label: roomTitle(room, requestedLocale), hint, href: room.path };
        }),
    [query, mode, requestedLocale, t],
  );

  return (
    <div
      className={`tb-search ${compact ? 'tb-search--compact' : ''}`}
      ref={boxRef}
      // Keyboard focus that moves on past the search closes its results, or they stay open over the page under the next
      // control (WCAG 2.4.11; look gate on /kit at phone). A pointer press elsewhere closes them through `outside`.
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && !boxRef.current?.contains(next)) setOpen(false);
      }}
    >
      <ShellIcon name="search" size={16} />
      <DateOrInput
        ref={inputRef}
        type="text"
        name="global-search"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-label={t('Search markets')}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={t('Search markets')}
        value={query}
        onFocus={() => {
          setUsed(true);
          setOpen(true);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setUsed(true);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setQuery('');
            setOpen(false);
            event.currentTarget.blur();
          } else if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) setOpen(true);
          else keysRef.current?.(event);
        }}
      />
      <kbd aria-hidden="true">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      {used && (
        <SearchData
          open={open}
          id={listId}
          query={query}
          pages={pages}
          helpCap={helpCap}
          layoutMode={layoutMode}
          active={active}
          setActive={setActive}
          inputRef={inputRef}
          keysRef={keysRef}
          close={() => setOpen(false)}
        />
      )}
    </div>
  );
}

/**
 * Loads the listed markets and the owner's help result cap once, after the first use, and keeps them for the session.
 * A `helpCap` given by the caller (tests, previews) stands in for the owner's value.
 */
function SearchData({
  open,
  helpCap,
  ...props
}: Omit<PanelProps, 'help' | 'payment'> & { open: boolean; helpCap: number | null | undefined }) {
  const catalogue = useMarketCatalogue();
  const markets = useMemo(() => everyMarket(catalogue), [catalogue]);
  const perps = useMemo(
    () => new Set(catalogue.perpetuals.status === 'ready' ? catalogue.perpetuals.data.map((m) => m.symbol) : []),
    [catalogue.perpetuals],
  );
  const tickers = catalogue.tickers;
  const ownerCap = useHelpResultCap(open);
  const help = useHelpSearch(props.query, open, helpCap === undefined ? ownerCap : helpCap);
  // Merchant payments are searched only from a Business profile, by a full payment id (J-home-ia-02 #7).
  const { session, mode, profiles } = useSession();
  const payment = usePaymentSearch(props.query, open && session && mode === 'Business' ? profiles.active : null);
  // The last search counted as a miss outlives the panel, so closing and reopening on the same words counts it once.
  const counted = useRef<string | null>(null);
  return open ? (
    <SearchPanel {...props} help={help} payment={payment} source={markets} perps={perps} tickers={tickers} counted={counted} />
  ) : null;
}

interface PanelProps {
  id: string;
  query: string;
  pages: Row[];
  help: HelpState;
  payment: PaymentState;
  layoutMode: 'simple' | 'pro';
  active: number;
  setActive: (index: number) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  keysRef: RefObject<((event: KeyboardEvent) => void) | null>;
  close: () => void;
}

function SearchPanel({
  id,
  query,
  pages,
  help,
  payment,
  layoutMode,
  active,
  setActive,
  inputRef,
  keysRef,
  close,
  source,
  perps,
  tickers,
  counted,
}: PanelProps & {
  source: Loadable<MarketRow[]>;
  /** The symbols of the listed perpetuals: each opens the futures desk, and none is a coin of its own. */
  perps: ReadonlySet<string>;
  tickers: Loadable<Record<string, TickerRow>>;
  counted: RefObject<string | null>;
}) {
  const { t } = shellCopy.useCopy();
  const names = homeCopy.useCopy();
  const signedIn = Boolean(useSession().session);
  const last = tickers.status === 'ready' ? tickers.data : undefined;
  const priceOf = (market: MarketRow) => {
    if (!last?.[market.symbol]?.last) return undefined;
    const price = fmtPrice(last[market.symbol]!.last, market.tickSize);
    return isUsdQuote(market.quote) ? `$${price}` : `${price} ${market.quote}`;
  };
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const loading = source.status === 'loading';
  const api = useApi();
  const paymentList = useMemo<Row[]>(
    () =>
      payment.status === 'ready'
        ? [
            {
              key: `payment:${payment.payment.id}`,
              group: 'Payments',
              label: payment.payment.id,
              hint: `${payment.payment.amount} ${payment.payment.assetId}`,
              href: paymentHref(payment.payment.id),
            },
          ]
        : [],
    [payment],
  );
  const helpList = useMemo<Row[]>(() => {
    if (help.status === 'idle') return [];
    const articles =
      help.status === 'ready'
        ? help.rows.map<Row>((row) => ({
            key: `help:${row.id}`,
            group: 'Help',
            label: row.title,
            hint: '',
            href: row.href,
            lang: row.lang,
          }))
        : [];
    // Always one way on to the Help room, so a search with nothing found still has somewhere to go.
    return [...articles, { key: 'help:all', group: 'Help', label: t('Open Help'), hint: '', href: '/support' }];
  }, [help, query, t]);
  const rows = useMemo(() => {
    if (source.status !== 'ready') return [...paymentList, ...pages, ...helpList];
    const listed = source.data.filter((market) => market.orderable);
    const fits = (text: string) => words.every((word) => text.toLowerCase().includes(word));
    const coins = listings(listed.filter((market) => !perps.has(market.symbol)))
      .filter((listing) => fits(listing.base))
      .slice(0, perGroup)
      .map<Row>((listing) => ({
        key: `coin:${listing.base}`,
        group: 'Coins',
        label: listing.base,
        hint: assetName(listing.base, names) ?? '',
        // The coin page in Simple (the public Buy card when signed out), the coin's own desk in Pro.
        href: coinHref(
          listing.base,
          layoutMode,
          (listed.find((m) => m.base === listing.base && m.quote === 'USDT') ?? listing.market).symbol,
          signedIn,
        ),
        asset: listing.base,
        price: priceOf(listing.market),
      }));
    const futuresHidden = isHiddenPath('/trade/futures');
    const markets = listed
      .filter((market) => !(perps.has(market.symbol) && futuresHidden))
      .filter((market) => fits(`${market.symbol} ${market.base} ${market.quote}`))
      .slice(0, perGroup)
      .map<Row>((market) => ({
        key: `market:${market.symbol}`,
        group: 'Markets',
        label: market.symbol,
        hint: '',
        price: priceOf(market),
        href: perps.has(market.symbol)
          ? `/trade/futures/${encodeURIComponent(market.symbol)}`
          : coinHref(market.base, layoutMode, market.symbol, signedIn),
      }));
    return [...paymentList, ...coins, ...markets, ...pages, ...helpList];
  }, [source, perps, tickers, pages, helpList, paymentList, layoutMode, query, signedIn]);

  // A search that found nothing is counted once for the founders: when "No results" has stood for a moment (so the
  // words typed on the way are not counted), or at once on Enter. Nothing found means every group answered: the markets
  // answered (even with none listed) and Help gave its articles, has no limit set or was not asked (too short a search);
  // "Open Help" alone is not a result. A group that failed to answer leaves it unknown, so nothing is counted.
  // The call carries only its kind, no words and no session (no bearer), and is never retried.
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
    void import('@intafaced/contracts/notify-nav-metrics-procedures')
      .then(({ NOTIFY_NAV_METRICS_SEARCH_MISS }) => api.call(NOTIFY_NAV_METRICS_SEARCH_MISS, { kind: 'search_miss' }, { bearer: '' }))
      .catch(() => undefined);
  }
  useTimeout(countMiss, missed ? MISS_SETTLE_MS : null, missKey);

  function choose(row: Row | undefined) {
    if (!row) return;
    close();
    inputRef.current?.blur();
    navigate(row.href);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(rows.length ? (active + 1) % rows.length : 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(rows.length ? (active - 1 + rows.length) % rows.length : 0);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // Nothing found: the miss is counted, and Enter opens the active row as always (Open Help).
      if (missed) countMiss();
      choose(rows[Math.min(active, rows.length - 1)]);
    }
  }
  // The input owns focus, so it forwards arrow keys and Enter to the open panel.
  useCommittedRef(keysRef, onKeyDown);

  const groups: Group[] = ['Payments', 'Coins', 'Markets', 'Pages', 'Help'];
  let index = -1;
  return (
    <div data-testid="tb-search-panel" className="tb-popover tb-search-panel" role="presentation">
      <ul id={id} role="listbox" aria-label={t('Search results')}>
        {groups.map((group) => {
          const inGroup = rows.filter((row) => row.group === group);
          if (!inGroup.length) return null;
          const note = group === 'Help' ? helpNote(help, t) : null;
          return (
            <li key={group} role="presentation">
              <div className="tb-group-title" role="presentation">
                {t(group)}
              </div>
              <ul role="presentation">
                {inGroup.map((row) => {
                  index += 1;
                  const position = index;
                  return (
                    <li
                      key={row.key}
                      id={`${id}-${position}`}
                      role="option"
                      aria-selected={position === active}
                      className="tb-option"
                      onMouseEnter={() => setActive(position)}
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => choose(row)}
                    >
                      <span className="tb-option-main">
                        {row.asset ? <CoinIcon asset={row.asset} size="sm" /> : null}
                        <span lang={row.lang}>{row.label}</span>
                        {row.asset && row.hint ? <small className="tb-option-name">{row.hint}</small> : null}
                      </span>
                      {row.price ? (
                        <small className="lt-num" data-money>
                          {row.price}
                        </small>
                      ) : !row.asset && row.hint ? (
                        <small>{row.hint}</small>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {note && (
                <p className="tb-empty" role="status">
                  {note}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {/* A Help article found is a result; "Open Help" alone is not (J-home-ia-02 #5, intafaced issue 13879). */}
      {!found && settled && payment.status !== 'failed' && (
        <p className="tb-empty" role="status">
          {t('No results for "{query}"', { query })}
        </p>
      )}
      {payment.status === 'loading' && (
        <p className="tb-empty" role="status">
          {t('Looking up the payment')}
        </p>
      )}
      {payment.status === 'failed' && (
        <p className="tb-empty" role="status">
          {t('The payment lookup did not load.')}
        </p>
      )}
      {loading && !rows.length && (
        <p className="tb-empty" role="status">
          {t('Finding markets')}
        </p>
      )}
    </div>
  );
}

/** What the Help group says when it has no articles to show: still looking, no result limit set, or the call failed. */
function helpNote(help: HelpState, t: ReturnType<typeof shellCopy.useCopy>['t']): string | null {
  if (help.status === 'loading') return t('Searching Help');
  if (help.status === 'unset') return t('Help articles are hidden: no limit for the number of results is set.');
  if (help.status === 'failed') return t('Help articles did not load.');
  return null;
}

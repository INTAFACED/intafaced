import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, Search, X } from 'lucide-react';
import { Button, ButtonLink, MarketTable, Popover, PopoverContent, PopoverTrigger, SearchField, ToggleChips } from '@intafaced/ui/lit';
import type { SortState } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../app/location';
import { useSession } from '../../../features/session/session';
import { displayAmount } from '../../../shared/money';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { TestMark } from '../../../features/trade/venue/VenueKit';
import { addSymbol, createList, defaultSectionOf, hasSymbol, symbolsOf, useWatchlists } from '../../../features/watchlists';
import { DeskIcon } from './desk-icons';
import { deskMarketsCopy } from './markets-copy';
import {
  PERPS_LIST,
  readRecent,
  rememberRecent,
  rowsOf,
  searchGroups,
  sortDeskRows,
  type DeskRow,
  type SearchFilter,
  type SearchHit,
} from './markets-logic';
import './markets.css';

type Lists = ReturnType<typeof useWatchlists>;

/**
 * The perp desk's markets column, ported from the redesign's watchlist panel: the list's name with its switcher (the
 * venue's perpetuals, then the person's own watchlists), numbered rows with sortable headers on the kit's MarketTable (a
 * grid named Markets; the picked market's row tinted), and "+ Add" at the foot. The search key opens the market search
 * (filter chips All, Perps and Spot; Recent and Popular groups) on the kit's popover under the column's head, drawn over
 * the workspace so a column narrower than it never clips it. A perpetual
 * opens on this desk; a spot pair opens its own desk; a saved symbol the venue doesn't list now says so.
 */
export function DeskMarkets({
  status,
  listing,
  perps,
  market,
  choose,
  keys = null,
}: {
  status: VenueUp;
  listing: VenueMarket[];
  perps: readonly VenueMarket[];
  market: VenueMarket;
  choose: (symbol: string) => void;
  /** The place for the search key in the panel's row; absent, it sits beside the list's name. */
  keys?: HTMLElement | null;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const { userId } = useSession();
  const lists = useWatchlists();
  const [listId, setListId] = useState(PERPS_LIST);
  const [wanted, setWanted] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState | null>(null);
  const [searching, setSearching] = useState(false);
  const head = useRef<HTMLDivElement>(null);
  const [switching, setSwitching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const venue = status.venue.displayName;

  const saved = lists.status === 'ready' ? lists.value : [];
  const shown = saved.find((l) => l.id === listId) ?? (wanted ? saved.find((l) => l.name === wanted) : undefined) ?? null;
  const symbols = shown ? symbolsOf(shown) : perps.map((m) => m.symbol);
  const rows = useMemo(() => sortDeskRows(rowsOf(symbols, listing), sort), [symbols, listing, sort]);
  const addTarget = shown ?? saved[0] ?? null;
  const targetName = addTarget?.name ?? t('New list name');

  const pick = (symbol: string) => {
    const row = rows.find((r) => r.id === symbol) ?? rowsOf([symbol], listing)[0]!;
    if (row.kind === 'perpetual') {
      choose(symbol);
      setRecent(rememberRecent(symbol));
    } else if (row.kind === 'spot') navigate(`/trade/spot/${encodeURIComponent(symbol)}`);
    else setNotice(t('Not listed', { symbol, venue }));
  };

  const add = async (symbol: string) => {
    setNotice(null);
    const name = targetName;
    const id = addTarget?.id ?? null;
    const outcome = await lists.commit((latest) => {
      const into = (id && latest.find((l) => l.id === id)) || latest.find((l) => l.name === name);
      if (into) return addSymbol(latest, into.id, defaultSectionOf(into).id, symbol);
      const made = createList(latest, name);
      const list = made[made.length - 1]!;
      return addSymbol(made, list.id, defaultSectionOf(list).id, symbol);
    });
    if (!outcome.ok) {
      setNotice(t('Not saved', { code: outcome.code }));
      return;
    }
    if (id) setListId(id);
    else {
      setListId('');
      setWanted(name);
    }
  };

  const onList = (symbol: string) => (addTarget ? hasSymbol(addTarget, symbol) : false);
  const canAdd = userId !== null && lists.status === 'ready';

  const searchKey = (
    <PopoverTrigger
      render={<Button tone="bare" className="chrome-btn" />}
      aria-label={t('Search markets')}
      title={t('Search markets')}
      data-testid="perps-market-search-open"
    >
      <DeskIcon name="plus" />
    </PopoverTrigger>
  );
  return (
    <Popover open={searching} onOpenChange={(open) => setSearching(open)}>
      <div className="pdm" data-testid="perps-watchlist">
        <div className="pdm-head" ref={head}>
          <Button
            tone="bare"
            className="watchlist-title"
            aria-haspopup="menu"
            aria-expanded={switching}
            aria-label={t('Switch watchlist', { name: shown?.name ?? t('Perpetuals') })}
            onClick={() => setSwitching((open) => !open)}
            data-testid="perps-watchlist-switch"
          >
            <span>{shown?.name ?? t('Perpetuals')}</span>
            <DeskIcon name="chevron" />
          </Button>
          {keys ? createPortal(searchKey, keys) : searchKey}
        </div>
        {switching ? (
          <ListMenu
            lists={lists}
            signedIn={userId !== null}
            current={shown?.id ?? PERPS_LIST}
            onPick={(id) => {
              setListId(id);
              setWanted(null);
              setSort(null);
              setSwitching(false);
            }}
            close={() => setSwitching(false)}
          />
        ) : null}
        {notice ? (
          <p className="pdm-notice" role="status" data-testid="perps-watchlist-notice">
            {notice}
          </p>
        ) : null}
        <div className="pdm-table" data-testid="venue-contract-list">
          <MarketTable<DeskRow>
            labels={{
              caption: t('Markets'),
              market: t('Market'),
              price: t('Mark'),
              sort: {
                group: t('Sort list'),
                highFirst: t('Highest first'),
                lowFirst: t('Lowest first'),
                aToZ: t('A to Z'),
                zToA: t('Z to A'),
              },
            }}
            rows={rows}
            numbered={t('Rank')}
            columns={[
              {
                key: 'funding',
                label: t('Funding'),
                align: 'end',
                sortType: 'decimal',
                sortLabel: t('Sort by', { column: t('Funding') }),
                cell: (r) =>
                  r.fundingPct === null ? (
                    '—'
                  ) : (
                    <span className="lt-num" data-sign={r.fundingPct.startsWith('-') ? 'down' : 'up'}>
                      {t('Funding value', { percent: r.fundingPct })}
                    </span>
                  ),
              },
              {
                key: 'openInterest',
                label: t('Open interest'),
                align: 'end',
                sortType: 'decimal',
                sortLabel: t('Sort by', { column: t('Open interest') }),
                cell: (r) => <span className="lt-num">{displayAmount(r.openInterest)}</span>,
              },
            ]}
            sort={sort}
            onSort={setSort}
            selected={market.symbol}
            onSelect={pick}
            pickLabel={(r) => t('Contract on venue', { symbol: r.id, venue })}
            rowMarks={(r) => ({ 'data-symbol': r.id, 'data-kind': r.kind })}
            empty={<p className="pdm-empty">{t('Empty list')}</p>}
            dense
            scroll
            mode="pro"
          />
          <p className="pdm-test">
            <TestMark test={status.test} />
          </p>
        </div>
        <Button
          tone="quiet"
          size="sm"
          className="pdm-add"
          aria-label={t('Add to list', { list: targetName })}
          onClick={() => setSearching(true)}
          data-testid="perps-watchlist-add"
        >
          <Plus aria-hidden="true" />
          <span>{t('Add')}</span>
        </Button>
        {searching ? (
          <MarketSearch
            anchor={head}
            listing={listing}
            recent={recent}
            venue={venue}
            listName={canAdd ? targetName : null}
            onList={onList}
            pick={(hit) => {
              setSearching(false);
              pick(hit.symbol);
            }}
            add={(hit) => void add(hit.symbol)}
            close={() => setSearching(false)}
          />
        ) : null}
      </div>
    </Popover>
  );
}

/** The list switcher: the venue's perpetuals, then each saved watchlist; signed out, a way to sign in. */
function ListMenu({
  lists,
  signedIn,
  current,
  onPick,
  close,
}: {
  lists: Lists;
  signedIn: boolean;
  current: string;
  onPick: (id: string) => void;
  close: () => void;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const here = typeof location === 'undefined' ? '/trade/perps' : location.pathname + location.search;
  const items = [{ id: PERPS_LIST, name: t('Perpetuals') }, ...(lists.status === 'ready' ? lists.value : [])];
  return (
    <div
      className="pdm-menu"
      data-lit-keys="menu"
      role="menu"
      aria-label={t('Watchlists')}
      data-testid="perps-watchlist-menu"
      onKeyDown={escape(close)}
    >
      {items.map((item, i) => (
        <Button
          key={item.id}
          tone="quiet"
          size="sm"
          role="menuitemradio"
          aria-checked={item.id === current}
          autoFocus={i === 0}
          onClick={() => onPick(item.id)}
        >
          {item.name}
        </Button>
      ))}
      {!signedIn ? (
        <p className="pdm-menu-note">
          {t('Lists signed out')}{' '}
          <ButtonLink size="sm" tone="quiet" href={`/login?redirect=${encodeURIComponent(here)}`}>
            {t('Sign in')}
          </ButtonLink>
        </p>
      ) : lists.status === 'error' ? (
        <p className="pdm-menu-note" role="alert">
          {t('Lists failed')}{' '}
          <Button size="sm" tone="quiet" onClick={lists.reload}>
            {t('Try again')}
          </Button>
        </p>
      ) : null}
    </div>
  );
}

/**
 * The market search, from the redesign's symbol search: the search field, the All, Perps and Spot chips, then Recent and
 * Popular (or, once something is typed, every market it matches). A row opens its market; its add key puts it on the
 * list on screen (signed out, rows only open). Escape, a press outside and the magnifier close it (the kit's popover).
 */
function MarketSearch({
  anchor,
  listing,
  recent,
  venue,
  listName,
  onList,
  pick,
  add,
  close,
}: {
  /** The column's head: the popover opens under it, from its start. */
  anchor: React.RefObject<HTMLDivElement | null>;
  listing: readonly VenueMarket[];
  recent: readonly string[];
  venue: string;
  /** The list an add key puts a market on; null: no add keys. */
  listName: string | null;
  onList: (symbol: string) => boolean;
  pick: (hit: SearchHit) => void;
  add: (hit: SearchHit) => void;
  close: () => void;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const field = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilter>('all');
  const groups = searchGroups(listing, query, filter, recent);
  const typed = query.trim() !== '';
  const row = (hit: SearchHit) => (
    <li key={hit.symbol} className="pdm-hit" data-symbol={hit.symbol} data-kind={hit.kind}>
      {hit.kind === 'perpetual' ? (
        <Button
          tone="quiet"
          size="sm"
          className="pdm-hit-open"
          aria-label={t('Open market', { symbol: hit.symbol })}
          onClick={() => pick(hit)}
        >
          <HitName hit={hit} />
        </Button>
      ) : (
        <ButtonLink
          tone="quiet"
          size="sm"
          className="pdm-hit-open"
          aria-label={t('Open spot', { symbol: hit.symbol })}
          href={`/trade/spot/${encodeURIComponent(hit.symbol)}`}
        >
          <HitName hit={hit} />
        </ButtonLink>
      )}
      {listName === null ? null : onList(hit.symbol) ? (
        <Button tone="quiet" size="sm" disabled aria-label={t('On list', { symbol: hit.symbol, list: listName })}>
          <Check aria-hidden="true" />
        </Button>
      ) : (
        <Button tone="quiet" size="sm" aria-label={t('Add symbol', { symbol: hit.symbol, list: listName })} onClick={() => add(hit)}>
          <Plus aria-hidden="true" />
        </Button>
      )}
    </li>
  );
  const group = (title: string, hits: SearchHit[], note?: string) =>
    hits.length === 0 ? null : (
      <section className="pdm-group" aria-label={title}>
        <h3 className="pdm-group-title">
          {title}
          {note ? <span className="pdm-group-note"> · {note}</span> : null}
        </h3>
        <ul className="pdm-hits">{hits.map(row)}</ul>
      </section>
    );
  return (
    <PopoverContent
      anchor={anchor}
      side="bottom"
      align="start"
      sideOffset={2}
      initialFocus={() => field.current?.querySelector('input') ?? true}
      className="pdm-search"
      aria-label={t('Search markets')}
      data-testid="perps-market-search"
    >
      <div className="pdm-search-field" data-lit-fields="fill" ref={field}>
        <SearchField
          label={t('Search markets')}
          icon={<Search aria-hidden="true" />}
          placeholder={t('Search markets')}
          value={query}
          autoComplete="off"
          onChange={(e) => setQuery(e.target.value)}
        />
        {typed ? (
          <Button tone="quiet" size="sm" aria-label={t('Clear search')} onClick={() => setQuery('')}>
            <X aria-hidden="true" />
          </Button>
        ) : null}
        <Button tone="quiet" size="sm" aria-label={t('Close')} onClick={close}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <ToggleChips<SearchFilter>
        className="pdm-chips"
        label={t('Filter markets')}
        value={filter}
        onChange={(next) => setFilter(next ?? 'all')}
        options={[
          { value: 'all', label: t('All') },
          { value: 'perpetual', label: t('Perps') },
          { value: 'spot', label: t('Spot') },
        ]}
      />
      <div className="pdm-results">
        {typed ? (
          groups.matches.length > 0 ? (
            group(t('Results'), groups.matches)
          ) : (
            <p className="pdm-empty" role="status">
              {t('No match', { venue, query: query.trim() })}
            </p>
          )
        ) : groups.recent.length + groups.popular.length > 0 ? (
          <>
            {group(t('Recent'), groups.recent)}
            {group(t('Popular'), groups.popular, t('Popular note', { venue }))}
          </>
        ) : (
          <p className="pdm-empty">{t('Nothing to show')}</p>
        )}
      </div>
    </PopoverContent>
  );
}

function HitName({ hit }: { hit: SearchHit }) {
  const { t } = deskMarketsCopy.useCopy();
  return (
    <>
      <span className="pdm-hit-symbol">{hit.symbol}</span>
      <span className="pdm-hit-kind">{hit.kind === 'perpetual' ? t('Perpetual kind') : t('Spot kind')}</span>
    </>
  );
}

const escape = (close: () => void) => (event: React.KeyboardEvent) => {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  close();
};

import { useRef, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import { Button, ButtonLink, PopoverContent, SearchField, ToggleChips } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../../features/trade/venue-api';
import type { DeskKind } from './layouts';
import { assetName, marketsCopy } from '../markets/copy';
import { deskMarketsCopy } from './markets-copy';
import { deskPathOf, searchGroups, type SearchFilter, type SearchHit } from './markets-logic';
import './markets.css';

/**
 * The market search, from the redesign's symbol search: the search field, the All, Perps and Spot chips, then Recent and
 * Popular (or, once something is typed, every market it matches). Opened from + Add (signed in), pressing a row puts its
 * market on the list on screen and closes; a market already on it is greyed out. Opened from the head's magnifier, a row
 * opens its market and its add key puts it on the list (signed out, rows only open). Escape, a press outside and, with
 * nothing typed, the field's one key close it, adding nothing (the kit's popover). Opened to choose a market for something
 * else (the alert dialog's market, `kind` null), a press on any row, perp or spot, chooses it and nothing opens.
 */
export function MarketSearch({
  anchor,
  listing,
  kind,
  recent,
  venue,
  listName,
  adding,
  onList,
  pick,
  add,
  close,
}: {
  /** What opened it: the popover opens under it, from its start. */
  anchor: React.RefObject<HTMLElement | null>;
  listing: readonly VenueMarket[];
  /** The desk's market kind: a hit of it opens here, one of the other kind on its own desk. Null: every hit is chosen. */
  kind: DeskKind | null;
  recent: readonly string[];
  venue: string;
  /** The list an add key puts a market on; null: no add keys. */
  listName: string | null;
  /** Opened from + Add: a row press adds its market and closes, never opens it. */
  adding: boolean;
  onList: (symbol: string) => boolean;
  pick: (hit: SearchHit) => void;
  add: (hit: SearchHit) => void;
  close: () => void;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const field = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilter>('all');
  const names = marketsCopy.useCopy();
  const groups = searchGroups(listing, query, filter, recent, (base) => assetName(base, names));
  const typed = query.trim() !== '';
  const row = (hit: SearchHit) => (
    <li key={hit.symbol} className="pdm-hit" data-symbol={hit.symbol} data-kind={hit.kind}>
      {adding && listName !== null ? (
        onList(hit.symbol) ? (
          <Button
            tone="quiet"
            size="sm"
            className="pdm-hit-open"
            disabled
            aria-label={t('On list', { symbol: hit.symbol, list: listName })}
          >
            <HitName hit={hit} />
          </Button>
        ) : (
          <Button
            tone="quiet"
            size="sm"
            className="pdm-hit-open"
            aria-label={t('Add symbol', { symbol: hit.symbol, list: listName })}
            onClick={() => add(hit)}
          >
            <HitName hit={hit} />
          </Button>
        )
      ) : kind === null || hit.kind === kind ? (
        <Button
          tone="quiet"
          size="sm"
          className="pdm-hit-open"
          aria-label={t(kind === null ? 'Choose market' : 'Open market', { symbol: hit.symbol })}
          onClick={() => pick(hit)}
        >
          <HitName hit={hit} />
        </Button>
      ) : (
        <ButtonLink
          tone="quiet"
          size="sm"
          className="pdm-hit-open"
          aria-label={t(hit.kind === 'spot' ? 'Open spot' : 'Open perp', { symbol: hit.symbol })}
          href={deskPathOf(hit.kind, hit.symbol)}
        >
          <HitName hit={hit} />
        </ButtonLink>
      )}
      {listName === null || adding ? null : onList(hit.symbol) ? (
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
      sideOffset={4}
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
          after={
            <Button tone="quiet" size="sm" aria-label={typed ? t('Clear search') : t('Close')} onClick={typed ? () => setQuery('') : close}>
              <X aria-hidden="true" />
            </Button>
          }
        />
      </div>
      <div className="pdm-chips" data-lit-keys="small">
        <ToggleChips<SearchFilter>
          label={t('Filter markets')}
          value={filter}
          onChange={(next) => setFilter(next ?? 'all')}
          options={[
            { value: 'all', label: t('All') },
            { value: 'perpetual', label: t('Perps') },
            { value: 'spot', label: t('Spot') },
          ]}
        />
      </div>
      <div className="pdm-results">
        {typed ? (
          groups.matches.length > 0 ? (
            group(t('Results'), groups.matches)
          ) : (
            <p className="pdm-empty" role="status">
              {t('No match', { venue, query: query.trim() })}
            </p>
          )
        ) : groups.recent.length + groups.popular.length + groups.matches.length > 0 ? (
          <>
            {group(t('Recent'), groups.recent)}
            {group(t('Popular'), groups.popular, t('Popular note', { venue }))}
            {group(t('Markets'), groups.matches)}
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

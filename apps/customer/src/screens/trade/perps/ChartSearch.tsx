import { useId, useRef, useState, type CSSProperties } from 'react';
import { Button, DateOrInput } from '@intafaced/ui/lit';
import { navigate } from '../../../app/location';
import { perpsChartCopy } from './chart-copy';
import { chooseTyped, type PanelHead } from './Panel';
import { perpsCopy } from './copy';
import { deskMarketsCopy } from './markets-copy';
import { hitOf, readRecent, rememberRecent, searchGroups, type SearchFilter, type SearchHit } from './markets-logic';
import { RdIcon } from './redesign/icons';
import { under } from './redesign/place';

/** The symbol search's width, as `shell.css` draws it. */
const WIDTH_REM = 27.142857143;

/**
 * The chart head's market, from the redesign's symbol search: the market is the field. Focus opens the list under it (All,
 * Perps and Spot, then Recent and Popular, or what the typed words match); the arrow keys move through it, Enter or a
 * press opens a market, Escape or leaving the field puts the shown market back.
 */
export function ChartSearch({ head }: { head: PanelHead }) {
  const { t } = perpsCopy.useCopy();
  const { t: m } = deskMarketsCopy.useCopy();
  const { t: c } = perpsChartCopy.useCopy();
  const list = useId();
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<CSSProperties | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [filter, setFilter] = useState<SearchFilter>('all');
  const [active, setActive] = useState(-1);
  const listing = head.listing ?? head.perps;
  const query = (draft ?? '').trim();
  const groups = searchGroups(listing, query, filter, readRecent());
  const listed =
    query === '' && groups.recent.length + groups.popular.length === 0
      ? listing.filter((one) => filter === 'all' || one.kind === filter).map(hitOf)
      : groups.matches;
  const shown = [
    { title: m('Recent'), hits: groups.recent },
    { title: m('Popular'), hits: groups.popular },
    { title: query === '' ? m('Markets') : m('Results'), hits: listed },
  ].filter((group) => group.hits.length > 0);
  const hits = shown.flatMap((group) => group.hits);
  const missing = query !== '' && chooseTyped(head.perps, query) === null && hits.length === 0;
  const close = () => {
    setAt(null);
    setDraft(null);
    setActive(-1);
  };
  const open = (hit: SearchHit) => {
    close();
    if (hit.kind === 'spot') return navigate(`/trade/spot/${encodeURIComponent(hit.symbol)}`);
    rememberRecent(hit.symbol);
    head.choose(hit.symbol);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (at) e.preventDefault();
      return close();
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && hits.length > 0) {
      e.preventDefault();
      if (!at) setAt(under(e.currentTarget, WIDTH_REM));
      const step = e.key === 'ArrowDown' ? 1 : -1;
      return setActive((now) => (now < 0 && step < 0 ? hits.length - 1 : (now + step + hits.length) % hits.length));
    }
    if (e.key !== 'Enter') return;
    const lit = hits[active];
    if (lit) return open(lit);
    const found = draft === null ? null : chooseTyped(head.perps, draft);
    if (!found) return;
    close();
    rememberRecent(found.symbol);
    head.choose(found.symbol);
  };
  let row = -1;
  return (
    <div
      className="pd-panel-search"
      ref={box}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget)) close();
      }}
    >
      <label className="chart-search" data-part="before" htmlFor={`${list}-field`}>
        <RdIcon name="search" />
        <span className="sr-only">{t('Search markets')}</span>
      </label>
      <DateOrInput
        id={`${list}-field`}
        type="text"
        role="combobox"
        className="chart-symbol"
        autoComplete="off"
        spellCheck={false}
        aria-expanded={at !== null}
        aria-controls={list}
        aria-activedescendant={at && active >= 0 ? `${list}-${active}` : undefined}
        aria-invalid={missing || undefined}
        value={draft ?? head.market.symbol}
        onChange={(e) => {
          setDraft(e.target.value);
          setActive(-1);
        }}
        onFocus={(e) => {
          e.currentTarget.select();
          setAt(under(e.currentTarget, WIDTH_REM));
        }}
        onKeyDown={onKeyDown}
      />
      <div className="symbol-search" data-testid="perps-chart-search" hidden={at === null} style={at ?? undefined}>
        <div className="search-filters" role="group" aria-label={m('Filter markets')}>
          {(
            [
              ['all', m('All')],
              ['perpetual', m('Perps')],
              ['spot', m('Spot')],
            ] as const
          ).map(([id, word]) => (
            <Button
              key={id}
              tone="bare"
              className={id === filter ? 'search-chip is-active' : 'search-chip'}
              aria-pressed={id === filter}
              onClick={() => {
                setFilter(id);
                setActive(-1);
              }}
            >
              {word}
            </Button>
          ))}
        </div>
        <div className="search-results" id={list} role="listbox" aria-label={t('Search markets')}>
          {shown.map((group) => (
            <div key={group.title} className="search-group" role="group" aria-label={group.title}>
              <div className="search-group-title" aria-hidden="true">
                {group.title}
              </div>
              {group.hits.map((hit) => {
                const n = (row += 1);
                return (
                  <div
                    key={hit.symbol}
                    id={`${list}-${n}`}
                    className="search-item"
                    role="option"
                    aria-selected={n === active}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => open(hit)}
                  >
                    <span className="search-sym">{hit.symbol}</span>
                    <span className="search-name">{hit.kind === 'spot' ? m('Spot kind') : m('Perpetual kind')}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {hits.length === 0 ? <p className="search-empty">{query === '' ? m('Nothing to show') : c('No market found', { query })}</p> : null}
      </div>
    </div>
  );
}

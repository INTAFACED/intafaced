import { useId, useRef, useState, type CSSProperties } from 'react';
import { Button, DateOrInput } from '@intafaced/ui/lit';
import { perpsChartCopy } from './chart-copy';
import { assetName, marketsCopy } from '../markets/copy';
import type { PanelHead } from './Panel';
import { perpsCopy } from './copy';
import { deskMarketsCopy } from './markets-copy';
import { readRecent, rememberRecent, searchGroups, type SearchFilter, type SearchHit } from './markets-logic';
import { RdIcon } from './redesign/icons';
import { under } from './redesign/place';
import { marketExpected } from './market-expected';
import { useWhenSet } from '../../../../shared/outside';
import { deskName } from '../../venue/desk-name';

const firstOf = (typed: string) => (typed.trim() === '' ? -1 : 0);

const WIDTH_REM = 23.75;

export function ChartSearch({ head }: { head: PanelHead }) {
  const { t } = perpsCopy.useCopy();
  const { t: m } = deskMarketsCopy.useCopy();
  const { t: c } = perpsChartCopy.useCopy();
  const names = marketsCopy.useCopy();
  const list = useId();
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<CSSProperties | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [filter, setFilter] = useState<SearchFilter>('all');
  const [active, setActive] = useState(-1);
  const listing = head.listing ?? head.perps;
  const query = (draft ?? '').trim();
  const computeShown = () => {
    const groups = searchGroups(listing, query, filter, readRecent(), (base) => assetName(base, names));
    return [
      { title: m('Recent'), hits: groups.recent },
      { title: m('Popular'), hits: groups.popular },
      { title: query === '' ? m('Markets') : m('Results'), hits: groups.matches },
    ].filter((group) => group.hits.length > 0);
  };
  const shown = at !== null ? computeShown() : [];
  const hits = shown.flatMap((group) => group.hits);
  const missing = at !== null && query !== '' && hits.length === 0;
  useWhenSet(at !== null ? (hits[active]?.symbol ?? null) : null, marketExpected);
  const close = () => {
    setAt(null);
    setDraft(null);
    setActive(-1);
  };
  const open = (hit: SearchHit) => {
    close();
    rememberRecent(hit.symbol);
    head.choose(hit.symbol);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (at) e.preventDefault();
      return close();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const listHits = at !== null ? hits : computeShown().flatMap((group) => group.hits);
      if (listHits.length === 0) return;
      e.preventDefault();
      if (!at) setAt(under(e.currentTarget, WIDTH_REM));
      const step = e.key === 'ArrowDown' ? 1 : -1;
      return setActive((now) => (now < 0 && step < 0 ? listHits.length - 1 : (now + step + listHits.length) % listHits.length));
    }
    if (e.key !== 'Enter') return;
    const lit = hits[active];
    if (lit) open(lit);
  };
  let row = -1;
  return (
    <div
      className="pd-panel-search"
      data-market={head.market.symbol}
      ref={box}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget)) close();
      }}
    >
      <label className="chart-search" data-part="before" htmlFor={`${list}-field`}>
        <RdIcon name="search" />
        <span className="sr-only">{t('Search markets')}</span>
      </label>
      <span className="sr-only">{deskName(head.market.symbol)}</span>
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
        value={draft ?? deskName(head.market.symbol)}
        onChange={(e) => {
          setDraft(e.target.value);
          setActive(firstOf(e.target.value));
          if (!at) setAt(under(e.currentTarget, WIDTH_REM));
        }}
        onFocus={(e) => {
          e.currentTarget.select();
          setAt(under(e.currentTarget, WIDTH_REM));
        }}
        onClick={(e) => {
          if (draft === null) e.currentTarget.select();
          if (!at) setAt(under(e.currentTarget, WIDTH_REM));
        }}
        onKeyDown={onKeyDown}
      />
      <div className="symbol-search" data-testid="perps-chart-search" hidden={at === null} style={at ?? undefined}>
        {at !== null ? (
          <>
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
                    setActive(firstOf(query));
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
                        data-symbol={hit.symbol}
                        aria-selected={n === active}
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={() => open(hit)}
                      >
                        <span className="search-sym">{deskName(hit.symbol)}</span>
                        <span className="search-name">{hit.kind === 'spot' ? m('Spot kind') : m('Perpetual kind')}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            {hits.length === 0 ? (
              <p className="search-empty">{query === '' ? m('Nothing to show') : c('No market found', { query })}</p>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

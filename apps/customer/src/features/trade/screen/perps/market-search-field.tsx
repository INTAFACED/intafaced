import { useCallback, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button, SearchField } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import type { VenueMarket } from '../../venue-api';
import { assetName, marketsCopy } from '../markets/copy';
import { useBusiestFirst } from './busy-markets';
import { perpsCopy } from './copy';
import { useHeldMarkets } from './market-figures';
import { HitName, pointerMoved } from './market-search';
import { deskMarketsCopy } from './markets-copy';
import { marketHits, readRecent, rememberRecent, type SearchHit } from './markets-logic';
import { placeBeside } from './markets-menu';
import { marketExpected } from './market-expected';
import { useWhenSet } from '../../../../shared/outside';
import './markets.css';

const DRAWN = 8;

export function HeadMarketSearch({
  markets,
  shown,
  choose,
  narrow,
}: {
  markets: readonly VenueMarket[];
  shown: VenueMarket;
  choose: (symbol: string) => void;
  narrow?: (market: VenueMarket) => void;
}) {
  const { t } = perpsCopy.useCopy();
  const { t: m } = deskMarketsCopy.useCopy();
  const names = marketsCopy.useCopy();
  const wide = useAppProduct() === 'desktop';
  const list = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [at, setAt] = useState(0);
  const held = useHeldMarkets('perpetual', markets);
  const busiest = useBusiestFirst(markets).symbols;
  const typed = draft?.trim() ?? '';
  const open = wide && draft !== null && (typed !== '' || asked);
  const found =
    draft === null
      ? null
      : marketHits(markets, {
          query: draft,
          filter: 'all',
          recent: readRecent(),
          held,
          desk: 'perpetual',
          busiest,
          phone: !wide,
          nameOf: (base) => assetName(base, names),
        });
  const every = found ? [...found.held, ...found.recent, ...found.popular, ...found.matches] : [];
  const hits = every.filter((hit, i) => every.findIndex((one) => one.symbol === hit.symbol) === i).slice(0, DRAWN);
  const missing = typed !== '' && hits.length === 0;
  useWhenSet(open ? (hits[at]?.symbol ?? null) : null, marketExpected);
  const close = () => {
    setDraft(null);
    setAsked(false);
    setAt(0);
  };
  const pick = (hit: SearchHit) => {
    const market = markets.find((one) => one.symbol === hit.symbol);
    close();
    if (!market) return;
    rememberRecent(market.symbol);
    if (!narrow) return choose(market.symbol);
    narrow(market);
    wrap.current?.querySelector('input')?.blur();
  };
  const place = useCallback((box: HTMLDivElement | null) => {
    if (box && wrap.current) placeBeside(box, wrap.current);
  }, []);
  return (
    <div className="pd-head-search-wrap" ref={wrap}>
      <Button
        tone="bare"
        className="pd-head-search-key"
        data-part="before"
        data-testid="perps-market-search-open"
        aria-label={t('Search markets')}
        onClick={() => wrap.current?.querySelector('input')?.focus()}
      >
        <Search aria-hidden="true" />
      </Button>
      <SearchField
        className="pd-panel-search"
        label={t('Search markets')}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? shown.symbol}
        list={wide ? undefined : list}
        role={wide ? 'combobox' : undefined}
        aria-expanded={wide ? open && hits.length > 0 : undefined}
        aria-controls={open ? list : undefined}
        aria-activedescendant={open && hits[at] ? `${list}-${at}` : undefined}
        aria-invalid={missing || undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setAt(0);
        }}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={close}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (step && wide) {
            e.preventDefault();
            if (open && hits.length > 0) return setAt((at + step + hits.length) % hits.length);
            setDraft((now) => now ?? '');
            return setAsked(true);
          }
          if (e.key === 'Escape') close();
          if (e.key === 'Enter' && draft !== null && (typed !== '' || asked) && hits[at]) pick(hits[at]);
        }}
      />
      {wide ? null : (
        <datalist id={list}>
          {markets.map((one) => (
            <option key={one.symbol} value={one.symbol} />
          ))}
        </datalist>
      )}
      {open && (hits.length > 0 || missing) ? (
        <div ref={place} popover="manual" className="pdm-find" data-testid="perps-head-search-results">
          {found?.nearest || missing ? (
            <p className="pdm-empty" role="status">
              {m(missing ? 'No such market' : 'Nearest spelling', { query: typed })}
            </p>
          ) : null}
          <ul id={list} role="listbox" aria-label={t('Search markets')} className="pdm-hits">
            {hits.map((hit, i) => (
              <li
                key={hit.symbol}
                id={`${list}-${i}`}
                role="option"
                aria-selected={i === at}
                className="pdm-hit"
                data-symbol={hit.symbol}
                data-kind={hit.kind}
                data-lit={i === at ? '' : undefined}
                onPointerMove={i === at ? undefined : (e) => pointerMoved(e) && setAt(i)}
                onPointerDown={(e) => {
                  e.preventDefault();
                  if (e.button === 0) pick(hit);
                }}
              >
                <HitName hit={hit} figures={null} />
                {held.includes(hit.symbol) ? <span className="pdm-hit-held">{m('Held')}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

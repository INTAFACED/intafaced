import { useId, useMemo, useRef, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import { Button, ButtonLink, Pct, PopoverContent, SearchField, ToggleChips } from '@intafaced/ui/lit';
import { fmtPct, moveSince } from '../../../../data';
import { displayAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { useSummit } from '../summit/summit-context';
import type { DeskKind } from './layouts';
import { assetName, marketsCopy } from '../markets/copy';
import { deskMarketsCopy } from './markets-copy';
import { LiveMark } from './live-price';
import { SinceClose } from './SinceClose';
import { useHeldMarkets } from './market-figures';
import { coinNameOf, deskPathOf, marketHits, type SearchFilter, type SearchHit } from './markets-logic';
import './markets.css';
import { deskName } from '../../venue/desk-name';

const DRAWN = 40;
export const pointerMoved = (e: React.PointerEvent) => e.movementX !== 0 || e.movementY !== 0;

export interface HitFigures {
  price: string | null;
  dayChangePct: string | null;
  dayOpen: string | null;
  closedAt: string | null;
}

export function MarketSearch({
  anchor,
  listing,
  kind,
  recent,
  venue,
  listName,
  adding,
  figures,
  onList,
  pick,
  add,
  close,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  listing: readonly VenueMarket[];
  kind: DeskKind | null;
  recent: readonly string[];
  venue: string;
  listName: string | null;
  adding: boolean;
  figures?: (symbol: string) => HitFigures | null;
  onList: (symbol: string) => boolean;
  pick: (hit: SearchHit) => void;
  add: (hit: SearchHit, stay: boolean) => void;
  close: () => void;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const summit = useSummit();
  const results = useId();
  const field = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SearchFilter>('all');
  const [lit, setLit] = useState<number | null>(null);
  const names = marketsCopy.useCopy();
  const held = useHeldMarkets(kind, listing);
  const hits = useMemo(
    () => marketHits(listing, { query, filter, recent, held, desk: kind, nameOf: (base) => assetName(base, names) }),
    [listing, query, filter, recent, held, kind, names],
  );
  const typed = query.trim() !== '';
  const drawn = [
    { title: t('Held'), hits: hits.held },
    { title: t('Recent'), hits: hits.recent },
    { title: t('Popular'), hits: hits.popular, note: t('Popular note', { venue }) },
    { title: typed ? (hits.nearest ? t('Nearest spelling') : t('Results')) : t('Markets'), hits: hits.matches.slice(0, DRAWN) },
  ].filter((group) => group.hits.length > 0);
  const flat = drawn.flatMap((group) => group.hits);
  const more = hits.matches.length - DRAWN;
  const usable = (hit: SearchHit | undefined) => hit !== undefined && !(adding && listName !== null && onList(hit.symbol));
  const opening = typed || !adding ? flat.findIndex(usable) : -1;
  const active = lit !== null && lit < flat.length ? lit : opening;
  const light = (at: number) => {
    setLit(at);
    requestAnimationFrame(() => list.current?.querySelector('[data-lit]')?.scrollIntoView({ block: 'nearest' }));
  };
  const ask = (next: string) => {
    setQuery(next);
    setLit(null);
  };
  const addAndStay = (hit: SearchHit) => {
    add(hit, true);
    const input = field.current?.querySelector('input');
    input?.focus();
    input?.select();
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && flat.length > 0) {
      e.preventDefault();
      light(active < 0 ? (step > 0 ? 0 : flat.length - 1) : (active + step + flat.length) % flat.length);
      return;
    }
    const hit = flat[active];
    if (e.key !== 'Enter' || !hit) return;
    e.preventDefault();
    if (listName !== null && (adding || e.shiftKey)) {
      if (!onList(hit.symbol)) addAndStay(hit);
    } else pick(hit);
  };
  let place = -1;
  const row = (hit: SearchHit) => {
    place += 1;
    const at = place;
    const on = listName !== null && onList(hit.symbol);
    const open = { className: 'pdm-hit-open', tone: 'quiet', size: 'sm' } as const;
    const words = <HitName hit={hit} figures={figures?.(hit.symbol) ?? null} />;
    return (
      <li
        key={hit.symbol}
        id={`${results}-${at}`}
        role="row"
        className="pdm-hit"
        data-symbol={hit.symbol}
        data-kind={hit.kind}
        data-lit={at === active ? '' : undefined}
        aria-selected={at === active}
        onPointerMove={at === active ? undefined : (e) => pointerMoved(e) && setLit(at)}
      >
        <span role="gridcell" className="pdm-hit-cell">
          {adding && listName !== null ? (
            <Button
              {...open}
              disabled={on}
              aria-label={t(on ? 'On list' : 'Add symbol', { symbol: deskName(hit.symbol), list: listName })}
              onClick={() => add(hit, false)}
            >
              {words}
            </Button>
          ) : kind === null || hit.kind === kind ? (
            <Button
              {...open}
              aria-label={t(kind === null ? 'Choose market' : 'Open market', { symbol: deskName(hit.symbol) })}
              onClick={() => pick(hit)}
            >
              {words}
            </Button>
          ) : (
            <ButtonLink
              {...open}
              aria-label={t(hit.kind === 'spot' ? 'Open spot' : 'Open perp', { symbol: deskName(hit.symbol) })}
              href={deskPathOf(hit.kind, hit.symbol)}
            >
              {words}
            </ButtonLink>
          )}
        </span>
        {listName === null ? null : (
          <span role="gridcell" className="pdm-hit-cell" data-key="">
            {adding ? (
              on ? (
                <Check aria-hidden="true" />
              ) : (
                <Button
                  tone="quiet"
                  size="sm"
                  aria-label={t('Keep adding', { symbol: deskName(hit.symbol) })}
                  onClick={() => addAndStay(hit)}
                >
                  <Plus aria-hidden="true" />
                </Button>
              )
            ) : (
              <Button
                tone="quiet"
                size="sm"
                disabled={on}
                aria-label={t(on ? 'On list' : 'Add symbol', { symbol: deskName(hit.symbol), list: listName })}
                onClick={() => addAndStay(hit)}
              >
                {on ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
              </Button>
            )}
          </span>
        )}
      </li>
    );
  };
  return (
    <PopoverContent
      anchor={anchor}
      side={summit ? 'top' : 'bottom'}
      align="start"
      sideOffset={4}
      initialFocus={() => field.current?.querySelector('input') ?? true}
      className="pdm-search"
      data-summit={summit ? '' : undefined}
      aria-label={t('Search markets')}
      data-testid="perps-market-search"
    >
      <div className="pdm-search-field" data-lit-fields="fill" ref={field}>
        <SearchField
          label={t('Search markets')}
          icon={<Search aria-hidden="true" />}
          placeholder={adding && listName !== null ? t('Add to list', { list: listName }) : t('Search markets')}
          value={query}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={flat.length > 0}
          aria-haspopup="grid"
          aria-controls={results}
          aria-activedescendant={active >= 0 ? `${results}-${active}` : undefined}
          onChange={(e) => ask(e.target.value)}
          onKeyDown={onKeyDown}
          after={
            <Button tone="quiet" size="sm" aria-label={typed ? t('Clear search') : t('Close')} onClick={typed ? () => ask('') : close}>
              <X aria-hidden="true" />
            </Button>
          }
        />
      </div>
      <div className="pdm-chips" data-lit-keys="small">
        <ToggleChips<SearchFilter>
          label={t('Filter markets')}
          value={filter}
          onChange={(next) => {
            setFilter(next ?? 'all');
            setLit(null);
          }}
          options={[
            { value: 'all', label: t('All') },
            { value: 'perpetual', label: t('Perps') },
            { value: 'spot', label: t('Spot') },
          ]}
        />
      </div>
      <div className="pdm-results" ref={list}>
        {hits.nearest || (typed && flat.length === 0) ? (
          <p className="pdm-empty" role="status">
            {t('No match', { venue, query: query.trim() })}
          </p>
        ) : null}
        {flat.length > 0 ? (
          <div role="grid" id={results} aria-label={t('Markets')}>
            {drawn.map((group) => (
              <section key={group.title} role="rowgroup" className="pdm-group" aria-label={group.title}>
                <h3 className="pdm-group-title" role="presentation">
                  {group.title}
                  {group.note ? <span className="pdm-group-note"> · {group.note}</span> : null}
                </h3>
                <ul className="pdm-hits" role="presentation">
                  {group.hits.map(row)}
                </ul>
              </section>
            ))}
          </div>
        ) : typed ? null : (
          <p className="pdm-empty">{t('Nothing to show')}</p>
        )}
        {more > 0 ? <p className="pdm-empty">{t('More matches', { count: String(more) })}</p> : null}
      </div>
    </PopoverContent>
  );
}

function HitPrice({ price, figures }: { price: string | null; figures: HitFigures }) {
  const pct = moveSince(figures.dayOpen, price)?.changePct ?? figures.dayChangePct;
  return (
    <span className="pdm-hit-figures">
      <span className="lt-num">{displayAmount(price)}</span>
      <Pct value={pct === null ? null : fmtPct(pct)} />
      <SinceClose at={figures.closedAt} />
    </span>
  );
}

export function HitName({ hit, figures }: { hit: SearchHit; figures: HitFigures | null }) {
  const { t } = deskMarketsCopy.useCopy();
  const coin = coinNameOf(hit.base);
  return (
    <>
      <span className="pdm-hit-symbol">{deskName(hit.symbol)}</span>
      <span className="pdm-hit-kind">{hit.kind === 'perpetual' ? t('Perpetual kind') : t('Spot kind')}</span>
      {coin ? <span className="pdm-hit-coin">{coin}</span> : null}
      {figures ? (
        <LiveMark symbol={hit.symbol} read={figures.price} className="pdm-hit-live">
          {(price) => <HitPrice price={price} figures={figures} />}
        </LiveMark>
      ) : null}
    </>
  );
}

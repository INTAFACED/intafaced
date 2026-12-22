import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { z } from 'zod';
import { useAppProduct } from '@intafaced/ui/product';
import { SCREEN_COLUMNS, savedScreenSchema, type SavedScreen } from '@intafaced/contracts/watchlists-preferences';
import { ChevronDown } from 'lucide-react';
import { Button, ButtonLink, Checkbox, Menu, Popover, PopoverContent, PopoverTrigger, Segmented, Select } from '@intafaced/ui/lit';
import { decodeSort, encodeSort, type SortState, type TableView } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../../app/location';
import { useResizeObserver } from '../../../../shared/outside';
import { useSession } from '../../../session';
import { useWatchlists } from '../../../watchlists';
import { BoundFields, useFilterDraft } from '../../screener/BoundFields';
import {
  BLANK_FILTERS,
  COMMON_BOUNDS,
  SCREEN_STARTS,
  SCREEN_TIMEFRAMES,
  boundsFor,
  columnsFor,
  draftOf,
  filtersOf,
  kindOf,
  listSymbols,
  partsSet,
  sameScan,
  startOf,
  type ScreenColumn,
  type ScreenFilters,
  type ScreenKind,
  type ScreenStart,
  type ScreenTimeframe,
} from '../../screener/model';
import { useScreenMarkets } from '../../screener/reads';
import { SavedScreens, useScreenSaves } from '../../screener/SavedScreens';
import { screenerCopy } from '../../screener/screener-copy';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { pairOf } from '../desk/market';
import { DeskIcon } from './desk-icons';
import { InPanelHead } from './InPanelHead';
import { useHeadTitleAt } from './panel-market';
import { PerpPreview, PerpScan, SpotPreview, SpotScan, type ScanResultsProps, type ScanView } from './scan-results';
import { KEY_OF_COLUMN, moversOf, scanOrder, screenSortOf, shownInOrder, sortOfScreen, sortsOfKept, withMovers } from './scan-table';
import { scannerCopy } from './scanner-copy';
import './redesign-panels.css';
import './scanner.css';

const EVERY_PERPETUAL: ScreenFilters = { ...BLANK_FILTERS, kind: 'perpetual' };
const COLUMNS: ScreenColumn[] = ['last', 'change', 'volume', 'funding'];
const EVERY_COLUMN: ScreenColumn[] = [...SCREEN_COLUMNS];
const ROOM_FOR_EVERY_COLUMN_PX = 768;
const ROOM_FOR_EVERY_START_PX = 480;
const STARTS: readonly ScreenStart[] = ['gainers', 'losers', 'volume', 'funding'];

const tableKey = z.string().max(64);
const scanKeptSchema = savedScreenSchema
  .pick({ filters: true })
  .extend({
    sort: savedScreenSchema.shape.sort.unwrap().nullable(),
    screen: z.string().nullable(),
    columns: savedScreenSchema.shape.columns.optional(),
    changeTimeframe: savedScreenSchema.shape.changeTimeframe.optional(),
    view: z.enum(['table', 'chart']).optional(),
    sorts: z.array(tableKey).max(3).optional(),
    order: z.array(tableKey).max(16).optional(),
    w: z.record(tableKey, z.number().int().min(0).max(4096)).optional(),
    every: z.boolean().optional(),
  })
  .strict();
export type ScanKept = z.infer<typeof scanKeptSchema>;
const keptScan = (value: unknown): ScanKept | null => {
  const read = scanKeptSchema.safeParse(value);
  return read.success ? read.data : null;
};

export function DeskScanner({
  perps,
  market,
  choose,
  keys,
  kept,
  keep,
}: {
  status: VenueUp;
  perps: readonly VenueMarket[];
  market: VenueMarket;
  choose: (symbol: string) => void;
  keys?: HTMLElement | null;
  kept?: unknown;
  keep?: (scan: ScanKept) => void;
}) {
  const { t } = scannerCopy.useCopy();
  const s = screenerCopy.useCopy().t;
  const desktop = useAppProduct() === 'desktop';
  const { userId } = useSession();
  const lists = useWatchlists();
  const head = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [roomy, setRoomy] = useState(false);
  const [tight, setTight] = useState(false);
  useResizeObserver(box, () => {
    const width = box.current?.clientWidth ?? 0;
    setRoomy(width >= ROOM_FOR_EVERY_COLUMN_PX);
    setTight(width > 0 && width < ROOM_FOR_EVERY_START_PX);
  });
  const [held] = useState(() => keptScan(kept));
  const [filters, setFilters] = useState<ScreenFilters>(held?.filters ?? EVERY_PERPETUAL);
  const [sorts, setSorts] = useState<SortState[]>(() => sortsOfKept(held));
  const [order, setOrder] = useState<string[] | undefined>(held?.order);
  const [widths, setWidths] = useState<Record<string, number> | undefined>(held?.w);
  const [picked, setPicked] = useState<ScreenColumn[] | null>(() => (held?.columns ? [...new Set(held.columns)] : null));
  const columns = picked ?? (desktop && roomy ? EVERY_COLUMN : COLUMNS);
  const [pickedTf, setTf] = useState<ScreenTimeframe>(held?.changeTimeframe ?? '24h');
  const [view, setView] = useState<ScanView>(held?.view ?? 'table');
  const [every, setEvery] = useState(held?.every ?? false);
  const [filtering, setFiltering] = useState(false);
  const [keyAt, setKeyAt] = useState<HTMLElement | null>(null);
  const kind = kindOf(filters);
  const tf = kind === 'spot' ? pickedTf : '24h';
  const sort = screenSortOf(sorts) ?? undefined;
  const sortedAs = startOf(sort);
  const movers = desktop && !every ? moversOf(sortedAs) : null;
  const start = desktop && every && moversOf(sortedAs) !== null ? null : sortedAs;
  type Scan = {
    filters: ScreenFilters;
    sorts: SortState[];
    screen: string | null;
    picked: ScreenColumn[] | null;
    tf: ScreenTimeframe;
    view: ScanView;
    order: string[] | undefined;
    w: Record<string, number> | undefined;
    every: boolean;
  };
  const now = (screen: string | null): Scan => ({ filters, sorts, screen, picked, tf: pickedTf, view, order, w: widths, every });
  const keptOf = (shown: Scan): ScanKept => ({
    filters: shown.filters,
    sort: screenSortOf(shown.sorts),
    screen: shown.screen,
    ...(shown.picked ? { columns: shown.picked } : {}),
    changeTimeframe: shown.tf,
    view: shown.view,
    sorts: shown.sorts.map(encodeSort),
    ...(shown.order ? { order: shown.order } : {}),
    ...(shown.w ? { w: shown.w } : {}),
    ...(shown.every ? { every: true } : {}),
  });
  const current = {
    filters: withMovers(filters, movers),
    columns: shownInOrder(columnsFor(kind), columns, order),
    changeTimeframe: tf,
    ...(sort ? { sort } : {}),
  };
  const saves = useScreenSaves(() => current, {
    openId: held?.screen ?? null,
    opened: (screen) => scan(screen === null ? { screen } : { screen, picked: columns }),
  });
  const changed = saves.openScreen !== null && !sameScan(saves.openScreen, current);
  const scan = (next: Partial<Scan>) => {
    const shown: Scan = { ...now(saves.openId), ...next };
    if ('filters' in next) setFilters(shown.filters);
    if ('sorts' in next) setSorts(shown.sorts);
    if ('picked' in next) setPicked(shown.picked);
    if ('tf' in next) setTf(shown.tf);
    if ('view' in next) setView(shown.view);
    if ('order' in next) setOrder(shown.order);
    if ('w' in next) setWidths(shown.w);
    if ('every' in next) setEvery(shown.every);
    keep?.(keptOf(shown));
  };
  const onTable = (next: TableView) => {
    const offered = columnsFor(kind);
    const hidden = next.hide ?? [];
    const nextSorts = (next.sort ?? []).flatMap((text) => decodeSort(text) ?? []).slice(0, 3);
    const nextColumns = SCREEN_COLUMNS.filter((column) =>
      offered.includes(column) ? !hidden.includes(KEY_OF_COLUMN[column]) : columns.includes(column),
    );
    const sameColumns = nextColumns.length === columns.length && nextColumns.every((column) => columns.includes(column));
    const sameSorts = nextSorts.map(encodeSort).join() === sorts.map(encodeSort).join();
    scan({
      sorts: nextSorts,
      every: desktop ? every || nextSorts.length === 0 || !sameSorts : nextSorts.length === 0,
      order: next.order ? [...next.order] : undefined,
      w:
        next.w && Object.keys(next.w).length > 0
          ? Object.fromEntries(Object.entries(next.w).map(([k, px]) => [k, Math.round(px)]))
          : undefined,
      picked: sameColumns ? picked : nextColumns,
    });
  };
  const { draft, setDraft, bad, submit } = useFilterDraft(filters, (next) => {
    scan({ filters: next });
    setFiltering(false);
  });

  const universeList = useMemo(
    () => (filters.universe === 'list' ? listSymbols(lists.value, filters.listId) : null),
    [filters.universe, filters.listId, lists.value],
  );
  const listGone = filters.universe === 'list' && universeList === null;
  const listName = lists.value.find((item) => item.id === filters.listId)?.name ?? null;
  const screenBy = (next: ScreenFilters) => {
    setDraft(draftOf(next));
    scan({ filters: next, every: movers === null });
  };
  const showSaved = (saved: SavedScreen) => {
    setDraft(draftOf(saved.filters));
    scan({
      filters: saved.filters,
      sorts: saved.sort ? [sortOfScreen(saved.sort)] : [],
      screen: saved.id,
      picked: [...new Set(saved.columns)],
      order: scanOrder(saved.columns),
      tf: saved.changeTimeframe,
      every: true,
    });
  };
  const open = (id: string) => {
    const saved = saves.open(id);
    if (!saved) return scan({ screen: null });
    showSaved(saved);
  };
  const clear = () => {
    scan({ filters: EVERY_PERPETUAL, every: desktop });
    setDraft(draftOf(EVERY_PERPETUAL));
  };
  const drafted = useMemo(() => filtersOf(draft), [draft]);
  const draftedList = useMemo(
    () => (drafted.universe === 'list' ? (listSymbols(lists.value, drafted.listId) ?? []) : null),
    [drafted, lists.value],
  );
  const titleAt = useHeadTitleAt();
  const idle = sorts.length === 0 && partsSet(filters).length === 0 && !every;
  const pick = (symbol: string) => (kind === 'spot' ? navigate(`/trade/spot/${encodeURIComponent(pairOf(symbol))}`) : choose(symbol));
  const quotes = useMemo(() => [...new Set(perps.map((m) => m.quoteAsset))].sort(), [perps]);
  const offered = columnsFor(kind).filter((column) => desktop || column !== 'openInterest');
  const starts = STARTS.filter((one) => kind === 'perpetual' || one !== 'funding');
  const startWords = start === null ? t('Every market') : t(`Top ${start}`);
  const chips = (
    <div className="scan-chips" role="group" aria-label={t('Scan for')}>
      {desktop && tight && !idle ? (
        <Menu
          size="sm"
          tone="secondary"
          align="start"
          label={
            <>
              {startWords}
              <ChevronDown aria-hidden="true" size={12} />
            </>
          }
          triggerLabel={t('Scan for now', { scan: startWords })}
          testId="perps-scan-starts"
          items={[
            ...starts.map((one) => ({
              key: one,
              label: t(`Top ${one}`),
              chosen: start === one,
              onSelect: () => scan({ sorts: [sortOfScreen(SCREEN_STARTS[one])], every: false }),
            })),
            { key: 'every', label: t('Every market'), chosen: start === null, onSelect: () => scan({ sorts: [], every: true }) },
          ]}
        />
      ) : (
        starts.map((one) => (
          <Button
            key={one}
            tone="bare"
            className="scan-chip"
            aria-pressed={start === one}
            onClick={() => scan({ sorts: start === one ? [] : [sortOfScreen(SCREEN_STARTS[one])], every: false })}
          >
            {t(`Top ${one}`)}
          </Button>
        ))
      )}
      {desktop && idle ? (
        <Button tone="bare" className="scan-chip" onClick={() => scan({ every: true })}>
          {t('Every market')}
        </Button>
      ) : null}
      <Button
        tone="bare"
        className="scan-chip scan-add"
        aria-haspopup="dialog"
        onClick={() => setFiltering(true)}
        data-testid="perps-scan-filter"
      >
        {t('Add filter')}
      </Button>
    </div>
  );
  const tools = (
    <div className="pds-tools">
      <Popover>
        <PopoverTrigger render={<Button tone="quiet" size="sm" />} data-testid="perps-scan-columns" data-scan-more="">
          {s('columns')}
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={4} className="pds-form" aria-label={s('columns')}>
          <div>
            <div className="lt-stack" role="group" aria-label={s('columns')}>
              {offered.map((column) => (
                <Checkbox
                  key={column}
                  checked={columns.includes(column)}
                  onCheckedChange={(on) =>
                    scan({
                      picked: on ? [...columns.filter((item) => item !== column), column] : columns.filter((item) => item !== column),
                    })
                  }
                >
                  {column === 'change'
                    ? kind === 'spot'
                      ? s('col_change', { tf: s(`tfShort_${tf}`) })
                      : s('col_change', { tf: s('tfShort_24h') })
                    : column === 'last' && kind === 'perpetual'
                      ? t('Mark')
                      : s(column === 'volume' && kind === 'perpetual' ? 'col_volume_perpetual' : `col_${column}`)}
                </Checkbox>
              ))}
            </div>
            {desktop && kind === 'perpetual' ? null : (
              <Select
                label={s('timeframe')}
                value={tf}
                onChange={(value) => scan({ tf: value as ScreenTimeframe })}
                options={(kind === 'spot' ? SCREEN_TIMEFRAMES : (['24h'] as const)).map((item) => ({
                  value: item,
                  label: s(`tf_${item}`),
                }))}
              />
            )}
            {kind === 'spot' ? <p className="pds-note">{s('timeframeNote')}</p> : null}
          </div>
        </PopoverContent>
      </Popover>
      <Segmented<ScanView>
        label={s('view')}
        value={view}
        onChange={(next) => scan({ view: next })}
        options={[
          { value: 'table', label: s('viewTable'), name: s('viewTable') },
          { value: 'chart', label: s('viewChart'), name: s('viewChart') },
        ]}
      />
    </div>
  );
  const here = typeof location === 'undefined' ? '/trade/perps' : location.pathname + location.search;
  const results: ScanResultsProps = {
    kind,
    filters,
    movers,
    setFilters: screenBy,
    clear,
    table: { sorts, order, w: widths },
    onTable,
    keyAt: keys ? keyAt : undefined,
    columns,
    tf,
    view,
    universeList,
    listGone,
    listName,
    screenName: saves.openScreen?.name ?? null,
    selected: market.symbol,
    pick,
    tools,
  };

  return (
    <div ref={box} className="rd pd-own pds" data-testid="perps-scan" data-kind={kind}>
      <Popover open={filtering} onOpenChange={setFiltering}>
        {keys
          ? createPortal(
              <>
                <span className="pd-head-table-key" ref={setKeyAt} hidden={idle} />
                <PopoverTrigger
                  render={<Button tone="bare" className="chrome-btn" />}
                  aria-label={t('Filter menu')}
                  title={t('Filter menu')}
                >
                  <DeskIcon name="filter" />
                </PopoverTrigger>
              </>,
              keys,
            )
          : null}
        <PopoverContent anchor={head} align="start" sideOffset={4} className="pds-form" aria-label={s('filters')}>
          <form aria-label={s('filters')} onSubmit={submit}>
            <Select
              label={s('kind')}
              value={draft.kind}
              onChange={(value) => setDraft({ ...draft, kind: value as ScreenKind, quote: '' })}
              options={[
                { value: 'perpetual', label: s('kind_perpetual') },
                { value: 'spot', label: s('kind_spot') },
              ]}
            />
            {userId === null ? null : (
              <Select
                label={s('over')}
                value={draft.over}
                onChange={(value) => setDraft({ ...draft, over: value })}
                options={[
                  { value: 'all', label: s('overAll') },
                  ...lists.value.map((item) => ({ value: `list:${item.id}`, label: s('overList', { name: item.name }) })),
                ]}
              />
            )}
            <QuoteField kind={draft.kind} value={draft.quote} quotes={quotes} onChange={(quote) => setDraft({ ...draft, quote })} />
            {desktop ? (
              <div className="scan-bounds">
                <BoundFields bounds={boundsFor(draft.kind)} hints draft={draft} setDraft={setDraft} />
              </div>
            ) : (
              <BoundFields bounds={COMMON_BOUNDS} draft={draft} setDraft={setDraft} />
            )}
            {bad ? <p role="alert">{bad}</p> : null}
            {!desktop || !filtering ? null : draft.kind === 'spot' ? (
              <SpotPreview filters={drafted} movers={movers} tf={tf} universeList={draftedList} />
            ) : (
              <PerpPreview filters={drafted} movers={movers} tf={tf} universeList={draftedList} perps={perps} />
            )}
            <Button type="submit" tone="primary">
              {s('apply')}
            </Button>
          </form>
        </PopoverContent>
      </Popover>
      <div className="scan-head">
        <Popover onOpenChange={(open) => (open ? saves.fresh() : undefined)}>
          <InPanelHead>
            <PopoverTrigger
              ref={head}
              render={<Button tone="bare" className="scan-title" />}
              title={s('saved')}
              data-testid="perps-scan-saved"
            >
              <span data-panel-title="">{saves.openScreen?.name ?? (desktop && start ? t(`Top ${start}`) : t('Untitled scan'))}</span>
              <span className="scan-sort" aria-hidden="true">
                <DeskIcon name={titleAt === undefined ? 'upDown' : 'chevron'} />
              </span>
            </PopoverTrigger>
          </InPanelHead>
          <PopoverContent align="start" sideOffset={4} className="pds-form" aria-label={s('saved')}>
            {userId === null ? (
              <p>
                {s('signInToSave')}{' '}
                <ButtonLink size="sm" tone="quiet" href={`/login?redirect=${encodeURIComponent(here)}`}>
                  {t('Sign in')}
                </ButtonLink>
              </p>
            ) : (
              <SavedScreens saves={saves} open={open} {...(desktop ? { edit: { changed, show: showSaved } } : {})} />
            )}
          </PopoverContent>
        </Popover>
        {desktop && changed && saves.openScreen ? (
          <span className="scan-edited">
            {t('Edited')}
            <Button tone="quiet" size="sm" disabled={saves.screens.busy} onClick={() => saves.openScreen && saves.update(saves.openScreen)}>
              {t('Save changes')}
            </Button>
          </span>
        ) : null}
      </div>
      {idle ? (
        <div className="scan-empty">
          <span className="empty-icon">
            <DeskIcon name="clipboard" />
          </span>
          <p>{t('No scan')}</p>
          {chips}
        </div>
      ) : (
        <>
          {chips}
          {kind === 'spot' ? <SpotScan {...results} /> : <PerpScan {...results} perps={perps} />}
        </>
      )}
    </div>
  );
}

function QuoteField({
  kind,
  value,
  quotes,
  onChange,
}: {
  kind: ScreenKind;
  value: string;
  quotes: readonly string[];
  onChange: (quote: string) => void;
}) {
  return kind === 'spot' ? (
    <SpotQuotes value={value} onChange={onChange} />
  ) : (
    <QuoteSelect value={value} quotes={quotes} onChange={onChange} />
  );
}
function SpotQuotes({ value, onChange }: { value: string; onChange: (quote: string) => void }) {
  const { markets } = useScreenMarkets('spot');
  const quotes = useMemo(() => (markets.status === 'ready' ? [...new Set(markets.data.map((m) => m.quote))].sort() : []), [markets]);
  return <QuoteSelect value={value} quotes={quotes} onChange={onChange} />;
}
function QuoteSelect({ value, quotes, onChange }: { value: string; quotes: readonly string[]; onChange: (quote: string) => void }) {
  const s = screenerCopy.useCopy().t;
  return (
    <Select
      label={s('quote')}
      value={value}
      onChange={onChange}
      options={[{ value: '', label: s('anyQuote') }, ...quotes.map((quote) => ({ value: quote, label: quote }))]}
    />
  );
}

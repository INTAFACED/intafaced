import * as React from 'react';
import { clsx } from 'clsx';
import { AssetIcon } from './asset-icon.js';
import { Sparkline } from './b2-charts.js';
import { moveFocusByArrow } from './arrow-focus.js';
import { encodeSort, nextSort, pressSort, Table, type Column, type DataMarks, type SortState, type TableViewControl } from './b2-table.js';
import { Pct, Price } from './b2-values.js';
import type { DecimalString } from '../templates/types.js';

export interface MarketRow {
  id: string;
  symbol: string;
  name?: string;
  price: string | null;
  change: string | null;
  trend?: readonly DecimalString[];
  volume?: string | null;
  href?: string;
}

export interface MarketTableLabels {
  caption: string;
  market: string;
  price?: string;
  change?: string;
  trend?: string;
  volume?: string;
  trendLabel?: (row: MarketRow) => string;
  sort?: { group: string; highFirst: string; lowFirst: string; aToZ: string; zToA: string };
}

export interface MarketTableProps<R extends MarketRow = MarketRow> {
  labels: MarketTableLabels;
  rows: readonly R[];
  action?: (row: R) => React.ReactNode;
  actionLabel?: string;
  loadingRows?: number;
  empty?: React.ReactNode;
  rowMarks?: (row: R) => DataMarks;
  mode?: 'simple' | 'pro';
  numbered?: string;
  lead?: readonly Column<R>[];
  columns?: readonly Column<R>[];
  sort?: SortState | null;
  onSort?: (next: SortState) => void;
  view?: TableViewControl;
  selected?: string;
  onSelect?: (id: string) => void;
  pickLabel?: (row: R) => string;
  dense?: boolean;
  scroll?: boolean;
}

const PLACEHOLDER = (i: number): MarketRow => ({ id: `placeholder-${i}`, symbol: '', price: null, change: null });

export function MarketName({ symbol, name }: { symbol: string; name?: string }) {
  return (
    <span className="lt-market-name">
      {symbol === '' ? <span className="lt-market-bone" aria-hidden="true" /> : <AssetIcon asset={symbol} />}
      <span className="lt-market-text">
        <span className="lt-market-symbol">{symbol}</span>
        {name ? <span className="lt-market-full">{name}</span> : null}
      </span>
    </span>
  );
}

export function MarketTable<R extends MarketRow = MarketRow>(props: MarketTableProps<R>) {
  const { rows, loadingRows, columns: extra = [], lead = [] } = props;
  if (loadingRows !== undefined && loadingRows > 0 && rows.length === 0) {
    const placeholders = Array.from({ length: loadingRows }, (_, i) => PLACEHOLDER(i));
    const blank = (columns: readonly Column<R>[]): Column<MarketRow>[] =>
      columns.map((c) => ({ key: c.key, label: c.label, align: c.align, cell: () => null }));
    return (
      <MarketGrid<MarketRow>
        {...props}
        rows={placeholders}
        lead={blank(lead)}
        extra={blank(extra)}
        loading
        action={props.action ? () => null : undefined}
        rowMarks={undefined}
        pickLabel={undefined}
      />
    );
  }
  return <MarketGrid<R> {...props} lead={lead} extra={extra} loading={false} />;
}

function MarketGrid<R extends MarketRow>({
  labels,
  rows,
  action,
  actionLabel,
  empty,
  rowMarks,
  mode,
  numbered,
  lead,
  extra,
  loading,
  sort,
  onSort,
  view,
  selected,
  onSelect,
  pickLabel,
  dense,
  scroll,
}: Omit<MarketTableProps<R>, 'columns' | 'lead' | 'pickLabel' | 'action' | 'rowMarks'> & {
  lead: readonly Column<R>[];
  extra: readonly Column<R>[];
  loading: boolean;
  pickLabel?: (row: R) => string;
  action?: (row: R) => React.ReactNode;
  rowMarks?: (row: R) => DataMarks;
}) {
  const hasTrend = labels.trend !== undefined && (loading || rows.some((r) => (r.trend?.length ?? 0) > 1));
  const hasVolume = labels.volume !== undefined && (loading || rows.some((r) => r.volume != null));
  const rank = new Map(rows.map((r, i) => [r.id, i + 1]));
  const marked = (c: Column<R>): Column<R> => ({ ...c, cellMarks: (r: R) => ({ ...c.cellMarks?.(r), 'data-extra': 'true' }) });
  const columns: Column<R>[] = [];
  if (numbered !== undefined)
    columns.push({
      key: 'rank',
      label: numbered,
      fixed: 'start',
      cell: (r) => (loading ? null : <span className="lt-market-rank">{rank.get(r.id)}</span>),
    });
  columns.push(
    {
      key: 'market',
      label: labels.market,
      sortType: 'text',
      fixed: 'start',
      cell: (r) =>
        pickLabel && onSelect && !loading ? (
          <button
            type="button"
            className="lt-market-pick"
            aria-pressed={selected === r.id}
            aria-label={pickLabel(r)}
            onClick={() => onSelect(r.id)}
          >
            <MarketName symbol={r.symbol} name={r.name} />
          </button>
        ) : (
          <MarketName symbol={r.symbol} name={r.name} />
        ),
    },
    ...lead.map(marked),
  );
  if (labels.price !== undefined)
    columns.push({
      key: 'price',
      label: labels.price,
      align: 'end',
      sortType: 'decimal',
      cell: (r) => (loading ? null : <Price value={r.price} />),
    });
  if (labels.change !== undefined)
    columns.push({
      key: 'change',
      label: labels.change,
      align: 'end',
      sortType: 'decimal',
      cell: (r) => (loading ? null : <Pct value={r.change} />),
    });
  columns.push(...extra.map(marked));
  if (hasTrend)
    columns.push({
      key: 'trend',
      label: labels.trend ?? '',
      align: 'end',
      cell: (r) =>
        r.trend && r.trend.length > 1 ? (
          <Sparkline size="row" values={r.trend} label={labels.trendLabel?.(r) ?? r.symbol} tone={toneOf(r.change)} />
        ) : null,
    });
  if (hasVolume)
    columns.push({
      key: 'volume',
      label: labels.volume ?? '',
      align: 'end',
      cell: (r) => (loading ? null : <Price value={r.volume ?? null} />),
    });
  if (action)
    columns.push({
      key: 'action',
      label: actionLabel ?? '',
      fixed: 'end',
      align: 'end',
      cell: (r) => (loading ? null : <span className="lt-market-action">{action(r)}</span>),
    });
  const anyHref = !loading && rows.some((r) => r.href !== undefined);
  const words = labels.sort;
  const first = view ? (view.sorts[0] ?? null) : (sort ?? null);
  const pressChip = (c: Column<R>) => {
    if (view) view.onChange({ ...view.value, sort: pressSort(view.sorts, { columnId: c.key, type: c.sortType }).map(encodeSort) });
    else onSort?.(nextSort(sort ?? null, c.key, c.sortType));
  };
  return (
    <div
      className="lt-market-table"
      data-loading={loading || undefined}
      data-numbered={numbered !== undefined || undefined}
      data-change={(numbered !== undefined && labels.change !== undefined) || undefined}
    >
      {(onSort || view) && words && !loading ? (
        <div className="lit-chips lt-market-sorts" role="group" aria-label={words.group} onKeyDown={moveFocusByArrow}>
          {columns.flatMap((c) => {
            if (!c.sortType) return [];
            const on = first?.columnId === c.key ? first.direction : null;
            const said =
              on === null
                ? undefined
                : c.sortType === 'text'
                  ? on === 'asc'
                    ? words.aToZ
                    : words.zToA
                  : on === 'desc'
                    ? words.highFirst
                    : words.lowFirst;
            return [
              <button
                key={c.key}
                type="button"
                aria-pressed={on !== null}
                aria-description={said}
                data-direction={on ?? undefined}
                onClick={() => pressChip(c)}
              >
                {c.label}
                {on ? <span className={`lt-arrow lt-arrow-${on === 'asc' ? 'up' : 'down'}`} aria-hidden="true" /> : null}
              </button>,
            ];
          })}
        </div>
      ) : null}
      <Table<R>
        caption={labels.caption}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        rowHref={anyHref ? (r) => r.href ?? '#' : undefined}
        empty={empty}
        rowMarks={rowMarks}
        busy={loading}
        mode={mode}
        sort={onSort && !view ? (sort ?? null) : undefined}
        onSort={view ? undefined : onSort}
        view={loading ? undefined : view}
        selected={selected}
        onSelect={loading ? undefined : onSelect}
        dense={dense}
        scroll={scroll}
      />
    </div>
  );
}

function toneOf(change: string | null): 'up' | 'down' | 'neutral' {
  const t = change?.trim() ?? '';
  if (t.startsWith('+')) return 'up';
  if (t.startsWith('−') || t.startsWith('-')) return 'down';
  return 'neutral';
}

export interface MoverTileProps {
  symbol: string;
  asset?: string;
  quote?: string;
  price: string | null;
  change: string | null;
  trend?: readonly DecimalString[];
  trendLabel?: string;
  href?: string;
  className?: string;
}

export function MoverTile({ symbol, asset, quote, price, change, trend, trendLabel, href, className }: MoverTileProps) {
  const body = (
    <>
      <span className="lt-mover-top">
        <span className="lt-mover-name">
          <AssetIcon asset={asset ?? symbol} />
          <span>
            <span className="lt-market-symbol">{symbol}</span>
            {quote ? <span className="lt-market-full">/{quote}</span> : null}
          </span>
        </span>
        <Pct value={change} />
      </span>
      <Price className="lt-mover-price" value={price} cents />
      {trend && trend.length > 1 ? <Sparkline values={trend} label={trendLabel ?? symbol} tone={toneOf(change)} size="row" /> : null}
    </>
  );
  return href ? (
    <a className={clsx('lt-mover', className)} href={href}>
      {body}
    </a>
  ) : (
    <div className={clsx('lt-mover', className)}>{body}</div>
  );
}

export interface StatCell {
  key: string;
  label: React.ReactNode;
  value: React.ReactNode | null;
  tone?: 'up' | 'down';
  num?: boolean;
  'data-testid'?: string;
}

export function StatStrip({
  cells,
  label,
  dense,
  className,
}: {
  cells: readonly StatCell[];
  label?: string;
  dense?: boolean;
  className?: string;
}) {
  return (
    <dl className={clsx('lt-stat-strip', className)} aria-label={label} data-dense={dense || undefined}>
      {cells.map((c) => (
        <div key={c.key}>
          <dt>{c.label}</dt>
          <dd
            className={c.num === false ? undefined : 'lt-num'}
            data-direction={c.tone}
            dir={c.num === false ? undefined : 'ltr'}
            data-testid={c['data-testid']}
          >
            {c.value ?? '—'}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export interface MarketHeaderProps {
  asset: string;
  symbol: string;
  name?: string;
  badges?: React.ReactNode;
  price: string | null;
  change: string | null;
  stats?: readonly StatCell[];
  aside?: React.ReactNode;
  label: string;
  priceTestId?: string;
  dense?: boolean;
  'data-testid'?: string;
}

export function MarketHeader({
  asset,
  symbol,
  name,
  badges,
  price,
  change,
  stats,
  aside,
  label,
  priceTestId,
  dense,
  'data-testid': testId,
}: MarketHeaderProps) {
  return (
    <section className="lt-market-header" aria-label={label} data-dense={dense || undefined} data-testid={testId}>
      <span className="lt-market-header-id">
        <AssetIcon asset={asset} />
        <span className="lt-market-symbol">{symbol}</span>
        {name ? <span className="lt-market-full">{name}</span> : null}
        {badges}
      </span>
      <span className="lt-market-header-price">
        <Price className="lt-market-header-last" value={price} cents={!dense} data-testid={priceTestId} />
        {change !== null ? <Pct value={change} arrow /> : null}
      </span>
      {stats && stats.length > 0 ? <StatStrip cells={stats} dense /> : null}
      {aside !== undefined ? <span className="lt-market-header-aside">{aside}</span> : null}
    </section>
  );
}

export interface MarketTileProps {
  symbol: string;
  price: string | null;
  change: string | null;
  selected?: boolean;
  onSelect?: () => void;
  className?: string;
  'data-testid'?: string;
}

export function MarketTile({ symbol, price, change, selected, onSelect, className, 'data-testid': testId }: MarketTileProps) {
  return (
    <button
      type="button"
      className={clsx('lt-market-tile', className)}
      aria-pressed={selected ?? false}
      onClick={onSelect}
      data-testid={testId}
    >
      <span className="lt-market-tile-top">
        <span className="lt-market-symbol">{symbol}</span>
        {change !== null ? <Pct value={change} /> : null}
      </span>
      {price !== null ? <Price className="lt-market-tile-price" value={price} cents /> : null}
    </button>
  );
}

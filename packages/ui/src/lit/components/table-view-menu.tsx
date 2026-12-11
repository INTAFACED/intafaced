import * as React from 'react';
import { ArrowDown, ArrowUp, Minus, Plus, SlidersHorizontal, X } from 'lucide-react';
import { encodeSort, moveColumn, type ColumnFilter, type SortState, type SortType, type TableView } from '../../components/table-logic.js';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from './b2-controls.js';
import { Checkbox, Field, Select } from './index.js';

export interface TableViewWords {
  key: string;
  open: (table: string) => string;
  columns: string;
  earlier: (column: string) => string;
  later: (column: string) => string;
  wider: (column: string) => string;
  narrower: (column: string) => string;
  resetWidths: string;
  sort: string;
  sortSaid: (column: string, direction: 'asc' | 'desc', type: SortType) => string;
  reverseSort: (column: string) => string;
  removeSort: (column: string) => string;
  thenBy: string;
  noSort: string;
  filter: string;
  contains: (column: string) => string;
  from: (column: string) => string;
  to: (column: string) => string;
  filterSaid: (column: string, filter: ColumnFilter) => string;
  removeFilter: (said: string) => string;
  shown: (count: number, total: number) => string;
  clearFilters: string;
  noMatch: string;
}

export type ColumnFilterKind = 'text' | 'range';

interface ViewColumn {
  key: string;
  label: string;
  fixed?: 'start' | 'end';
  sortType?: SortType;
}

const WIDTH_STEP = 16;
const WIDTH_MIN = 48;
const WIDTH_MAX = 640;
export const clampWidth = (px: number) => Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, Math.round(px)));

export interface TableViewMenuProps {
  caption: string;
  columns: readonly ViewColumn[];
  freeOrder: readonly string[];
  value: TableView;
  sorts: readonly SortState[];
  filters: Readonly<Record<string, ColumnFilterKind>>;
  words: TableViewWords;
  onChange: (next: TableView) => void;
  measure: () => Record<string, number>;
}

function without<K extends keyof TableView>(view: TableView, key: K, value: TableView[K] | undefined): TableView {
  const next = { ...view };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

function typed(filter: ColumnFilter): boolean {
  if ('has' in filter) return filter.has !== '';
  if ('in' in filter) return filter.in.length > 0;
  return Boolean(filter.min) || Boolean(filter.max);
}

export function withFilter(view: TableView, key: string, filter: ColumnFilter | null): TableView {
  const all: Record<string, ColumnFilter> = { ...view.filter };
  if (filter && typed(filter)) all[key] = filter;
  else delete all[key];
  return without(view, 'filter', Object.keys(all).length > 0 ? all : undefined);
}

export function TableViewMenu({ caption, columns, freeOrder, value, sorts, filters, words, onChange, measure }: TableViewMenuProps) {
  const id = React.useId();
  const labelOf = (key: string) => columns.find((c) => c.key === key)?.label ?? key;
  const hidden = new Set(value.hide ?? []);
  const free = columns.filter((c) => !c.fixed);
  const sortable = columns.filter((c) => c.sortType && !sorts.some((s) => s.columnId === c.key));
  const resize = (key: string, by: number) => {
    const now = { ...measure(), ...value.w };
    onChange({ ...value, w: { ...now, [key]: clampWidth((now[key] ?? WIDTH_MIN) + by) } });
  };
  const setSorts = (next: readonly SortState[]) => onChange({ ...value, sort: next.map(encodeSort) });
  const name = words.open(caption);
  const typeOf = (key: string): SortType => columns.find((c) => c.key === key)?.sortType ?? 'text';
  return (
    <Popover>
      <PopoverTrigger className="lt-table-key" aria-label={words.key} title={name} data-table-key="">
        <SlidersHorizontal aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent size="wide" align="end" className="lt-table-menu" aria-labelledby={`${id}-title`}>
        <PopoverTitle id={`${id}-title`}>{name}</PopoverTitle>
        <fieldset className="lt-table-menu-group">
          <legend>{words.columns}</legend>
          <ul>
            {freeOrder.map((key, i) => {
              const label = labelOf(key);
              return (
                <li key={key} data-column={key}>
                  <Checkbox
                    checked={!hidden.has(key)}
                    onCheckedChange={(on) => {
                      const hide = on ? [...hidden].filter((k) => k !== key) : [...hidden, key];
                      onChange(without(value, 'hide', hide.length > 0 ? hide : undefined));
                    }}
                  >
                    {label}
                  </Checkbox>
                  <span className="lt-table-menu-keys">
                    <button
                      type="button"
                      aria-label={words.earlier(label)}
                      disabled={i === 0}
                      onClick={() => onChange({ ...value, order: moveColumn(freeOrder, key, -1) })}
                    >
                      <ArrowUp aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={words.later(label)}
                      disabled={i === freeOrder.length - 1}
                      onClick={() => onChange({ ...value, order: moveColumn(freeOrder, key, 1) })}
                    >
                      <ArrowDown aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={words.narrower(label)}
                      disabled={hidden.has(key) || (value.w?.[key] ?? Infinity) <= WIDTH_MIN}
                      onClick={() => resize(key, -WIDTH_STEP)}
                    >
                      <Minus aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={words.wider(label)}
                      disabled={hidden.has(key) || (value.w?.[key] ?? 0) >= WIDTH_MAX}
                      onClick={() => resize(key, WIDTH_STEP)}
                    >
                      <Plus aria-hidden="true" />
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
          <button type="button" className="lt-table-menu-text" disabled={!value.w} onClick={() => onChange(without(value, 'w', undefined))}>
            {words.resetWidths}
          </button>
        </fieldset>
        {free.length > 0 && columns.some((c) => c.sortType) ? (
          <fieldset className="lt-table-menu-group">
            <legend>{words.sort}</legend>
            {sorts.length > 0 ? (
              <ol>
                {sorts.map((s) => {
                  const label = labelOf(s.columnId);
                  return (
                    <li key={s.columnId} data-sort={encodeSort(s)}>
                      <span>{words.sortSaid(label, s.direction, typeOf(s.columnId))}</span>
                      <span className="lt-table-menu-keys">
                        <button
                          type="button"
                          aria-label={words.reverseSort(label)}
                          onClick={() =>
                            setSorts(
                              sorts.map((x) =>
                                x.columnId === s.columnId ? { ...x, direction: x.direction === 'asc' ? 'desc' : 'asc' } : x,
                              ),
                            )
                          }
                        >
                          {s.direction === 'asc' ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
                        </button>
                        <button
                          type="button"
                          aria-label={words.removeSort(label)}
                          onClick={() => setSorts(sorts.filter((x) => x.columnId !== s.columnId))}
                        >
                          <X aria-hidden="true" />
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ol>
            ) : null}
            <Select
              label={words.thenBy}
              value=""
              disabled={sortable.length === 0 || sorts.length >= 3}
              options={[{ value: '', label: words.noSort }, ...sortable.map((c) => ({ value: c.key, label: c.label }))]}
              onChange={(key) => {
                if (key === '') return;
                setSorts([...sorts, { columnId: key, direction: typeOf(key) === 'decimal' ? 'desc' : 'asc' }]);
              }}
            />
          </fieldset>
        ) : null}
        {Object.keys(filters).length > 0 ? (
          <fieldset className="lt-table-menu-group">
            <legend>{words.filter}</legend>
            {columns.flatMap((c) => {
              const kind = filters[c.key];
              if (!kind) return [];
              const now = value.filter?.[c.key];
              if (kind === 'text')
                return [
                  <Field
                    key={c.key}
                    data-filter={c.key}
                    label={words.contains(c.label)}
                    value={now && 'has' in now ? now.has : ''}
                    onChange={(e) => onChange(withFilter(value, c.key, { has: e.currentTarget.value }))}
                  />,
                ];
              const range = now && !('has' in now) && !('in' in now) ? now : {};
              const bound = (side: 'min' | 'max', text: string) => {
                const next: { min?: string; max?: string } = { ...range, [side]: text };
                if (next[side] === '') delete next[side];
                onChange(withFilter(value, c.key, next));
              };
              return [
                <div key={c.key} className="lt-table-menu-range" data-filter={c.key}>
                  <Field
                    label={words.from(c.label)}
                    inputMode="decimal"
                    value={range.min ?? ''}
                    onChange={(e) => bound('min', e.currentTarget.value)}
                  />
                  <Field
                    label={words.to(c.label)}
                    inputMode="decimal"
                    value={range.max ?? ''}
                    onChange={(e) => bound('max', e.currentTarget.value)}
                  />
                </div>,
              ];
            })}
          </fieldset>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

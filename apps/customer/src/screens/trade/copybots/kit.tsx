/**
 * The Copy and Bots rooms' thin adapters over the lit kit (`@intafaced/ui/lit`). They keep the shapes the rooms already
 * pass (a column list, label and value items, an empty state with a reason and an action) and keep the marks the
 * rooms' journeys read (`data-slot="table-row"`, `table-empty-row`, a refused state announced as a status).
 */
import { useId, type ReactNode } from 'react';
import { PageColumn, PageGrid, StateBlock, Tag } from '@intafaced/ui/lit';
import { KeyValue as LitKeyValue, Table as LitTable, type Column } from '@intafaced/ui/lit/templates';

/** The dash an unknown value shows: never zero, never blank. */
export const UNKNOWN = '—';

export type BadgeTone = 'neutral' | 'lime' | 'warn' | 'error' | 'up' | 'down';

const TAG_TONE = { neutral: 'neutral', lime: 'accent', warn: 'warn', error: 'error', up: 'up', down: 'down' } as const;

/** A state in words, toned by what it marks: the lit `Tag`. */
export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <Tag tone={TAG_TONE[tone]}>{children}</Tag>;
}

export interface KeyValueItem {
  label: string;
  /** null is unknown: drawn as the dash, never zero. */
  value: ReactNode | null;
  hint?: string;
  /** IDs, addresses and references: left-to-right in the mono face. */
  mono?: boolean;
}

/** Label and value rows: the lit `KeyValue`. */
export function KeyValue({ items, label }: { items: readonly KeyValueItem[]; label?: string }) {
  return (
    <LitKeyValue
      label={label}
      rows={items.map((item) => ({ label: item.label, value: item.value ?? UNKNOWN, note: item.hint, ltr: item.mono }))}
    />
  );
}

export interface EmptyAction {
  label: string;
  onClick?: () => void;
  href?: string;
}

/**
 * A panel's empty, refused or unavailable state: the lit `StateBlock`. A refused or unavailable one is announced as a
 * status, as before; an empty one is not.
 */
export function EmptyState({
  variant = 'empty',
  title,
  reason,
  code,
  action,
}: {
  variant?: 'empty' | 'refused' | 'unavailable';
  title: string;
  reason?: string;
  code?: string;
  action?: EmptyAction;
}) {
  const stateAction = action ? { label: action.label, href: action.href, onClick: action.onClick } : undefined;
  if (variant === 'empty')
    return (
      <div data-slot="empty-state" data-variant="empty">
        <StateBlock kind="empty" title={title} body={reason} action={stateAction} />
      </div>
    );
  return (
    <div data-slot="empty-state" data-variant={variant} role="status">
      <StateBlock kind="refused" title={title} body={reason ?? ''} code={code} action={stateAction} />
    </div>
  );
}

export interface TableColumn<Row> {
  id: string;
  header: string;
  /** Plain-text value of the cell, drawn when there is no `cell`; null draws the dash. */
  value?: (row: Row) => string | null;
  cell?: (row: Row) => ReactNode;
  /** Figures: aligned to the end. */
  numeric?: boolean;
  align?: 'start' | 'end';
  /** References, addresses, ids: left-to-right in the mono face. */
  ltr?: boolean;
}

/**
 * A list as the lit `Table`. `status` loading shows the kit's loading rows and error shows `errorState` (or a retry), each
 * in the one row the table draws when it has none. `onRowActivate` makes the rows pickable (a `grid`). `scroll` puts a
 * wide table in a labelled region of its own that scrolls sideways.
 */
export function Table<Row>({
  label,
  columns,
  rows,
  getRowId,
  status = 'ready',
  refreshing = false,
  onRetry,
  errorState,
  emptyState,
  onRowActivate,
  scroll = false,
}: {
  label: string;
  columns: readonly TableColumn<Row>[];
  rows: readonly Row[];
  getRowId: (row: Row) => string;
  status?: 'ready' | 'loading' | 'error';
  refreshing?: boolean;
  onRetry?: () => void;
  errorState?: ReactNode;
  emptyState?: ReactNode;
  onRowActivate?: (row: Row) => void;
  scroll?: boolean;
}) {
  const shown = status === 'ready' ? rows : [];
  const cols: Column<Row>[] = columns.map((c) => ({
    key: c.id,
    label: c.header,
    cell: c.cell ?? ((row: Row) => c.value?.(row) ?? UNKNOWN),
    align: c.align ?? (c.numeric ? 'end' : 'start'),
    ltr: c.ltr,
  }));
  const empty =
    status === 'loading' ? (
      <StateBlock kind="loading" rows={3} label={label} />
    ) : status === 'error' ? (
      (errorState ?? <StateBlock kind="error" thing={label} onRetry={onRetry ?? (() => undefined)} />)
    ) : (
      (emptyState ?? <StateBlock kind="empty" title={label} />)
    );
  const slot = status === 'loading' ? 'table-skeleton-row' : status === 'error' ? 'table-error-row' : 'table-empty-row';
  const pick = onRowActivate
    ? (key: string) => {
        const row = shown.find((r) => getRowId(r) === key);
        if (row !== undefined) onRowActivate(row);
      }
    : undefined;
  const common = {
    caption: label,
    columns: cols,
    rows: shown,
    rowKey: getRowId,
    empty,
    emptyMarks: { 'data-slot': slot },
    rowMarks: () => ({ 'data-slot': 'table-row' }),
    busy: status === 'loading' || refreshing,
    scroll,
  } as const;
  return pick ? <LitTable {...common} onSelect={pick} /> : <LitTable {...common} />;
}

/** A named part of a room: a region named by its heading, with its actions beside the heading. */
export function PageSection({
  title,
  actions,
  headingLevel = 2,
  children,
}: {
  title: ReactNode;
  actions?: ReactNode;
  headingLevel?: 2 | 3;
  children: ReactNode;
}) {
  const id = useId();
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  return (
    <section data-slot="page-section" aria-labelledby={id} className="lt-stack lt-room-section">
      <div className="lt-panel-head" data-part="panel-head">
        <Heading id={id} className="lt-panel-title">
          {title}
        </Heading>
        {actions ? <div className="lt-panel-aside">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** A room's page: the lit page grid and title row. It draws no `<main>` (the shell owns it). */
export function Page({
  title,
  description,
  meta,
  actions,
  section,
  children,
}: {
  /** The section's navigation, above the title row (the Trade sub-navigation). */
  section?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** A line under the title: the account the room trades on, how fresh its reads are. */
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageGrid layout="full" data-slot="page" className="cb-page">
      {section ? <PageColumn span="all">{section}</PageColumn> : null}
      <PageColumn span="all">
        <header className="lt-title-row">
          <div>
            <h1 className="lt-title">{title}</h1>
            {description ? <div className="lt-description">{description}</div> : null}
            {meta ? <div className="lt-actions">{meta}</div> : null}
          </div>
          {actions ? <div className="lt-actions lt-room-action">{actions}</div> : null}
        </header>
      </PageColumn>
      <PageColumn span="all" className="lt-stack">
        {children}
      </PageColumn>
    </PageGrid>
  );
}

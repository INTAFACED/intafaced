export const FILTER_FIELDS = [
  { id: 'category', label: 'Category' },
  { id: 'status', label: 'Status' },
  { id: 'priority', label: 'Priority' },
  { id: 'type', label: 'Type' },
  { id: 'labels', label: 'Label' },
  { id: 'waiting_on', label: 'Waiting on' },
] as const;

export type FilterClause = {
  readonly field: string;
  readonly op: 'eq';
  readonly value: string;
};

export interface QueueQuery {
  readonly filter: FilterClause | null;
  readonly q: string;
  readonly viewId: string | null;
}

export const EMPTY_QUERY: QueueQuery = { filter: null, q: '', viewId: null };

const FIELD_RE = /^[a-z_]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Q_MAX = 200;
const VALUE_MAX = 200;

export function parseFilterText(text: string | null | undefined): FilterClause | null {
  if (typeof text !== 'string') return null;
  const at = text.indexOf(':');
  if (at <= 0) return null;
  const field = text.slice(0, at).trim().toLowerCase();
  const value = text.slice(at + 1).trim();
  if (!FIELD_RE.test(field) || value === '' || value.length > VALUE_MAX) return null;
  return { field, op: 'eq', value };
}

type Params = { get(name: string): string | null } | Record<string, string | string[] | undefined>;

function read(params: Params, name: string): string | null {
  if (typeof (params as { get?: unknown }).get === 'function') return (params as { get(n: string): string | null }).get(name);
  const raw = (params as Record<string, string | string[] | undefined>)[name];
  return Array.isArray(raw) ? (raw[0] ?? null) : (raw ?? null);
}

export function readQueueQuery(params: Params): QueueQuery {
  const q = (read(params, 'q') ?? '').trim().slice(0, Q_MAX);
  const view = read(params, 'view');
  return { filter: parseFilterText(read(params, 'filter')), q, viewId: view !== null && UUID.test(view) ? view : null };
}

export function queueQueryString(query: QueueQuery): string {
  const out = new URLSearchParams();
  if (query.viewId) out.set('view', query.viewId);
  if (query.filter) out.set('filter', `${query.filter.field}:${query.filter.value}`);
  if (query.q) out.set('q', query.q);
  return out.toString();
}

export const isQueryEmpty = (query: QueueQuery): boolean => !query.filter && !query.q && !query.viewId;

export function clauseOf(filter: unknown): FilterClause | null {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return null;
  const f = filter as Record<string, unknown>;
  if (typeof f.field !== 'string' || f.op !== 'eq' || typeof f.value !== 'string') return null;
  return { field: f.field, op: 'eq', value: f.value };
}

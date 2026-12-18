import type { SupportTicketEvent, SupportTicketPropertyChange } from '@intafaced/contracts';

export interface HistoryRow {
  readonly key: string;
  readonly sequence: number | null;
  readonly at: string;
  readonly what: string;
  readonly actorRole: string;
  readonly actorId: string;
  readonly note: string | null;
}

function propertyValue(value: string | readonly string[] | null): string {
  if (value === null) return 'none';
  if (typeof value === 'string') return value;
  return value.length === 0 ? 'none' : value.join(', ');
}

function eventWhat(e: SupportTicketEvent): string {
  return e.kind === 'status_changed' ? `status ${e.fromStatus} → ${e.toStatus}` : e.kind;
}

export function historyRows(events: readonly SupportTicketEvent[], changes: readonly SupportTicketPropertyChange[]): HistoryRow[] {
  const rows: HistoryRow[] = [
    ...events.map((e) => ({
      key: `event:${e.id}`,
      sequence: e.sequence,
      at: e.occurredAt,
      what: eventWhat(e),
      actorRole: e.actorRole,
      actorId: e.actorId,
      note: e.note,
    })),
    ...changes.map((c) => ({
      key: `property:${c.logId}:${c.field}`,
      sequence: null,
      at: c.setAt,
      what: `${c.field} ${propertyValue(c.from)} → ${propertyValue(c.to)}`,
      actorRole: 'operator',
      actorId: c.setBy,
      note: c.reason,
    })),
  ];
  return rows.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

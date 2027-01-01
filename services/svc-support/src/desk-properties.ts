import type { Sql } from 'postgres';
import type { SupportTicketPriority, SupportTicketProperties, SupportTicketType } from '@intafaced/contracts';

export interface PropertiesBook {
  get(ticketId: string): Promise<SupportTicketProperties>;
  ticketsWithLabel(label: string): Promise<Set<string>>;
}

const empty = (ticketId: string): SupportTicketProperties => ({ ticketId, priority: null, ticketType: null, labels: [], updatedAt: null });

export class MemoryPropertiesBook implements PropertiesBook {
  private readonly rows = new Map<string, SupportTicketProperties>();

  async get(ticketId: string): Promise<SupportTicketProperties> {
    return this.rows.get(ticketId) ?? empty(ticketId);
  }

  async ticketsWithLabel(label: string): Promise<Set<string>> {
    return new Set([...this.rows.values()].filter((p) => p.labels.includes(label)).map((p) => p.ticketId));
  }
}

type Row = {
  ticket_id: string;
  priority: SupportTicketPriority | null;
  ticket_type: SupportTicketType | null;
  labels: string[];
  updated_at: Date | string;
};

const fromRow = (row: Row): SupportTicketProperties => ({
  ticketId: row.ticket_id,
  priority: row.priority,
  ticketType: row.ticket_type,
  labels: [...row.labels],
  updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : new Date(row.updated_at).toISOString(),
});

export class SqlPropertiesBook implements PropertiesBook {
  constructor(private readonly sql: Sql) {}

  async get(ticketId: string): Promise<SupportTicketProperties> {
    const { sql } = this;
    const rows = await sql<Row[]>`
      SELECT ticket_id, priority, ticket_type, labels, updated_at FROM support.ticket_properties WHERE ticket_id = ${ticketId}
    `;
    return rows[0] ? fromRow(rows[0]) : empty(ticketId);
  }

  async ticketsWithLabel(label: string): Promise<Set<string>> {
    const { sql } = this;
    const rows = await sql<{ ticket_id: string }[]>`SELECT ticket_id FROM support.ticket_properties WHERE ${label} = ANY(labels)`;
    return new Set(rows.map((r) => r.ticket_id));
  }
}

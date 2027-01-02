import type { Sql } from 'postgres';
import { z } from 'zod';

export interface ResponseTargetPolicy {
  readonly firstReplyMinutes: number | null;
  readonly active: boolean;
  readonly revision: number;
  readonly updatedAt: string | null;
}

export interface ResponseClock {
  readonly ticketId: string;
  readonly targetMinutes: number;
  readonly startedAt: string;
  readonly dueAt: string;
  readonly policyRevision: number;
}

export interface ResponseDue {
  readonly dueAt: string;
  readonly targetMinutes: number;
}

export interface ResponseTargetBook {
  policy(): Promise<ResponseTargetPolicy>;
  startClock(ticketId: string, createdAt: string, policy: ResponseTargetPolicy): Promise<void>;
  clocks(ticketIds: readonly string[]): Promise<ReadonlyMap<string, ResponseClock>>;
}

const blank = (): ResponseTargetPolicy => ({ firstReplyMinutes: null, active: false, revision: 0, updatedAt: null });

function clockFor(ticketId: string, createdAt: string, policy: ResponseTargetPolicy): ResponseClock | null {
  if (!policy.active || policy.firstReplyMinutes === null) return null;
  const started = Date.parse(createdAt);
  if (!Number.isFinite(started)) return null;
  return {
    ticketId,
    targetMinutes: policy.firstReplyMinutes,
    startedAt: new Date(started).toISOString(),
    dueAt: new Date(started + policy.firstReplyMinutes * 60_000).toISOString(),
    policyRevision: policy.revision,
  };
}

export class MemoryResponseTargetBook implements ResponseTargetBook {
  private state: ResponseTargetPolicy = blank();
  private readonly clockRows = new Map<string, ResponseClock>();

  async policy(): Promise<ResponseTargetPolicy> {
    return this.state;
  }

  async startClock(ticketId: string, createdAt: string, policy: ResponseTargetPolicy): Promise<void> {
    const clock = clockFor(ticketId, createdAt, policy);
    if (clock && !this.clockRows.has(ticketId)) this.clockRows.set(ticketId, clock);
  }

  async clocks(ticketIds: readonly string[]): Promise<ReadonlyMap<string, ResponseClock>> {
    const found = new Map<string, ResponseClock>();
    for (const id of ticketIds) {
      const clock = this.clockRows.get(id);
      if (clock) found.set(id, clock);
    }
    return found;
  }
}

const when = z.union([z.date(), z.string()]).transform((v) => new Date(v).toISOString());
const PolicyRow = z.object({
  first_reply_minutes: z.number().int().nullable(),
  active: z.boolean(),
  revision: z.number().int(),
  updated_at: when.nullable(),
});
const ClockRow = z.object({
  ticket_id: z.string(),
  target_minutes: z.number().int(),
  started_at: when,
  due_at: when,
  policy_revision: z.number().int(),
});

const policyOf = (raw: unknown): ResponseTargetPolicy => {
  if (raw === undefined) return blank();
  const row = PolicyRow.parse(raw);
  return { firstReplyMinutes: row.first_reply_minutes, active: row.active, revision: row.revision, updatedAt: row.updated_at };
};

export class SqlResponseTargetBook implements ResponseTargetBook {
  constructor(private readonly sql: Sql) {}

  async policy(): Promise<ResponseTargetPolicy> {
    const { sql } = this;
    const rows = await sql`SELECT first_reply_minutes, active, revision, updated_at FROM support.sla_policy`;
    return policyOf(rows[0]);
  }

  async startClock(ticketId: string, createdAt: string, policy: ResponseTargetPolicy): Promise<void> {
    const clock = clockFor(ticketId, createdAt, policy);
    if (!clock) return;
    const { sql } = this;
    await sql`
      INSERT INTO support.sla_clocks (ticket_id, metric, target_minutes, started_at, due_at, policy_revision)
      VALUES (${clock.ticketId}, 'first_reply', ${clock.targetMinutes}, ${clock.startedAt}, ${clock.dueAt}, ${clock.policyRevision})
      ON CONFLICT (ticket_id, metric) DO NOTHING
    `;
  }

  async clocks(ticketIds: readonly string[]): Promise<ReadonlyMap<string, ResponseClock>> {
    if (ticketIds.length === 0) return new Map();
    const { sql } = this;
    const rows = ClockRow.array().parse(
      await sql`
        SELECT ticket_id, target_minutes, started_at, due_at, policy_revision FROM support.sla_clocks
        WHERE metric = 'first_reply' AND ticket_id = ANY(${[...ticketIds]}::uuid[])
      `,
    );
    return new Map(
      rows.map((row) => [
        row.ticket_id,
        {
          ticketId: row.ticket_id,
          targetMinutes: row.target_minutes,
          startedAt: row.started_at,
          dueAt: row.due_at,
          policyRevision: row.policy_revision,
        },
      ]),
    );
  }
}

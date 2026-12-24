import type { Sql } from 'postgres';
import { z } from 'zod';
import { ownAgentRulesSchema, type OwnAgentRules } from '@intafaced/contracts/trade-own-agents-procedures';

const PendingOrder = z.object({ side: z.enum(['buy', 'sell']), base: z.string(), size: z.string(), cell: z.number().nullable() });
export type PendingOrder = z.infer<typeof PendingOrder>;

const PlanState = z.object({
  n: z.number(),
  pending: PendingOrder.nullable().optional(),
  cells: z.array(z.object({ held: z.string().nullable(), armed: z.boolean() })).optional(),
  covered: z.record(z.string(), z.string()).optional(),
});
export type PlanState = z.infer<typeof PlanState>;

export interface PlanRecord {
  readonly userId: string;
  readonly agentId: string;
  readonly planId: string;
  readonly rules: OwnAgentRules;
  readonly region: string;
  readonly status: 'ready' | 'running' | 'stopped';
  readonly state: PlanState;
  readonly rev: number;
  readonly nextAt: Date | null;
  readonly lastCode: string | null;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly stoppedAt: Date | null;
}

export interface AgentEvent {
  readonly userId: string;
  readonly agentId: string;
  readonly key: string;
  readonly kind: 'refused' | 'stop_set' | 'started' | 'stopped';
  readonly detail: Readonly<Record<string, string>>;
  readonly at: Date;
}

export type PlanPatch = Partial<Pick<PlanRecord, 'status' | 'state' | 'nextAt' | 'lastCode' | 'startedAt' | 'stoppedAt' | 'region'>>;

export interface PlanStore {
  find(userId: string, agentId: string): Promise<PlanRecord | null>;
  due(now: Date): Promise<readonly PlanRecord[]>;
  put(plan: PlanRecord): Promise<PlanRecord | null>;
  swap(read: PlanRecord, patch: PlanPatch): Promise<PlanRecord | null>;
}

export interface AgentEventStore {
  add(event: AgentEvent): Promise<void>;
  since(userId: string, agentId: string, from: Date): Promise<readonly AgentEvent[]>;
}

export class InMemoryPlanStore implements PlanStore, AgentEventStore {
  private readonly plans = new Map<string, PlanRecord>();
  private readonly events = new Map<string, AgentEvent>();

  async find(userId: string, agentId: string) {
    return this.plans.get(`${userId}:${agentId}`) ?? null;
  }
  async due(now: Date) {
    return [...this.plans.values()].filter((p) => p.status === 'running' && p.nextAt !== null && p.nextAt <= now);
  }
  async put(plan: PlanRecord) {
    const last = await this.find(plan.userId, plan.agentId);
    if (last?.status === 'running') return null;
    const next = { ...plan, rev: (last?.rev ?? -1) + 1 };
    this.plans.set(`${plan.userId}:${plan.agentId}`, next);
    return next;
  }
  async swap(read: PlanRecord, patch: PlanPatch) {
    const now = await this.find(read.userId, read.agentId);
    if (!now || now.planId !== read.planId || now.rev !== read.rev) return null;
    const next = { ...now, ...patch, rev: now.rev + 1 };
    this.plans.set(`${read.userId}:${read.agentId}`, next);
    return next;
  }
  async add(event: AgentEvent) {
    const key = `${event.userId}:${event.key}`;
    if (!this.events.has(key)) this.events.set(key, event);
  }
  async since(userId: string, agentId: string, from: Date) {
    return [...this.events.values()].filter((e) => e.userId === userId && e.agentId === agentId && e.at >= from);
  }
}

const PlanRow = z.object({
  user_id: z.string(),
  agent_id: z.string(),
  plan_id: z.string(),
  rules: ownAgentRulesSchema,
  region: z.string(),
  status: z.enum(['ready', 'running', 'stopped']),
  state: PlanState,
  rev: z.number(),
  next_at: z.date().nullable(),
  last_code: z.string().nullable(),
  created_at: z.date(),
  started_at: z.date().nullable(),
  stopped_at: z.date().nullable(),
});

const EventRow = z.object({
  event_key: z.string(),
  kind: z.enum(['refused', 'stop_set', 'started', 'stopped']),
  detail: z.record(z.string(), z.string()),
  at: z.date(),
});

const planOf = (r: z.infer<typeof PlanRow>): PlanRecord => ({
  userId: r.user_id,
  agentId: r.agent_id,
  planId: r.plan_id,
  rules: r.rules,
  region: r.region,
  status: r.status,
  state: r.state,
  rev: r.rev,
  nextAt: r.next_at,
  lastCode: r.last_code,
  createdAt: r.created_at,
  startedAt: r.started_at,
  stoppedAt: r.stopped_at,
});

const DUE_LIMIT = 200;
const EMPTY_CACHE_MS = 10_000;

export class SqlPlanStore implements PlanStore, AgentEventStore {
  private dueEmptyUntil = 0;
  private dueEmptyAtMs = 0;
  private earliestNextAtMs: number | null = null;

  constructor(private readonly sql: Sql) {}

  async find(userId: string, agentId: string) {
    const rows = await this.sql`
      SELECT * FROM trade.user_venue_own_agent_plans WHERE user_id = ${userId} AND agent_id = ${agentId}`;
    return rows[0] ? planOf(PlanRow.parse(rows[0])) : null;
  }

  async due(now: Date) {
    const nowMs = now.getTime();
    const wall = Date.now();
    if (this.earliestNextAtMs !== null && nowMs >= this.earliestNextAtMs) {
      this.earliestNextAtMs = null;
      this.dueEmptyUntil = 0;
    } else if (
      this.earliestNextAtMs === null &&
      wall < this.dueEmptyUntil &&
      nowMs >= this.dueEmptyAtMs &&
      nowMs - this.dueEmptyAtMs < EMPTY_CACHE_MS
    ) {
      return [];
    }
    const rows = await this.sql`
      SELECT * FROM trade.user_venue_own_agent_plans WHERE status = 'running' AND next_at <= ${now}
      ORDER BY next_at LIMIT ${DUE_LIMIT}`;
    if (rows.length === 0 && this.earliestNextAtMs === null) {
      this.dueEmptyUntil = wall + EMPTY_CACHE_MS;
      this.dueEmptyAtMs = nowMs;
    }
    return PlanRow.array()
      .parse([...rows])
      .map(planOf);
  }

  async put(p: PlanRecord) {
    this.dueEmptyUntil = 0;
    const rows = await this.sql`
      INSERT INTO trade.user_venue_own_agent_plans AS plan
        (user_id, agent_id, plan_id, rules, region, status, state, created_at)
      VALUES (${p.userId}, ${p.agentId}, ${p.planId}, ${this.sql.json(p.rules)}, ${p.region}, 'ready',
        ${this.sql.json(p.state)}, ${p.createdAt})
      ON CONFLICT (user_id, agent_id) DO UPDATE
        SET plan_id = EXCLUDED.plan_id, rules = EXCLUDED.rules, region = EXCLUDED.region, status = 'ready',
            state = EXCLUDED.state, rev = plan.rev + 1, next_at = NULL, last_code = NULL,
            created_at = EXCLUDED.created_at, started_at = NULL, stopped_at = NULL
        WHERE plan.status <> 'running'
      RETURNING *`;
    return rows[0] ? planOf(PlanRow.parse(rows[0])) : null;
  }

  async swap(read: PlanRecord, patch: PlanPatch) {
    const p = { ...read, ...patch };
    if (p.status === 'running') {
      this.dueEmptyUntil = 0;
      if (p.nextAt) {
        const nextMs = p.nextAt.getTime();
        this.earliestNextAtMs = this.earliestNextAtMs === null ? nextMs : Math.min(this.earliestNextAtMs, nextMs);
      }
    }
    const rows = await this.sql`
      UPDATE trade.user_venue_own_agent_plans
      SET status = ${p.status}, state = ${this.sql.json(p.state)}, next_at = ${p.nextAt}, last_code = ${p.lastCode},
          started_at = ${p.startedAt}, stopped_at = ${p.stoppedAt}, region = ${p.region}, rev = rev + 1
      WHERE user_id = ${p.userId} AND agent_id = ${p.agentId} AND plan_id = ${p.planId} AND rev = ${read.rev}
      RETURNING *`;
    return rows[0] ? planOf(PlanRow.parse(rows[0])) : null;
  }

  async add(e: AgentEvent) {
    await this.sql`
      INSERT INTO trade.user_venue_own_agent_events (user_id, agent_id, event_key, kind, detail, at)
      VALUES (${e.userId}, ${e.agentId}, ${e.key}, ${e.kind}, ${this.sql.json(e.detail)}, ${e.at})
      ON CONFLICT DO NOTHING`;
  }

  async since(userId: string, agentId: string, from: Date) {
    const rows = await this.sql`
      SELECT event_key, kind, detail, at FROM trade.user_venue_own_agent_events
      WHERE user_id = ${userId} AND agent_id = ${agentId} AND at >= ${from} ORDER BY at DESC`;
    return EventRow.array()
      .parse([...rows])
      .map((r) => ({ userId, agentId, key: r.event_key, kind: r.kind, detail: r.detail, at: r.at }));
  }
}

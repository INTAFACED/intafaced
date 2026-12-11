import type { Sql } from 'postgres';
import { API_KEY_CALL_LIMIT_MAX } from '@intafaced/contracts/api-keys';
import type { Principal } from '@intafaced/auth';
import { AgentAccountError, assertPerson } from './agent-account.js';
import type { AgentConnectionStore } from './agent-connection-store.js';
import type { AgentKeyCallReader } from './agent-key-read-client.js';

export interface AgentOrderCallRecord {
  readonly requestId: string;
  readonly keyId: string;
  readonly userId: string;
  readonly clientOrderId: string | null;
  readonly venueOrderId: string | null;
  readonly code: string | null;
  readonly at: Date;
}

export interface AgentOrderCallStore {
  record(r: AgentOrderCallRecord): Promise<void>;
  byRequest(userId: string, keyId: string, requestIds: readonly string[]): Promise<ReadonlyMap<string, AgentOrderCallRecord>>;
}

export class InMemoryAgentOrderCallStore implements AgentOrderCallStore {
  readonly rows: AgentOrderCallRecord[] = [];

  async record(r: AgentOrderCallRecord) {
    if (!this.rows.some((x) => x.requestId === r.requestId)) this.rows.push(r);
  }

  async byRequest(userId: string, keyId: string, requestIds: readonly string[]) {
    const wanted = new Set(requestIds);
    return new Map(
      this.rows.filter((r) => r.userId === userId && r.keyId === keyId && wanted.has(r.requestId)).map((r) => [r.requestId, r]),
    );
  }
}

interface Row {
  request_id: string;
  key_id: string;
  user_id: string;
  client_order_id: string | null;
  venue_order_id: string | null;
  code: string | null;
  called_at: Date;
}

export class SqlAgentOrderCallStore implements AgentOrderCallStore {
  constructor(private readonly sql: Sql) {}

  async record(r: AgentOrderCallRecord) {
    await this.sql`
      INSERT INTO trade.user_venue_agent_order_calls (request_id, key_id, user_id, client_order_id, venue_order_id, code, called_at)
      VALUES (${r.requestId}, ${r.keyId}, ${r.userId}, ${r.clientOrderId}, ${r.venueOrderId}, ${r.code}, ${r.at})
      ON CONFLICT (request_id) DO NOTHING`;
  }

  async byRequest(userId: string, keyId: string, requestIds: readonly string[]) {
    if (requestIds.length === 0) return new Map<string, AgentOrderCallRecord>();
    const rows = await this.sql<Row[]>`
      SELECT request_id, key_id, user_id, client_order_id, venue_order_id, code, called_at
      FROM trade.user_venue_agent_order_calls
      WHERE user_id = ${userId} AND key_id = ${keyId} AND request_id = ANY(${requestIds as string[]})`;
    return new Map(
      rows.map((r) => [
        r.request_id,
        {
          requestId: r.request_id,
          keyId: r.key_id,
          userId: r.user_id,
          clientOrderId: r.client_order_id,
          venueOrderId: r.venue_order_id,
          code: r.code,
          at: r.called_at,
        },
      ]),
    );
  }
}

const TOOLS: Readonly<Record<string, string>> = { 'POST /api/v1/venue/agent/orders': 'place_order' };

export type AgentActivityOutcome = 'accepted' | 'refused' | 'failed';

export interface AgentActivityRow {
  readonly at: Date;
  readonly tool: string;
  readonly outcome: AgentActivityOutcome;
  readonly status: number;
  readonly code: string | null;
  readonly order: { readonly clientOrderId: string; readonly venueOrderId: string | null } | null;
  readonly requestId: string;
}

export interface AgentActivityView {
  readonly keyId: string;
  readonly accountId: string;
  readonly asOf: Date;
  readonly rows: readonly AgentActivityRow[];
}

export const outcomeOf = (status: number): AgentActivityOutcome => (status < 400 ? 'accepted' : status < 500 ? 'refused' : 'failed');

const OUTCOME_WORD: Readonly<Record<AgentActivityOutcome, string>> = { accepted: 'Accepted', refused: 'Refused', failed: 'Failed' };

const csvCell = (raw: string): string => {
  const value = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
};

export function activityCsv(rows: readonly AgentActivityRow[]): string {
  const lines = [['Time', 'Tool', 'Outcome', 'Status', 'Code', 'Order id', 'Venue order id', 'Request id'].join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.at.toISOString(),
        r.tool,
        OUTCOME_WORD[r.outcome],
        String(r.status),
        r.code ?? '',
        r.order?.clientOrderId ?? '',
        r.order?.venueOrderId ?? '',
        r.requestId,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

export interface AgentActivityDeps {
  readonly connections: AgentConnectionStore;
  readonly calls: AgentKeyCallReader;
  readonly log: AgentOrderCallStore;
  readonly now: () => Date;
}

export class AgentActivity {
  constructor(private readonly deps: AgentActivityDeps) {}

  async record(r: AgentOrderCallRecord): Promise<boolean> {
    try {
      await this.deps.log.record(r);
      return true;
    } catch {
      return false;
    }
  }

  async list(principal: Principal, keyIdRaw: string, limitRaw?: unknown): Promise<AgentActivityView> {
    assertPerson(principal);
    const keyId = keyIdRaw.trim().toLowerCase();
    const connection = /^[0-9a-f-]{36}$/.test(keyId) ? await this.deps.connections.latest(keyId) : null;
    if (!connection || connection.userId !== principal.userId) {
      throw new AgentAccountError('agents.key_not_connected', `no assistant connection for key ${keyIdRaw} on this login`, 404);
    }
    const limit = limitRaw === undefined || limitRaw === '' ? API_KEY_CALL_LIMIT_MAX : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > API_KEY_CALL_LIMIT_MAX) {
      throw new AgentAccountError(
        'agents.account_request_invalid',
        `limit must be a whole number from 1 to ${API_KEY_CALL_LIMIT_MAX}`,
        400,
      );
    }
    const log = await this.deps.calls.calls(principal.userId, keyId, limit);
    if (log === null) {
      throw new AgentAccountError('agents.activity_read_unavailable', "the key's call log could not be read just now; try again", 503);
    }
    if (log.state === 'none') {
      throw new AgentAccountError('agents.key_not_connected', `no assistant connection for key ${keyIdRaw} on this login`, 404);
    }
    const ours = await this.deps.log.byRequest(
      principal.userId,
      keyId,
      log.calls.map((c) => c.requestId),
    );
    const rows = log.calls.map((c): AgentActivityRow => {
      const mine = ours.get(c.requestId);
      return {
        at: new Date(c.at),
        tool: TOOLS[`${c.method} ${c.path}`] ?? `${c.method} ${c.path}`,
        outcome: outcomeOf(c.status),
        status: c.status,
        code: mine?.code ?? null,
        order: mine?.clientOrderId ? { clientOrderId: mine.clientOrderId, venueOrderId: mine.venueOrderId } : null,
        requestId: c.requestId,
      };
    });
    return { keyId, accountId: connection.accountId, asOf: new Date(log.asOf), rows };
  }
}

import type { Sql } from 'postgres';
import { z } from 'zod';

export interface AgentConnectionRecord {
  readonly keyId: string;
  readonly userId: string;
  readonly accountId: string;
  readonly createdAt: Date;
  readonly endedAt: Date | null;
}

export interface AgentConnectionStore {
  active(keyId: string): Promise<AgentConnectionRecord | null>;
  listActive(userId: string): Promise<readonly AgentConnectionRecord[]>;
  listEnded(userId: string): Promise<readonly AgentConnectionRecord[]>;
  connectOnce(record: AgentConnectionRecord): Promise<AgentConnectionRecord>;
  latest(keyId: string): Promise<AgentConnectionRecord | null>;
  end(keyId: string, at: Date): Promise<AgentConnectionRecord | null>;
  listAll(limit: number): Promise<readonly AgentConnectionRecord[]>;
}

export class InMemoryAgentConnectionStore implements AgentConnectionStore {
  private readonly rows: AgentConnectionRecord[] = [];

  async active(keyId: string) {
    return this.rows.find((r) => r.keyId === keyId && r.endedAt === null) ?? null;
  }

  async listActive(userId: string) {
    return this.rows.filter((r) => r.userId === userId && r.endedAt === null).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async listEnded(userId: string) {
    return this.rows
      .filter((r) => r.userId === userId && r.endedAt !== null)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.keyId.localeCompare(b.keyId));
  }

  async connectOnce(record: AgentConnectionRecord) {
    const existing = await this.active(record.keyId);
    if (existing) return existing;
    this.rows.push(record);
    return record;
  }

  async latest(keyId: string) {
    const mine = this.rows.filter((r) => r.keyId === keyId);
    return mine.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
  }

  async end(keyId: string, at: Date) {
    const i = this.rows.findIndex((r) => r.keyId === keyId && r.endedAt === null);
    if (i >= 0) this.rows[i] = { ...this.rows[i]!, endedAt: at };
    return this.latest(keyId);
  }

  async listAll(limit: number) {
    return [...this.rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.keyId.localeCompare(b.keyId)).slice(0, limit);
  }
}

interface Row {
  key_id: string;
  user_id: string;
  account_id: string;
  created_at: Date;
  ended_at: Date | null;
}

const recordOf = (r: Row): AgentConnectionRecord => ({
  keyId: r.key_id,
  userId: r.user_id,
  accountId: r.account_id,
  createdAt: r.created_at,
  endedAt: r.ended_at,
});

const COLUMNS = 'key_id, user_id, account_id, created_at, ended_at';
const ConnectionRow = z.object({
  key_id: z.string(),
  user_id: z.string(),
  account_id: z.string(),
  created_at: z.date(),
  ended_at: z.date().nullable(),
});

export class SqlAgentConnectionStore implements AgentConnectionStore {
  constructor(private readonly sql: Sql) {}

  async active(keyId: string) {
    const rows = await this.sql<Row[]>`
      SELECT ${this.sql.unsafe(COLUMNS)} FROM trade.user_venue_agent_connections WHERE key_id = ${keyId} AND ended_at IS NULL`;
    return rows[0] ? recordOf(rows[0]) : null;
  }

  async listActive(userId: string) {
    const rows = await this.sql<Row[]>`
      SELECT ${this.sql.unsafe(COLUMNS)} FROM trade.user_venue_agent_connections
      WHERE user_id = ${userId} AND ended_at IS NULL ORDER BY created_at, key_id`;
    return rows.map(recordOf);
  }

  async listEnded(userId: string) {
    const rows = ConnectionRow.array().parse(
      await this.sql`
        SELECT ${this.sql.unsafe(COLUMNS)} FROM trade.user_venue_agent_connections
        WHERE user_id = ${userId} AND ended_at IS NOT NULL ORDER BY created_at DESC, key_id`,
    );
    return rows.map(recordOf);
  }

  async connectOnce(r: AgentConnectionRecord) {
    await this.sql`
      INSERT INTO trade.user_venue_agent_connections (key_id, user_id, account_id, created_at)
      VALUES (${r.keyId}, ${r.userId}, ${r.accountId}, ${r.createdAt})
      ON CONFLICT DO NOTHING`;
    const stored = await this.active(r.keyId);
    if (!stored) throw new Error(`the connection of key ${r.keyId} was not stored`);
    return stored;
  }

  async latest(keyId: string) {
    const rows = await this.sql<Row[]>`
      SELECT ${this.sql.unsafe(COLUMNS)} FROM trade.user_venue_agent_connections
      WHERE key_id = ${keyId} ORDER BY created_at DESC LIMIT 1`;
    return rows[0] ? recordOf(rows[0]) : null;
  }

  async end(keyId: string, at: Date) {
    await this.sql`
      UPDATE trade.user_venue_agent_connections SET ended_at = GREATEST(${at}::timestamptz, created_at)
      WHERE key_id = ${keyId} AND ended_at IS NULL`;
    return this.latest(keyId);
  }

  async listAll(limit: number) {
    const rows = await this.sql<Row[]>`
      SELECT ${this.sql.unsafe(COLUMNS)} FROM trade.user_venue_agent_connections
      ORDER BY created_at DESC, key_id LIMIT ${limit}`;
    return rows.map(recordOf);
  }
}

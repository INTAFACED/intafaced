import type { Sql } from 'postgres';

export const HANDLE_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

export { HANDLE_LOOKUP_RATE_LIMITED } from '@intafaced/contracts/identity-handles';

export interface HandleLookupLimit {
  readonly max: number;
  readonly windowMs: number;
}

export const DEFAULT_HANDLE_LOOKUP_LIMIT: HandleLookupLimit = { max: 30, windowMs: 60_000 };

export interface HandleLookupLimiterPort {
  tryTake(callerId: string): boolean | Promise<boolean>;
}

export class HandleLookupLimiter implements HandleLookupLimiterPort {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: HandleLookupLimit = DEFAULT_HANDLE_LOOKUP_LIMIT,
    private readonly now: () => number = Date.now,
  ) {}

  tryTake(callerId: string): boolean {
    const now = this.now();
    const since = now - this.limit.windowMs;
    const recent = (this.hits.get(callerId) ?? []).filter((t) => t > since);
    if (recent.length >= this.limit.max) {
      this.hits.set(callerId, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(callerId, recent);
    this.sweep(since);
    return true;
  }

  private sweep(since: number): void {
    if (this.hits.size < 1024) return;
    for (const [id, times] of this.hits) {
      if (times.every((t) => t <= since)) this.hits.delete(id);
    }
  }
}

export class PgHandleLookupLimiter implements HandleLookupLimiterPort {
  constructor(
    private readonly sql: Sql,
    private readonly limit: HandleLookupLimit = DEFAULT_HANDLE_LOOKUP_LIMIT,
    private readonly now?: () => Date,
  ) {}

  async tryTake(callerId: string): Promise<boolean> {
    const at = this.now ? this.now().toISOString() : null;
    const windowSeconds = this.limit.windowMs / 1000;
    let rows: { hits: number }[];
    try {
      rows = await this.sql<{ hits: number }[]>`
      WITH t AS (SELECT COALESCE(${at}::timestamptz, now()) AS at)
      INSERT INTO handle_lookup_budget AS b (user_id, window_started_at, hits)
      SELECT ${callerId}::uuid, t.at, 1 FROM t
      ON CONFLICT (user_id) DO UPDATE SET
        window_started_at = CASE
          WHEN b.window_started_at <= EXCLUDED.window_started_at - make_interval(secs => ${windowSeconds}) THEN EXCLUDED.window_started_at
          ELSE b.window_started_at END,
        hits = CASE
          WHEN b.window_started_at <= EXCLUDED.window_started_at - make_interval(secs => ${windowSeconds}) THEN 1
          ELSE b.hits + 1 END
      WHERE b.window_started_at <= EXCLUDED.window_started_at - make_interval(secs => ${windowSeconds})
         OR b.hits < ${this.limit.max}
      RETURNING b.hits`;
    } catch (err) {
      if ((err as { code?: string }).code === '23503') return false;
      throw err;
    }
    return rows.length === 1;
  }
}

export function normaliseHandleQuery(raw: string): string | null {
  const trimmed = raw.trim();
  const bare = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;
  return HANDLE_PATTERN.test(bare) ? bare : null;
}

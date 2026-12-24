import postgres, { type Sql } from 'postgres';

export interface RunHolds {
  take(runId: string): Promise<void>;
  drop(runId: string): Promise<void>;
  close(): Promise<void>;
}

export const runHoldKey = (schema: string, runId: string): string => `${schema}.run:${runId}`;

export function openRunHolds(url: string, schema = 'quant'): RunHolds {
  let heldForProcessLife: Sql | null = null;
  const conn = (): Sql => {
    heldForProcessLife ??= postgres(url, { max: 1, max_lifetime: null, onnotice: () => undefined });
    return heldForProcessLife;
  };
  return {
    take: async (runId) => {
      await conn()`SELECT pg_try_advisory_lock(hashtextextended(${runHoldKey(schema, runId)}, 0))`;
    },
    drop: async (runId) => {
      if (!heldForProcessLife) return;
      await heldForProcessLife`SELECT pg_advisory_unlock(hashtextextended(${runHoldKey(schema, runId)}, 0))`;
    },
    close: async () => {
      const sql = heldForProcessLife;
      heldForProcessLife = null;
      if (sql) await sql.end({ timeout: 5 });
    },
  };
}

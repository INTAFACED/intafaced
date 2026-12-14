import postgres from 'postgres';

export interface RunHolds {
  take(runId: string): Promise<void>;
  drop(runId: string): Promise<void>;
  close(): Promise<void>;
}

export const runHoldKey = (schema: string, runId: string): string => `${schema}.run:${runId}`;

export function openRunHolds(url: string, schema = 'quant'): RunHolds {
  const heldForProcessLife = postgres(url, { max: 1, max_lifetime: null, onnotice: () => undefined });
  return {
    take: async (runId) => {
      await heldForProcessLife`SELECT pg_try_advisory_lock(hashtextextended(${runHoldKey(schema, runId)}, 0))`;
    },
    drop: async (runId) => {
      await heldForProcessLife`SELECT pg_advisory_unlock(hashtextextended(${runHoldKey(schema, runId)}, 0))`;
    },
    close: () => heldForProcessLife.end({ timeout: 5 }),
  };
}

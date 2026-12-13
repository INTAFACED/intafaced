import { describe, expect, it } from 'vitest';
import { createDb } from './connection.js';

const url = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!url)('createDb idle-in-transaction bound (real Postgres)', () => {
  it('ends a session that idles inside a transaction past the bound', async () => {
    const victim = createDb({ url: url!, schema: 'idlebound_victim', max: 1, idleInTransactionTimeoutMs: 1_000 }, {});
    const observer = createDb({ url: url!, schema: 'idlebound_observer', max: 1 }, {});
    const idleSessions = async () => {
      const [row] = await observer.sql<{ n: string }[]>`
        SELECT count(*)::text AS n FROM pg_stat_activity
         WHERE application_name = 'idlebound_victim' AND state = 'idle in transaction'
      `;
      return Number(row!.n);
    };
    try {
      const reserved = await victim.sql.reserve();
      await reserved`BEGIN`;
      await reserved`SELECT 1`;
      expect(await idleSessions()).toBe(1);
      await new Promise((r) => setTimeout(r, 2_000));
      expect(await idleSessions()).toBe(0);
    } finally {
      await victim.close().catch(() => undefined);
      await observer.close();
    }
  }, 15_000);
});

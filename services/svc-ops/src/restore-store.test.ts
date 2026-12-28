import { describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { opsDatabase } from './testing/ops-database.js';
import { migrateOutreach } from './db/migrate.js';
import { createPgRestoreStore, stampFingerprint } from './restore-store.js';
import type { WatermarkStamp } from './operator-desks.js';

const stamp = (watermark: string): WatermarkStamp => ({
  service: 'svc-ledger',
  kind: 'joint',
  watermark,
  recordedAt: '2026-10-20T06:00:00.000Z',
  recordedBy: 'founder-a',
  approverId: 'founder-b',
  integrity: `digest-${watermark}`,
});

// Each case has a database of its own, so they run side by side.
describe.runIf(Boolean(process.env.TEST_DATABASE_URL))('durable restore stamps on real PostgreSQL', { concurrent: true }, () => {
  const open = async () => {
    const database = await opsDatabase();
    const sql = postgres(database.url, { infer: true, max: 4, onnotice: () => undefined });
    return {
      sql,
      database,
      store: createPgRestoreStore(sql),
      close: async () => {
        await sql.end();
        await database.drop();
      },
    };
  };

  it('lists a stamp after the service restarts', async () => {
    const opened = await open();
    try {
      const fingerprint = stampFingerprint({ watermark: 'seq-9' });
      const written = await opened.store.append('restore-key-9', fingerprint, stamp('seq-9'));
      await opened.sql.end();
      const restarted = postgres(opened.database.url, { infer: true, max: 2, onnotice: () => undefined });
      try {
        await migrateOutreach(restarted);
        const store = createPgRestoreStore(restarted);
        expect(await store.list()).toEqual([written]);
        expect(await store.find('restore-key-9', fingerprint)).toEqual(written);
      } finally {
        await restarted.end();
      }
    } finally {
      await opened.database.drop();
    }
  });

  it('refuses to edit or delete a stored stamp', async () => {
    const opened = await open();
    try {
      await opened.store.append('restore-key-7', stampFingerprint({ watermark: 'seq-7' }), stamp('seq-7'));
      await expect(opened.sql`UPDATE ops.restore_stamps SET watermark='forged'`).rejects.toThrow(/restore_stamp_immutable/);
      await expect(opened.sql`DELETE FROM ops.restore_stamps`).rejects.toThrow(/restore_stamp_immutable/);
    } finally {
      await opened.close();
    }
  });
});

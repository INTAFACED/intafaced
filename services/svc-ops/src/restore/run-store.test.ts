import { describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { postgresAvailable } from '@intafaced/db';
import { opsDatabase } from '../testing/ops-database.js';
import { migrateOutreach } from '../db/migrate.js';
import { createPgRestoreRunStore, runFingerprint, type RestoreOutboxEntry, type RestoreStepRow } from './run-store.js';

const run = { restoreNo: 'R-1', cutOff: '2026-10-20T12:00:00.000Z', startedBy: 'founder-a', startedAt: '2026-10-20T12:05:00.000Z' };
const started: RestoreOutboxEntry = {
  event: 'coreOpsRestoreStarted',
  idempotencyKey: 'ops:restore:started:R-1',
  payload: { restoreNo: 'R-1' },
  createdAt: run.startedAt,
};
const stepRow = (step: 'restore_clean' | 'validate'): RestoreStepRow => ({
  restoreNo: 'R-1',
  step,
  actor: 'founder-a',
  approverId: null,
  detail: { attested: true },
  at: '2026-10-20T12:06:00.000Z',
});

const available = await postgresAvailable();

if (!available) {
  describe.skip('durable restore runs (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  // Each case has a database of its own, so they run side by side.
  describe('durable restore runs on real PostgreSQL', { concurrent: true }, () => {
    const open = async () => {
      const database = await opsDatabase();
      const sql = postgres(database.url, { infer: true, max: 4, onnotice: () => undefined });
      return { sql, database, close: async () => (await sql.end(), await database.drop()) };
    };

    it('lists a run and its steps after the service restarts, with one outbox row per business key', async () => {
      const opened = await open();
      try {
        const store = createPgRestoreRunStore(opened.sql);
        await store.start('start-key-1', 'fp', run, started);
        await store.start('start-key-1', 'fp', run, started);
        const step = await store.appendStep('step-key-1', 'fp1', stepRow('restore_clean'), null);
        await opened.sql.end();
        const restarted = postgres(opened.database.url, { infer: true, max: 2, onnotice: () => undefined });
        try {
          await migrateOutreach(restarted);
          const again = createPgRestoreRunStore(restarted);
          expect((await again.get('R-1'))?.restoreNo).toBe('R-1');
          expect(await again.steps('R-1')).toEqual([step]);
          expect(await restarted`SELECT event FROM ops.restore_outbox`).toHaveLength(1);
        } finally {
          await restarted.end();
        }
      } finally {
        await opened.database.drop();
      }
    });

    it('stores one step row when the same step races, and refuses to edit or delete one', async () => {
      const opened = await open();
      try {
        const store = createPgRestoreRunStore(opened.sql);
        await store.start('start-key-1', 'fp', run, started);
        const rows = await Promise.all(
          Array.from({ length: 6 }, (_, i) => store.appendStep(`step-key-${i}`, `fp${i}`, stepRow('restore_clean'), null)),
        );
        expect(new Set(rows.map((r) => JSON.stringify(r))).size).toBe(1);
        expect(await store.steps('R-1')).toHaveLength(1);
        await expect(opened.sql`UPDATE ops.restore_steps SET actor='x'`).rejects.toThrow(/restore_step_immutable/);
        await expect(opened.sql`DELETE FROM ops.restore_steps`).rejects.toThrow(/restore_step_immutable/);
      } finally {
        await opened.close();
      }
    });

    it('returns the stored step to every overlapping retry of one key, never a 23505 on its idempotency key (#8913)', async () => {
      const opened = await open();
      try {
        const store = createPgRestoreRunStore(opened.sql);
        const fp = runFingerprint({ step: 'validate' });
        for (let round = 0; round < 40; round += 1) {
          const row = { ...stepRow('validate'), restoreNo: `R-race-${round}` };
          await store.start(
            `start-race-${round}`,
            'fp',
            { ...run, restoreNo: row.restoreNo },
            {
              ...started,
              idempotencyKey: `ops:restore:started:${row.restoreNo}`,
            },
          );
          const settled = await Promise.allSettled(Array.from({ length: 4 }, () => store.appendStep(`step-race-${round}`, fp, row, null)));
          const refused = settled.filter((s) => s.status === 'rejected').map((s) => String((s as PromiseRejectedResult).reason));
          expect(refused).toEqual([]);
          const rows = settled.map((s) => JSON.stringify((s as PromiseFulfilledResult<unknown>).value));
          expect(new Set(rows).size).toBe(1);
          expect(await store.steps(row.restoreNo)).toHaveLength(1);
        }
      } finally {
        await opened.close();
      }
    });
  });
}

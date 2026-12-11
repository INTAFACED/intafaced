import { describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { createTestDatabase, postgresAvailable } from '@intafaced/db';
import { migrateOutreach } from '../db/migrate.js';
import { OPS_IDEMPOTENCY_CONFLICT } from '../codes.js';
import {
  createMemoryRestoreRunStore,
  createPgRestoreRunStore,
  runFingerprint,
  type RestoreOutboxEntry,
  type RestoreRunStore,
  type RestoreStepRow,
} from './run-store.js';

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

function contract(name: string, open: () => Promise<{ store: RestoreRunStore; close: () => Promise<void> }>) {
}

contract('memory restore run store', async () => ({ store: createMemoryRestoreRunStore(), close: async () => undefined }));

const available = await postgresAvailable();

if (!available) {
} else {
  describe('durable restore runs on real PostgreSQL', () => {
    const open = async () => {
      const database = await createTestDatabase({ service: 'ops' });
      const sql = postgres(database.url, { max: 4, onnotice: () => undefined });
      await migrateOutreach(sql);
      return { sql, database, close: async () => (await sql.end(), await database.drop()) };
    };

    contract('postgres restore run store', async () => {
      const opened = await open();
      return { store: createPgRestoreRunStore(opened.sql), close: opened.close };
    });


    it('returns the one stored run to every retry of a start that races, with one outbox row', async () => {
      const opened = await open();
      try {
        const store = createPgRestoreRunStore(opened.sql);
        const fp = runFingerprint({ restoreNo: run.restoreNo, cutOff: run.cutOff });
        for (let round = 0; round < 20; round++) {
          const restoreNo = `R-race-${round}`;
          const body = { ...run, restoreNo };
          const event = { ...started, idempotencyKey: `ops:restore:started:${restoreNo}` };
          const results = await Promise.allSettled(Array.from({ length: 8 }, () => store.start(`race-key-${round}`, fp, body, event)));
          const failed = results.filter((r) => r.status === 'rejected');
          expect(failed.map((r) => String((r as PromiseRejectedResult).reason))).toEqual([]);
          const runs = results.map((r) => JSON.stringify((r as PromiseFulfilledResult<unknown>).value));
          expect(new Set(runs).size).toBe(1);
        }
        expect(await opened.sql`SELECT 1 FROM ops.restore_runs`).toHaveLength(20);
        expect(await opened.sql`SELECT 1 FROM ops.restore_outbox`).toHaveLength(20);
      } finally {
        await opened.close();
      }
    });

    it('refuses, with the conflict code, a racing retry of a key whose body names another run', async () => {
      const opened = await open();
      try {
        const store = createPgRestoreRunStore(opened.sql);
        for (let round = 0; round < 20; round++) {
          const results = await Promise.allSettled(
            Array.from({ length: 8 }, (_, i) => {
              const restoreNo = `R-${round}-${i}`;
              return store.start(
                `race-key-${round}`,
                runFingerprint({ restoreNo, cutOff: run.cutOff }),
                { ...run, restoreNo },
                { ...started, idempotencyKey: `ops:restore:started:${restoreNo}` },
              );
            }),
          );
          expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
          for (const r of results.filter((x) => x.status === 'rejected')) {
            expect((r as PromiseRejectedResult).reason).toMatchObject({ code: OPS_IDEMPOTENCY_CONFLICT });
          }
        }
        expect(await opened.sql`SELECT 1 FROM ops.restore_runs`).toHaveLength(20);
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

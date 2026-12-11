import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { createTestDatabase, postgresAvailable } from '@intafaced/db/testing';
import { migrateOutreach } from '../db/migrate.js';
import { createPgNotify } from './notify-store.js';
import { OPS_IDEMPOTENCY_CONFLICT } from '../codes.js';
import { VENDOR_EMAIL } from '@intafaced/contracts';

const AT = '2026-10-23T00:00:00.000Z';




const available = await postgresAvailable();

if (!available) {
} else {
  describe('alert notify on real PostgreSQL', () => {


    it('refuses a key another desk action used with a typed conflict, replays a sent group after a silence, and refuses that key for another rule and labels', async () => {
      const database = await createTestDatabase({ service: 'ops' });
      const sql = postgres(database.url, { max: 4, onnotice: () => undefined });
      try {
        await migrateOutreach(sql);
        const store = createPgNotify(sql);
        const who = { actor: 'operator-1', reason: 'review fix', at: AT };
        await store.saveContact({
          id: 'desk',
          name: 'Desk',
          integrations: [{ id: 'mail', kind: 'email', address: 'ops@example.test' }],
          key: 'shared-key-01',
          ...who,
        });
        await expect(
          store.createSilence({
            id: 'quiet',
            matchers: [{ label: 'team', op: 'eq', value: 'ops' }],
            endsAt: '2026-10-24T00:00:00.000Z',
            key: 'shared-key-01',
            ...who,
          }),
        ).rejects.toMatchObject({ code: OPS_IDEMPOTENCY_CONFLICT });
        expect(await store.getSilence('quiet')).toBeNull();

        await store.saveRoute({
          defaultContactId: 'desk',
          groupBy: ['team'],
          groupWaitSeconds: 30,
          groupIntervalSeconds: 60,
          repeatSeconds: 120,
          flapSeconds: 15,
          active: { days: [23], months: [10], years: [2026], start: '00:00', end: '23:59', location: 'UTC' },
          mute: { days: [1], months: [1], years: [2026], start: '00:00', end: '01:00', location: 'UTC' },
          policies: [],
          key: 'route-key-0002',
          ...who,
        });
        const input = { ruleId: 'rule-1', labels: { team: 'ops', env: 'test' }, key: 'group-key-0002', ...who };
        const first = await store.groupingSend(input);
        expect(first).toMatchObject({ code: VENDOR_EMAIL, suppressed: null });
        await store.createSilence({
          id: 'quiet',
          matchers: [{ label: 'team', op: 'eq', value: 'ops' }],
          endsAt: '2026-10-24T00:00:00.000Z',
          key: 'silence-key-02',
          ...who,
        });
        expect(await store.groupingSend(input)).toEqual(first);
        const reused = await store.groupingSend({ ...input, ruleId: 'rule-2', labels: { team: 'payments' } }).then(
          (receipt) => ({ receipt }),
          (error: unknown) => ({ error }),
        );
        expect(reused).toMatchObject({ error: { code: OPS_IDEMPOTENCY_CONFLICT } });
        expect(await store.groupingSend(input)).toEqual(first);
        const reordered = await store.groupingSend({ ...input, labels: { env: 'test', team: 'ops' } }).then(
          (receipt) => ({ receipt }),
          (error: unknown) => ({ error }),
        );
        expect(reordered).toEqual({ receipt: first });
      } finally {
        await sql.end();
        await database.drop();
      }
    });
  });
}

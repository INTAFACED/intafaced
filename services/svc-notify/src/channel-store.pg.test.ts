import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresDeliveryStore } from './channel-store.js';

/**
 * `PostgresDeliveryStore` against a real database.
 *
 * Until this file existed, nothing anywhere executed it. `svc-notify` had no
 * `TEST_DATABASE_URL_*` wiring, so the claim guard — the single statement the
 * whole no-double-send promise rests on, complete with its lease predicate and
 * an interval built by string concatenation — shipped proved by nothing but
 * reading. The memory store was covered and the two are meant to agree branch
 * for branch, which is exactly the kind of agreement that quietly stops being
 * true.
 *
 * Postgres is real here on purpose: every property worth asserting lives in the
 * statement, and a fake would test the fake.
 */

const URL = process.env.TEST_DATABASE_URL_NOTIFY ?? 'postgres://svc_notify:svc_notify@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));

const MIGRATIONS = [
  '0000_notify_init.sql',
  '0001_notify_channels.sql',
  '0002_notify_delivery_accepted.sql',
  '0003_notify_mute_prefs.sql',
  '0004_notify_delivery_claim_lease.sql',
].map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const available = await postgresAvailable(URL);
const NOTIFICATION = '11111111-1111-4111-8111-111111111111';
const OTHER_NOTIFICATION = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';

const sql = available ? postgres(URL, { max: 2, onnotice: () => undefined }) : null;

if (available && sql) {
  await assertTestDatabase(sql, 'svc-notify channel-store.pg.test');
  for (const migration of MIGRATIONS) {
    await sql.unsafe(migration).catch(() => undefined);
  }
}

afterAll(async () => {
  await sql?.end({ timeout: 1 }).catch(() => undefined);
});

describe.skipIf(!available)('PostgresDeliveryStore — the claim guard, executed', () => {
  const store = () => new PostgresDeliveryStore(sql!, { leaseMs: 60_000 });

  beforeEach(async () => {
    await sql!`DELETE FROM notify.deliveries WHERE notification_id IN (${NOTIFICATION}, ${OTHER_NOTIFICATION})`;
    await sql!`DELETE FROM notify.notifications WHERE id IN (${NOTIFICATION}, ${OTHER_NOTIFICATION})`;
    for (const [index, id] of [NOTIFICATION, OTHER_NOTIFICATION].entries()) {
      await sql!`
        INSERT INTO notify.notifications (id, user_id, kind, title_key, body_key, severity, source_subject, source_idempotency_key)
        VALUES (
          ${id}, ${USER}, 'bank.margin_call',
          'notify.bank.margin_call.title', 'notify.bank.margin_call.body', 'critical',
          'intafaced.bank.margin_call.created', ${`pg-test-${index}`}
        )
      `;
    }
  });

  it('a second claim while the lease is live is refused as in_flight', async () => {
    const s = store();
    const first = await s.claim(NOTIFICATION, 'email', 3);
    expect(first.claimed).toBe(true);

    const second = await s.claim(NOTIFICATION, 'email', 3);
    expect(second.claimed).toBe(false);
    if (second.claimed) return;
    expect(second.reason).toBe('in_flight');
    expect(second.record.attempts).toBe(1);
  });









  describe('reapExhausted — the row nothing was ever going to come back for', () => {






    it('a noted receipt is not reclaimed for another send, even on the last attempt', async () => {
      const s = new PostgresDeliveryStore(sql!, { leaseMs: 60_000 });
      const first = await s.claim(NOTIFICATION, 'email', 1);
      expect(first.claimed).toBe(true);
      if (!first.claimed) return;
      await s.noteReceipt({ id: first.id, attempt: first.attempt, reference: 'gw-1' });
      await sql!`
        UPDATE notify.deliveries
           SET lease_until = now() - interval '1 hour',
               updated_at = now() - interval '1 hour'
         WHERE id = ${first.id}
      `;

      const second = await s.claim(NOTIFICATION, 'email', 1);
      expect(second.claimed).toBe(false);
      if (second.claimed) return;
      expect(second.reason).toBe('receipt_pending');
      expect(second.record.attempts).toBe(1);
      expect(second.record.status).toBe('pending');
      expect(second.record.reference).toBe('gw-1');
      expect(second.record.acceptedAt).toBeNull();

      await s.reapExhausted(1, { stuckGraceMs: 1_000 });
      const [row] = await s.listForNotification(NOTIFICATION);
      expect(row?.status).toBe('pending');
      expect(row?.reference).toBe('gw-1');
      expect(row?.refusalCode).toBeNull();
    });

    it('a noted receipt with no transport handle stays null', async () => {
      const s = store();
      const first = await s.claim(NOTIFICATION, 'sms', 3);
      expect(first.claimed).toBe(true);
      if (!first.claimed) return;
      await s.noteReceipt({ id: first.id, attempt: first.attempt, reference: null });

      const second = await s.claim(NOTIFICATION, 'sms', 3);
      expect(second.claimed).toBe(false);
      if (second.claimed) return;
      expect(second.reason).toBe('receipt_pending');
      expect(second.record.reference).toBeNull();
      expect(second.record.attemptedAt).not.toBeNull();
      expect(second.record.acceptedAt).toBeNull();
    });

  });
});


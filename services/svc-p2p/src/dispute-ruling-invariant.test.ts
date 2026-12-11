import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = [
  '0000_p2p_init.sql',
  '0001_p2p_payment_instruments.sql',
  '0003_p2p_dispute_ruling_invariant.sql',
  '0005_p2p_late_settle_error.sql',
  '0006_p2p_dispute_open_origin.sql',
  '0007_p2p_dispute_chat_thread.sql',
].map((file) => readFileSync(join(here, '..', 'drizzle', file), 'utf8'));

const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const MODERATOR = '4a4b4c4d-4e4f-4a4b-8c4d-4e4f5a6b7c8d';
const OFFER = '00000000-0000-4000-8000-0000000000f0';

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-p2p dispute-ruling is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('p2p dispute ruling invariant', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'p2p', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  async function disputedTrade(id: string) {
    await sql`
      INSERT INTO p2p.p2p_trades (
        id, offer_id, taker_id, maker_id, seller_id, buyer_id, asset, fiat_currency,
        amount, price, fiat_amount, method, status, deadline_at, escrowed_at
      ) VALUES (
        ${id}, ${OFFER}, ${BUYER}, ${SELLER}, ${SELLER}, ${BUYER}, 'USDT', 'USD',
        100, 1, 100, 'sepa', 'disputed', now() + interval '7 days', now()
      )
    `;
    await sql`
      INSERT INTO p2p.p2p_disputes (trade_id, opened_by, deadline_at)
      VALUES (${id}, ${BUYER}, now() + interval '7 days')
    `;
    return id;
  }

  async function terminate(id: string): Promise<string | null> {
    try {
      await sql`
        UPDATE p2p.p2p_trades
           SET status = 'cancelled', resolution = 'refunded', resolved_at = now(), deadline_at = NULL
         WHERE id = ${id}
      `;
      return null;
    } catch (err) {
      return (err as Error).message;
    }
  }

  async function rule(id: string, moderatorId: string) {
    await sql`
      UPDATE p2p.p2p_disputes
         SET status = 'resolved', moderator_id = ${moderatorId}, resolution = 'refund', resolved_at = now()
       WHERE trade_id = ${id}
    `;
  }

  const statusOf = async (id: string) =>
    (await sql<Array<{ status: string }>>`SELECT status FROM p2p.p2p_trades WHERE id = ${id}`)[0]!.status;

  beforeEach(async () => {
    await sql`TRUNCATE p2p.p2p_disputes, p2p.p2p_trades, p2p.offers RESTART IDENTITY CASCADE`;
    await sql`
      INSERT INTO p2p.offers (id, maker_id, side, asset, fiat_currency, price_type, price, min_amt, max_amt, total_amt, remaining_amt, methods)
      VALUES (${OFFER}, ${SELLER}, 'sell', 'USDT', 'USD', 'fixed', 1, 10, 500, 500, 400, '["sepa"]'::jsonb)
    `;
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('the ruling that terminates an escrow', () => {
    it('accepts a real one — an attributed person, on a resolved dispute', async () => {
      const id = await disputedTrade('00000000-0000-4000-8000-000000000001');
      await rule(id, MODERATOR);

      expect(await terminate(id)).toBeNull();
      expect(await statusOf(id)).toBe('cancelled');
    });

    it('refuses the one-statement termination with no ruling at all', async () => {
      const id = await disputedTrade('00000000-0000-4000-8000-000000000002');

      expect(await terminate(id)).toMatch(/terminates only on a human ruling/);
      expect(await statusOf(id)).toBe('disputed');
    });
  });

  describe('bypass 1 · the two-step un-dispute', () => {
    it('refuses to move a disputed trade back to a live state', async () => {
      const id = await disputedTrade('00000000-0000-4000-8000-000000000003');

      await expect(sql`UPDATE p2p.p2p_trades SET status = 'escrowed' WHERE id = ${id}`).rejects.toThrow(/cannot return to a live state/);
      expect(await statusOf(id)).toBe('disputed');
    });

    it('refuses the terminal write even once the trade has stopped saying `disputed`', async () => {
      const id = await disputedTrade('00000000-0000-4000-8000-000000000004');

      await sql`ALTER TABLE p2p.p2p_trades DISABLE TRIGGER p2p_trades_disputed_needs_ruling_trg`;
      await sql`UPDATE p2p.p2p_trades SET status = 'escrowed' WHERE id = ${id}`;
      await sql`ALTER TABLE p2p.p2p_trades ENABLE TRIGGER p2p_trades_disputed_needs_ruling_trg`;

      expect(await statusOf(id)).toBe('escrowed');
      expect(await terminate(id)).toMatch(/terminates only on a human ruling/);
      expect(await statusOf(id)).toBe('escrowed');
    });

    it('refuses to delete the dispute record that says the trade is under dispute', async () => {
      const id = await disputedTrade('00000000-0000-4000-8000-000000000005');

      await expect(sql`DELETE FROM p2p.p2p_disputes WHERE trade_id = ${id}`).rejects.toThrow(/cannot be deleted/);
      expect(await sql`SELECT 1 FROM p2p.p2p_disputes WHERE trade_id = ${id}`).toHaveLength(1);
    });
  });

  describe('bypass 2 · who is allowed to have ruled', () => {
    const notPeople = [
      ['System:p2p-backstop', 'the same principal, one capital letter — LIKE is case-sensitive'],
      ['SYSTEM:p2p-backstop', 'and in caps'],
      ['automation:p2p', 'a different namespace for the same kind of thing'],
      ['p2p-backstop', 'no namespace at all, which the prefix rule never looked for'],
      ['system:p2p-backstop', 'the ONE spelling the old denylist did catch — it must still be caught'],
      [MODERATOR.slice(0, -1), 'a UUID one digit short is not an account'],
      [`${MODERATOR} `, 'a trailing space is a different string and not an id'],
      ['', 'the empty string satisfied "is not null" and "does not start with system:"'],
    ] as const;

    notPeople.forEach(([moderatorId, why], index) => {
      it(`refuses a ruling attributed to ${JSON.stringify(moderatorId)} — ${why}`, async () => {
        const id = await disputedTrade(`00000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`);

        await expect(rule(id, moderatorId)).rejects.toThrow(/p2p_disputes_moderator_is_a_person_ck/);
        expect(await terminate(id)).toMatch(/terminates only on a human ruling/);
        expect(await statusOf(id)).toBe('disputed');
      });
    });

    it('refuses an uppercase UUID — one person, two strings, is how the case hole gets back in', async () => {
      const id = await disputedTrade('00000000-0000-4000-8000-000000000020');
      await expect(rule(id, MODERATOR.toUpperCase())).rejects.toThrow(/p2p_disputes_moderator_is_a_person_ck/);
    });

    it('still refuses the escrow movement when the CHECK on the dispute row is gone', async () => {
      const id = await disputedTrade('00000000-0000-4000-8000-000000000021');

      await expect(
        sql.begin(async (tx) => {
          await tx`ALTER TABLE p2p.p2p_disputes DROP CONSTRAINT p2p_disputes_moderator_is_a_person_ck`;
          await tx`
            UPDATE p2p.p2p_disputes
               SET status = 'resolved', moderator_id = 'System:p2p-backstop', resolution = 'refund', resolved_at = now()
             WHERE trade_id = ${id}
          `;
          await tx`
            UPDATE p2p.p2p_trades
               SET status = 'cancelled', resolution = 'refunded', resolved_at = now(), deadline_at = NULL
             WHERE id = ${id}
          `;
        }),
      ).rejects.toThrow(/terminates only on a human ruling/);

      expect(await statusOf(id)).toBe('disputed');
      expect(await sql`SELECT 1 FROM pg_constraint WHERE conname = 'p2p_disputes_moderator_is_a_person_ck'`).toHaveLength(1);
    });
  });

  describe('what it deliberately does not constrain', () => {
    it('lets an escalation re-arm a disputed trade’s deadline', async () => {
      const id = await disputedTrade('00000000-0000-4000-8000-000000000030');

      await sql`UPDATE p2p.p2p_trades SET deadline_at = now() + interval '1 hour' WHERE id = ${id}`;
      expect(await statusOf(id)).toBe('disputed');
    });

    it('says nothing about a trade nobody ever disputed', async () => {
      const id = '00000000-0000-4000-8000-000000000031';
      await sql`
        INSERT INTO p2p.p2p_trades (
          id, offer_id, taker_id, maker_id, seller_id, buyer_id, asset, fiat_currency,
          amount, price, fiat_amount, method, status, deadline_at, escrowed_at
        ) VALUES (
          ${id}, ${OFFER}, ${BUYER}, ${SELLER}, ${SELLER}, ${BUYER}, 'USDT', 'USD',
          100, 1, 100, 'sepa', 'escrowed', now() + interval '15 minutes', now()
        )
      `;

      expect(await terminate(id)).toBeNull();
      expect(await statusOf(id)).toBe('cancelled');
    });
  });
});

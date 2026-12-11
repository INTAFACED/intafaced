import { truncatePayForTest } from './payment-events-test-reset.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SubMerchantError, SubMerchantService } from './submerchants.js';

/**
 * THE SUB-MERCHANT TREE, AND THE FENCE AROUND IT (§6.1 PayFac mode).
 *
 * ══ THE TEST THAT MATTERS ════════════════════════════════════════════════════
 *
 * A PARENT CANNOT READ A SIBLING SUBTREE. Everything else in this file exists to
 * defend that sentence and the three others like it: a node cannot read upward,
 * two unrelated trees cannot see each other, and no grant anybody can make
 * widens any of it. If the fence breaks, one payfac's merchant book becomes
 * readable by another payfac's sub-merchant — which is the whole risk of putting
 * many merchants in one tree in the first place.
 *
 * POSTGRES IS REAL, and it has to be. The ancestor walk is a recursive CTE, the
 * append-only guarantee is a TRIGGER, the non-blank reason is a CHECK, and
 * "one merchant per account" is a UNIQUE INDEX. An in-memory fake would have
 * none of the four and would pass against a schema nobody deploys.
 *
 * NO MONEY APPEARS ANYWHERE IN THIS FILE, and that is not an omission. This
 * slice moves no value: there is no ledger client, no amount, and no balance.
 * `feeBps` is a rate in basis points, an integer, and it is never arithmetic on
 * a sum here.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run database via `createTestDatabase` so schema-qualified
 * `pay.*` SQL stays on `pay`). Local without that env starts Testcontainers
 * `postgres:16-alpine`. Docker/PG down is a failed suite, not a green skip.
 * The admin URL is `TEST_DATABASE_URL`, not `TEST_DATABASE_URL_PAY`: creating a
 * database needs CREATEDB, which the per-service roles deliberately lack.
 */

const here = dirname(fileURLToPath(import.meta.url));

/** Every forward migration, in order — what production applies. */
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

/**
 * The rejection, typed. `.catch((e) => e as X)` widens the result, so a call
 * that WRONGLY RESOLVES reads as `undefined` on the next line instead of failing
 * where the mistake is. This fails at the call that did not throw.
 */
async function rejection<E>(promise: Promise<unknown>, kind: abstract new (...args: never[]) => E): Promise<E> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof kind) return err;
    throw err;
  }
  throw new Error(`expected ${kind.name}, but the call resolved`);
}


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
      `H8a: svc-pay submerchants is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('svc-pay sub-merchant trees PG-hard', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let trees: SubMerchantService;
  let seq = 0;

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    if (!db || !sql) throw new Error('H8a: svc-pay submerchants PG was not opened');
    await truncatePayForTest(sql, 'pay', `TRUNCATE pay.merchant_permission_events, pay.merchants RESTART IDENTITY CASCADE`);
    trees = new SubMerchantService(sql);
    seq = 0;
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  const account = () => `acct-${(seq += 1)}-${Math.random().toString(36).slice(2)}`;

  /** A top-level merchant — a tree of one, exactly what every merchant was before. */
  async function root(): Promise<{ merchantId: string; userId: string }> {
    const userId = account();
    const [row] = await sql<Array<{ id: string }>>`
      INSERT INTO pay.merchants (user_id, status, pricing)
      VALUES (${userId}, 'active', ${sql.json({ feeBps: 250 } as never)})
      RETURNING id
    `;
    if (!row) throw new Error('inserting a root merchant returned no row');
    return { merchantId: row.id, userId };
  }

  /** Onboard a child, as `actor`. */
  async function child(actorMerchantId: string, parentMerchantId: string, actorId = 'operator-user') {
    return trees.createSubMerchant({
      actorMerchantId,
      parentMerchantId,
      userId: account(),
      pricing: { feeBps: 150 },
      actorId,
      actorScope: 'pay:write',
    });
  }

  // ══ THE FENCE ═════════════════════════════════════════════════════════════

  describe('the subtree fence — what no permission can widen', () => {
    it('REFUSES A SIBLING SUBTREE — a parent cannot read the tree next to its own', async () => {
      const platform = await root();
      const left = await child(platform.merchantId, platform.merchantId);
      const right = await child(platform.merchantId, platform.merchantId);
      const rightChild = await child(platform.merchantId, right.id);

      // `left` and `right` are peers under one payfac. Neither is above the
      // other, so neither may read the other — nor anything beneath it.
      const peer = await rejection(trees.getSubMerchant(left.id, right.id), SubMerchantError);
      expect(peer.code).toBe('pay.merchant_not_found');

      const nephew = await rejection(trees.getSubMerchant(left.id, rightChild.id), SubMerchantError);
      expect(nephew.code).toBe('pay.merchant_not_found');

      const listing = await rejection(trees.listSubMerchants(left.id, right.id, 100), SubMerchantError);
      expect(listing.code).toBe('pay.merchant_not_found');
    });

    it('REFUSES UPWARD — a sub-merchant cannot read the parent that onboarded it', async () => {
      const platform = await root();
      const sub = await child(platform.merchantId, platform.merchantId);

      const upward = await rejection(trees.getSubMerchant(sub.id, platform.merchantId), SubMerchantError);
      expect(upward.code).toBe('pay.merchant_not_found');
    });

    it('REFUSES ANOTHER TREE ENTIRELY — two payfacs are invisible to each other', async () => {
      const one = await root();
      const two = await root();
      const twoSub = await child(two.merchantId, two.merchantId);

      expect((await rejection(trees.getSubMerchant(one.merchantId, two.merchantId), SubMerchantError)).code).toBe('pay.merchant_not_found');
      expect((await rejection(trees.getSubMerchant(one.merchantId, twoSub.id), SubMerchantError)).code).toBe('pay.merchant_not_found');
    });

    it('gives the SAME refusal for a merchant that does not exist as for one out of scope', async () => {
      // Otherwise the refusal is an oracle: a caller could probe uuids and learn
      // which ones are merchants somewhere else on the platform.
      const one = await root();
      const two = await root();

      const outOfScope = await rejection(trees.getSubMerchant(one.merchantId, two.merchantId), SubMerchantError);
      expect(outOfScope.code).toBe('pay.merchant_not_found');

      const ghost = '00000000-0000-4000-8000-000000000000';
      const absent = await rejection(trees.getSubMerchant(one.merchantId, ghost), SubMerchantError);
      expect(absent.code).toBe('pay.merchant_not_found');
      // Same words too (only the id the caller asked about differs).
      expect(outOfScope.message.replace(two.merchantId, '<id>')).toBe(absent.message.replace(ghost, '<id>'));
    });

  });

  // ══ ONBOARDING ════════════════════════════════════════════════════════════

  describe('onboarding a sub-merchant', () => {




    it('REFUSES A PARENT OUTSIDE THE ACTOR’S SUBTREE — you cannot onboard into someone else’s tree', async () => {
      const one = await root();
      const two = await root();

      const err = await rejection(
        trees.createSubMerchant({
          actorMerchantId: one.merchantId,
          parentMerchantId: two.merchantId,
          userId: account(),
          pricing: { feeBps: 150 },
          actorId: 'operator-user',
          actorScope: 'pay:write',
        }),
        SubMerchantError,
      );
      expect(err.code).toBe('pay.merchant_not_found');
    });




    it('the database refuses a merchant that is its own parent', async () => {
      const platform = await root();
      await expect(
        sql`UPDATE pay.merchants SET parent_merchant_id = ${platform.merchantId} WHERE id = ${platform.merchantId}`,
      ).rejects.toThrow(/merchants_parent_(not_self|no_cycle)/);
    });
  });

  // ══ WHAT AUTHORITY EXISTS AT ONBOARDING, AND WHAT DOES NOT ════════════════


  // ══ DELEGATION ════════════════════════════════════════════════════════════

  describe('granting and revoking', () => {


    it('REFUSES A LATERAL GRANT — one child never gets authority over another', async () => {
      const platform = await root();
      const left = await child(platform.merchantId, platform.merchantId);
      const right = await child(platform.merchantId, platform.merchantId);

      const err = await rejection(
        trees.grantPermission({
          actorMerchantId: platform.merchantId,
          granteeMerchantId: left.id,
          subjectMerchantId: right.id,
          area: 'payment',
          reason: 'consolidating support under one sibling',
          actorId: 'platform-user',
          actorScope: 'pay:write',
        }),
        SubMerchantError,
      );
      expect(err.code).toBe('pay.submerchant_grant_lateral');
      // And afterwards `left` still cannot so much as ASK about `right`: the
      // fence refuses before the permission question is reached, which is
      // stronger than the permission answering `false`.
      expect((await rejection(trees.holds(left.id, right.id, 'payment'), SubMerchantError)).code).toBe('pay.merchant_not_found');
    });


    it('REFUSES A GRANTEE OUTSIDE THE ACTOR’S SUBTREE — you cannot name a stranger', async () => {
      const one = await root();
      const two = await root();
      const oneSub = await child(one.merchantId, one.merchantId);

      const err = await rejection(
        trees.grantPermission({
          actorMerchantId: one.merchantId,
          granteeMerchantId: two.merchantId,
          subjectMerchantId: oneSub.id,
          area: 'payment',
          reason: 'handing my sub-merchant to another platform',
          actorId: 'one-user',
          actorScope: 'pay:write',
        }),
        SubMerchantError,
      );
      expect(err.code).toBe('pay.merchant_not_found');
    });




  });

  // ══ THE JOURNAL ═══════════════════════════════════════════════════════════


  // ══ LISTING ═══════════════════════════════════════════════════════════════

});

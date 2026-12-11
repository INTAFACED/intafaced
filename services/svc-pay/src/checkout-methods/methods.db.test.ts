import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import type { Principal } from '@intafaced/auth';
import type { CheckoutMethodRule, Context } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import type { MethodRails } from './catalogue.js';
import { checkoutMethodFor } from './methods.js';
import { createCheckoutMethodsRouter } from './router.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzleDir, file), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_checkout_methods_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const nid = () => randomUUID();
const principalOf = (userId: string, over: Partial<Principal> = {}): Principal => ({
  userId,
  sub: userId,
  sid: nid(),
  scopes: ['pay:read', 'pay:write'],
  mfa: true,
  tier: 'full',
  expiresAt: new Date(Date.now() + 600_000),
  ...over,
});
const ctxOf = (principal: Principal): Context => ({
  principal,
  service: null,
  region: 'DE',
  requestId: nid(),
  forwardedPrincipal: { raw: 'test-principal', signature: 'test-signature', region: 'DE' },
});


const CRYPTO_ONLY: MethodRails = new Map([['crypto', { countries: ['*'] }]]);


describe('the payment methods a hosted checkout offers (M-adv-payments-core-11, J-merchant-04 step 7)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: Sql;
  const owner = nid();
  const otherOwner = nid();
  const viewer = nid();
  const admin = nid();
  let merchant = '';
  let otherMerchant = '';
  let rails: MethodRails = CRYPTO_ONLY;

  const as = (userId: string, over: Partial<Principal> = {}) =>
    createCheckoutMethodsRouter({ sql, rails: () => rails }).createCaller(ctxOf(principalOf(userId, over)));

  const link = async (
    merchantId: string,
    amount: string | null,
    currency: string | null,
    over: { active?: boolean; expiresAt?: Date } = {},
  ) => {
    const token = `pl_${nid()}`;
    await sql`
      INSERT INTO pay.payment_links (merchant_id, token_hash, token_prefix, label, amount, currency, active, expires_at)
      VALUES (${merchantId}, ${createHash('sha256').update(token).digest('hex')}, ${token.slice(0, 8)}, 'TEST link', ${amount},
              ${currency}, ${over.active ?? true}, ${over.expiresAt ?? null})`;
    return token;
  };

  beforeAll(async () => {
    const opened = await openAdmin();
    adminStop = opened.stop;
    db = await createTestDatabase({ service: 'pay', url: opened.url, migrations });
    sql = db.sql;
    merchant = (
      await sql<
        Array<{ id: string }>
      >`INSERT INTO pay.merchants (user_id, kyb_status, status) VALUES (${owner}, 'approved', 'active') RETURNING id`
    )[0]!.id;
    otherMerchant = (
      await sql<
        Array<{ id: string }>
      >`INSERT INTO pay.merchants (user_id, kyb_status, status) VALUES (${otherOwner}, 'approved', 'active') RETURNING id`
    )[0]!.id;
    await sql`
      INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at)
      VALUES (${merchant}, ${viewer}, 'viewer', 'active', ${owner}, now()),
             (${merchant}, ${admin}, 'admin', 'active', ${owner}, now())`;
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });






  describe('the method a hosted checkout opens with', () => {
    const now = new Date();
    const setMethods = async (methods: CheckoutMethodRule[]) => {
      const current = await as(owner).merchantCheckoutMethods.get({});
      await as(owner).merchantCheckoutMethods.save({ requestId: nid(), expectedVersion: current.version, methods });
    };


    it('for a business that never saved and whose category leaves one method, the default offer decides', async () => {
      const limited = { categoryLimited: true };
      const usdt = await link(otherMerchant, '5', 'USDT');
      expect(await checkoutMethodFor(sql, CRYPTO_ONLY, { linkToken: usdt, geoCountry: 'DE' }, now, limited)).toBe('crypto');
      const eur = await link(otherMerchant, '5', 'EUR');
      await expect(checkoutMethodFor(sql, CRYPTO_ONLY, { linkToken: eur, geoCountry: 'DE' }, now, limited)).rejects.toMatchObject({
        code: 'pay.checkout_no_method',
      });
      await expect(checkoutMethodFor(sql, CRYPTO_ONLY, { linkToken: usdt, geoCountry: 'Germany' }, now, limited)).rejects.toMatchObject({
        code: 'pay.routing_input_missing',
      });
    });



  });
});

import { truncatePayForTest } from './payment-events-test-reset.js';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, beforeEach, afterAll, describe, it, expect } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { type AccountControlInput, type Context } from '@intafaced/contracts';
import { MerchantAccountControls, MerchantControlError } from './merchant-account-controls.js';
import { withPayoutLock, insertPayoutAdmission } from './payout-admission.js';
import type { IdentityOperationDecisionPort } from '@intafaced/contracts';
import { SESSION_SCOPES } from '@intafaced/auth';
const founders: [string, string] = [randomUUID(), randomUUID()];
function context(userId: string = founders[0]!, scopes: string[] = [...SESSION_SCOPES]): Context {
  return {
    principal: { userId, sub: userId, sid: randomUUID(), scopes, mfa: true, tier: 'full', expiresAt: new Date(Date.now() + 60000) },
    service: null,
    region: 'ID',
    requestId: randomUUID(),
  };
}
const migrationDir = new URL('../drizzle/', import.meta.url);
const migrations = readdirSync(migrationDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(new URL(f, migrationDir), 'utf8'));
describe('merchant founder controls real PostgreSQL', () => {
  let db: TestDatabase;
  let controls: MerchantAccountControls;
  let enabled: boolean;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'pay', migrations });
  }, 120_000);
  beforeEach(async () => {
    await truncatePayForTest(db.sql, 'pay', `TRUNCATE pay.account_control_audit,pay.account_control_requests,pay.merchants CASCADE`);
    enabled = true;
    controls = new MerchantAccountControls(db.sql, async (ctx) => {
      if (!enabled || !ctx.principal || !founders.includes(ctx.principal.userId)) throw new MerchantControlError('operator.denied');
      return ctx.principal.userId;
    });
  });
  afterAll(async () => {
    await db?.drop();
  }, 30_000);
  async function merchant(status = 'active') {
    const id = randomUUID();
    await db.sql`INSERT INTO pay.merchants(id,user_id,status) VALUES(${id},${randomUUID()},${status}::pay.merchant_status)`;
    return id;
  }
  function command(merchantId: string, action: 'restrict' | 'restore' = 'restrict', expectedVersion = '0'): AccountControlInput {
    return {
      requestId: randomUUID(),
      target: { area: 'merchant', merchantId },
      action,
      reason: 'Founder reviewed account policy',
      expectedVersion,
    };
  }
  async function preparedPayout(merchantId: string, port: IdentityOperationDecisionPort) {
    const settlementId = randomUUID(),
      userId = (await db.sql`SELECT user_id FROM pay.merchants WHERE id=${merchantId}`)[0]!.user_id as string;
    await db.sql`INSERT INTO pay.settlements(id,merchant_id,"window",asset_id,gross,fees,net,status) VALUES(${settlementId},${merchantId},'test-window','USDT','10','0','10','posted')`;
    return withPayoutLock(db.sql, settlementId, (connection) =>
      insertPayoutAdmission(
        connection,
        {
          settlement_id: settlementId,
          merchant_id: merchantId,
          merchant_user_id: userId,
          attempt: 0,
          business_id: settlementId,
          net: '10',
          asset_id: 'USDT',
          rail_id: 'crypto-native',
          destination_kind: 'crypto',
          destination_ref: '0x0000000000000000000000000000000000000f01',
          window: 'test-window',
        },
        async () => undefined,
        port,
      ),
    );
  }
  it('refused attempts by non-founders never push a founder change out of the history page', async () => {
    const id = await merchant();
    const target = { area: 'merchant' as const, merchantId: id };
    const real = await controls.change(context(), command(id));
    expect(real.outcome).toBe('changed');
    const outsider = context(randomUUID());
    for (let i = 0; i < 50; i++) expect((await controls.change(outsider, command(id))).outcome).toBe('refused');
    const page = await controls.history(context(), { target, limit: 50 });
    expect(page.some((row) => row.outcome === 'refused')).toBe(true);
    expect(page.map((row) => row.auditId)).toContain(real.auditId);
  });
  it('bounds unauthorized refusal rows across repeated requestIds, many accounts, concurrency and unknown targets', async () => {
    const id = await merchant();
    const target = { area: 'merchant' as const, merchantId: id };
    const ownRefusal = await controls.change(context(randomUUID()), command(id));
    expect(ownRefusal).toMatchObject({ outcome: 'refused', code: 'operator.denied', current: null });
    expect(await controls.history(context(), { target, limit: 50 })).toEqual([ownRefusal]);

    const restricted = await controls.change(context(), command(id));
    expect(restricted.outcome).toBe('changed');
    expect(await controls.history(context(), { target, limit: 50 })).toEqual([restricted, ownRefusal]);

    const repeater = context(randomUUID());
    const repeated = command(id);
    for (let i = 0; i < 10; i++) expect((await controls.change(repeater, repeated)).outcome).toBe('refused');
    for (let i = 0; i < 10; i++) expect((await controls.change(repeater, command(id))).outcome).toBe('refused');

    const burst = await Promise.all(Array.from({ length: 25 }, () => controls.change(context(randomUUID()), command(id))));
    expect(burst.every((row) => row.outcome === 'refused' && row.code === 'operator.denied' && row.current === null)).toBe(true);

    const ghostId = randomUUID();
    expect(await controls.change(context(randomUUID()), command(ghostId))).toMatchObject({
      outcome: 'refused',
      code: 'operator.denied',
      current: null,
    });
    expect(await db.sql`SELECT count(*)::int AS n FROM pay.account_control_audit WHERE merchant_id=${ghostId}`).toEqual([{ n: 0 }]);

    const ownerId = String((await db.sql`SELECT user_id FROM pay.merchants WHERE id=${id}`)[0]!.user_id);
    const ownerRefusal = await controls.change(context(ownerId), command(id));
    expect(ownerRefusal).toMatchObject({ outcome: 'refused', code: 'operator.denied', current: null });
    const historyAfterOwner = await controls.history(context(), { target, limit: 50 });
    expect(historyAfterOwner).toContainEqual(ownerRefusal);

    const auditRows = await db.sql`SELECT result FROM pay.account_control_audit WHERE merchant_id=${id}`;
    expect(auditRows.length).toBeLessThanOrEqual(12);

    for (const badReason of ['abc\u0000def', 'abc\uD800def']) {
      await expect(controls.change(context(randomUUID()), { ...command(id), reason: badReason })).rejects.toMatchObject({
        code: 'invalid.reason',
      });
      await expect(controls.change(context(randomUUID()), { ...command(ghostId), reason: badReason })).rejects.toMatchObject({
        code: 'invalid.reason',
      });
    }

    const tiny = await controls.history(context(), { target, limit: 1 });
    expect(tiny.map((row) => row.auditId)).toEqual([restricted.auditId]);
    const small = await controls.history(context(), { target, limit: 5 });
    expect(small).toHaveLength(5);
    expect(small.map((row) => row.auditId)).toContain(restricted.auditId);
    expect(small.some((row) => row.outcome === 'refused')).toBe(true);
  });
  it('history still prioritizes founder changes even when pre-existing unauthorized refusal rows exceed the page limit', async () => {
    const id = await merchant();
    const target = { area: 'merchant' as const, merchantId: id };
    const real = await controls.change(context(), command(id));
    expect(real.outcome).toBe('changed');
    for (let i = 0; i < 60; i++) {
      const actorId = randomUUID();
      const requestId = randomUUID();
      const auditId = randomUUID();
      const refused = {
        auditId,
        requestId,
        target,
        action: 'restrict',
        reason: 'Pre-existing flood row',
        occurredAt: new Date().toISOString(),
        outcome: 'refused',
        changed: false,
        actorUserId: actorId,
        code: 'operator.denied',
        current: null,
      };
      await db.sql`INSERT INTO pay.account_control_audit(id,request_id,actor_user_id,merchant_id,fingerprint,result) VALUES(${auditId},${requestId},${actorId},${id},'flood',${db.sql.json(refused)})`;
    }
    const page = await controls.history(context(), { target, limit: 50 });
    expect(page).toHaveLength(50);
    expect(page.map((row) => row.auditId)).toContain(real.auditId);
    expect(page.some((row) => row.outcome === 'refused')).toBe(true);
  });
});

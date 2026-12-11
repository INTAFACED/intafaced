import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import type { Principal } from '@intafaced/auth';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { Context } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { createFounderAuthority } from '../founder-authority.js';
import { MemoryDisputeCaseStore } from '../fraud/dispute-case.js';
import { createMerchantOpsRouter, type MerchantOpsDeps } from './router.js';
import { signPayload } from '../rails/webhook-signature.js';
import type { WebhookResolver } from '../webhook-url-guard.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const id = () => randomUUID();
const operatorId = id();
const ADDRESS = '0x000000000000000000000000000000000000dEaD';
const SECRET_MARK = 'founder-only-audit-secret-do-not-show';
const KYB_REASON = 'INTERNAL: sanctions near-miss reviewed by Dana';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('pay_portal_gap')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const principalOf = (userId: string, over: Partial<Principal> = {}): Principal =>
  ({
    userId,
    sub: userId,
    sid: id(),
    scopes: ['pay:read', 'pay:write', 'pay:payout'],
    mfa: true,
    tier: 'full',
    expiresAt: new Date(Date.now() + 600_000),
    ...over,
  }) as Principal;

describe('merchant portal activity, exports, and webhooks (Postgres)', () => {
  let stop = async () => undefined as void;
  let db: TestDatabase | undefined;
  let sql!: Sql;
  const userA = id();
  const userB = id();
  const viewerId = id();
  const developerId = id();
  const financeId = id();
  let merchantA = '';
  let merchantB = '';
  let settlementA = '';
  let paymentB = '';
  const disputes = new MemoryDisputeCaseStore();
  const ledger = {
    async balances(ownerType: 'module', ownerId: string) {
      return [
        {
          account: { ownerType, ownerId, assetId: 'USDT', kind: 'available' as const, purpose: undefined },
          accountId: `${ownerId}:USDT`,
          amount: parseAmount(ownerId.includes(':proceeds:') ? '40' : '15'),
        },
      ];
    },
  };

  const founderAuthority = createFounderAuthority({
    identityUrl: 'https://identity.invalid',
    serviceSecret: 's'.repeat(32),
    fetcher: (async () => new Response('{}', { status: 403 })) as typeof fetch,
  });

  const build = (over: Partial<MerchantOpsDeps> = {}) =>
    createMerchantOpsRouter({
      sql,
      founderAuthority,
      disputes,
      exportKick: () => undefined,
      ledger,
      webhooksAllowLocalHttp: true,
      webhookRetry: { maxPerWindow: 2, windowMs: 60_000 },
      webhookSettings: { endpointCap: 20, overlapMaxSeconds: 600, resendWindowSeconds: 86_400, retryScheduleSeconds: [5, 10] },
      ...over,
    });

  const as = (userId: string, over: Partial<Principal> = {}, deps?: Partial<MerchantOpsDeps>) =>
    build(deps).createCaller({ principal: principalOf(userId, over), service: null, region: 'DE', requestId: id() } satisfies Context);

  async function refusal(fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (e) {
      const err = e as { code: string; message: string; cause?: { code?: string } };
      return { code: err.code, message: err.message, cause: err.cause?.code };
    }
    throw new Error('expected a refusal');
  }

  beforeAll(async () => {
    const admin = await openAdmin();
    stop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
    merchantA = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${userA}) RETURNING id`)[0]!.id;
    merchantB = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${userB}) RETURNING id`)[0]!.id;
    for (const [user, role] of [
      [viewerId, 'viewer'],
      [developerId, 'developer'],
      [financeId, 'finance'],
    ] as const) {
      await sql`
        INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at)
        VALUES (${merchantA}, ${user}, ${role}, 'active', ${userA}, now())`;
    }
    const paymentA = (
      await sql<Array<{ id: string }>>`
        INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status)
        VALUES (${merchantA}, '10', 'USDT', 'crypto', 'crypto-native', ${'ref-' + id()}, 'captured'::pay.payment_status) RETURNING id`
    )[0]!.id;
    await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentA}, 'created', ${sql.json({ amount: '10', actorUserId: userA })})`;
    await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentA}, 'refunded', ${sql.json({ amount: '1.25' })})`;
    await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentA}, 'refunded', ${sql.json({})})`;
    paymentB = (
      await sql<Array<{ id: string }>>`
        INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status)
        VALUES (${merchantB}, '99', 'USDT', 'crypto', 'crypto-native', ${'ref-' + id()}, 'captured'::pay.payment_status) RETURNING id`
    )[0]!.id;
    await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentB}, 'created', ${sql.json({ amount: '99' })})`;
    settlementA = (
      await sql<Array<{ id: string }>>`
        INSERT INTO pay.settlements (merchant_id, "window", asset_id, gross, fees, net, status, payout_method, payout_ref)
        VALUES (${merchantA}, '2026-10-01', 'USDT', '10', '1', '9', 'paid_out'::pay.settlement_status, 'crypto-native', ${ADDRESS})
        RETURNING id`
    )[0]!.id;
    await sql`
      INSERT INTO pay.settlements (merchant_id, "window", asset_id, gross, fees, net, status)
      VALUES (${merchantB}, '2026-10-01', 'USDT', '99', '1', '98', 'posted'::pay.settlement_status)`;
    await sql`
      INSERT INTO pay.control_payout_approvals (
        merchant_id, settlement_id, asset_code, amount, rail_id, destination_kind, destination_ref, payload_hash,
        founder_required, maker_user_id, expires_at
      ) VALUES (
        ${merchantA}, ${settlementA}, 'USDT', '9', 'crypto-native', 'crypto', ${ADDRESS}, ${'sha256:' + 'ab'.repeat(32)},
        false, ${userA}, ${new Date(Date.now() + 86_400_000)}
      )`;
    await sql`
      INSERT INTO pay.merchant_kyb_events (merchant_id, from_status, to_status, reason, actor_id, actor_scope)
      VALUES (${merchantA}, 'none', 'pending', ${KYB_REASON}, ${userA}, 'pay:write')`;
    await sql`
      INSERT INTO pay.merchant_kyb_events (merchant_id, from_status, to_status, reason, actor_id, actor_scope)
      VALUES (${merchantA}, 'pending', 'approved', 'operator review', ${operatorId}, 'operator')`;
    await sql`
      INSERT INTO pay.control_audit (scope, scope_id, merchant_id, kind, outcome, actor_id, reason, after)
      VALUES ('merchant', ${merchantA}, ${merchantA}, 'payout.destination_read', 'ok', ${userA}, 'founder read', ${sql.json({ secret: SECRET_MARK })})`;
    disputes.open({ disputeId: 'dp-gap-a', paymentId: paymentA, merchantId: merchantA, amount: '10', assetId: 'USDT', reasonCode: '4853' });
    disputes.open({ disputeId: 'dp-gap-b', paymentId: paymentB, merchantId: merchantB, amount: '99', assetId: 'USDT', reasonCode: '4853' });
    await sql`
      INSERT INTO pay.control_pricing_rules (layer, scope_id, asset_code, bands, rounding_beneficiary, version, created_by)
      VALUES ('merchant', ${merchantA}, 'USDT', '[{"fromAmount":"0","feeBps":250}]'::jsonb, 'platform', 1, ${userA})`;
    await sql`
      INSERT INTO pay.control_pricing_snapshots (
        subject_kind, subject_id, merchant_id, asset_code, applied_layer, rule_id, rule_chain, base_amount,
        monthly_volume_before, band_from, fee_bps, rounding_beneficiary, rounding_mode, bps_fee, fee_before_clamp, fee, spread
      )
      SELECT 'payment', ${paymentA}, ${merchantA}, 'USDT', 'merchant', r.id, '[]'::jsonb, 10, 0, 0, 250, 'platform', 'ceil', 0.25, 0.25, 0.25, 0.01
        FROM pay.control_pricing_rules r
       WHERE r.scope_id = ${merchantA}`;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await stop();
  });







  it('J-developer-10 #1 #2 #3: https required, private names refused, the cap is the owner value, subscriptions stored', async () => {
    const privateName: WebhookResolver = async (host) =>
      host === 'private-receiver.example.com' ? [{ address: '10.20.30.40', family: 4 }] : [{ address: '93.184.216.34', family: 4 }];
    const dev = as(developerId, {}, { webhookResolver: privateName });
    const https = await refusal(() =>
      dev.merchantOps.webhooks.create({ url: 'http://receiver.example.com/hook', eventTypes: ['payment.captured'] }),
    );
    expect(https.cause).toBe('pay.webhook_url_https_required');
    const resolvesPrivate = await refusal(() =>
      dev.merchantOps.webhooks.create({ url: 'https://private-receiver.example.com/hook', eventTypes: ['payment.captured'] }),
    );
    expect(resolvesPrivate.cause).toBe('pay.webhook_url_private');
    const literal = await refusal(() =>
      dev.merchantOps.webhooks.create({ url: 'https://192.168.1.5/hook', eventTypes: ['payment.captured'] }),
    );
    expect(literal.cause).toBe('pay.webhook_url_private');
    const noTypes = await refusal(() => dev.merchantOps.webhooks.create({ url: 'https://receiver.example.com/a', eventTypes: [] }));
    expect(noTypes.cause).toBe('pay.webhook_event_types_required');
    const badType = await refusal(() =>
      dev.merchantOps.webhooks.create({ url: 'https://receiver.example.com/a', eventTypes: ['pay.payment.captured.v1'] }),
    );
    expect(badType.cause).toBe('pay.webhook_event_type_unknown');

    const blank = await refusal(() =>
      as(developerId, {}, { webhookResolver: privateName, webhookSettings: {} }).merchantOps.webhooks.create({
        url: 'https://receiver.example.com/blank',
        eventTypes: ['payment.captured'],
      }),
    );
    expect(blank.cause).toBe('pay.webhook_endpoint_cap_unset');

    const active = await sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM pay.merchant_webhook_endpoints WHERE merchant_id = ${merchantA} AND status = 'active'`;
    const capped = as(developerId, {}, { webhookResolver: privateName, webhookSettings: { endpointCap: active[0]!.n + 1 } });
    const created = (await capped.merchantOps.webhooks.create({
      url: 'https://receiver.example.com/two-types',
      eventTypes: ['payment.refunded', 'payment.authorized', 'payment.refunded'],
    })) as { endpoint: { id: string; eventTypes: string[] } };
    expect(created.endpoint.eventTypes).toEqual(['payment.authorized', 'payment.refunded']);
    const full = await refusal(() =>
      capped.merchantOps.webhooks.create({ url: 'https://receiver.example.com/over', eventTypes: ['payment.captured'] }),
    );
    expect(full.cause).toBe('pay.webhook_endpoint_cap_reached');
    await dev.merchantOps.webhooks.disable({ endpointId: created.endpoint.id });
  });

  it('J-developer-10 #4 #6: the catalogue names public types only, the guide publishes a vector the delivery code signs', async () => {
    const dev = as(developerId, {}, { webhookSettings: { toleranceSeconds: 300, senderIps: ['127.0.0.1'] } });
    const catalogue = (await dev.merchantOps.webhooks.catalogue({})) as {
      events: Array<{ type: string; payloadSchema: unknown }>;
      ordering: string;
      duplicates: string;
    };
    expect(catalogue.events.map((e) => e.type)).toEqual(['payment.authorized', 'payment.captured', 'payment.refunded', 'payment.failed']);
    expect(JSON.stringify(catalogue)).not.toMatch(/pay\.payment\.|\.v1|nats|svc-/i);
    expect(catalogue.ordering).toMatch(/out of order/);
    expect(catalogue.duplicates).toMatch(/same id/);
    const guide = (await dev.merchantOps.webhooks.guide({})) as {
      toleranceSeconds: number | null;
      senderIps: string[] | null;
      vector: { secret: string; timestamp: string; body: string; signature: string };
    };
    expect(guide.toleranceSeconds).toBe(300);
    expect(guide.senderIps).toEqual(['127.0.0.1']);
    expect(guide.vector.signature).toBe(signPayload(guide.vector.secret, guide.vector.timestamp, guide.vector.body));
    expect(guide.vector.signature).not.toBe(
      signPayload(guide.vector.secret, guide.vector.timestamp, guide.vector.body.replace('10.00', '99.00')),
    );
    const blank = (await as(developerId, {}, { webhookSettings: {} }).merchantOps.webhooks.guide({})) as {
      toleranceSeconds: number | null;
      senderIps: string[] | null;
    };
    expect(blank).toMatchObject({ toleranceSeconds: null, senderIps: null });
  });

  it('J-developer-10 #5: a roll with overlap keeps the old secret until its end; a blank maximum refuses overlap above zero', async () => {
    const dev = as(developerId);
    const created = (await dev.merchantOps.webhooks.create({
      url: 'http://localhost:9/overlap-hook',
      eventTypes: ['payment.captured'],
    })) as {
      endpoint: { id: string };
      secret: string;
    };
    const blank = await refusal(() =>
      as(developerId, {}, { webhookSettings: {} }).merchantOps.webhooks.rotateSecret({
        endpointId: created.endpoint.id,
        requestId: id(),
        overlapSeconds: 60,
      }),
    );
    expect(blank.cause).toBe('pay.webhook_overlap_max_unset');
    const now = (await as(developerId, {}, { webhookSettings: {} }).merchantOps.webhooks.rotateSecret({
      endpointId: created.endpoint.id,
      requestId: id(),
      overlapSeconds: 0,
    })) as { rotated: boolean; secret: string };
    expect(now.rotated).toBe(true);
    const tooLong = await refusal(() =>
      dev.merchantOps.webhooks.rotateSecret({ endpointId: created.endpoint.id, requestId: id(), overlapSeconds: 601 }),
    );
    expect(tooLong.cause).toBe('pay.webhook_overlap_too_long');
    const rolled = (await dev.merchantOps.webhooks.rotateSecret({
      endpointId: created.endpoint.id,
      requestId: id(),
      overlapSeconds: 120,
    })) as {
      secret: string;
      endpoint: { previousSecretUntil: string | null };
    };
    expect(rolled.endpoint.previousSecretUntil).not.toBeNull();
    const stored = await sql<Array<{ signing_secret: string; previous_signing_secret: string | null; until_s: number }>>`
      SELECT signing_secret, previous_signing_secret, extract(epoch FROM previous_secret_until - now())::int AS until_s
        FROM pay.merchant_webhook_endpoints WHERE id = ${created.endpoint.id}`;
    expect(stored[0]).toMatchObject({ signing_secret: rolled.secret, previous_signing_secret: now.secret });
    expect(stored[0]!.until_s).toBeGreaterThan(100);
    expect(stored[0]!.until_s).toBeLessThanOrEqual(120);
  });

  it('J-developer-10 #10: resend inside the window, refused outside it or blank; recover missed events; attempts read', async () => {
    const dev = as(developerId, {}, { webhookRetry: { maxPerWindow: 50, windowMs: 60_000 } });
    const created = (await dev.merchantOps.webhooks.create({
      url: 'http://localhost:9/resend-hook',
      eventTypes: ['payment.captured'],
    })) as {
      endpoint: { id: string };
    };
    const insert = async (status: string, ageSeconds: number) =>
      (
        await sql<Array<{ id: string }>>`
          INSERT INTO pay.merchant_webhook_deliveries (id, endpoint_id, merchant_id, event_id, event_type, payload, status, attempts, created_at)
          VALUES (${id()}, ${created.endpoint.id}, ${merchantA}, ${'evt-' + id()}, 'payment.captured', ${sql.json({ ok: true })}, ${status}, 1,
                  now() - make_interval(secs => ${ageSeconds}))
          RETURNING id`
      )[0]!.id;
    const delivered = await insert('delivered', 10);
    const old = await insert('failed', 2 * 86_400);
    const missedA = await insert('dead', 30);
    const missedB = await insert('failed', 20);
    const pending = await insert('pending', 5);

    const resend = (await dev.merchantOps.webhooks.deliveries.retry({ requestId: id(), deliveryId: delivered })) as {
      retried: boolean;
      delivery: { status: string };
    };
    expect(resend).toMatchObject({ retried: true, delivery: { status: 'pending' } });
    const outside = await refusal(() => dev.merchantOps.webhooks.deliveries.retry({ requestId: id(), deliveryId: old }));
    expect(outside.cause).toBe('pay.webhook_resend_outside_window');
    const queued = await refusal(() => dev.merchantOps.webhooks.deliveries.retry({ requestId: id(), deliveryId: pending }));
    expect(queued.cause).toBe('pay.webhook_resend_already_queued');
    const blank = await refusal(() =>
      as(developerId, {}, { webhookSettings: {} }).merchantOps.webhooks.deliveries.retry({ requestId: id(), deliveryId: missedA }),
    );
    expect(blank.cause).toBe('pay.webhook_resend_window_unset');

    const wide = as(
      developerId,
      {},
      {
        webhookRetry: { maxPerWindow: 50, windowMs: 60_000 },
        webhookSettings: { resendWindowSeconds: 86_400 },
      },
    );
    const tooOld = await refusal(() =>
      wide.merchantOps.webhooks.deliveries.recover({
        requestId: id(),
        endpointId: created.endpoint.id,
        since: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      }),
    );
    expect(tooOld.cause).toBe('pay.webhook_resend_outside_window');
    const requestId = id();
    const since = new Date(Date.now() - 3_600_000).toISOString();
    const recovered = await wide.merchantOps.webhooks.deliveries.recover({ requestId, endpointId: created.endpoint.id, since });
    expect(recovered).toEqual({ recovered: true, queued: 2 });
    expect(await wide.merchantOps.webhooks.deliveries.recover({ requestId, endpointId: created.endpoint.id, since })).toEqual({
      recovered: false,
      queued: 2,
    });
    const after = await sql<Array<{ id: string; status: string; resend_request_id: string | null }>>`
      SELECT id, status, resend_request_id::text FROM pay.merchant_webhook_deliveries WHERE id IN (${missedA}, ${missedB}, ${old})`;
    const byId = new Map(after.map((r) => [r.id, r]));
    expect(byId.get(missedA)).toMatchObject({ status: 'pending', resend_request_id: requestId });
    expect(byId.get(missedB)).toMatchObject({ status: 'pending', resend_request_id: requestId });
    expect(byId.get(old)).toMatchObject({ status: 'failed', resend_request_id: null });

    await sql`
      INSERT INTO pay.merchant_webhook_attempts (delivery_id, merchant_id, attempt_no, started_at, finished_at, outcome, status_code, error)
      VALUES (${delivered}, ${merchantA}, 1, now() - interval '2 seconds', now() - interval '1 second', 'failed', 500, 'HTTP 500')`;
    const attempts = (await dev.merchantOps.webhooks.deliveries.attempts({ deliveryId: delivered })) as {
      attempts: Array<{ attemptNo: number; outcome: string; statusCode: number | null; durationMs: number }>;
    };
    expect(attempts.attempts).toEqual([expect.objectContaining({ attemptNo: 1, outcome: 'failed', statusCode: 500, durationMs: 1000 })]);
    const foreign = await refusal(() => as(userB).merchantOps.webhooks.deliveries.attempts({ deliveryId: delivered }));
    const ghost = await refusal(() => as(userB).merchantOps.webhooks.deliveries.attempts({ deliveryId: id() }));
    expect(foreign).toEqual(ghost);
    const policy = await dev.merchantOps.webhooks.policy({});
    expect(policy).toMatchObject({ retryScheduleSeconds: [5, 10], resendWindowSeconds: 86_400, endpointCap: 20 });
    expect(await as(developerId, {}, { webhookSettings: {} }).merchantOps.webhooks.policy({})).toMatchObject({
      retryScheduleSeconds: null,
      resendWindowSeconds: null,
      endpointCap: null,
    });
  });

});

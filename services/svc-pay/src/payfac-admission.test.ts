import { truncatePayForTest } from './payment-events-test-reset.js';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, beforeEach, afterAll, describe, it, expect } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { SESSION_SCOPES } from '@intafaced/auth';
import {
  encodePrincipal,
  signPrincipalHeader,
  type Context,
  type IdentityOperationDecisionPort,
  type IdentityOperationIntent,
} from '@intafaced/contracts';
import { PayService } from './payment-service.js';
import { SubMerchantService } from './submerchants.js';
import { createPayRouter } from './router.js';
import type { UserMoneyService } from './user-money-service.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { createPayfacAuthorityGuard, drainPayfacPermissionIntents } from './payfac-authority.js';
import { registerPublicPayRest } from './public-rest.js';
import { payLedgerOver } from './ledger-client.js';
const dir = new URL('../drizzle/', import.meta.url);
const migrations = readdirSync(dir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(new URL(f, dir), 'utf8'));
// Real-PostgreSQL admission races can exceed the 5 s default under CI load.
describe('PayFac original credential admission real PostgreSQL', { timeout: 30_000 }, () => {
  let db: TestDatabase, trees: SubMerchantService, pay: PayService;
  let ledger: MemoryLedger;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'pay', migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);
  beforeEach(async () => {
    await truncatePayForTest(db.sql, 'pay', `TRUNCATE pay.merchants CASCADE`);
    trees = new SubMerchantService(db.sql);
    ledger = new MemoryLedger();
  });
  async function node(parentId?: string) {
    const id = randomUUID(),
      userId = randomUUID();
    await db.sql`INSERT INTO pay.merchants(id,user_id,parent_merchant_id,status,pricing) VALUES(${id},${userId},${parentId ?? null},'active','{"feeBps":0}')`;
    return { id, userId };
  }
  function caller(userId: string, identity: IdentityOperationDecisionPort, apiKeyId?: string) {
    const rails = new RailRegistry([
      new CardSandboxAdapter({ secret: 'payfac-sandbox-secret-at-least-32-characters', toleranceSeconds: 300 }),
    ]);
    const destinations = memoryPayoutDestinations();
    pay = new PayService(db.sql, payLedgerOver(ledger), rails, {
      identityOperationAdmission: identity,
      identityAuthorityGuard: createPayfacAuthorityGuard(trees),
      payoutDestinations: destinations,
    });
    const ctx: Context = {
      principal: {
        userId,
        sub: userId,
        sid: randomUUID(),
        ...(apiKeyId ? { kid: apiKeyId } : {}),
        scopes: [...SESSION_SCOPES, 'pay:read', 'pay:write', 'pay:refund', 'pay:payout'],
        mfa: !apiKeyId,
        tier: 'full',
        expiresAt: new Date(Date.now() + 60000),
      },
      service: null,
      region: 'DE',
      requestId: randomUUID(),
    };
    return createPayRouter(pay, rails, {} as UserMoneyService, trees, destinations).createCaller(ctx);
  }
  it.each([
    ['root', false],
    ['root', true],
    ['event', false],
    ['event', true],
  ] as const)('preserves legitimate %s authority over a child, API key=%s', async (proof, apiKey) => {
    const root = await node(),
      middle = await node(root.id),
      child = await node(middle.id);
    const actor = proof === 'root' ? root : middle;
    if (proof === 'event')
      await trees.grantPermission({
        actorMerchantId: root.id,
        granteeMerchantId: middle.id,
        subjectMerchantId: child.id,
        area: 'payment',
        reason: 'Operate child payments',
        actorId: root.userId,
        actorScope: 'pay:write',
      });
    if (proof === 'event')
      await trees.grantPermission({
        actorMerchantId: root.id,
        granteeMerchantId: middle.id,
        subjectMerchantId: child.id,
        area: 'settlement.payout',
        reason: 'Operate child payouts',
        actorId: root.userId,
        actorScope: 'pay:write',
      });
    const kinds: string[] = [];
    const keyId = apiKey ? randomUUID() : undefined;
    const api = caller(
      actor.userId,
      {
        decide: async ({ intent }) => {
          kinds.push(intent.operation.kind);
          expect(intent.operation.userId).toBe(child.userId);
          expect(intent.authority).toMatchObject({
            kind: 'payfac_credential',
            subject: { userId: actor.userId, credential: apiKey ? { kind: 'api_key', apiKeyId: keyId } : { kind: 'session' } },
            proof: { kind: proof === 'root' ? 'root_relation' : 'explicit_grant', actorMerchantId: actor.id, subjectMerchantId: child.id },
          });
          return {
            status: 'granted',
            intent,
            grantId: randomUUID(),
            identityVersion: '0',
            decidedAt: new Date().toISOString(),
          };
        },
      },
      keyId,
    );
    const payment = await api.payment.create({
      requestId: randomUUID(),
      merchantId: child.id,
      amount: '8',
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    expect(payment.merchantId).toBe(child.id);
    expect((await api.payment.authorize({ paymentId: payment.id })).status).toBe('authorized');
    expect((await api.payment.capture({ paymentId: payment.id })).status).toBe('captured');
    const settlement = await pay.settleWindow({
      merchantId: child.id,
      window: 'payfac-four-doors',
      assetId: 'USDT',
      from: new Date(0),
      to: new Date(Date.now() + 60000),
    });
    await pay.destinationBook().seedVerified({
      merchantId: child.id,
      railId: 'card-sandbox',
      kind: 'bank',
      ref: 'DE89370400440532013000',
    });
    const payout = {
      settlementId: settlement.id,
      railId: 'card-sandbox',
    };
    // A key that was created with pay:payout explicitly may pay out (D-145). It still cannot name a destination.
    expect((await api.settlement.payout(payout)).status).toBe('paid_out');
    expect(kinds).toEqual(['payment.create', 'payment.authorize', 'payment.capture', 'payout']);
    expect(ledger.reconcile()).toEqual({ ok: true });
  });
  async function delegation() {
    const root = await node(),
      middle = await node(root.id),
      child = await node(middle.id);
    const input = {
      actorMerchantId: root.id,
      granteeMerchantId: middle.id,
      subjectMerchantId: child.id,
      area: 'payment',
      reason: 'Operate child payments',
      actorId: root.userId,
      actorScope: 'pay:write',
    };
    const grant = await trees.grantPermission(input);
    return { root, middle, child, input, grant };
  }
  it('signed merchant REST preserves an explicitly delegated API key on create, authorize and capture', async () => {
    const d = await delegation();
    const keyId = randomUUID(),
      kinds: string[] = [];
    caller(
      d.middle.userId,
      {
        decide: async ({ intent }) => {
          kinds.push(intent.operation.kind);
          expect(intent.authority).toMatchObject({
            kind: 'payfac_credential',
            subject: { userId: d.middle.userId, credential: { kind: 'api_key', apiKeyId: keyId } },
            proof: { kind: 'explicit_grant', grantEventId: d.grant.id, grantSequence: d.grant.seq },
          });
          return { status: 'granted', intent, grantId: randomUUID(), identityVersion: '0', decidedAt: new Date().toISOString() };
        },
      },
      keyId,
    );
    const app = Fastify({ logger: false }),
      secret = 'payfac-rest-edge-secret-at-least-32-characters';
    await registerPublicPayRest(app, { pay, trees, serviceName: 'svc-pay', edgeSecret: secret });
    const raw = encodePrincipal({
      userId: d.middle.userId,
      sub: d.middle.userId,
      sid: randomUUID(),
      kid: keyId,
      key_env: 'sandbox',
      scopes: ['pay:read', 'pay:write'],
      tier: 'full',
      mfa: false,
      expiresAt: new Date(Date.now() + 60000),
    });
    const headers = {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, secret, 'DE'),
      'x-intafaced-region': 'DE',
      'content-type': 'application/json',
    };
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/v1/payments',
        headers: { ...headers, 'idempotency-key': 'delegated-create' },
        payload: {
          merchantId: d.child.id,
          amount: '8',
          assetId: 'USDT',
          method: 'card',
          railAdapter: 'card-sandbox',
          instrument: { kind: 'card', token: 'tok_ok' },
        },
      });
      expect(created.statusCode, created.body).toBe(200);
      const id = created.json().id;
      for (const action of ['authorize', 'capture'] as const) {
        const result = await app.inject({
          method: 'POST',
          url: `/v1/payments/${id}/${action}`,
          headers: { ...headers, 'idempotency-key': `delegated-${action}` },
          payload: {},
        });
        if (action === 'capture') {
          // The delegated key is sandbox, so capture is admitted and then refused
          // before the ledger. The credential still reaches the capture grant.
          expect(result.statusCode, result.body).toBe(403);
          expect(result.json().error.code).toBe('pay.sandbox_live_account_refused');
        } else {
          expect(result.statusCode, result.body).toBe(200);
          expect(result.json().status).toBe('authorized');
        }
      }
      expect(kinds).toEqual(['payment.create', 'payment.authorize', 'payment.capture']);
      expect(ledger.reconcile()).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });
  it('permission cutoff waits for the actual in-flight grant guard before cancelling a lost acknowledgement', async () => {
    const d = await delegation();
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    let grants = 0;
    const identity: IdentityOperationDecisionPort = {
      decide: async ({ mode, intent }) => {
        if (mode === 'grant') {
          grants++;
          enter();
          await barrier;
          return { status: 'unavailable', code: 'authority.unavailable' };
        }
        return { status: 'cancelled', intent, code: 'admission.cancelled', decidedAt: new Date().toISOString() };
      },
    };
    const api = caller(d.middle.userId, identity);
    const request = {
      requestId: randomUUID(),
      merchantId: d.child.id,
      amount: '8',
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    };
    const creation = expect(api.payment.create(request)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await entered;
    const writer = new SubMerchantService(db.sql, (tx, current) => drainPayfacPermissionIntents(tx, current, identity));
    const revocation = writer.revokePermission({ ...d.input, reason: 'Cut off in-flight delegated permission' });
    try {
      let blocked = false;
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        const [row] =
          await db.sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FOR UPDATE%'`;
        if (Number(row?.count ?? 0) > 0) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(blocked).toBe(true);
      expect(await trees.holds(d.middle.id, d.child.id, 'payment')).toBe(true);
    } finally {
      release();
    }
    await creation;
    expect((await revocation).action).toBe('revoke');
    await expect(pay.createPayment({ ...request, amount: parseAmount('8') })).rejects.toMatchObject({
      code: 'pay.identity_admission_denied',
    });
    expect(grants).toBe(1);
    expect(await db.sql`SELECT id FROM pay.payments`).toHaveLength(0);
    expect(await db.sql`SELECT kind FROM pay.payment_admission_outcomes WHERE kind='identity_cancelled'`).toHaveLength(1);
  });
  it.each(['cancelled', 'granted'] as const)(
    'payout permission cutoff resolves an original marked payout as %s before recovery',
    async (outcome) => {
      const d = await delegation();
      const payoutPermission = { ...d.input, area: 'settlement.payout', reason: 'Operate child payouts' };
      await trees.grantPermission(payoutPermission);
      let payoutGrants = 0;
      const identity: IdentityOperationDecisionPort = {
        decide: async ({ mode, intent }) => {
          if (intent.operation.kind === 'payout') {
            if (mode === 'grant') {
              payoutGrants++;
              return { status: 'unavailable', code: 'authority.unavailable' };
            }
            return outcome === 'cancelled'
              ? { status: 'cancelled', intent, code: 'admission.cancelled', decidedAt: new Date().toISOString() }
              : { status: 'granted', intent, grantId: randomUUID(), identityVersion: '0', decidedAt: new Date().toISOString() };
          }
          return { status: 'granted', intent, grantId: randomUUID(), identityVersion: '0', decidedAt: new Date().toISOString() };
        },
      };
      const api = caller(d.middle.userId, identity);
      const payment = await api.payment.create({
        requestId: randomUUID(),
        merchantId: d.child.id,
        amount: '8',
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      });
      await api.payment.authorize({ paymentId: payment.id });
      await api.payment.capture({ paymentId: payment.id });
      const settlement = await pay.settleWindow({
        merchantId: d.child.id,
        window: 'pending-payfac-payout',
        assetId: 'USDT',
        from: new Date(0),
        to: new Date(Date.now() + 60000),
      });
      const request = {
        settlementId: settlement.id,
        railId: 'card-sandbox',
      };
      await pay.destinationBook().seedVerified({
        merchantId: d.child.id,
        railId: 'card-sandbox',
        kind: 'bank',
        ref: 'DE89370400440532013000',
      });
      await expect(api.settlement.payout(request)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
      await expect(trees.revokePermission({ ...payoutPermission, reason: 'Cut off child payouts' })).rejects.toMatchObject({
        code: 'pay.identity_admission_unavailable',
      });
      const writer = new SubMerchantService(db.sql, (tx, current) => drainPayfacPermissionIntents(tx, current, identity));
      await writer.revokePermission({ ...payoutPermission, reason: 'Cut off child payouts' });
      await expect(api.settlement.payout(request)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      if (outcome === 'cancelled') {
        await expect(pay.payoutSettlement(request)).rejects.toMatchObject({ code: 'pay.identity_admission_denied' });
        expect(await db.sql`SELECT kind FROM pay.payout_outcomes WHERE kind='identity_cancelled'`).toHaveLength(1);
        expect(await db.sql`SELECT kind FROM pay.payout_outcomes WHERE kind IN('rail_accepted','settled')`).toHaveLength(0);
      } else {
        await expect(
          pay.payoutSettlement({ ...request, destination: { kind: 'bank', ref: 'GB82WEST12345698765432' } }),
        ).rejects.toMatchObject({ code: 'pay.payout_destination_not_allowed' });
        expect((await pay.payoutSettlement(request)).status).toBe('paid_out');
        expect((await pay.payoutSettlement(request)).status).toBe('paid_out');
        expect(await db.sql`SELECT kind FROM pay.payout_outcomes WHERE kind='identity_granted'`).toHaveLength(1);
        expect(await db.sql`SELECT kind FROM pay.payout_outcomes WHERE kind='rail_accepted'`).toHaveLength(1);
        expect(await db.sql`SELECT kind FROM pay.payout_outcomes WHERE kind='settled'`).toHaveLength(1);
      }
      expect(payoutGrants).toBe(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    },
  );
  it('permission revocation refuses missing or failed pending drain, then cancels original tickets before cutoff', async () => {
    const d = await delegation();
    let grants = 0;
    const identity: IdentityOperationDecisionPort = {
      decide: async ({ mode, intent }) => {
        if (mode === 'grant') {
          grants++;
          return { status: 'unavailable', code: 'authority.unavailable' };
        }
        return { status: 'cancelled', intent, code: 'admission.cancelled', decidedAt: new Date().toISOString() };
      },
    };
    const api = caller(d.middle.userId, identity),
      requestId = randomUUID();
    await expect(
      api.payment.create({
        requestId,
        merchantId: d.child.id,
        amount: '8',
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await expect(trees.revokePermission({ ...d.input, reason: 'Revoke child money permission' })).rejects.toMatchObject({
      code: 'pay.identity_admission_unavailable',
    });
    expect(await trees.holds(d.middle.id, d.child.id, 'payment')).toBe(true);
    const failed = new SubMerchantService(db.sql, async () => {
      throw new Error('test.network_unavailable');
    });
    await expect(failed.revokePermission({ ...d.input, reason: 'Revoke child money permission' })).rejects.toMatchObject({
      code: 'pay.identity_admission_unavailable',
    });
    const incomplete = new SubMerchantService(db.sql, async () => undefined);
    await expect(incomplete.revokePermission({ ...d.input, reason: 'Revoke child money permission' })).rejects.toMatchObject({
      code: 'pay.identity_admission_unavailable',
    });
    const writer = new SubMerchantService(db.sql, (tx, current) => drainPayfacPermissionIntents(tx, current, identity));
    expect((await writer.revokePermission({ ...d.input, reason: 'Revoke child money permission' })).action).toBe('revoke');
    expect(await trees.holds(d.middle.id, d.child.id, 'payment')).toBe(false);
    await expect(
      pay.createPayment({
        requestId,
        merchantId: d.child.id,
        amount: parseAmount('8'),
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      }),
    ).rejects.toMatchObject({ code: 'pay.identity_admission_denied' });
    expect(grants).toBe(1);
    expect(await db.sql`SELECT id FROM pay.payments`).toHaveLength(0);
    expect(await db.sql`SELECT kind FROM pay.payment_admission_outcomes WHERE kind='identity_cancelled'`).toHaveLength(1);
  });
  it('lost grant acknowledgement resolves before revoke and recovers only the original admitted work', async () => {
    const d = await delegation();
    let issued: IdentityOperationIntent | undefined;
    let grants = 0;
    const grantId = randomUUID();
    const identity: IdentityOperationDecisionPort = {
      decide: async ({ mode, intent }) => {
        if (mode === 'grant') {
          issued = intent;
          grants++;
          return { status: 'unavailable', code: 'authority.unavailable' };
        }
        return { status: 'granted', intent: issued ?? intent, grantId, identityVersion: '0', decidedAt: new Date().toISOString() };
      },
    };
    const api = caller(d.middle.userId, identity),
      requestId = randomUUID();
    const request = {
      requestId,
      merchantId: d.child.id,
      amount: '8',
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    };
    await expect(api.payment.create(request)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    const writer = new SubMerchantService(db.sql, (tx, current) => drainPayfacPermissionIntents(tx, current, identity));
    await writer.revokePermission({ ...d.input, reason: 'Cut off delegated money permission' });
    await expect(api.payment.create(request)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const recovered = await pay.createPayment({ ...request, amount: parseAmount(request.amount) });
    expect(recovered.id).toBe(requestId);
    expect(grants).toBe(1);
    await expect(pay.createPayment({ ...request, amount: parseAmount('9') })).rejects.toMatchObject({
      code: 'pay.identity_admission_conflict',
    });
    await expect(
      pay.createPayment({ ...request, requestId: randomUUID(), amount: parseAmount('8'), identityAuthority: issued!.authority }),
    ).rejects.toMatchObject({ code: 'pay.identity_admission_denied' });
  });

  it.each([
    ['root', false],
    ['root', true],
    ['event', false],
    ['event', true],
  ] as const)(
    'binds payment.refund to %s authority (area=payment.refund), API key=%s, and recovers full-refund replay once',
    async (proof, apiKey) => {
      const root = await node(),
        middle = await node(root.id),
        child = await node(middle.id);
      const actor = proof === 'root' ? root : middle;
      if (proof === 'event') {
        await trees.grantPermission({
          actorMerchantId: root.id,
          granteeMerchantId: middle.id,
          subjectMerchantId: child.id,
          area: 'payment',
          reason: 'Operate child payments',
          actorId: root.userId,
          actorScope: 'pay:write',
        });
      }
      const kinds: string[] = [];
      const keyId = apiKey ? randomUUID() : undefined;
      const api = caller(
        actor.userId,
        {
          decide: async ({ intent }) => {
            kinds.push(intent.operation.kind);
            expect(intent.operation.userId).toBe(child.userId);
            expect(intent.authority).toMatchObject({
              kind: 'payfac_credential',
              area: intent.operation.kind === 'payment.refund' ? 'payment.refund' : 'payment',
              subject: { userId: actor.userId, credential: apiKey ? { kind: 'api_key', apiKeyId: keyId } : { kind: 'session' } },
              proof: {
                kind: proof === 'root' ? 'root_relation' : 'explicit_grant',
                actorMerchantId: actor.id,
                subjectMerchantId: child.id,
              },
            });
            return {
              status: 'granted',
              intent,
              grantId: randomUUID(),
              identityVersion: '0',
              decidedAt: new Date().toISOString(),
            };
          },
        },
        keyId,
      );
      const payment = await api.payment.create({
        requestId: randomUUID(),
        merchantId: child.id,
        amount: '8',
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      });
      await api.payment.authorize({ paymentId: payment.id });
      await api.payment.capture({ paymentId: payment.id });

      // Without payment.refund grant, an explicit-grant ancestor is refused before admission or ledger effects.
      if (proof === 'event') {
        await expect(api.payment.refund({ paymentId: payment.id, amount: '8', refundId: 'rf-payfac-1' })).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
        expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(0);
        await trees.grantPermission({
          actorMerchantId: root.id,
          granteeMerchantId: middle.id,
          subjectMerchantId: child.id,
          area: 'payment.refund',
          reason: 'Refund child payments',
          actorId: root.userId,
          actorScope: 'pay:write',
        });
      }

      // Admitted refund requires an explicit refundId business key.
      await expect(pay.refund(payment.id, parseAmount('8'))).rejects.toMatchObject({ code: 'pay.refund_id_required' });
      await expect(pay.refund(payment.id, parseAmount('8'), { refundId: '   ' })).rejects.toMatchObject({ code: 'pay.invalid_refund_id' });

      const refunded = await api.payment.refund({ paymentId: payment.id, amount: '8', refundId: 'rf-payfac-1' });
      expect(refunded.status).toBe('refunded');
      expect(kinds).toEqual(['payment.create', 'payment.authorize', 'payment.capture', 'payment.refund']);

      // Same-key full-refund replay recovers without a second ledger movement or second identity decision.
      const replay = await api.payment.refund({ paymentId: payment.id, amount: '8', refundId: 'rf-payfac-1' });
      expect(replay.status).toBe('refunded');
      expect(kinds).toEqual(['payment.create', 'payment.authorize', 'payment.capture', 'payment.refund']);
      expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(1);

      // Same-key retry with changed amount conflicts before any effect.
      await expect(api.payment.refund({ paymentId: payment.id, amount: '4', refundId: 'rf-payfac-1' })).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    },
  );

  it('signed merchant REST preserves delegated API key authority on payment.refund and refuses unsigned or foreign callers', async () => {
    const d = await delegation();
    const refundGrant = await trees.grantPermission({
      ...d.input,
      area: 'payment.refund',
      reason: 'Refund child payments over REST',
    });
    const keyId = randomUUID();
    const kinds: string[] = [];
    const areas: string[] = [];
    const api = caller(
      d.middle.userId,
      {
        decide: async ({ intent }) => {
          kinds.push(intent.operation.kind);
          if (intent.authority.kind === 'payfac_credential') areas.push(intent.authority.area);
          return { status: 'granted', intent, grantId: randomUUID(), identityVersion: '0', decidedAt: new Date().toISOString() };
        },
      },
      keyId,
    );
    const payment = await api.payment.create({
      requestId: randomUUID(),
      merchantId: d.child.id,
      amount: '8',
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    await api.payment.authorize({ paymentId: payment.id });
    await api.payment.capture({ paymentId: payment.id });

    const app = Fastify({ logger: false }),
      secret = 'payfac-rest-refund-secret-at-least-32-characters';
    await registerPublicPayRest(app, { pay, trees, serviceName: 'svc-pay', edgeSecret: secret });
    const signedHeadersFor = (userId: string, kid: string) => {
      const raw = encodePrincipal({
        userId,
        sub: userId,
        sid: randomUUID(),
        kid,
        key_env: 'live',
        scopes: ['pay:read', 'pay:write', 'pay:refund'],
        tier: 'full',
        mfa: false,
        expiresAt: new Date(Date.now() + 60000),
      });
      return {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, secret, 'DE'),
        'x-intafaced-region': 'DE',
        'content-type': 'application/json',
      };
    };
    try {
      // Unsigned request refuses before effects.
      const unsigned = await app.inject({
        method: 'POST',
        url: `/v1/payments/${payment.id}/refund`,
        headers: { 'content-type': 'application/json', 'idempotency-key': 'rest-rf-unsigned' },
        payload: { amount: '8', refundId: 'rf-unsigned' },
      });
      expect(unsigned.statusCode).toBe(401);

      // Foreign owner refuses before effects.
      const stranger = await node();
      const foreign = await app.inject({
        method: 'POST',
        url: `/v1/payments/${payment.id}/refund`,
        headers: { ...signedHeadersFor(stranger.userId, randomUUID()), 'idempotency-key': 'rest-rf-foreign' },
        payload: { amount: '8', refundId: 'rf-foreign' },
      });
      expect(foreign.statusCode).toBe(404);
      expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(0);

      // Delegated API key with payment.refund grant succeeds and records exact grant proof.
      const delegatedHeaders = { ...signedHeadersFor(d.middle.userId, keyId), 'idempotency-key': 'rest-rf-1' };
      const ok = await app.inject({
        method: 'POST',
        url: `/v1/payments/${payment.id}/refund`,
        headers: delegatedHeaders,
        payload: { amount: '8', refundId: 'rf-rest-1' },
      });
      expect(ok.statusCode, ok.body).toBe(200);
      expect(ok.json().status).toBe('refunded');
      expect(kinds).toEqual(['payment.create', 'payment.authorize', 'payment.capture', 'payment.refund']);
      expect(areas.at(-1)).toBe('payment.refund');

      const [stored] = await db.sql<Array<{ intent: { authority: unknown } }>>`
        SELECT intent FROM pay.payment_admissions WHERE payment_id = ${payment.id} AND intent->'operation'->>'kind' = 'payment.refund'
      `;
      expect(stored?.intent.authority).toMatchObject({
        kind: 'payfac_credential',
        area: 'payment.refund',
        subject: { userId: d.middle.userId, credential: { kind: 'api_key', apiKeyId: keyId } },
        proof: { kind: 'explicit_grant', grantEventId: refundGrant.id, grantSequence: refundGrant.seq },
      });
    } finally {
      await app.close();
    }
  });

  it.each(['cancelled', 'granted'] as const)(
    'payment.refund permission cutoff drains pending refund intent as %s before recovery',
    async (outcome) => {
      const d = await delegation();
      const refundPermission = { ...d.input, area: 'payment.refund', reason: 'Refund child payments' };
      await trees.grantPermission(refundPermission);
      let refundGrants = 0;
      const identity: IdentityOperationDecisionPort = {
        decide: async ({ mode, intent }) => {
          if (intent.operation.kind === 'payment.refund') {
            if (mode === 'grant') {
              refundGrants++;
              return { status: 'unavailable', code: 'authority.unavailable' };
            }
            return outcome === 'cancelled'
              ? { status: 'cancelled', intent, code: 'admission.cancelled', decidedAt: new Date().toISOString() }
              : { status: 'granted', intent, grantId: randomUUID(), identityVersion: '0', decidedAt: new Date().toISOString() };
          }
          return { status: 'granted', intent, grantId: randomUUID(), identityVersion: '0', decidedAt: new Date().toISOString() };
        },
      };
      const api = caller(d.middle.userId, identity);
      const payment = await api.payment.create({
        requestId: randomUUID(),
        merchantId: d.child.id,
        amount: '8',
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      });
      await api.payment.authorize({ paymentId: payment.id });
      await api.payment.capture({ paymentId: payment.id });

      await expect(api.payment.refund({ paymentId: payment.id, amount: '8', refundId: 'rf-drain-1' })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
      });
      // Revocation without drain refuses while a pending payment.refund admission exists.
      await expect(trees.revokePermission({ ...refundPermission, reason: 'Cut off child refunds' })).rejects.toMatchObject({
        code: 'pay.identity_admission_unavailable',
      });
      const writer = new SubMerchantService(db.sql, (tx, current) => drainPayfacPermissionIntents(tx, current, identity));
      await writer.revokePermission({ ...refundPermission, reason: 'Cut off child refunds' });
      // Caller door now refuses because permission was revoked.
      await expect(api.payment.refund({ paymentId: payment.id, amount: '8', refundId: 'rf-drain-1' })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });

      if (outcome === 'cancelled') {
        await expect(pay.refund(payment.id, parseAmount('8'), { refundId: 'rf-drain-1' })).rejects.toMatchObject({
          code: 'pay.identity_admission_denied',
        });
        expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(0);
      } else {
        // Changed amount on the granted admission conflicts before any effect.
        await expect(pay.refund(payment.id, parseAmount('4'), { refundId: 'rf-drain-1' })).rejects.toMatchObject({
          code: 'pay.identity_admission_conflict',
        });
        // Original admitted payload recovers and completes once.
        const recovered = await pay.refund(payment.id, parseAmount('8'), { refundId: 'rf-drain-1' });
        expect(recovered.status).toBe('refunded');
        expect((await pay.refund(payment.id, parseAmount('8'), { refundId: 'rf-drain-1' })).status).toBe('refunded');
        expect(ledger.journal().filter((tx) => tx.reason === 'payment.refunded')).toHaveLength(1);
      }
      expect(refundGrants).toBe(1);
      expect(ledger.reconcile()).toEqual({ ok: true });
    },
  );
});

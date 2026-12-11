import { randomUUID } from 'node:crypto';
import { payCapSchema } from '@intafaced/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger } from '@intafaced/ledger-client';
import { PayService } from '../payment-service.js';
import { MerchantControlError } from '../merchant-account-controls.js';
import { RailRegistry } from '../rails/registry.js';
import { teamAccessPorts } from '../control/access.js';
import { ChangeService } from '../control/changes.js';
import { ControlService } from '../control/service.js';
import { applyChange, FOUNDER_1, FOUNDER_2, migrations, openAdmin, OWNER_A, OWNER_B, principal, resetControl, TEST_TIER } from '../control/control.testkit.js';
import { loadHaltAutoTripConfig } from '../halts/config.js';
import { PayHaltStore } from '../halts/store.js';
import { createMetricsRuntime, type MetricsRuntime } from '../metrics/index.js';
import { createPayNamespaces } from './index.js';
import { payLedgerOver } from '../ledger-client.js';

describe('merchant tiers, pricing history, limit requests, founder drill-down', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let sql!: TestDatabase['sql'];
  let pay!: PayService;
  let metrics!: MetricsRuntime;
  let store!: PayHaltStore;
  let changes!: ChangeService;
  let merchantA = '';
  let merchantB = '';
  const FOUNDERS = new Set([FOUNDER_1, FOUNDER_2]);
  const window = { kind: 'preset', preset: 'today' } as const;
  const FINANCE = '55555555-5555-4555-8555-555555555555';
  const DEVELOPER = '66666666-6666-4666-8666-666666666666';

  const founderAuthority = async (ctx: Context): Promise<string> => {
    const p = ctx.principal;
    if (ctx.service || !p || !p.mfa || (p as { kid?: string }).kid || !FOUNDERS.has(p.userId)) {
      throw new MerchantControlError('operator.denied');
    }
    return p.userId;
  };
  const ctxOf = (userId: string | null, over: Record<string, unknown> = {}): Context => ({
    principal: userId ? principal(userId, over) : null,
    service: null,
    region: 'DE',
    requestId: randomUUID(),
  });
  type Call = (input: unknown) => Promise<unknown>;
  const at = (caller: unknown, path: string): Call => path.split('.').reduce((n, k) => (n as Record<string, unknown>)[k], caller) as Call;
  const mounted = () =>
    createPayNamespaces({
      founderAuthority,
      control: new ControlService(sql, teamAccessPorts(sql)),
      metrics,
      payHalts: { store, merchants: pay },
    });
  const failure = async (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (e: { code: string; message: string; cause?: { code?: string } }) => ({ code: e.code, message: e.message, cause: e.cause?.code }),
    );

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
    pay = new PayService(sql, payLedgerOver(new MemoryLedger()), new RailRegistry([]), {});
    metrics = createMetricsRuntime({ sql, pay, trees: null, rails: { health: () => [] } });
    store = new PayHaltStore(sql, loadHaltAutoTripConfig({}));
    changes = new ChangeService(sql);
  }, 120_000);

  beforeEach(async () => {
    await resetControl(sql);
    merchantA = (
      await pay.createMerchant({
        userId: OWNER_A,
        pricing: { feeBps: 0 },
        displayName: 'Acme Shop',
        legalName: 'Acme Trading Ltd',
        status: 'active',
        kybStatus: 'approved',
      })
    ).id;
    merchantB = (await pay.createMerchant({ userId: OWNER_B, pricing: { feeBps: 0 }, status: 'active' })).id;
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function assignTier() {
    await applyChange(changes, sql, { scope: 'tier', change: { kind: 'upsert_tier', tier: TEST_TIER } });
    await applyChange(changes, sql, {
      scope: 'merchant',
      merchantId: merchantA,
      change: { kind: 'set_tier', tierId: TEST_TIER.id, archetypeId: null },
    });
  }















  async function seedUnreadableAsk(merchantId: string): Promise<{ requestId: string; caps: unknown }> {
    const requestId = randomUUID();
    const caps = [{ kind: 'per_payment', assetCode: 'USDT', limit: 999 }];
    expect(payCapSchema.array().safeParse(caps).success).toBe(false);
    await sql`
      INSERT INTO pay.control_limit_requests (request_id, merchant_id, caps, reason, status, requested_by)
      VALUES (${requestId}, ${merchantId}, ${sql.json(caps)}, ${'unreadable stored ask'}, 'pending', ${OWNER_A})
    `;
    return { requestId, caps };
  }







  describe('a tier publishes its fees and its payout fee (M-money-out-06)', () => {
    type Ladder = {
      status: string;
      ownTierId: string | null;
      tiers: Array<{ id: string; fees: Array<Record<string, unknown>>; payoutFee: { kind: string } | null; version: string }>;
    };
    const TIER_RULE = {
      assetCode: 'USDT',
      bands: [
        { fromAmount: '0', feeBps: 250, flatFee: null },
        { fromAmount: '10000', feeBps: 150, flatFee: '0.3' },
      ],
      spreadBps: null,
      roundingBeneficiary: 'platform' as const,
      minFee: '0.5',
    };
    const ladder = async () =>
      (await at(mounted().createCaller(ctxOf(OWNER_A)), 'merchantControl.tiers.list')({ merchantId: merchantA })) as Ladder;
    const founderTiers = async () =>
      (await at(mounted().createCaller(ctxOf(FOUNDER_1)), 'founderAdmin.control.tiers.list')({})) as Array<{
        id: string;
        payoutFee: { kind: string } | null;
        version: string;
      }>;







    describe("a tier fee's spread goes only to roles that see full pricing", () => {
      const VIEWER = '99999999-9999-4999-8999-999999999999';
      const SPREAD = 35;
      const setUp = async () => {
        await assignTier();
        await applyChange(changes, sql, {
          scope: 'pricing',
          change: { kind: 'set_pricing_layer', layer: 'tier', scopeId: TEST_TIER.id, rules: [{ ...TIER_RULE, spreadBps: SPREAD }] },
        });
        await sql`
          INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at) VALUES
            (${merchantA}, ${FINANCE}, 'finance', 'active', ${OWNER_A}, now()),
            (${merchantA}, ${DEVELOPER}, 'developer', 'active', ${OWNER_A}, now()),
            (${merchantA}, ${VIEWER}, 'viewer', 'active', ${OWNER_A}, now())
        `;
      };
      const ownFees = (list: Ladder) => list.tiers.find((tier) => tier.id === TEST_TIER.id)!.fees;
      const wideOpen = () =>
        createPayNamespaces({
          founderAuthority,
          control: new ControlService(sql, {
            canViewMerchant: async (p, merchantId) =>
              (
                await sql`
                SELECT 1 FROM pay.merchants WHERE id = ${merchantId} AND user_id = ${p.userId}
                UNION ALL
                SELECT 1 FROM pay.merchant_team_members WHERE merchant_id = ${merchantId} AND user_id = ${p.userId} AND status = 'active'
              `
              ).length > 0,
            canApprovePayout: async () => false,
          }),
          metrics,
          payHalts: { store, merchants: pay },
        });
      const list = async (namespaces: ReturnType<typeof mounted>, userId: string) =>
        (await at(namespaces.createCaller(ctxOf(userId)), 'merchantControl.tiers.list')({ merchantId: merchantA })) as Ladder;

      it('the owner and a finance member get spreadBps on each tier fee', async () => {
        await setUp();
        for (const userId of [OWNER_A, FINANCE]) {
          const fees = ownFees(await list(mounted(), userId));
          expect(fees).toHaveLength(1);
          expect(fees[0]).toMatchObject({ assetCode: 'USDT', spreadBps: SPREAD });
        }
      });

      it('a viewer and a developer are refused at the door as today', async () => {
        await setUp();
        for (const userId of [VIEWER, DEVELOPER]) {
          const refused = await failure(list(mounted(), userId));
          expect(refused).toMatchObject({ code: 'NOT_FOUND', cause: 'pay.merchant_not_found' });
        }
      });

      it('with a door that lets them in, a viewer and a developer get the fee without any spreadBps key', async () => {
        await setUp();
        for (const userId of [VIEWER, DEVELOPER]) {
          const listed = await list(wideOpen(), userId);
          const fees = ownFees(listed);
          expect(fees).toHaveLength(1);
          expect(fees[0]).toMatchObject({ assetCode: 'USDT', bands: TIER_RULE.bands, minFee: '0.5' });
          expect(fees[0]).not.toHaveProperty('spreadBps');
          expect(JSON.stringify(listed)).not.toContain('spreadBps');
        }
        expect(ownFees(await list(wideOpen(), FINANCE))[0]).toMatchObject({ spreadBps: SPREAD });
      });
    });


  });
});

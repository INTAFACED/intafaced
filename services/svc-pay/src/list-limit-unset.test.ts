import { payLedgerOver } from './ledger-client.js';
import type { Sql } from 'postgres';
import type { Context } from '@intafaced/contracts';
import type { MemoryLedgerBook } from '@intafaced/ledger-client';
import { PAY_PAYMENT_HISTORY } from '@intafaced/contracts/pay-payment-procedures';
import { PAY_MERCHANT_LIST_LINKS } from '@intafaced/contracts/pay-merchant-procedures';
import { PAY_ACCOUNT_CONTROLS_HISTORY } from '@intafaced/contracts/pay-account-controls-procedures';
import { accountControlHistoryInputSchema } from '@intafaced/contracts/account-controls';
import { describe, expect, it, vi } from 'vitest';
import { PayService, assertCycleListLimit, assertExecutionListLimit, assertMandateListLimit, assertPaymentHistoryLimit, assertPaymentLinkListLimit, assertSubscriptionListLimit, assertWithdrawalListLimit } from './payment-service.js';
import { KybService, assertKybHistoryLimit } from './kyb-service.js';
import { PspModeService, assertPricingHistoryLimit } from './psp-mode.js';
import { MerchantStateService } from './merchant-state-service.js';
import { SubMerchantService, assertPermissionHistoryLimit, assertPermissionListLimit, assertSubMerchantListLimit } from './submerchants.js';
import { MemoryFraudReviewQueue, defaultFraudReviewQueue } from './fraud/review-queue.js';
import { UserMoneyService } from './user-money-service.js';
import { MemoryMerchantWebhookStore, MerchantWebhookService } from './merchant-webhooks.js';
import { SubscriptionService } from './subscriptions/subscription-service.js';
import { RailRegistry } from './rails/registry.js';
import { createPayRouter } from './router.js';
import { createKybPspRouter } from './kyb-router.js';
import { createMerchantStateRouter } from './merchant-state-router.js';
import type { MerchantAccountControls } from './merchant-account-controls.js';
import { createSubMerchantRouter } from './submerchant-router.js';
import { createSubscriptionRouter } from './subscription-router.js';
import { scriptedSql, type SqlCall } from './scripted-sql.testkit.js';


describe('svc-pay list/history limit unset refuse', () => {








  it('services refuse an omitted page size before reading, and send a given one to the query', async () => {
    const MERCHANT = '11111111-1111-4111-8111-111111111111';
    const OTHER = '22222222-2222-4222-8222-222222222222';
    const merchantRow = {
      id: MERCHANT,
      user_id: 'merchant-user',
      mode: 'gateway',
      tier: 1,
      kyb_status: 'approved',
      kyb_ref: null,
      status: 'active',
      pricing: { feeBps: 100 },
      settlement_prefs: {},
    };
    const subscriptionRow = {
      id: '44444444-4444-4444-8444-444444444444',
      mandate_id: '55555555-5555-4555-8555-555555555555',
      merchant_id: MERCHANT,
      customer_id: 'customer-1',
      next_run_at: new Date(),
      status: 'active',
      cancelled_at: null,
      path: 'crypto_invoice',
      created_at: new Date(),
      anchor_at: new Date(),
      anchor_occurrence: 0,
      paused_at: null,
      resumed_at: null,
      stalled_at: null,
      stall_reason: null,
      price_id: null,
    };
    const db = () =>
      scriptedSql<Sql>((call) =>
        call.text.includes('FROM pay.merchants')
          ? [merchantRow]
          : call.text.includes('FROM pay.subscriptions WHERE id')
            ? [subscriptionRow]
            : [],
      );
    const sentLimit = (calls: readonly SqlCall[]): unknown => {
      for (const call of calls) {
        const at = call.text.split('$?').findIndex((part) => /LIMIT\s*$/.test(part));
        if (at >= 0) return call.values[at];
      }
      return undefined;
    };
    const omitted = async (run: (sql: Sql) => Promise<unknown>, code: string) => {
      const { sql, calls } = db();
      await expect(run(sql)).rejects.toMatchObject({ code });
      expect(sentLimit(calls), `${code}: nothing paged`).toBeUndefined();
    };
    const given = async (run: (sql: Sql) => Promise<unknown>, expected: number) => {
      const { sql, calls } = db();
      await run(sql).catch(() => undefined);
      expect(sentLimit(calls)).toBe(expected);
    };
    const ledger = {} as MemoryLedgerBook;
    const rails = new RailRegistry([]);
    const pay = (sql: Sql) => new PayService(sql, payLedgerOver(ledger), rails);

    await omitted((sql) => pay(sql).listPayments({ merchantId: MERCHANT }), 'pay.payment_list_limit_unset');
    await given((sql) => pay(sql).listPayments({ merchantId: MERCHANT, limit: 7 }), 8);
    await omitted((sql) => pay(sql).history(MERCHANT), 'pay.payment_history_limit_unset');
    await given((sql) => pay(sql).history(MERCHANT, 7), 7);
    await omitted((sql) => pay(sql).listPaymentLinks(MERCHANT, {}), 'pay.payment_link_list_limit_unset');
    await given((sql) => pay(sql).listPaymentLinks(MERCHANT, { limit: 7 }), 8);
    await omitted((sql) => pay(sql).listSettlements({ merchantId: MERCHANT }), 'pay.settlement_list_limit_unset');
    await given((sql) => pay(sql).listSettlements({ merchantId: MERCHANT, limit: 7 }), 8);

    const money = (sql: Sql) => new UserMoneyService(sql, payLedgerOver(ledger), rails, { operatorCreditRails: [] });
    await omitted((sql) => money(sql).listWithdrawals('user'), 'pay.withdrawal_list_limit_unset');
    await given((sql) => money(sql).listWithdrawals('user', 7), 7);

    await omitted((sql) => new KybService(sql).history(MERCHANT), 'pay.kyb_history_limit_unset');
    await given((sql) => new KybService(sql).history(MERCHANT, 7), 7);
    await omitted((sql) => new PspModeService(sql).pricingHistory(MERCHANT), 'pay.psp_pricing_history_limit_unset');
    await given((sql) => new PspModeService(sql).pricingHistory(MERCHANT, 7), 7);
    await omitted((sql) => new MerchantStateService(sql).history(MERCHANT), 'pay.merchant_state_history_limit_unset');
    await given((sql) => new MerchantStateService(sql).history(MERCHANT, 7), 7);

    await omitted((sql) => new SubMerchantService(sql).listSubMerchants(MERCHANT, OTHER), 'pay.submerchant_list_limit_unset');
    await omitted((sql) => new SubMerchantService(sql).listPermissions(MERCHANT, OTHER), 'pay.submerchant_permission_list_limit_unset');
    await omitted(
      (sql) => new SubMerchantService(sql).permissionHistory(MERCHANT, OTHER),
      'pay.submerchant_permission_history_limit_unset',
    );

    const subs = (sql: Sql) => new SubscriptionService(sql);
    await omitted((sql) => subs(sql).listMandates(MERCHANT), 'pay.subscription_mandate_list_limit_unset');
    await given((sql) => subs(sql).listMandates(MERCHANT, { limit: 7 }), 8);
    await omitted((sql) => subs(sql).listSubscriptions(MERCHANT), 'pay.subscription_list_limit_unset');
    await given((sql) => subs(sql).listSubscriptions(MERCHANT, { limit: 7 }), 8);
    await omitted((sql) => subs(sql).listCycles(MERCHANT), 'pay.subscription_cycle_list_limit_unset');
    await given((sql) => subs(sql).listCycles(MERCHANT, { limit: 7 }), 7);
    await omitted((sql) => subs(sql).listExecutions(subscriptionRow.id), 'pay.subscription_execution_list_limit_unset');
    await given((sql) => subs(sql).listExecutions(subscriptionRow.id, { limit: 7 }), 7);
    await omitted((sql) => subs(sql).runDueSubscriptions(), 'pay.due_subscriptions_batch_limit_unset');
    await given((sql) => subs(sql).runDueSubscriptions({ limit: 7 }), 7);

    expect(() => new MemoryFraudReviewQueue().listOpen(MERCHANT)).toThrow(
      expect.objectContaining({ code: 'pay.fraud_review_list_limit_unset' }),
    );
    const store = new MemoryMerchantWebhookStore();
    const seen: Array<{ method: string; limit: unknown }> = [];
    const watched = new Proxy(store, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver) as unknown;
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          const opts = args[1] as { limit?: unknown } | undefined;
          if (prop === 'claimDue') seen.push({ method: 'claimDue', limit: args[0] });
          else if (opts && typeof opts === 'object' && 'limit' in opts) seen.push({ method: String(prop), limit: opts.limit });
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const hooks = new MerchantWebhookService(watched, { retryScheduleSeconds: [60] });
    await expect(hooks.listEndpoints(MERCHANT)).rejects.toMatchObject({ code: 'pay.webhook_endpoint_list_limit_unset' });
    await expect(hooks.listDeliveries(MERCHANT)).rejects.toMatchObject({ code: 'pay.webhook_delivery_list_limit_unset' });
    await expect(hooks.processDue()).rejects.toMatchObject({ code: 'pay.due_webhook_deliveries_batch_limit_unset' });
    expect(seen).toEqual([]);
    await hooks.listEndpoints(MERCHANT, 7);
    await hooks.listDeliveries(MERCHANT, { limit: 7 });
    await hooks.processDue(7);
    expect(seen).toEqual([
      { method: 'listEndpoints', limit: 7 },
      { method: 'listDeliveries', limit: 7 },
      { method: 'claimDue', limit: 7 },
    ]);
  });

  it('routers pass an omitted page size on as omitted, so the service refuses it', async () => {
    const USER = '33333333-3333-4333-8333-333333333333';
    const MERCHANT = '11111111-1111-4111-8111-111111111111';
    const SUB = '44444444-4444-4444-8444-444444444444';
    const ctx = (scopes: string[]): Context => ({
      principal: {
        userId: USER,
        sub: USER,
        sid: '77777777-7777-4777-8777-777777777777',
        scopes,
        mfa: true,
        tier: 'full',
        expiresAt: new Date(Date.now() + 60_000),
      },
      service: null,
      region: 'DE',
      requestId: 'req-1',
    });
    const merchant = {
      id: MERCHANT,
      userId: USER,
      mode: 'gateway' as const,
      tier: 1,
      kybStatus: 'approved' as const,
      kybRef: null,
      status: 'active' as const,
      pricing: { feeBps: 100 },
      settlementPrefs: {},
    };
    const refusedWith = (code: string) => (err: unknown) => {
      const e = err as { message?: string; cause?: { code?: string } };
      return e.cause?.code === code || String(e.message).includes(code);
    };
    function recording<T>(answers: Record<string, (...args: never[]) => unknown>) {
      const calls: Array<{ method: string; args: unknown[] }> = [];
      const service = new Proxy(
        {},
        {
          get: (_target, prop) => {
            if (typeof prop !== 'string' || prop === 'then') return undefined;
            return (...args: unknown[]) => {
              calls.push({ method: prop, args });
              const answer = answers[prop];
              if (!answer) throw new Error(`stand-in has no ${prop}`);
              return answer(...(args as never[]));
            };
          },
        },
      ) as T;
      const argsOf = (method: string): unknown[] => {
        const call = calls.find((c) => c.method === method);
        expect(call, `${method} was called`).toBeDefined();
        return call!.args;
      };
      return { service, argsOf };
    }

    const pay = recording<PayService>({
      getMerchant: async () => merchant,
      listPaymentLinks: async (_m: string, query: { limit?: number }) => assertPaymentLinkListLimit(query.limit),
    });
    const payRouter = createPayRouter(pay.service, new RailRegistry([]), recording<UserMoneyService>({}).service);
    await expect(payRouter.createCaller(ctx(['pay:read'])).merchant.listLinks({ merchantId: MERCHANT })).rejects.toSatisfy(
      refusedWith('pay.payment_link_list_limit_unset'),
    );
    expect(pay.argsOf('listPaymentLinks')[1]).not.toHaveProperty('limit');
    const PAYMENT = '66666666-6666-4666-8666-666666666666';
    const reads = recording<PayService>({
      getMerchant: async () => merchant,
      getPayment: async () => ({ id: PAYMENT, merchantId: MERCHANT }),
      history: async (_p: string, limit?: number) => assertPaymentHistoryLimit(limit),
    });
    const money = recording<UserMoneyService>({
      listWithdrawals: async (_u: string, limit?: number) => assertWithdrawalListLimit(limit),
    });
    const listOpen = vi.spyOn(defaultFraudReviewQueue, 'listOpen');
    const readsRouter = createPayRouter(reads.service, new RailRegistry([]), money.service);
    await expect(readsRouter.createCaller(ctx(['pay:read'])).payment.history({ paymentId: PAYMENT })).rejects.toSatisfy(
      refusedWith('pay.payment_history_limit_unset'),
    );
    expect(reads.argsOf('history')).toEqual([PAYMENT, undefined]);
    await expect(readsRouter.createCaller(ctx(['trade:read'])).withdrawal.mine()).rejects.toSatisfy(
      refusedWith('pay.withdrawal_list_limit_unset'),
    );
    expect(money.argsOf('listWithdrawals')).toEqual([USER, undefined]);
    await expect(readsRouter.createCaller(ctx(['admin:treasury'])).fraud.listOpenReviews({})).rejects.toSatisfy(
      refusedWith('pay.fraud_review_list_limit_unset'),
    );
    expect(listOpen).toHaveBeenCalledWith(undefined, undefined);
    listOpen.mockRestore();
    const noLimit = PAY_MERCHANT_LIST_LINKS.input.safeParse({ merchantId: MERCHANT });
    expect(noLimit.success && !('limit' in noLimit.data)).toBe(true);
    const omittedHistory = PAY_PAYMENT_HISTORY.input.safeParse({ paymentId: MERCHANT });
    expect(omittedHistory.success && !('limit' in omittedHistory.data)).toBe(true);

    const kyb = recording<KybService>({ history: async (_m: string, limit?: number) => assertKybHistoryLimit(limit) });
    const psp = recording<PspModeService>({ pricingHistory: async (_m: string, limit?: number) => assertPricingHistoryLimit(limit) });
    const kybCaller = createKybPspRouter(kyb.service, psp.service).createCaller(ctx(['admin:read']));
    await expect(kybCaller.kyb.history({ merchantId: MERCHANT })).rejects.toSatisfy(refusedWith('pay.kyb_history_limit_unset'));
    expect(kyb.argsOf('history')).toEqual([MERCHANT, undefined]);
    await expect(kybCaller.psp.pricingHistory({ merchantId: MERCHANT })).rejects.toSatisfy(
      refusedWith('pay.psp_pricing_history_limit_unset'),
    );
    expect(psp.argsOf('pricingHistory')).toEqual([MERCHANT, undefined]);

    expect(PAY_ACCOUNT_CONTROLS_HISTORY.input).toBe(accountControlHistoryInputSchema);
    expect(PAY_ACCOUNT_CONTROLS_HISTORY.input.safeParse({ target: { area: 'merchant', merchantId: MERCHANT } }).success).toBe(false);
    const controls = recording<MerchantAccountControls>({});
    const stateCaller = createMerchantStateRouter({} as MerchantStateService, controls.service).createCaller(ctx(['admin:read']));
    await expect(stateCaller.merchantState.history({ target: { area: 'merchant', merchantId: MERCHANT } } as never)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    const tree = recording<SubMerchantService>({
      listSubMerchants: async (_a: string, _m: string, limit?: number) => assertSubMerchantListLimit(limit),
      listPermissions: async (_a: string, _s: string, limit?: number) => assertPermissionListLimit(limit),
      permissionHistory: async (_a: string, _s: string, limit?: number) => assertPermissionHistoryLimit(limit),
    });
    const treeCaller = createSubMerchantRouter(tree.service, { getMerchantByUserId: async () => ({ id: MERCHANT }) }).createCaller(
      ctx(['pay:read']),
    );
    await expect(treeCaller.submerchant.list({ merchantId: MERCHANT })).rejects.toSatisfy(refusedWith('pay.submerchant_list_limit_unset'));
    expect(tree.argsOf('listSubMerchants')).toEqual([MERCHANT, MERCHANT, undefined]);
    await expect(treeCaller.submerchantPermission.list({ subjectMerchantId: MERCHANT })).rejects.toSatisfy(
      refusedWith('pay.submerchant_permission_list_limit_unset'),
    );
    expect(tree.argsOf('listPermissions')).toEqual([MERCHANT, MERCHANT, undefined]);
    await expect(treeCaller.submerchantPermission.history({ subjectMerchantId: MERCHANT })).rejects.toSatisfy(
      refusedWith('pay.submerchant_permission_history_limit_unset'),
    );
    expect(tree.argsOf('permissionHistory')).toEqual([MERCHANT, MERCHANT, undefined]);

    const subs = recording<SubscriptionService>({
      getSubscription: async () => ({ id: SUB, merchantId: MERCHANT }),
      listMandates: async (_m: string, o: { limit?: number }) => assertMandateListLimit(o.limit),
      listSubscriptions: async (_m: string, o: { limit?: number }) => assertSubscriptionListLimit(o.limit),
      listExecutions: async (_s: string, o: { limit?: number }) => assertExecutionListLimit(o.limit),
      listCycles: async (_s: string, o: { limit?: number }) => assertCycleListLimit(o.limit),
    });
    const subCaller = createSubscriptionRouter(subs.service, pay.service).createCaller(ctx(['pay:read']));
    await expect(subCaller.mandate.list({ merchantId: MERCHANT })).rejects.toSatisfy(
      refusedWith('pay.subscription_mandate_list_limit_unset'),
    );
    expect(subs.argsOf('listMandates')[1]).toMatchObject({ limit: undefined });
    await expect(subCaller.subscription.list({ merchantId: MERCHANT })).rejects.toSatisfy(refusedWith('pay.subscription_list_limit_unset'));
    expect(subs.argsOf('listSubscriptions')[1]).toMatchObject({ limit: undefined });
    await expect(subCaller.subscription.listExecutions({ subscriptionId: SUB })).rejects.toSatisfy(
      refusedWith('pay.subscription_execution_list_limit_unset'),
    );
    expect(subs.argsOf('listExecutions')[1]).toEqual({ limit: undefined });
    await expect(subCaller.subscription.cycles({ subscriptionId: SUB })).rejects.toSatisfy(
      refusedWith('pay.subscription_cycle_list_limit_unset'),
    );
    expect(subs.argsOf('listCycles')[1]).toEqual({ limit: undefined });
  });
});

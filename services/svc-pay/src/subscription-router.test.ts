import { beforeEach, describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { createSubscriptionRouter } from './subscription-router.js';
import { PayError, type PayService } from './payment-service.js';
import type { SubscriptionService } from './subscriptions/subscription-service.js';

const authConfig = {
  secret: 'a-test-signing-secret-that-is-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const USER = '66666666-6666-4666-8666-666666666666';
const OTHER = '77777777-7777-4777-8777-777777777777';
const MERCHANT = '55555555-5555-4555-8555-555555555555';
const MANDATE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SUB = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

async function ctx(scopes: string[], userId = USER): Promise<Context> {
  const { token } = await issueAccessToken(
    {
      userId,
      sessionId: '77777777-7777-4777-8777-777777777777',
      scopes,
      tier: 'full',
      mfa: true,
    },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-sub' };
}

function mandateRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: MANDATE,
    merchantId: MERCHANT,
    customerId: 'cust-1',
    assetId: 'USDT',
    amount: amt('10'),
    ceiling: null,
    cadence: 'monthly' as const,
    startsAt: new Date('2026-08-01T00:00:00.000Z'),
    endsAt: null,
    railAdapter: null,
    railMandateRef: null,
    status: 'active' as const,
    cancelledAt: null,
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    ...overrides,
  };
}

function subRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: SUB,
    mandateId: MANDATE,
    merchantId: MERCHANT,
    customerId: 'cust-1',
    nextRunAt: new Date('2026-08-01T00:00:00.000Z'),
    status: 'active' as const,
    cancelledAt: null,
    path: 'crypto_invoice',
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    anchorAt: null,
    anchorOccurrence: 0,
    pausedAt: null,
    resumedAt: null,
    stalledAt: null,
    stallReason: null,
    priceId: null,
    ...overrides,
  };
}

describe('subscription merchant surface', () => {
  let owner = USER;
  let subs: SubscriptionService;
  let pay: PayService;
  let router: ReturnType<typeof createSubscriptionRouter>;
  let calls: string[];

  beforeEach(() => {
    owner = USER;
    calls = [];
    pay = {
      getMerchant: async (id: string) => {
        if (id !== MERCHANT) throw new PayError('nf', 'pay.merchant_not_found');
        return { id: MERCHANT, userId: owner } as never;
      },
      getMerchantByUserId: async (userId: string) => {
        if (userId === owner) return { id: MERCHANT } as never;
        return null;
      },
    } as unknown as PayService;

    subs = {
      createMandate: async () => {
        calls.push('createMandate');
        return mandateRecord();
      },
      getMandate: async () => mandateRecord(),
      cancelMandate: async () => {
        calls.push('cancelMandate');
        return mandateRecord({ status: 'cancelled', cancelledAt: new Date('2026-08-09T00:00:00.000Z') });
      },
      createSubscription: async () => {
        calls.push('createSubscription');
        return subRecord();
      },
      getSubscription: async () => subRecord(),
      cancelSubscription: async () => {
        calls.push('cancelSubscription');
        return subRecord({ status: 'cancelled', cancelledAt: new Date('2026-08-09T00:00:00.000Z') });
      },
      listExecutions: async () => {
        calls.push('listExecutions');
        return [
          {
            id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            subscriptionId: SUB,
            occurrence: 0,
            amount: amt('10'),
            status: 'settled' as const,
            paymentId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
            rejectionCode: null,
            attemptedAt: new Date('2026-08-01T00:00:00.000Z'),
            settledAt: new Date('2026-08-01T01:00:00.000Z'),
            createdAt: new Date('2026-08-01T00:00:00.000Z'),
            notifyStatus: 'skipped_unwired' as const,
            notifyCode: 'pay.subscription_notify_unwired',
          },
        ];
      },
      listMandates: async () => {
        calls.push('listMandates');
        return { items: [mandateRecord()], nextCursor: null };
      },
      listSubscriptions: async () => {
        calls.push('listSubscriptions');
        return { items: [subRecord()], nextCursor: null };
      },
      setCollectionMethod: async () => {
        calls.push('setCollectionMethod');
        return subRecord();
      },
    } as unknown as SubscriptionService;

    router = createSubscriptionRouter(subs, pay, null);
  });

  const caller = async (scopes: string[], userId?: string) => router.createCaller(await ctx(scopes, userId));


  it('stranger cannot get a mandate', async () => {
    owner = OTHER;
    const api = await caller(['pay:read'], USER);
    await expect(api.mandate.get({ mandateId: MANDATE })).rejects.toThrow(/mandate_not_found/);
  });




  it('stranger cannot list executions', async () => {
    owner = OTHER;
    const api = await caller(['pay:read'], USER);
    await expect(api.subscription.listExecutions({ subscriptionId: SUB })).rejects.toThrow(/subscription_not_found/);
    expect(calls).not.toContain('listExecutions');
  });


  it('stranger cannot list mandates', async () => {
    owner = OTHER;
    const api = await caller(['pay:read'], USER);
    await expect(api.mandate.list({ merchantId: MERCHANT })).rejects.toThrow(/merchant_not_found/);
    expect(calls).not.toContain('listMandates');
  });


  it('stranger cannot list subscriptions', async () => {
    owner = OTHER;
    const api = await caller(['pay:read'], USER);
    await expect(api.subscription.list({ merchantId: MERCHANT })).rejects.toThrow(/merchant_not_found/);
    expect(calls).not.toContain('listSubscriptions');
  });







  it('forwards Idempotency-Key to createSubscription', async () => {
    let seen: string | undefined;
    subs.createSubscription = async (input: { idempotencyKey?: string }) => {
      seen = input.idempotencyKey;
      calls.push('createSubscription');
      return subRecord();
    };
    router = createSubscriptionRouter(subs, pay, null);
    const api = await caller(['pay:write']);
    await api.subscription.create({ mandateId: MANDATE, idempotencyKey: 'sub-create-1' });
    expect(seen).toBe('sub-create-1');
  });

  it('refuses a blank Idempotency-Key before creating', async () => {
    const api = await caller(['pay:write']);
    await expect(api.subscription.create({ mandateId: MANDATE, idempotencyKey: '   ' })).rejects.toMatchObject({
      message: expect.stringContaining('pay.idempotency_required'),
      cause: expect.objectContaining({ code: 'pay.idempotency_required' }),
    });
    expect(calls).not.toContain('createSubscription');
  });

  it('maps an open mandate and an idempotency conflict to CONFLICT', async () => {
    const apiFor = async (code: 'pay.subscription_mandate_open' | 'pay.idempotency_conflict') => {
      subs.createSubscription = async () => {
        throw new PayError(code, code);
      };
      return createSubscriptionRouter(subs, pay, null).createCaller(await ctx(['pay:write']));
    };
    const open = await apiFor('pay.subscription_mandate_open');
    await expect(open.subscription.create({ mandateId: MANDATE })).rejects.toMatchObject({ code: 'CONFLICT' });
    const conflict = await apiFor('pay.idempotency_conflict');
    await expect(conflict.subscription.create({ mandateId: MANDATE, idempotencyKey: 'k' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

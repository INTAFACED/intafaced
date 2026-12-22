import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../shared/api';
import type { JournalStorage, JournalLocks } from '../../shared/minimal-original-journal';
import { createPersonalPayApi, createBusinessPayApi, createPayMutationGuard } from './pay-api';
import { sendOutput } from './schemas';
import { PAY_SUBSCRIPTION_CREATE } from '@intafaced/contracts/pay-subscription-procedures';
import { PAY_PAYMENT_GET } from '@intafaced/contracts/pay-payment-procedures';

const userId = '11111111-1111-4111-8111-111111111111';
const spaceId = '22222222-2222-4222-8222-222222222222';
const merchantId = '33333333-3333-4333-8333-333333333333';
const transferId = '44444444-4444-4444-8444-444444444444';
function response(data: unknown) {
  return new Response(JSON.stringify({ result: { data } }));
}

function nativeLockFixture(): JournalLocks {
  const held = new Set<string>();
  return {
    request: async (name: string, _options: unknown, work: (lock: unknown) => unknown) => {
      if (held.has(name)) return work(null);
      held.add(name);
      try {
        return await work({ name });
      } finally {
        held.delete(name);
      }
    },
  } as JournalLocks;
}
function createPersistentTestGuard(storage: JournalStorage) {
  const locks = nativeLockFixture();
  return createPayMutationGuard(storage, true, { durable: () => storage, locks: () => locks });
}

const TRADE_WIRE = {
  sharedFrom: false,
  releaseWindowSeconds: null,
  escrowKind: 'ledger',
  contract: null,
  terms: null,
  displayStatus: 'completed',
  feeBps: 30,
  fee: null,
  netAmount: null,
  settlement: { instant: true },
  releasePreview: null,
  escrowHeld: '0',
  reminders: { count: 0, lastAt: null, nextAt: null, max: null },
  mismatch: null,
  paymentValidation: { blocker: null },
  cancelReason: null,
} as const;
describe('Personal Pay network boundary', () => {
  it('sends from a space the partner bank holds, and names the partner’s move as the payment’s reference (J-pay-01 #5)', async () => {
    const posts: unknown[] = [];
    const api = createApiClient({
      fetch: async (url, options) => {
        if (String(url).includes('spaces.list'))
          return response([
            {
              id: spaceId,
              assetId: 'USDT',
              kind: 'primary',
              name: 'Main',
              goalTarget: null,
              lockedUntil: null,
              unlocksAt: null,
              unlockRequestedAt: null,
              billsPot: null,
              balance: '100',
              ledgerAccount: null,
              heldAt: {
                label: 'TEST partner bank',
                asOf: '2026-11-18T00:00:00.000Z',
                figure: {
                  state: 'known',
                  source: 'TEST partner bank',
                  amount: '100',
                  asOf: '2026-11-18T00:00:00.000Z',
                  staleAfterMs: 60_000,
                  reason: null,
                },
              },
            },
          ]);
        posts.push(JSON.parse(String(options?.body)));
        return response({
          ledgerTxId: null,
          partnerMove: { id: 'partner-move-1', label: 'TEST partner bank' },
          amount: '25',
          note: null,
          reference: null,
          requestId: null,
        });
      },
    });
    const pay = createPersonalPayApi(api, userId, createPayMutationGuard());
    const result = await pay.send({ transferId, fromSpaceId: spaceId, toUserId: merchantId, amount: '25' });
    expect(result).toEqual({ ok: true, data: { ledgerTxId: 'partner-move-1', amount: '25' } });
    expect(posts).toEqual([{ transferId, fromSpaceId: spaceId, toUserId: merchantId, amount: '25' }]);
  });
  it('refuses a send answer that names neither a ledger transaction nor a partner move', () => {
    expect(sendOutput.safeParse({ ledgerTxId: null, partnerMove: null, amount: '25' }).success).toBe(false);
    expect(sendOutput.safeParse({ ledgerTxId: 'l', partnerMove: { id: 'm' }, amount: '25' }).success).toBe(false);
  });
  it('a space the partner bank holds is read and offered as a source, paid from its partner account (#8841, J-pay-01 #3)', async () => {
    const heldId = '55555555-5555-4555-8555-555555555555';
    const row = { goalTarget: null, lockedUntil: null, unlocksAt: null, unlockRequestedAt: null, billsPot: null };
    const api = createApiClient({
      fetch: async () =>
        response([
          {
            ...row,
            id: spaceId,
            assetId: 'USDT',
            kind: 'primary',
            name: 'Main',
            balance: '5',
            ledgerAccount: { ownerType: 'user', ownerId: userId, assetId: 'USDT', kind: 'available' },
            heldAt: null,
          },
          {
            ...row,
            id: heldId,
            assetId: 'EUR',
            kind: 'primary',
            name: 'TEST partner account',
            balance: '12.5',
            ledgerAccount: null,
            heldAt: {
              label: 'TEST partner',
              asOf: '2026-11-18T00:00:00.000Z',
              figure: {
                state: 'known',
                source: 'TEST partner',
                amount: '12.5',
                asOf: '2026-11-18T00:00:00.000Z',
                staleAfterMs: 60_000,
                reason: null,
              },
            },
          },
        ]),
    });
    const read = await createPersonalPayApi(api, userId, createPayMutationGuard()).spaces();
    expect(read.ok, JSON.stringify(read)).toBe(true);
    if (!read.ok) return;
    expect(read.data.map((space) => [space.id, space.heldAt?.label ?? null])).toEqual([
      [spaceId, null],
      [heldId, 'TEST partner'],
    ]);
  });
  it('a space with neither a ledger account nor a partner holding it is not offered', async () => {
    const row = { goalTarget: null, lockedUntil: null, unlocksAt: null, unlockRequestedAt: null, billsPot: null };
    const api = createApiClient({
      fetch: async () =>
        response([
          { ...row, id: spaceId, assetId: 'USDT', kind: 'primary', name: 'Main', balance: '5', ledgerAccount: null, heldAt: null },
        ]),
    });
    const read = await createPersonalPayApi(api, userId, createPayMutationGuard()).spaces();
    expect(read).toMatchObject({ ok: true, data: [] });
  });
});

describe('Business Pay authority boundary', () => {
  it('refuses a foreign merchant projection even when the transport returns success', async () => {
    const api = createApiClient({
      fetch: async (url) =>
        String(url).includes('merchant.me')
          ? response({
              id: merchantId,
              userId,
              mode: 'gateway',
              status: 'active',
              kybStatus: 'approved',
              kybRef: 'verified',
              feeBps: null,
              starterFee: null,
            })
          : response({
              id: transferId,
              merchantId: spaceId,
              profileId: null,
              amount: '9',
              assetId: 'USD',
              method: 'card',
              railAdapter: 'acquirer',
              railRef: null,
              status: 'created',
              capturedAmount: '0',
              refundedAmount: '0',
              createdAt: '2026-10-07T12:00:00Z',
              customerRef: null,
              pricingSnapshot: null,
              failure: null,
              attempts: [],
              confirmations: null,
            }),
    });
    const pay = createBusinessPayApi(api, userId, {
      verified: true,
      companyId: 'verified-company',
      companyName: 'Company fixture',
      merchantId,
      userId,
      scopes: ['pay:read'],
    });
    expect(await pay.queryRecord(PAY_PAYMENT_GET, { paymentId: transferId })).toMatchObject({
      ok: false,
      reason: 'invalid_response',
      code: 'pay.merchant_projection_mismatch',
    });
  });
});

describe('subscription.create attempt ids', () => {
  const mandateId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const operation = `subscription-create:${mandateId}`;
  const lockId = `${userId}:${operation}`;
  const attemptIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const firstId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const secondId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const authority = {
    verified: true as const,
    companyId: 'verified-company',
    companyName: 'Company fixture',
    merchantId,
    userId,
    scopes: ['pay:read', 'pay:write'],
  };
  function subscriptionRow(id: string, status: 'active' | 'cancelled' = 'active') {
    return {
      id,
      mandateId,
      merchantId,
      customerId: 'cust-replay',
      nextRunAt: '2026-01-15T00:00:00.000Z',
      status,
      cancelledAt: status === 'cancelled' ? '2026-02-01T00:00:00.000Z' : null,
      path: 'crypto_invoice',
      createdAt: '2026-01-15T00:00:00.000Z',
      anchorAt: null,
      anchorOccurrence: 0,
      pausedAt: null,
      resumedAt: null,
      stalledAt: null,
      stallReason: null,
      priceId: null,
    };
  }
  function merchantResponse() {
    return response({
      id: merchantId,
      userId,
      mode: 'gateway',
      status: 'active',
      kybStatus: 'approved',
      kybRef: 'verified',
      feeBps: null,
      starterFee: null,
    });
  }
  function attemptOf(key: string | undefined) {
    expect(key?.startsWith(`${lockId}:`)).toBe(true);
    const attemptId = key!.slice(lockId.length + 1);
    expect(attemptId).toMatch(attemptIdPattern);
    expect(attemptId).not.toBe(lockId);
    return attemptId;
  }

  it('retries the stored attempt id after the response is lost and returns the original subscription', async () => {
    const creates: Array<{ idempotencyKey?: string; mandateId?: string; path?: string }> = [];
    const stored = new Map<string, ReturnType<typeof subscriptionRow>>();
    const subscription = subscriptionRow(firstId);
    const api = createApiClient({
      fetch: async (url, options) => {
        const href = String(url);
        if (href.includes('merchant.me')) return merchantResponse();
        if (!href.includes('subscription.create')) throw new Error(href);
        const body = JSON.parse(String(options?.body)) as { idempotencyKey?: string; mandateId?: string; path?: string };
        creates.push(body);
        const key = body.idempotencyKey ?? '';
        const prior = stored.get(key);
        if (!prior) {
          stored.set(key, subscription);
          throw new Error('socket hang up');
        }
        return response(prior);
      },
    });
    const pay = createBusinessPayApi(api, userId, authority, createPayMutationGuard());
    const lost = await pay.mutateRecord(PAY_SUBSCRIPTION_CREATE, { mandateId, path: 'crypto_invoice' }, 'pay:write', operation);
    expect(lost).toMatchObject({ ok: false, reason: 'uncertain' });
    const attemptId = attemptOf(creates[0]?.idempotencyKey);
    expect(creates[0]).toMatchObject({ mandateId, path: 'crypto_invoice' });
    expect(pay.guard.status(lockId)).toBe('uncertain');
    expect(pay.guard.reference(lockId)).toBe(attemptId);

    const replayed = await pay.mutateRecord(PAY_SUBSCRIPTION_CREATE, { mandateId, path: 'crypto_invoice' }, 'pay:write', operation);
    expect(replayed).toEqual({ ok: true, data: subscription });
    expect(creates[1]?.idempotencyKey).toBe(`${lockId}:${attemptId}`);
    expect(stored.size).toBe(1);
    expect(pay.guard.status(lockId)).toBeNull();
    expect(pay.guard.reference(lockId)).toBeNull();
  });

  it('clears the journal when a replay is a definite refusal so the next click uses a new attempt id', async () => {
    const creates: Array<{ idempotencyKey?: string }> = [];
    let createsSeen = 0;
    const api = createApiClient({
      fetch: async (url, options) => {
        const href = String(url);
        if (href.includes('merchant.me')) return merchantResponse();
        if (!href.includes('subscription.create')) throw new Error(href);
        const body = JSON.parse(String(options?.body)) as { idempotencyKey?: string };
        creates.push(body);
        createsSeen += 1;
        if (createsSeen === 1) throw new Error('socket hang up');
        if (createsSeen === 2) {
          return new Response(
            JSON.stringify({
              error: {
                message: 'pay.mandate_inactive: Mandate is inactive',
                data: { code: 'CONFLICT', cause: { code: 'pay.mandate_inactive' } },
              },
            }),
            { status: 409 },
          );
        }
        return response(subscriptionRow(secondId));
      },
    });
    const pay = createBusinessPayApi(api, userId, authority, createPayMutationGuard());
    const lost = await pay.mutateRecord(PAY_SUBSCRIPTION_CREATE, { mandateId, path: 'crypto_invoice' }, 'pay:write', operation);
    expect(lost).toMatchObject({ ok: false, reason: 'uncertain' });
    const attemptId = attemptOf(creates[0]?.idempotencyKey);
    expect(pay.guard.status(lockId)).toBe('uncertain');
    expect(pay.guard.reference(lockId)).toBe(attemptId);

    const refused = await pay.mutateRecord(PAY_SUBSCRIPTION_CREATE, { mandateId, path: 'crypto_invoice' }, 'pay:write', operation);
    expect(refused).toMatchObject({ ok: false, reason: 'error', code: 'pay.mandate_inactive' });
    expect(creates[1]?.idempotencyKey).toBe(`${lockId}:${attemptId}`);
    expect(pay.guard.status(lockId)).toBeNull();
    expect(pay.guard.reference(lockId)).toBeNull();

    const again = await pay.mutateRecord(PAY_SUBSCRIPTION_CREATE, { mandateId, path: 'crypto_invoice' }, 'pay:write', operation);
    expect(again).toEqual({ ok: true, data: subscriptionRow(secondId) });
    const nextAttempt = attemptOf(creates[2]?.idempotencyKey);
    expect(nextAttempt).not.toBe(attemptId);
    expect(pay.guard.status(lockId)).toBeNull();
  });
});

describe('Exact original P2P reconciliation identity', () => {
  for (const feature of ['offer', 'trade'] as const) {
    it('retains the original ' + feature + ' for a different same-owner row and accepts only its own current row', async () => {
      const requestedId = feature === 'offer' ? spaceId : transferId;
      const key = `${userId}:${feature}:${requestedId}`;
      const storageKey = 'pay.unresolved:' + key;
      const original = JSON.stringify({ status: 'uncertain', reference: feature === 'offer' ? 'pause' : 'confirmReceived' });
      const values = new Map([[storageKey, original]]);
      const guard = createPersistentTestGuard({
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
          values.set(key, value);
        },
        removeItem: (key) => {
          values.delete(key);
        },
      });
      let returnedId = merchantId;
      let posts = 0;
      const api = createApiClient({
        fetch: async (_url, options) => {
          if (options?.method === 'POST') posts++;
          return response(
            feature === 'offer'
              ? {
                  id: returnedId,
                  makerId: userId,
                  side: 'sell',
                  asset: 'USDT',
                  fiatCurrency: 'USD',
                  priceType: 'fixed',
                  price: '1',
                  minAmount: '1',
                  maxAmount: '2',
                  remainingAmount: '2',
                  totalAmount: '2',
                  filledAmount: '0',
                  tradesCompleted: 0,
                  nonInstantMethods: [],
                  acceptsNonInstant: false,
                  releaseWindowSeconds: null,
                  takerRequirements: null,
                  autoReply: '',
                  pauseReason: null,
                  closeReason: null,
                  visibility: 'public',
                  statusSince: '2026-10-10T00:00:00Z',
                  relistedFrom: null,
                  methods: [],
                  terms: '',
                  status: 'paused',
                  createdAt: '2026-10-10T00:00:00Z',
                }
              : {
                  id: returnedId,
                  offerId: spaceId,
                  sellerId: userId,
                  buyerId: merchantId,
                  asset: 'USDT',
                  amount: '2',
                  fiatCurrency: 'USD',
                  fiatAmount: '2',
                  price: '1',
                  method: 'isolated-method',
                  status: 'released',
                  resolution: 'released',
                  deadlineAt: null,
                  createdAt: '2026-10-10T00:00:00Z',
                  escrowedAt: '2026-10-10T00:01:00Z',
                  resolvedAt: '2026-10-10T00:02:00Z',
                  settledAt: '2026-10-10T00:03:00Z',
                  ...TRADE_WIRE,
                },
          );
        },
      });
      const pay = createPersonalPayApi(api, userId, guard);
      const reconcile = () => (feature === 'offer' ? pay.reconcileOffer(requestedId) : pay.reconcileTrade(requestedId));
      expect(await reconcile()).toMatchObject({ ok: false, reason: 'invalid_response', code: `pay.${feature}_original_mismatch` });
      expect([values.get(storageKey), guard.status(key), posts]).toEqual([original, 'uncertain', 0]);
      returnedId = requestedId;
      expect(await reconcile()).toMatchObject({ ok: true, data: { id: requestedId } });
      expect([values.has(storageKey), guard.status(key), posts]).toEqual([false, null, 0]);
    });
  }
});

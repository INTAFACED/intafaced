import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../shared/api';
import type { JournalStorage, JournalLocks } from '../../shared/minimal-original-journal';
import { createPersonalPayApi, createPayMutationGuard } from './pay-api';
import { sendOutput } from './schemas';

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

describe('reporting a sensitive payment-note remark (P-ads-merchant-19, J-p2p-04 #5)', () => {
  const tradeId = '0b6f1c1e-4a7d-4c55-9d1e-2f6f0e8a1b2c';
  const caseId = '88888888-8888-4888-8888-888888888888';
  const opened = {
    id: caseId,
    tradeId,
    reporterId: userId,
    reportedId: '22222222-2222-4222-8222-222222222222',
    reporterRole: 'seller',
    remark: 'USDT for order 12',
    status: 'open',
    openedAt: '2026-10-25T10:00:00.000Z',
  };
  it('sends the case id, the order and the quote, and reads the open case back', async () => {
    const sent: { url: string; body: unknown }[] = [];
    const api = createApiClient({
      fetch: async (url, options) => {
        sent.push({ url: String(url), body: JSON.parse(String(options?.body)) });
        return response(opened);
      },
    });
    const pay = createPersonalPayApi(api, userId, createPayMutationGuard());
    expect(await pay.reportSensitiveRemark(tradeId, caseId, 'USDT for order 12')).toEqual({ ok: true, data: opened });
    expect(sent).toEqual([
      { url: expect.stringContaining('trades.reportSensitiveRemark'), body: { caseId, tradeId, remark: 'USDT for order 12' } },
    ]);
  });

  it('sends a lost report again as it was, with no device journal holding the resend back', async () => {
    const bodies: unknown[] = [];
    let lose = true;
    const api = createApiClient({
      fetch: async (_url, options) => {
        bodies.push(JSON.parse(String(options?.body)));
        if (lose) {
          lose = false;
          return new Response(JSON.stringify({ error: { message: 'Connection ended' } }), { status: 503 });
        }
        return response(opened);
      },
    });
    const pay = createPersonalPayApi(api, userId, createPayMutationGuard());
    expect(await pay.reportSensitiveRemark(tradeId, caseId, 'USDT for order 12')).toMatchObject({ ok: false });
    expect(await pay.reportSensitiveRemark(tradeId, caseId, 'USDT for order 12')).toEqual({ ok: true, data: opened });
    expect(bodies).toEqual([
      { caseId, tradeId, remark: 'USDT for order 12' },
      { caseId, tradeId, remark: 'USDT for order 12' },
    ]);
  });

  it('reads the person’s own case on the order and whether they were reported', async () => {
    const urls: string[] = [];
    const answer = (body: unknown) =>
      createApiClient({
        fetch: async (url) => {
          urls.push(decodeURIComponent(String(url)));
          return response(body);
        },
      });
    const mine = { mine: opened, againstMe: null };
    expect(await createPersonalPayApi(answer(mine), userId, createPayMutationGuard()).remarkCase(tradeId)).toEqual({
      ok: true,
      data: mine,
    });
    expect(urls[0]).toContain('trades.remarkCase');
    expect(urls[0]).toContain(tradeId);
    const against = { mine: null, againstMe: { caseId, openedAt: '2026-10-25T10:00:00.000Z' } };
    expect(await createPersonalPayApi(answer(against), userId, createPayMutationGuard()).remarkCase(tradeId)).toEqual({
      ok: true,
      data: against,
    });
  });

  it('passes a refusal through with its code, and refuses an answer that is not a case', async () => {
    const refusing = createApiClient({
      fetch: async () =>
        new Response(
          JSON.stringify({ error: { message: 'exists', data: { code: 'CONFLICT', cause: { code: 'p2p.remark_case_exists' } } } }),
          {
            status: 409,
          },
        ),
    });
    expect(
      await createPersonalPayApi(refusing, userId, createPayMutationGuard()).reportSensitiveRemark(tradeId, caseId, 'x'),
    ).toMatchObject({
      ok: false,
      code: 'p2p.remark_case_exists',
    });
    const odd = createApiClient({ fetch: async () => response({ ...opened, status: 'closed' }) });
    expect(await createPersonalPayApi(odd, userId, createPayMutationGuard()).reportSensitiveRemark(tradeId, caseId, 'x')).toMatchObject({
      ok: false,
    });
  });
});

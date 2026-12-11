import { describe, expect, it, beforeEach, vi } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import { INTERACTIVE_ONLY_SCOPES, SESSION_SCOPES, assertKeyScopesAllowed, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { InsufficientFundsError, parseAmount as amt, stampPostAttempts } from '@intafaced/ledger-client';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { createPayRouter } from './router.js';
import { fenceSandboxKeyCalls } from './sandbox-key-routing.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { defaultDisputeCaseStore } from './fraud/dispute-case.js';
import { defaultFraudReviewQueue } from './fraud/review-queue.js';
import { PayError, assertPaymentHistoryLimit, type PayService, type PaymentView, type SettlementRecord } from './payment-service.js';
import type { DepositRecord, UserMoneyService, WithdrawalRecord } from './user-money-service.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';

/** A refusal from the ledger on a first, single attempt, stamped as the HTTP client and the memory ledger stamp it. */
function firstAttempt<E extends Error>(err: E): E {
  stampPostAttempts(err, 1);
  return err;
}

/**
 * The tRPC boundary.
 *
 * No database and no ledger: the service is a stub, because what this file is
 * about is the CONTRACT, not the payments maths. Three things cross this
 * boundary and every one of them is a way to lose money quietly:
 *
 *   1. Money, which is a decimal string in both directions. A JSON number that
 *      slips through is a float in a payments book.
 *   2. Errors, which a caller has to be able to tell apart — a declined card,
 *      a malformed request and an unavailable rail need three different
 *      responses from a merchant's integration, and collapsing them into
 *      "500" costs somebody a day.
 *   3. Authority. Taking a payment and sending money back out are not the same
 *      permission, and §22 says pay is custodial, so verification applies.
 */

const authConfig = {
  secret: 'a-test-signing-secret-that-is-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const USER = '66666666-6666-4666-8666-666666666666';
const CONFIRM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APPROVED = { approvalId: 'appr-1', operationId: 'op-1' };
const MERCHANT = '55555555-5555-4555-8555-555555555555';
const PAYMENT = '44444444-4444-4444-8444-444444444444';
const SETTLEMENT = '33333333-3333-4333-8333-333333333333';

/**
 * `pay` is `OPEN_FULL` in the jurisdiction matrix — custodial Fiat Plane, so
 * `full` verification is the floor. Anything less is refused by the guard, not
 * by this service.
 */
async function ctx(
  scopes: string[],
  opts: {
    tier?: 'none' | 'basic' | 'full';
    region?: string;
    mfa?: boolean;
    userId?: string;
    apiKeyId?: string;
    stepUpScopes?: string[];
    keyEnv?: 'live' | 'sandbox';
  } = {},
): Promise<Context> {
  const region = opts.region ?? 'DE';
  if (scopes.length === 0) return { principal: null, region, requestId: 'req-1' };

  const { token } = await issueAccessToken(
    {
      userId: opts.userId ?? USER,
      sessionId: '77777777-7777-4777-8777-777777777777',
      scopes,
      tier: opts.tier ?? 'full',
      mfa: opts.mfa ?? true,
      ...(opts.apiKeyId ? { apiKeyId: opts.apiKeyId } : {}),
      ...(opts.stepUpScopes ? { stepUpScopes: opts.stepUpScopes } : {}),
      ...(opts.keyEnv ? { keyEnv: opts.keyEnv } : {}),
    },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), region, requestId: 'req-1' };
}

// ── The stub ─────────────────────────────────────────────────────────────────

function paymentView(overrides: Partial<PaymentView> = {}): PaymentView {
  return {
    id: PAYMENT,
    merchantId: MERCHANT,
    profileId: null,
    amount: amt('100'),
    assetId: 'USDT',
    method: 'card',
    railAdapter: 'card-sandbox',
    railRef: 'ch_1',
    status: 'authorized',
    capturedAmount: 0n,
    refundedAmount: 0n,
    createdAt: new Date('2026-07-27T12:00:00.000Z'),
    customerRef: null,
    ...overrides,
  };
}

const LINK = '88888888-8888-4888-8888-888888888888';
const SESSION = '99999999-9999-4999-8999-999999999999';

function checkoutSession(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION,
    status: 'open' as const,
    label: 'Invoice',
    // A DECIMAL STRING, because that is what `CheckoutSessionView` carries.
    // A bigint here would be caught by the output schema, which is the point.
    amount: '19.99',
    currency: 'USDT',
    method: 'crypto',
    expiresAt: '2026-07-30T12:15:00.000Z',
    instruction: { reference: '0xacceptance01', amount: '19.99', currency: 'USDT' },
    ...overrides,
  };
}

function settlementRecord(overrides: Partial<SettlementRecord> = {}): SettlementRecord {
  return {
    id: SETTLEMENT,
    merchantId: MERCHANT,
    window: '2026-07-27',
    assetId: 'USDT',
    gross: amt('100'),
    fees: amt('2.5'),
    net: amt('97.5'),
    payoutMethod: 'ledger',
    payoutRef: null,
    payoutAttempts: 0,
    status: 'posted',
    ...overrides,
  };
}

interface Stub {
  service: PayService;
  calls: Array<{ method: string; args: unknown[] }>;
  /** Make the next service call throw this. */
  fail(err: unknown): void;
  /** Whose merchant every payment and settlement in this stub belongs to. */
  ownedBy(userId: string): void;
}

function stubService(): Stub {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  let nextError: unknown = null;
  let merchantOwner = USER;

  const record = <T>(method: string, result: (...args: never[]) => T) =>
    ((...args: never[]) => {
      calls.push({ method, args });
      if (nextError) {
        const err = nextError;
        nextError = null;
        return Promise.reject(err);
      }
      return Promise.resolve(result(...args));
    }) as never;

  const merchant = () => ({
    id: MERCHANT,
    userId: merchantOwner,
    mode: 'gateway' as const,
    tier: 0,
    kybStatus: 'none' as const,
    kybRef: null as string | null,
    status: 'active' as const,
    pricing: { feeBps: 250 },
    settlementPrefs: {},
  });

  const service = partial<PayService>({
    createMerchant: record('createMerchant', merchant),
    getMerchant: record('getMerchant', merchant),
    getMerchantByUserId: record('getMerchantByUserId', merchant),
    submitKyb: record('submitKyb', () => ({ ...merchant(), kybStatus: 'pending' as const, kybRef: 'dossier-1' })),
    decideKyb: record('decideKyb', (input: { beforeWrite?: () => Promise<void> }) => {
      const consume = input.beforeWrite?.() ?? Promise.resolve();
      return consume.then(() => ({ ...merchant(), kybStatus: 'approved' as const, kybRef: 'dossier-1' }));
    }),
    decideKybStub: record('decideKybStub', () => ({ ...merchant(), kybStatus: 'approved' as const, kybRef: 'dossier-1' })),
    listPayments: record('listPayments', () => ({
      items: [{ ...paymentView({ status: 'captured', capturedAmount: amt('100') }), pricingSnapshot: null, failure: null }],
      nextCursor: null,
      summary: {
        matchedCount: '1',
        succeededCount: '1',
        failedCount: '0',
        finishedCount: '1',
        successRate: '100',
      },
    })),
    createProfile: record('createProfile', () => ({ id: SETTLEMENT, merchantId: MERCHANT })),
    clearingBalance: record('clearingBalance', () => amt('100.5')),
    merchantBalance: record('merchantBalance', () => amt('97.5')),
    createPayment: record('createPayment', () => paymentView({ status: 'created', railRef: null })),
    authorize: record('authorize', () => paymentView()),
    capture: record('capture', () => paymentView({ status: 'captured', capturedAmount: amt('100') })),
    refund: record('refund', () => paymentView({ status: 'refunded', capturedAmount: amt('100'), refundedAmount: amt('100') })),
    getPayment: record('getPayment', () => paymentView()),
    listPaymentAttempts: record('listPaymentAttempts', () => []),
    history: record('history', (_paymentId: string, limit?: number) => {
      assertPaymentHistoryLimit(limit);
      return [{ id: PAYMENT, event: 'created', payload: { amount: '100' }, railEventId: null, ts: new Date('2026-07-27T12:00:00.000Z') }];
    }),
    settleWindow: record('settleWindow', () => settlementRecord()),
    releasePendingSettlement: record('releasePendingSettlement', () => settlementRecord({ status: 'failed' })),
    payoutSettlement: record('payoutSettlement', () =>
      settlementRecord({ status: 'paid_out', payoutMethod: 'card-sandbox', payoutRef: 'po_1' }),
    ),
    getSettlement: record('getSettlement', () => settlementRecord()),
    listSettlements: record('listSettlements', () => ({
      items: [
        {
          ...settlementRecord(),
          createdAt: new Date('2026-07-27T00:00:00.000Z'),
          sentAt: null,
          settledAt: new Date('2026-07-27T01:00:00.000Z'),
          failedAt: null,
          failure: null,
          pricingSnapshot: null,
        },
      ],
      nextCursor: null,
    })),
    createPaymentLink: record('createPaymentLink', () => ({
      id: LINK,
      token: 'pl_generated_token',
      prefix: 'pl_generat',
      label: 'Invoice',
      expiresAt: new Date('2026-08-29T00:00:00.000Z'),
      maxUses: null,
      checkoutUrl: '/checkout?token=pl_generated_token',
    })),
    resolvePaymentLink: record('resolvePaymentLink', () => ({
      id: LINK,
      merchantId: MERCHANT,
      profileId: null,
      label: 'Invoice',
      amount: '19.99',
      currency: 'USDT',
      expiresAt: '2026-08-29T00:00:00.000Z',
      remainingUses: null,
      checkoutConfig: {},
    })),
    openCheckoutSession: record('openCheckoutSession', () => ({
      sessionToken: 'cs_generated_session_token',
      session: checkoutSession(),
    })),
    getCheckoutSession: record('getCheckoutSession', () => checkoutSession()),
  });

  return {
    service,
    calls,
    fail: (err) => {
      nextError = err;
    },
    ownedBy: (userId) => {
      merchantOwner = userId;
    },
  };
}

// ── The user-money stub ──────────────────────────────────────────────────────

const DEPOSIT = '12121212-1212-4212-8212-121212121212';
const WITHDRAWAL = '13131313-1313-4313-8313-131313131313';

interface MoneyStub {
  service: UserMoneyService;
  calls: Array<{ method: string; args: unknown[] }>;
  fail(err: unknown): void;
  /** Whose withdrawal `get` returns. */
  ownedBy(userId: string): void;
}

function stubUserMoney(): MoneyStub {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  let nextError: unknown = null;
  let owner = USER;

  const record = <T>(method: string, result: (...args: never[]) => T) =>
    ((...args: never[]) => {
      calls.push({ method, args });
      if (nextError) {
        const err = nextError;
        nextError = null;
        return Promise.reject(err);
      }
      return Promise.resolve(result(...args));
    }) as never;

  const deposit = (): DepositRecord => ({
    id: DEPOSIT,
    userId: USER,
    assetId: 'USDT',
    amount: amt('100'),
    rail: 'card-sandbox',
    railRef: 'psp_1',
    creditedBy: 'operator-identity-that-must-not-leak',
    status: 'credited',
    createdAt: new Date('2026-07-27T12:00:00.000Z'),
  });

  const withdrawal = (): WithdrawalRecord => ({
    id: WITHDRAWAL,
    userId: owner,
    assetId: 'USDT',
    amount: amt('40'),
    rail: 'card-sandbox',
    destination: { kind: 'bank', ref: 'DE89370400440532013000' },
    clientRef: 'w-1',
    railRef: 'po_1',
    attempts: 0,
    failureCode: null,
    status: 'sent',
    createdAt: new Date('2026-07-27T12:00:00.000Z'),
    networkId: null,
    quoteRef: null,
    fee: null,
  });

  const service = partial<UserMoneyService>({
    credit: record('credit', deposit),
    withdraw: record('withdraw', withdrawal),
    // Every address here is outside the platform (W-withdraw-14), so `withdrawal.create` keeps the named rail. Not recorded:
    // the tests count the money calls.
    platformDestination: async () => ({ kind: 'external' }),
    getWithdrawal: record('getWithdrawal', withdrawal),
    listWithdrawals: record('listWithdrawals', () => [withdrawal()]),
    availableBalance: record('availableBalance', () => amt('60.5')),
    // Mirrors the real read: the owner it is given must match the row's owner.
    supportReadWithdrawal: record('supportReadWithdrawal', (withdrawalId: string, ownerUserId: string) => {
      if (owner !== ownerUserId) throw new PayError('This withdrawal belongs to another account', 'pay.wallet_forbidden');
      return {
        withdrawalId,
        userId: owner,
        label: 'irreversible' as const,
        controls: [] as string[],
        attempts: [{ outcome: 'accepted', railRef: 'po_1' }],
        status: 'sent',
      };
    }),
  });

  return {
    service,
    calls,
    fail: (err) => {
      nextError = err;
    },
    ownedBy: (userId) => {
      owner = userId;
    },
  };
}

const rails = new RailRegistry([new CardSandboxAdapter({ secret: 'router-test-secret-at-least-32-characters', toleranceSeconds: 300 })]);

let stub: Stub;
let money: MoneyStub;
let router: ReturnType<typeof createPayRouter>;

beforeEach(() => {
  stub = stubService();
  money = stubUserMoney();
  router = createPayRouter(
    stub.service,
    rails,
    money.service,
    null,
    undefined,
    stubApprovalConsumer(CONFIRM),
    null,
    undefined,
    (async () => [
      {
        profile_version: '0',
        legal_name: null,
        statement_descriptor: null,
        industry: null,
        address_line1: null,
        address_line2: null,
        address_city: null,
        address_region: null,
        address_postal_code: null,
        address_country: null,
      },
    ]) as never,
    { bps: 250, source: 'local_test' },
  );
});

const caller = async (scopes: string[], opts?: Parameters<typeof ctx>[1]) => router.createCaller(await ctx(scopes, opts));

// ── Money on the wire ────────────────────────────────────────────────────────


// ── Error mapping ────────────────────────────────────────────────────────────

describe('a caller can tell the failures apart', () => {
  const codeOf = async (err: unknown) => (err as { code?: string }).code;




  it('declares identity-admission and refund-id refusals on PAY_PAYMENT_* records under strict refusal checking', async () => {
    const admissionCases = [
      ['pay.identity_admission_conflict', 'CONFLICT'],
      ['pay.identity_admission_denied', 'FORBIDDEN'],
      ['pay.identity_admission_unavailable', 'PRECONDITION_FAILED'],
    ] as const;
    const refundCases = [
      ...admissionCases,
      ['pay.refund_id_conflict', 'CONFLICT'],
      ['pay.refund_id_spent', 'CONFLICT'],
      ['pay.refund_id_required', 'BAD_REQUEST'],
      ['pay.invalid_refund_id', 'BAD_REQUEST'],
    ] as const;

    vi.stubEnv('PROCEDURE_REFUSALS_STRICT', '1');
    try {
      const writer = await caller(['pay:write']);
      for (const [code, expectedStatus] of admissionCases) {
        stub.fail(new PayError('admission', code));
        const createErr = await writer.payment
          .create({ merchantId: MERCHANT, amount: '1', assetId: 'USDT', method: 'card', railAdapter: 'card-sandbox' })
          .catch((e: unknown) => e);
        expect(await codeOf(createErr), `payment.create ${code}`).toBe(expectedStatus);

        stub.fail(new PayError('admission', code));
        const authErr = await writer.payment.authorize({ paymentId: PAYMENT }).catch((e: unknown) => e);
        expect(await codeOf(authErr), `payment.authorize ${code}`).toBe(expectedStatus);

        stub.fail(new PayError('admission', code));
        const captureErr = await writer.payment.capture({ paymentId: PAYMENT }).catch((e: unknown) => e);
        expect(await codeOf(captureErr), `payment.capture ${code}`).toBe(expectedStatus);
      }

      const refunder = await caller(['pay:refund']);
      for (const [code, expectedStatus] of refundCases) {
        stub.fail(new PayError('refund', code));
        const refundErr = await refunder.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-test-1' }).catch((e: unknown) => e);
        expect(await codeOf(refundErr), `payment.refund ${code}`).toBe(expectedStatus);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });





  it('refuses a refund with no refundId and never reaches the service (a retry must carry the same id)', async () => {
    const api = await caller(['pay:refund']);
    // @ts-expect-error — refundId is required on the tRPC door; this is the retry-pays-twice input.
    const err = await api.payment.refund({ paymentId: PAYMENT, amount: '1' }).catch((e: unknown) => e);
    expect(await codeOf(err)).toBe('BAD_REQUEST');
    expect(stub.calls.filter((c) => c.method === 'refund')).toHaveLength(0);
  });

  it('refuses a whitespace-only refundId, as the REST door treats it as absent', async () => {
    const api = await caller(['pay:refund']);
    const err = await api.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: '   ' }).catch((e: unknown) => e);
    expect(await codeOf(err)).toBe('BAD_REQUEST');
    expect(stub.calls.filter((c) => c.method === 'refund')).toHaveLength(0);
  });

  it('passes the caller refundId and credential authority to the service verbatim, so a retry is the same refund', async () => {
    const api = await caller(['pay:refund']);
    await api.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'biz-refund-9' });
    await api.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'biz-refund-9' });
    const calls = stub.calls.filter((c) => c.method === 'refund');
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.args[2]).toEqual({
        refundId: 'biz-refund-9',
        identityAuthority: {
          kind: 'credential',
          subject: {
            userId: USER,
            credential: { kind: 'session', sessionId: '77777777-7777-4777-8777-777777777777' },
          },
        },
      });
    }
  });

});

// ── Authority ────────────────────────────────────────────────────────────────

describe('authority', () => {


  it('TAKING A PAYMENT DOES NOT GRANT REFUNDING IT', async () => {
    const api = await caller(['pay:write']);
    // `pay:write` implies `pay:read` and nothing else. Money going back out is
    // its own authority.
    await expect(api.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-test-1' })).rejects.toThrow(/pay:refund/);
    expect(stub.calls.filter((c) => c.method === 'refund')).toHaveLength(0);
  });


  it('a pay:payout caller still cannot name a destination', async () => {
    // D-142. The scope is no longer interactive-only (D-145). Naming a destination stays refused.
    const api = await caller(['pay:payout'], { mfa: false });
    const err = await api.settlement
      .payout({
        settlementId: SETTLEMENT,
        railId: 'card-sandbox',
        destination: { kind: 'bank', ref: 'X' },
      })
      .catch((e: unknown) => e);

    expect((err as Error).message).toMatch(/cannot name a destination/i);
    expect(stub.calls.filter((c) => c.method === 'payoutSettlement')).toHaveLength(0);
    expect(INTERACTIVE_ONLY_SCOPES).not.toContain('pay:payout');
    expect(() => assertKeyScopesAllowed(['pay:payout'])).not.toThrow();
  });

  it('a step-up refund token refunds, and a plain session or a key without the scope cannot', async () => {
    const stepped = await caller(['pay:read', 'pay:refund'], { mfa: true, stepUpScopes: ['pay:refund'] });
    await stepped.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-step' });
    expect(stub.calls.filter((c) => c.method === 'refund')).toHaveLength(1);

    const plain = await caller([...SESSION_SCOPES]);
    await expect(plain.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-plain' })).rejects.toThrow(/pay:refund/);

    const key = await caller(['pay:read', 'pay:write'], { mfa: false, apiKeyId: '88888888-8888-4888-8888-888888888888' });
    await expect(key.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-key' })).rejects.toThrow(/pay:refund/);

    const explicit = await caller(['pay:read', 'pay:refund'], { mfa: false, apiKeyId: '99999999-9999-4999-8999-999999999999' });
    await explicit.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-explicit' });
    expect(stub.calls.filter((c) => c.method === 'refund')).toHaveLength(2);
  });

  it('REFUSES default SESSION_SCOPES on merchant money procedures', async () => {
    // pay:* are WITHHELD_FROM_SESSION — a normal login must never capture/refund/payout.
    // Do not invent a grant path here; only lock the refuse.
    const sessionScopes = [...SESSION_SCOPES];
    expect(sessionScopes).not.toEqual(expect.arrayContaining(['pay:read', 'pay:write', 'pay:refund', 'pay:payout']));

    for (const scope of sessionScopes) {
      const api = await caller([scope]);
      await expect(
        api.payment.create({
          merchantId: MERCHANT,
          amount: '1',
          assetId: 'USDT',
          method: 'card',
          railAdapter: 'card-sandbox',
        }),
      ).rejects.toThrow(/pay:write/);
      await expect(api.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-test-1' })).rejects.toThrow(/pay:refund/);
      await expect(
        api.settlement.payout({
          settlementId: SETTLEMENT,
          railId: 'card-sandbox',
          destination: { kind: 'bank', ref: 'X' },
        }),
      ).rejects.toThrow(/pay:payout/);
    }
    expect(stub.calls.filter((c) => c.method === 'createPayment')).toHaveLength(0);
    expect(stub.calls.filter((c) => c.method === 'refund')).toHaveLength(0);
    expect(stub.calls.filter((c) => c.method === 'payoutSettlement')).toHaveLength(0);
  });

  it('requires explicit read authority alongside each write scope', async () => {
    for (const scope of ['pay:write', 'pay:refund', 'pay:payout']) {
      const api = await caller([scope]);
      await expect(api.payment.get({ paymentId: PAYMENT })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });




});

// ── Ownership ────────────────────────────────────────────────────────────────

/**
 * A scope answers "may this principal do this KIND of thing". It has never
 * answered "may they do it to THIS row", and `pay:read` is held by every
 * merchant on the platform.
 *
 * Each procedure gets two tests, and the second is the one that catches the
 * worse bug: a check tight enough to lock the owner out of their own payments
 * is a self-inflicted outage, where the IDOR is at least only a breach of one
 * record at a time.
 */
describe('a merchant reaches their own rows and nobody else’s', () => {
  /** A second merchant, owned by a different user, with the same MERCHANT id. */
  const ANOTHER_USER = '88888888-8888-4888-8888-888888888888';

  const codeOf = (err: unknown) => (err as { code?: string }).code;

  it('refuses payment.get on another merchant’s payment', async () => {
    stub.ownedBy(ANOTHER_USER);
    const api = await caller(['pay:read']);

    const err = await api.payment.get({ paymentId: PAYMENT }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('NOT_FOUND');
  });


  it('refuses payment.history on another merchant’s payment, and never reads the log', async () => {
    stub.ownedBy(ANOTHER_USER);
    const api = await caller(['pay:read']);

    const err = await api.payment.history({ paymentId: PAYMENT }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('NOT_FOUND');
    // Refused before the read, not after it. `payment_events` carries
    // instrument metadata and customer references; not returning it is not the
    // same as not fetching it.
    expect(stub.calls.filter((c) => c.method === 'history')).toHaveLength(0);
  });



  it('refuses settlement.get on another merchant’s settlement', async () => {
    stub.ownedBy(ANOTHER_USER);
    const api = await caller(['pay:read']);

    const err = await api.settlement.get({ settlementId: SETTLEMENT }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('NOT_FOUND');
  });



  it('refuses settlement.list on another merchant, and never lists', async () => {
    stub.ownedBy(ANOTHER_USER);
    const api = await caller(['pay:read']);
    const err = await api.settlement.list({ merchantId: MERCHANT }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('NOT_FOUND');
    expect(stub.calls.filter((c) => c.method === 'listSettlements')).toHaveLength(0);
  });







  it('refuses with NOT_FOUND, consistently, on all three (someone else’s row is indistinguishable from a missing one)', async () => {
    stub.ownedBy(ANOTHER_USER);
    const api = await caller(['pay:read']);

    // Stated as its own test because the value here is the CONSISTENCY: a
    // client that learns to branch on one of these must be able to branch on
    // all of them. NOT_FOUND, never FORBIDDEN: a distinct refusal for "exists but
    // not yours" is an existence oracle (see merchant-ownership.ts).
    const codes = await Promise.all(
      [
        api.payment.get({ paymentId: PAYMENT }),
        api.payment.history({ paymentId: PAYMENT }),
        api.settlement.get({ settlementId: SETTLEMENT }),
      ].map((p) => p.catch((e: unknown) => codeOf(e))),
    );
    expect(codes).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND']);
  });

  it('refuses payment.capture on another merchant’s payment before the rail runs', async () => {
    stub.ownedBy(ANOTHER_USER);
    const api = await caller(['pay:write']);
    const err = await api.payment.capture({ paymentId: PAYMENT }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('NOT_FOUND');
    expect(stub.calls.filter((c) => c.method === 'capture')).toHaveLength(0);
  });

  it('refuses settlement.payout on another merchant’s settlement before the rail runs', async () => {
    stub.ownedBy(ANOTHER_USER);
    const api = await caller(['pay:payout'], { mfa: true });
    const err = await api.settlement
      .payout({ settlementId: SETTLEMENT, railId: 'card-sandbox', destination: { kind: 'bank', ref: 'GB82WEST12345698765432' } })
      .catch((e: unknown) => e);
    expect(codeOf(err)).toBe('NOT_FOUND');
    expect(stub.calls.filter((c) => c.method === 'payoutSettlement')).toHaveLength(0);
  });



  // Bidi marks and overrides, line and paragraph separators, zero-width space, word joiner and BOM. U+200D (ZWJ) is allowed.
  const INVISIBLE_NAME_CHARS = [
    '\u061c',
    '\u200e',
    '\u200f',
    '\u202a',
    '\u202b',
    '\u202c',
    '\u202d',
    '\u202e',
    '\u2066',
    '\u2067',
    '\u2068',
    '\u2069',
    '\u2028',
    '\u2029',
    '\u200b',
    '\u2060',
    '\ufeff',
  ];






  it('reports an unset merchant fee as null and keeps an explicit zero', async () => {
    const me = async (feeBps: number | undefined) => {
      const pay = partial<PayService>({
        getMerchantByUserId: async () => ({
          id: MERCHANT,
          userId: USER,
          mode: 'gateway' as const,
          tier: 0,
          settlementPrefs: {},
          status: 'active' as const,
          kybStatus: 'none' as const,
          kybRef: null,
          pricing: feeBps === undefined ? {} : { feeBps },
        }),
      });
      return createPayRouter(pay, rails, money.service, null, undefined, stubApprovalConsumer(CONFIRM))
        .createCaller(await ctx(['pay:read']))
        .merchant.me();
    };
    expect((await me(undefined))?.feeBps).toBeNull();
    expect((await me(undefined))?.starterFee).toBeNull();
    expect((await me(0))?.feeBps).toBe(0);
    expect((await me(250))?.feeBps).toBe(250);
  });



});

// ── User money in: the operator deposit ──────────────────────────────────────

/**
 * `deposit.credit` credits a user's spendable balance. Every test here asks the
 * same question: could the BENEFICIARY have called this?
 */

describe('leftover treasury mutates consume identity approval', () => {


  it('openDispute answers a named precondition error, not a 500 and not a recorded case, when the ledger refuses the opening for funds', async () => {
    const service = stub.service as { openChargeback: unknown };
    service.openChargeback = async () => {
      throw firstAttempt(new InsufficientFundsError('acct', 'USDT', '40.5', '0'));
    };
    const api = await caller(['admin:treasury']);
    const disputeId = `dsp-uncovered-${Date.now()}`;
    const input = {
      disputeId,
      paymentId: PAYMENT,
      merchantId: MERCHANT,
      amount: '40.50',
      assetId: 'USDT',
      confirmOperatorId: CONFIRM,
      ...APPROVED,
    };
    await expect(api.fraud.openDispute(input)).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: expect.stringContaining('pay.chargeback_uncovered'),
    });
    // Nothing was recorded: the case store keeps its first answer, so a recorded refusal would mask a later retry that posts.
    expect(defaultDisputeCaseStore.get(disputeId)).toBeNull();

    service.openChargeback = async () => ({ txId: 'tx-after-topup' });
    const retried = await api.fraud.openDispute(input);
    expect(retried).toMatchObject({ disputeId, ledgerWire: 'posted', ledgerTxId: 'tx-after-topup' });
  });

  it('openDispute never says nothing was booked when the refused post was a retry: an earlier attempt may still book', async () => {
    const service = stub.service as { openChargeback: unknown };
    service.openChargeback = async () => {
      const refusal = new InsufficientFundsError('acct', 'USDT', '40.5', '0');
      stampPostAttempts(refusal, 2);
      throw refusal;
    };
    const api = await caller(['admin:treasury']);
    const disputeId = `dsp-retried-${Date.now()}`;
    const err = await api.fraud
      .openDispute({
        disputeId,
        paymentId: PAYMENT,
        merchantId: MERCHANT,
        amount: '40.50',
        assetId: 'USDT',
        confirmOperatorId: CONFIRM,
        ...APPROVED,
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain('nothing was booked');
    expect(err).not.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(defaultDisputeCaseStore.get(disputeId)).toBeNull();
  });


  it('listOpenReviews names who claimed a claimed review and when (#11917)', async () => {
    const merchant = await caller(['pay:write']);
    const id = `rev-claimant-${Date.now()}`;
    await merchant.fraud.enqueueReview({
      id,
      merchantId: MERCHANT,
      amount: '99',
      assetId: 'USDT',
      recentPaymentCount: 50,
      thresholds: { maxPaymentsInWindow: 5, velocityCountAction: 'review' },
    });
    const api = await caller(['admin:treasury']);
    const open = (await api.fraud.listOpenReviews({ limit: 200 })).find((r) => r.id === id);
    expect(open).toMatchObject({ status: 'open', claimedBy: null, claimedAt: null });
    const claim = await api.fraud.claimReview({ id });
    const claimed = (await api.fraud.listOpenReviews({ limit: 200 })).find((r) => r.id === id);
    expect(claimed).toMatchObject({ status: 'claimed', claimedBy: claim.claimedBy, claimedAt: claim.claimedAt });
    expect(claimed?.claimedBy).toEqual(expect.any(String));
    expect(claimed?.claimedAt).toEqual(expect.any(String));
  });

  it('refuses list, claim, and decide to a caller who is not an operator', async () => {
    const merchant = await caller(['pay:write']);
    const id = `rev-op-${Date.now()}`;
    await merchant.fraud.enqueueReview({
      id,
      merchantId: MERCHANT,
      amount: '99',
      assetId: 'USDT',
      recentPaymentCount: 50,
      thresholds: { maxPaymentsInWindow: 5, velocityCountAction: 'review' },
    });
    await expect(merchant.fraud.listOpenReviews({ limit: 50 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(merchant.fraud.claimReview({ id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(merchant.fraud.resolveReview({ id, outcome: 'allow' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(defaultFraudReviewQueue.get(id)?.status).toBe('open');
  });
});

// ── User money out: the withdrawal ───────────────────────────────────────────

describe('withdrawal.create is the interactive, 2FA-backed path off the platform', () => {
  const codeOf = (err: unknown) => (err as { code?: string }).code;
  const body = {
    assetId: 'USDT',
    amount: '40',
    railId: 'card-sandbox',
    destination: { kind: 'bank', ref: 'DE89370400440532013000' },
    clientRef: 'w-1',
  };







  it('carries the network and the accepted quote of a send out of the platform to the send (J-wallet-05 #6)', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    await api.withdrawal.create({ ...body, railId: 'crypto-native', networkId: 'ethereum', quoteRef: 'q-1' });
    const call = money.calls.find((c) => c.method === 'withdraw')!;
    expect(call.args[0]).toMatchObject({ rail: 'crypto-native', networkId: 'ethereum', quoteRef: 'q-1' });
  });


  it('takes the account from the token — there is no userId to tamper with', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    // The input is strict: a userId is refused as a bad request, so it can never name another account.
    await expect(api.withdrawal.create({ ...body, userId: '66666666-6666-4666-8666-666666666667' } as never)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    expect(money.calls.filter((c) => c.method === 'withdraw')).toHaveLength(0);

    await api.withdrawal.create(body);
    const call = money.calls.find((c) => c.method === 'withdraw')!;
    expect((call.args[0] as { userId: string }).userId).toBe(USER);
  });










});

describe('withdrawal reads', () => {
  const codeOf = (err: unknown) => (err as { code?: string }).code;






  it('serve the owner their own withdrawal through the support read', async () => {
    const api = await caller(['support:read'], { tier: 'basic' });
    await expect(api.withdrawal.supportRead({ withdrawalId: WITHDRAWAL })).resolves.toMatchObject({
      withdrawalId: WITHDRAWAL,
      userId: USER,
    });
  });

  it('REFUSE ANOTHER ACCOUNT’S WITHDRAWAL on the support read, and never take the owner from the request', async () => {
    money.ownedBy('88888888-8888-4888-8888-888888888888');
    const api = await caller(['support:read'], { tier: 'basic' });

    const err = await api.withdrawal.supportRead({ withdrawalId: WITHDRAWAL }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('FORBIDDEN');

    // An extra owner field is ignored, so naming the real owner changes nothing.
    const relabelled = await api.withdrawal
      .supportRead({ withdrawalId: WITHDRAWAL, ownerUserId: '88888888-8888-4888-8888-888888888888' } as never)
      .catch((e: unknown) => e);
    expect(codeOf(relabelled)).toBe('FORBIDDEN');
    expect(money.calls.filter((c) => c.method === 'supportReadWithdrawal').every((c) => c.args[1] === USER)).toBe(true);
  });

});

// ── The public checkout contract ─────────────────────────────────────────────
//
// `checkout.open` is a `publicProcedure` that takes money from somebody who is
// not logged in. There is no principal, so there is no scope to protect it with
// — which means the CONTRACT is the protection, and these tests are what say so.





describe('the sandbox fence (#12767): a sandbox key never reaches a live merchant record', () => {
  const sandboxKey = () => caller(['pay:read', 'pay:write', 'pay:refund'], { apiKeyId: 'k-sandbox-fence', keyEnv: 'sandbox' });
  const LINK = '66666666-6666-4666-8666-666666666666';
  const refusal = (p: Promise<unknown>) =>
    p.then(
      () => 'served',
      (err: { code?: string; message?: string }) => `${err.code} ${err.message?.split(':')[0]}`,
    );

  /** One HTTP request to the tRPC door, through the context gate svc-pay's `index.ts` uses. */
  const overHttp = async (path: string, input: unknown, keyEnv: 'live' | 'sandbox', method: 'GET' | 'POST' = 'GET') => {
    const keyCtx = await ctx(['pay:read', 'pay:write', 'pay:refund'], { apiKeyId: 'k-fence', keyEnv });
    const url = `http://localhost/trpc/${path}`;
    const res = await fetchRequestHandler({
      endpoint: '/trpc',
      req:
        method === 'GET'
          ? new Request(`${url}?${path.includes(',') ? 'batch=1&' : ''}input=${encodeURIComponent(JSON.stringify(input))}`)
          : new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }),
      router,
      createContext: async ({ info }) => fenceSandboxKeyCalls(keyCtx, info.calls),
    });
    const body = (await res.json()) as { error?: { message: string } } | Array<{ error?: { message: string } }>;
    const first = Array.isArray(body) ? body[0] : body;
    return [res.status, first?.error?.message.split(':')[0] ?? 'served'];
  };

  it('refuses a sandbox key on every call that has no sandbox mode, before it runs', async () => {
    const answers = {
      balances: await overHttp('merchant.balances', { merchantId: MERCHANT, assetId: 'USDT' }, 'sandbox'),
      listLinks: await overHttp('merchant.listLinks', { merchantId: MERCHANT, limit: 50 }, 'sandbox'),
      getLink: await overHttp('merchant.getLink', { merchantId: MERCHANT, linkId: LINK }, 'sandbox'),
      createLink: await overHttp('merchant.createLink', { merchantId: MERCHANT, label: 'TEST link' }, 'sandbox', 'POST'),
      deactivateLink: await overHttp('merchant.deactivateLink', { merchantId: MERCHANT, linkId: LINK }, 'sandbox', 'POST'),
      settlementList: await overHttp('settlement.list', { merchantId: MERCHANT, limit: 25 }, 'sandbox'),
      settlementRelease: await overHttp('settlement.release', { settlementId: SETTLEMENT, reason: 'TEST' }, 'sandbox', 'POST'),
      // A batch that hides one fenced call behind a payment call is refused whole.
      batch: await overHttp(
        'payment.get,merchant.balances',
        { 0: { paymentId: PAYMENT }, 1: { merchantId: MERCHANT, assetId: 'USDT' } },
        'sandbox',
      ),
    };
    for (const [call, answer] of Object.entries(answers)) {
      expect(answer, call).toEqual([403, 'pay.sandbox_key_refused']);
    }
    expect(stub.calls).toEqual([]);
  });

  it('lets a sandbox key make the payment calls, and a live key any call', async () => {
    expect(await overHttp('payment.get', { paymentId: PAYMENT }, 'sandbox')).toEqual([200, 'served']);
    expect(await overHttp('merchant.balances', { merchantId: MERCHANT, assetId: 'USDT' }, 'live')).toEqual([200, 'served']);
  });

  it('refuses a sandbox key a live payment and its history, and lists sandbox payments only', async () => {
    const read = stub.service.getPayment.bind(stub.service);
    const livePayment: PayService = Object.assign(Object.create(stub.service) as PayService, {
      getPayment: async (id: string) => ({ ...(await read(id)), railAdapter: 'crypto-native' }),
    });
    router = createPayRouter(livePayment, rails, money.service);
    const api = await sandboxKey();
    expect(await refusal(api.payment.get({ paymentId: PAYMENT }))).toBe('FORBIDDEN pay.sandbox_looks_live');
    expect(await refusal(api.payment.history({ paymentId: PAYMENT, limit: 50 }))).toBe('FORBIDDEN pay.sandbox_looks_live');
    expect(await refusal(api.payment.authorize({ paymentId: PAYMENT }))).toBe('FORBIDDEN pay.sandbox_looks_live');
    expect(await refusal(api.payment.capture({ paymentId: PAYMENT }))).toBe('FORBIDDEN pay.sandbox_looks_live');
    expect(await refusal(api.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'refund:fence:1' }))).toBe(
      'FORBIDDEN pay.sandbox_looks_live',
    );
    expect(stub.calls.filter((c) => ['history', 'authorize', 'capture', 'refund'].includes(c.method))).toEqual([]);

    await api.payment.list({ merchantId: MERCHANT, limit: 25 });
    const listed = stub.calls.find((c) => c.method === 'listPayments')!.args[0] as { railMode?: string };
    expect(listed.railMode).toBe('sandbox');
  });

  it('still serves a live key', async () => {
    router = createPayRouter(stub.service, rails, money.service);
    const live = await caller(['pay:read'], { apiKeyId: 'k-live-fence', keyEnv: 'live' });
    expect(await live.merchant.balances({ merchantId: MERCHANT, assetId: 'USDT' })).toEqual({ clearing: '100.5', available: '97.5' });
    await live.payment.list({ merchantId: MERCHANT, limit: 25 });
    const listed = stub.calls.find((c) => c.method === 'listPayments')!.args[0] as { railMode?: string };
    expect(listed.railMode).toBeUndefined();
  });
});

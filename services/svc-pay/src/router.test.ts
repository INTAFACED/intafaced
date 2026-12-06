import type { Sql } from 'postgres';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import { INTERACTIVE_ONLY_SCOPES, SESSION_SCOPES, assertKeyScopesAllowed, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { formatAmount, InsufficientFundsError, parseAmount as amt, stampPostAttempts } from '@intafaced/ledger-client';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { createPayRouter } from './router.js';
import { fenceSandboxKeyCalls } from './sandbox-key-routing.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { MemoryDisputeCaseStore, defaultDisputeCaseStore } from './fraud/dispute-case.js';
import { defaultFraudReviewQueue } from './fraud/review-queue.js';
import { PayGuardRefusal } from './seams/guards.js';
import { PayError, assertPaymentHistoryLimit, type PayService, type PaymentView, type SettlementRecord } from './payment-service.js';
import { assertOwnerPayScopeStillGranted } from './owner-pay-grant-recheck.js';
import { setPaymentFactsReadFailureSink } from './payment-facts-log.js';
import type { DepositRecord, UserMoneyService, WithdrawalRecord } from './user-money-service.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { PublicCheckoutUnavailable } from './rails/posture.js';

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

describe('money crosses this boundary as a decimal string', () => {
  it('accepts a decimal string and hands the service a scaled bigint', async () => {
    const api = await caller(['pay:write']);
    await api.payment.create({
      merchantId: MERCHANT,
      amount: '100.5',
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
    });

    const call = stub.calls.find((c) => c.method === 'createPayment')!;
    const input = call.args[0] as { amount: unknown };
    // Parsed at the boundary, so the service never sees a string it has to
    // remember to parse — the one place a float could get in.
    expect(typeof input.amount).toBe('bigint');
    expect(input.amount).toBe(amt('100.5'));
  });

  it('REJECTS A JSON NUMBER, which is how a float gets into a payments book', async () => {
    const api = await caller(['pay:write']);
    await expect(
      api.payment.create({
        merchantId: MERCHANT,
        // An untyped HTTP caller doing arithmetic in JavaScript sends this.
        amount: 100.5 as never,
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
      }),
    ).rejects.toThrow();

    expect(stub.calls.filter((c) => c.method === 'createPayment')).toHaveLength(0);
  });

  it('rejects more precision than the ledger carries', async () => {
    const api = await caller(['pay:write']);
    await expect(
      api.payment.create({
        merchantId: MERCHANT,
        // 19 decimal places. The ledger reconciles to 18; silently truncating
        // the last digit is a rounding decision nobody made.
        amount: '1.0000000000000000001',
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
      }),
    ).rejects.toThrow();
  });

  it('accepts exactly 18 decimal places', async () => {
    const api = await caller(['pay:write']);
    await expect(
      api.payment.create({
        merchantId: MERCHANT,
        amount: '1.000000000000000001',
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
      }),
    ).resolves.toBeDefined();
  });

  it('rejects a negative amount, an empty string, and prose', async () => {
    const api = await caller(['pay:write']);
    for (const amount of ['-1', '', 'one hundred', '1e3', '0x10', ' 1 ']) {
      await expect(
        api.payment.create({ merchantId: MERCHANT, amount, assetId: 'USDT', method: 'card', railAdapter: 'card-sandbox' }),
      ).rejects.toThrow();
    }
    expect(stub.calls.filter((c) => c.method === 'createPayment')).toHaveLength(0);
  });

  it('returns every amount as a decimal string, never a bigint or a number', async () => {
    const api = await caller(['pay:write']);
    const payment = await api.payment.capture({ paymentId: PAYMENT });

    expect(payment.amount).toBe('100');
    expect(payment.capturedAmount).toBe('100');
    expect(payment.refundedAmount).toBe('0');
    for (const value of [payment.amount, payment.capturedAmount, payment.refundedAmount]) {
      expect(typeof value).toBe('string');
    }
    // And the whole response survives JSON, which a bigint would not.
    expect(() => JSON.stringify(payment)).not.toThrow();
  });

  it('returns the committed capture when the post-commit facts read fails', async () => {
    const seen: string[] = [];
    setPaymentFactsReadFailureSink((event) => {
      seen.push(event.paymentId);
    });
    try {
      (stub.service as PayService).paymentFacts = async () => {
        throw new Error('facts unread');
      };
      const api = await caller(['pay:write']);
      const payment = await api.payment.capture({ paymentId: PAYMENT });
      expect(payment.id).toBe(PAYMENT);
      expect(payment.status).toBe('captured');
      expect(payment.pricingSnapshot).toBeNull();
      expect(payment.failure).toBeNull();
      expect(seen).toEqual([PAYMENT]);
    } finally {
      setPaymentFactsReadFailureSink(null);
    }
  });

  it('still fails payment.get when the facts read fails, because nothing was committed', async () => {
    (stub.service as PayService).paymentFacts = async () => {
      throw new Error('facts unread');
    };
    const api = await caller(['pay:read']);
    await expect(api.payment.get({ paymentId: PAYMENT })).rejects.toThrow();
  });

  it('returns settlement gross, fees and net as decimal strings that still add up', async () => {
    const api = await caller(['pay:write']);
    const settlement = await api.settlement.run({ merchantId: MERCHANT, window: '2026-07-27', assetId: 'USDT' });

    expect(settlement).toMatchObject({ gross: '100', fees: '2.5', net: '97.5' });
    expect(formatAmount(amt(settlement.fees) + amt(settlement.net))).toBe(settlement.gross);
  });

  it('reports merchant balances from the ledger as decimal strings', async () => {
    const api = await caller(['pay:read']);
    await expect(api.merchant.balances({ merchantId: MERCHANT, assetId: 'USDT' })).resolves.toEqual({
      clearing: '100.5',
      available: '97.5',
    });
  });

  it('a caller who does not own the merchant cannot read merchant balances', async () => {
    stub.ownedBy('99999999-9999-4999-8999-999999999999');
    const api = await caller(['pay:read']);
    const err = await api.merchant.balances({ merchantId: MERCHANT, assetId: 'USDT' }).catch((e: unknown) => e);
    expect((err as { code?: string }).code).toBe('NOT_FOUND');
    expect(stub.calls.some((c) => c.method === 'merchantBalance')).toBe(false);
    expect(stub.calls.some((c) => c.method === 'clearingBalance')).toBe(false);
  });

  it('passes an optional capture amount through as a bigint, and omits it when absent', async () => {
    const api = await caller(['pay:write']);

    await api.payment.capture({ paymentId: PAYMENT, amount: '60' });
    expect((stub.calls.at(-1)!.args[1] as { amount: unknown }).amount).toBe(amt('60'));

    await api.payment.capture({ paymentId: PAYMENT });
    // Not `{ amount: undefined }` — the service branches on the key's presence,
    // and an explicit undefined would read as "capture zero".
    expect(stub.calls.at(-1)!.args[1]).not.toHaveProperty('amount');
    expect(stub.calls.at(-1)!.args[1]).toMatchObject({ identityAuthority: { kind: 'credential', subject: { userId: USER } } });
  });
});

// ── Error mapping ────────────────────────────────────────────────────────────

describe('a caller can tell the failures apart', () => {
  const codeOf = async (err: unknown) => (err as { code?: string }).code;

  it('maps a declined card to BAD_REQUEST — the merchant retries with another instrument', async () => {
    stub.fail(new PayError('Issuer declined', 'pay.rail_declined', { failureCode: 'card.declined' }));
    const api = await caller(['pay:write']);

    const err = await api.payment.authorize({ paymentId: PAYMENT }).catch((e: unknown) => e);
    expect(await codeOf(err)).toBe('BAD_REQUEST');
    // The code travels in the message so a client branches on it rather than
    // parsing prose.
    expect((err as Error).message).toContain('pay.rail_declined');
  });

  it('maps an over-capture to CONFLICT — the integration is wrong, retrying will not help', async () => {
    stub.fail(new PayError('too much', 'pay.capture_exceeds_authorized'));
    const api = await caller(['pay:write']);

    const err = await api.payment.capture({ paymentId: PAYMENT }).catch((e: unknown) => e);
    expect(await codeOf(err)).toBe('CONFLICT');
  });

  it('maps an over-refund and a double-spend guard to CONFLICT', async () => {
    for (const code of [
      'pay.refund_exceeds_captured',
      'pay.nothing_captured',
      'pay.refund_in_flight',
      'pay.settlement_in_flight',
      'pay.settlement_desynced',
      'pay.invalid_transition',
    ] as const) {
      stub.fail(new PayError('nope', code));
      const api = await caller(['pay:refund']);
      const err = await api.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-test-1' }).catch((e: unknown) => e);
      expect(await codeOf(err)).toBe('CONFLICT');
    }
  });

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

  it('maps an unavailable rail to BAD_REQUEST and keeps the rail code for the operator', async () => {
    stub.fail(new PayError('Acquirer unavailable', 'pay.rail_failed', { failureCode: 'acquirer.unavailable' }));
    const api = await caller(['pay:write']);

    const err = await api.payment.capture({ paymentId: PAYMENT }).catch((e: unknown) => e);
    expect(await codeOf(err)).toBe('BAD_REQUEST');
    expect((err as Error).message).toContain('pay.rail_failed');
  });

  it('maps a missing payment to NOT_FOUND', async () => {
    stub.fail(new PayError('gone', 'pay.payment_not_found'));
    const api = await caller(['pay:read']);
    expect(await codeOf(await api.payment.get({ paymentId: PAYMENT }).catch((e: unknown) => e))).toBe('NOT_FOUND');
  });

  it('maps a suspended merchant to FORBIDDEN, not to a validation error', async () => {
    stub.fail(new PayError('suspended', 'pay.merchant_inactive'));
    const api = await caller(['pay:write']);
    const err = await api.payment
      .create({ merchantId: MERCHANT, amount: '1', assetId: 'USDT', method: 'card', railAdapter: 'card-sandbox' })
      .catch((e: unknown) => e);
    expect(await codeOf(err)).toBe('FORBIDDEN');
  });

  it('maps a failed webhook verification to UNAUTHORIZED', async () => {
    stub.fail(new PayError('bad signature', 'pay.webhook_invalid'));
    const api = await caller(['pay:write']);
    const err = await api.settlement.run({ merchantId: MERCHANT, window: 'w', assetId: 'USDT' }).catch((e: unknown) => e);
    expect(await codeOf(err)).toBe('UNAUTHORIZED');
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

  it('lets a non-PayError through untranslated rather than mislabelling it', async () => {
    // An InsufficientFundsError from the ledger is not a bad request; dressing
    // it up as one would tell a merchant to retry something that cannot succeed.
    stub.fail(new Error('ledger.insufficient_funds'));
    const api = await caller(['pay:refund']);
    const err = await api.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-test-1' }).catch((e: unknown) => e);
    expect((err as Error).message).toContain('ledger.insufficient_funds');
  });
});

// ── Authority ────────────────────────────────────────────────────────────────

describe('authority', () => {
  it('serves health to anyone, and names the registered rails', async () => {
    const api = await caller([]);
    await expect(api.health()).resolves.toEqual({ ok: true, service: 'svc-pay', rails: ['card-sandbox'] });
  });

  it('refuses an anonymous caller everywhere else', async () => {
    const api = await caller([]);
    await expect(api.payment.get({ paymentId: PAYMENT })).rejects.toThrow(/Authentication required/);
    await expect(api.railHealth()).rejects.toThrow(/Authentication required/);
  });

  it('TAKING A PAYMENT DOES NOT GRANT REFUNDING IT', async () => {
    const api = await caller(['pay:write']);
    // `pay:write` implies `pay:read` and nothing else. Money going back out is
    // its own authority.
    await expect(api.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'r-test-1' })).rejects.toThrow(/pay:refund/);
    expect(stub.calls.filter((c) => c.method === 'refund')).toHaveLength(0);
  });

  it('does not let a refunder move a settlement out of the book', async () => {
    const api = await caller(['pay:refund']);
    await expect(
      api.settlement.payout({
        settlementId: SETTLEMENT,
        railId: 'card-sandbox',
        destination: { kind: 'bank', ref: 'GB82WEST12345698765432' },
      }),
    ).rejects.toThrow(/pay:payout/);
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

  it('does not let a reader write', async () => {
    const api = await caller(['pay:read']);
    await expect(
      api.payment.create({ merchantId: MERCHANT, amount: '1', assetId: 'USDT', method: 'card', railAdapter: 'card-sandbox' }),
    ).rejects.toThrow(/pay:write/);
  });

  it('does not accept another module’s scope', async () => {
    const api = await caller(['trade:write']);
    await expect(api.payment.get({ paymentId: PAYMENT })).rejects.toThrow(/pay:read/);
  });

  it('applies the jurisdiction matrix: pay is custodial, so `full` verification is the floor', async () => {
    // §22 — the sovereignty law follows custody. Settlement lands in a ledger
    // account we control, so this is the Fiat Plane and tiering applies.
    for (const tier of ['none', 'basic'] as const) {
      const api = await caller(['pay:write'], { tier });
      await expect(
        api.payment.create({ merchantId: MERCHANT, amount: '1', assetId: 'USDT', method: 'card', railAdapter: 'card-sandbox' }),
      ).rejects.toThrow(/full/);
    }

    const verified = await caller(['pay:write'], { tier: 'full' });
    await expect(
      verified.payment.create({ merchantId: MERCHANT, amount: '1', assetId: 'USDT', method: 'card', railAdapter: 'card-sandbox' }),
    ).resolves.toBeDefined();
  });

  it('validates identifiers at the boundary before the service is touched', async () => {
    const api = await caller(['pay:read']);
    await expect(api.payment.get({ paymentId: 'not-a-uuid' })).rejects.toThrow();
    await expect(api.merchant.balances({ merchantId: MERCHANT, assetId: '' })).rejects.toThrow();
    expect(stub.calls).toHaveLength(0);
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

  it('still serves payment.get to the merchant who owns it', async () => {
    const api = await caller(['pay:read']);
    await expect(api.payment.get({ paymentId: PAYMENT })).resolves.toMatchObject({ id: PAYMENT, merchantId: MERCHANT });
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

  it('still serves payment.history to the merchant who owns it', async () => {
    const api = await caller(['pay:read']);
    const history = await api.payment.history({ paymentId: PAYMENT, limit: 50 });
    expect(history).toHaveLength(1);
    expect(stub.calls.filter((c) => c.method === 'history')).toHaveLength(1);
    expect(stub.calls.find((c) => c.method === 'history')?.args[1]).toBe(50);
  });

  it('payment.history omit limit refuses — never invents 50', async () => {
    const api = await caller(['pay:read']);
    const err = await api.payment.history({ paymentId: PAYMENT }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('PRECONDITION_FAILED');
    expect(String((err as Error).message)).toMatch(/pay\.payment_history_limit_unset/);
    expect(String((err as Error).message)).not.toMatch(/default 50|50-row/i);
    await expect(api.payment.history({ paymentId: PAYMENT, limit: 50 })).resolves.toHaveLength(1);
  });

  it('refuses settlement.get on another merchant’s settlement', async () => {
    stub.ownedBy(ANOTHER_USER);
    const api = await caller(['pay:read']);

    const err = await api.settlement.get({ settlementId: SETTLEMENT }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('NOT_FOUND');
  });

  it('still serves settlement.get to the merchant who owns it', async () => {
    const api = await caller(['pay:read']);
    await expect(api.settlement.get({ settlementId: SETTLEMENT })).resolves.toMatchObject({
      id: SETTLEMENT,
      gross: '100',
      net: '97.5',
      createdAt: null,
    });
  });

  it('owner can list settlements for a merchant', async () => {
    const api = await caller(['pay:read']);
    const rows = await api.settlement.list({ merchantId: MERCHANT, status: 'posted', limit: 50 });
    expect(rows.items).toHaveLength(1);
    expect(rows.items[0]!.gross).toBe('100');
    expect(rows.items[0]!.net).toBe('97.5');
    expect(rows.nextCursor).toBeNull();
    expect(stub.calls.filter((c) => c.method === 'listSettlements')).toHaveLength(1);
  });

  it('refuses settlement.list on another merchant, and never lists', async () => {
    stub.ownedBy(ANOTHER_USER);
    const api = await caller(['pay:read']);
    const err = await api.settlement.list({ merchantId: MERCHANT }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('NOT_FOUND');
    expect(stub.calls.filter((c) => c.method === 'listSettlements')).toHaveLength(0);
  });

  it('routing.assertInputs refuses missing geo without inventing a country', async () => {
    const api = await caller([]);
    const err = await api.routing.assertInputs({ required: ['geo'], method: 'card', riskBand: 'low' }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('BAD_REQUEST');
    expect(String((err as { message?: string }).message ?? err)).toMatch(/pay\.routing_input_missing/);
  });

  it('routing.assertInputs passes when required dimensions are present', async () => {
    const api = await caller([]);
    await expect(
      api.routing.assertInputs({
        required: ['geo', 'method', 'risk'],
        geoCountry: 'DE',
        method: 'crypto',
        riskBand: 'external:ok',
      }),
    ).resolves.toEqual({ ok: true });
  });

  it('routing.select refuses missing geo/method/risk on the public door', async () => {
    const api = await caller([]);
    const err = await api.routing.select({ preference: ['card-sandbox'], method: 'card', riskBand: 'low' }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('BAD_REQUEST');
    expect(String((err as { message?: string }).message ?? err)).toMatch(/pay\.routing_input_missing/);
  });

  it('routing.select refuses when operator success-rate is unset — never invents a rail', async () => {
    const api = await caller([]);
    // Public door schema cannot carry successRate (leave router.ts). REFERENCE
    // profiles are rate-unset; choose-a-rail with a declared fraction is decide.test.ts.
    const err = await api.routing
      .select({
        preference: ['crypto-native', 'card-sandbox'],
        geoCountry: 'DE',
        method: 'card',
        riskBand: 'low',
        policy: 'allow-sandbox',
      })
      .catch((e: unknown) => e);
    expect(String((err as { message?: string }).message ?? err)).toMatch(/success-rate|routing_approval_rate_unset/);
  });

  it('routing.select returns PRECONDITION_FAILED when no rail matches', async () => {
    const api = await caller([]);
    const err = await api.routing
      .select({
        preference: ['card-sandbox'],
        geoCountry: 'DE',
        method: 'card',
        riskBand: 'high',
        policy: 'allow-sandbox',
        profiles: [{ railId: 'card-sandbox', methods: ['card'], countries: ['*'], riskBands: ['low'] }],
      })
      .catch((e: unknown) => e);
    expect(codeOf(err)).toBe('PRECONDITION_FAILED');
    expect(String((err as { message?: string }).message ?? err)).toMatch(/pay\.routing_no_rail/);
  });

  it('fraud.evaluate declines a blocklisted IP with a reason', async () => {
    const api = await caller([]);
    const d = await api.fraud.evaluate({
      merchantId: MERCHANT,
      amount: '10',
      assetId: 'USDT',
      ip: '203.0.113.9',
      blocklists: { ips: ['203.0.113.9'] },
    });
    expect(d.outcome).toBe('decline');
    expect(d.reasons.length).toBeGreaterThan(0);
    expect(d.reasons[0]!.ruleId).toBe('blocklist_ip');
  });

  it('plugins.publicBase exposes the public API path for integrators', async () => {
    const api = await caller([]);
    await expect(api.plugins.publicBase()).resolves.toEqual({ base: '/api/pay/v1' });
  });

  it('plugins.policy exposes integrator honesty board', async () => {
    const api = await caller([]);
    const p = await api.plugins.policy();
    expect(p.publicApiBase).toBe('/api/pay/v1');
    expect(p.cmsShippedFamily).toBe('woocommerce');
    expect(p.cmsUnwiredFamilies).toEqual(['magento', 'opencart']);
    expect(p.inventsProviderCredentials).toBe(false);
    expect(p.inventsSecondCheckoutBook).toBe(false);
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

  it('binds merchant.create to the principal, not a body userId', async () => {
    const api = await caller(['pay:onboard']);
    await api.merchant.create({ mode: 'psp', pricing: { feeBps: 0 } });
    const call = stub.calls.find((c) => c.method === 'createMerchant');
    expect(call).toBeDefined();
    expect(call!.args[0]).toMatchObject({ userId: USER, mode: 'gateway', pricing: { feeBps: 250 } });
  });

  it('forwards trimmed merchant names to the service and never lets a body choose the owner', async () => {
    const api = await caller(['pay:onboard']);
    await api.merchant.create({
      mode: 'gateway',
      pricing: { feeBps: 250 },
      displayName: '  Acme Shop  ',
      legalName: 'Acme Trading Ltd',
      // A forged owner in the body is not part of the input contract and is dropped, not honoured.
      ...({ userId: ANOTHER_USER } as object),
    });
    const call = stub.calls.filter((c) => c.method === 'createMerchant').at(-1)!;
    expect(call.args[0]).toMatchObject({ userId: USER, displayName: 'Acme Shop', legalName: 'Acme Trading Ltd' });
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

  it('accepts an emoji name that uses a zero-width joiner', async () => {
    const api = await caller(['pay:onboard']);
    const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467} Family Shop';
    await api.merchant.create({ mode: 'gateway', pricing: { feeBps: 250 }, displayName: family });
    expect(stub.calls.filter((c) => c.method === 'createMerchant').at(-1)!.args[0]).toMatchObject({ displayName: family });
  });

  it('refuses a blank, over-long or control-character merchant name before the service runs', async () => {
    const api = await caller(['pay:onboard']);
    const before = stub.calls.filter((c) => c.method === 'createMerchant').length;
    for (const bad of [
      '',
      '   ',
      'x'.repeat(121),
      'two\nlines',
      'tab\there',
      'esc\u001b[31m',
      'del\u007f',
      'c1\u0085',
      ...INVISIBLE_NAME_CHARS.map((c) => `a${c}b`),
    ]) {
      const err = await api.merchant.create({ mode: 'gateway', pricing: { feeBps: 250 }, displayName: bad }).catch((e: unknown) => e);
      expect(codeOf(err), JSON.stringify(bad)).toBe('BAD_REQUEST');
      const legal = await api.merchant.create({ mode: 'gateway', pricing: { feeBps: 250 }, legalName: bad }).catch((e: unknown) => e);
      expect(codeOf(legal), JSON.stringify(bad)).toBe('BAD_REQUEST');
    }
    expect(stub.calls.filter((c) => c.method === 'createMerchant')).toHaveLength(before);
  });

  it('refuses merchant.create on pay:write and when the starter fee is unpublished', async () => {
    const writer = await caller(['pay:write']);
    await expect(writer.merchant.create({ mode: 'gateway', pricing: { feeBps: 250 } })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(stub.calls.filter((c) => c.method === 'createMerchant')).toHaveLength(0);

    const bare = createPayRouter(
      stub.service,
      rails,
      money.service,
      null,
      undefined,
      stubApprovalConsumer(CONFIRM),
      null,
      undefined,
      (async () => []) as never,
    );
    const onboard = bare.createCaller(await ctx(['pay:onboard']));
    await expect(onboard.merchant.create({ mode: 'gateway', pricing: { feeBps: 1 } })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: expect.stringContaining('pay.starter_fee_unpublished'),
    });
  });

  it('keeps payments, payout destinations and the KYB stub off pay:onboard', async () => {
    const api = await caller(['pay:onboard']);
    await expect(
      api.payment.create({ merchantId: MERCHANT, amount: '1', assetId: 'USDT', method: 'card', railAdapter: 'card-sandbox' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      api.merchant.setPayoutDestination({
        merchantId: MERCHANT,
        railId: 'crypto-native',
        kind: 'crypto',
        ref: '0x000000000000000000000000000000000000dEaD',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(api.merchant.decideKybStub({ merchantId: MERCHANT, decision: 'approved' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('opens the owner’s own reads on pay:onboard before KYB, and still fences them to the caller’s merchant (J-merchant-01)', async () => {
    const stranger = '99999999-9999-4999-8999-999999999999';
    const disputes = new MemoryDisputeCaseStore();
    disputes.open({ disputeId: 'dp-onboard', paymentId: PAYMENT, merchantId: MERCHANT, amount: '10', assetId: 'USDT', reasonCode: '4853' });
    const fenced = createPayRouter(stub.service, rails, money.service, null, undefined, stubApprovalConsumer(CONFIRM), null, disputes);
    const owner = fenced.createCaller(await ctx(['pay:onboard']));
    expect((await owner.fraud.getDispute({ disputeId: 'dp-onboard' })).merchantId).toBe(MERCHANT);
    await expect(owner.railHealth()).resolves.toBeInstanceOf(Array);
    // railHealth is platform-wide: an onboarding caller with no business of its own is refused it.
    const noBusiness = createPayRouter(
      partial<PayService>({ ...stub.service, getMerchantByUserId: async () => null }),
      rails,
      money.service,
      null,
      undefined,
      stubApprovalConsumer(CONFIRM),
    );
    await expect(noBusiness.createCaller(await ctx(['pay:onboard'], { userId: stranger })).railHealth()).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'pay.merchant_not_found',
    });
    // An active team member of a business sees it too (J-merchant-01 #4); the lookup is the member's own row only.
    const asked: unknown[][] = [];
    const teamSql = ((_strings: TemplateStringsArray, ...values: unknown[]) => {
      asked.push(values);
      return Promise.resolve(values[0] === '33333333-3333-4333-8333-333333333333' ? [{ '?column?': 1 }] : []);
    }) as Sql;
    const onTeam = createPayRouter(
      partial<PayService>({ ...stub.service, getMerchantByUserId: async () => null }),
      rails,
      money.service,
      null,
      undefined,
      stubApprovalConsumer(CONFIRM),
      null,
      undefined,
      teamSql,
    );
    await expect(
      onTeam.createCaller(await ctx(['pay:onboard'], { userId: '33333333-3333-4333-8333-333333333333' })).railHealth(),
    ).resolves.toBeInstanceOf(Array);
    await expect(onTeam.createCaller(await ctx(['pay:onboard'], { userId: stranger })).railHealth()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(asked).toEqual([['33333333-3333-4333-8333-333333333333'], [stranger]]);

    const other = fenced.createCaller(await ctx(['pay:onboard'], { userId: stranger }));
    await expect(other.fraud.getDispute({ disputeId: 'dp-onboard' })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // pay:onboard is a second-factor scope: without one the read refuses as it did before.
    const noMfa = fenced.createCaller(await ctx(['pay:onboard'], { mfa: false }));
    await expect(noMfa.railHealth()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    // A session with neither scope is refused, naming both.
    const plain = fenced.createCaller(await ctx(['identity:read']));
    await expect(plain.railHealth()).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'One of pay:onboard, pay:read is required' });
    // Refunds stay off pay:onboard.
    await expect(owner.payment.refund({ paymentId: PAYMENT, amount: '1', refundId: 'rf-onboard' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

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

  it('labels a local-test starter fee on merchant.me and leaves the merchant fee alone', async () => {
    const pay = partial<PayService>({
      getMerchantByUserId: async () => ({
        id: MERCHANT,
        userId: USER,
        mode: 'gateway' as const,
        tier: 0,
        settlementPrefs: {},
        status: 'active' as const,
        kybStatus: 'approved' as const,
        kybRef: null,
        pricing: { feeBps: 150 },
      }),
    });
    const row = await createPayRouter(pay, rails, money.service, null, undefined, stubApprovalConsumer(CONFIRM), null, undefined, null, {
      bps: 250,
      source: 'local_test',
    })
      .createCaller(await ctx(['pay:read']))
      .merchant.me();
    expect(row).toMatchObject({ feeBps: 150, starterFee: { bps: 250, source: 'local_test' } });
  });

  it('merchant.decideKyb is operator admin:compliance, not merchant pay:write', async () => {
    const merchantApi = await caller(['pay:write']);
    const merchantErr = await merchantApi.merchant
      .decideKyb({ merchantId: MERCHANT, decision: 'approved', confirmOperatorId: CONFIRM, ...APPROVED })
      .catch((e: unknown) => e);
    expect(codeOf(merchantErr)).toBe('FORBIDDEN');
    expect(String((merchantErr as Error).message)).toMatch(/admin:compliance/);
    expect(stub.calls.filter((c) => c.method === 'decideKyb')).toHaveLength(0);

    const ops = await caller(['admin:compliance']);
    const out = await ops.merchant.decideKyb({
      merchantId: MERCHANT,
      decision: 'approved',
      confirmOperatorId: CONFIRM,
      ...APPROVED,
    });
    expect(out).toMatchObject({ id: MERCHANT, kybStatus: 'approved', confirmOperatorId: CONFIRM });
    expect(stub.calls.filter((c) => c.method === 'decideKyb')).toHaveLength(1);
    // Operator is not fenced as the merchant owner.
    expect(stub.calls.filter((c) => c.method === 'getMerchant')).toHaveLength(0);
  });

  it('merchant.decideKyb refuses missing approval ids and no MFA without writing', async () => {
    const ops = await caller(['admin:compliance']);
    await expect(ops.merchant.decideKyb({ merchantId: MERCHANT, decision: 'approved', confirmOperatorId: CONFIRM })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    await expect(
      ops.merchant.decideKyb({ merchantId: MERCHANT, decision: 'approved', confirmOperatorId: USER, approvalId: 'appr-1' }),
    ).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(stub.calls.filter((c) => c.method === 'decideKyb')).toHaveLength(0);

    const noMfa = await caller(['admin:compliance'], { mfa: false });
    await expect(
      noMfa.merchant.decideKyb({ merchantId: MERCHANT, decision: 'approved', confirmOperatorId: CONFIRM, ...APPROVED }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(stub.calls.filter((c) => c.method === 'decideKyb')).toHaveLength(0);
  });
});

// ── Read surfaces ────────────────────────────────────────────────────────────

describe('read surfaces', () => {
  it('serialises the append-only history with ISO timestamps', async () => {
    const api = await caller(['pay:read']);
    const history = await api.payment.history({ paymentId: PAYMENT, limit: 50 });

    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ event: 'created', railEventId: null });
    expect(history[0]!.ts).toBe('2026-07-27T12:00:00.000Z');
  });

  it('reports rail capability and health for the operator console', async () => {
    const api = await caller(['pay:read']);
    const health = await api.railHealth();

    expect(health).toHaveLength(1);
    expect(health[0]).toMatchObject({ id: 'card-sandbox', healthy: true, usable: true });
    expect(health[0]!.capabilities).toContain('refund');
  });
});

// ── User money in: the operator deposit ──────────────────────────────────────

/**
 * `deposit.credit` credits a user's spendable balance. Every test here asks the
 * same question: could the BENEFICIARY have called this?
 */
describe('deposit.credit is operator-credentialed, never user-facing', () => {
  const codeOf = (err: unknown) => (err as { code?: string }).code;
  const body = {
    userId: USER,
    assetId: 'USDT',
    amount: '100',
    railId: 'card-sandbox',
    railRef: 'psp_1',
    confirmOperatorId: CONFIRM,
    ...APPROVED,
  };

  it('serves an operator holding admin:treasury with a second factor and a distinct confirmer', async () => {
    const api = await caller(['admin:treasury']);
    await expect(api.deposit.credit(body)).resolves.toMatchObject({
      id: DEPOSIT,
      status: 'credited',
      confirmOperatorId: CONFIRM,
    });
  });

  it('refuses missing approval ids without crediting — a typed-in name is not approval', async () => {
    const api = await caller(['admin:treasury']);
    await expect(
      api.deposit.credit({
        userId: USER,
        assetId: 'USDT',
        amount: '100',
        railId: 'card-sandbox',
        railRef: 'psp_1',
        confirmOperatorId: CONFIRM,
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await expect(api.deposit.credit({ ...body, approvalId: null, operationId: null })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    await expect(api.deposit.credit({ ...body, operationId: '   ' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(money.calls.filter((c) => c.method === 'credit')).toHaveLength(0);
  });

  it('REFUSES EVERY SCOPE A USER SESSION ACTUALLY CARRIES', async () => {
    // Read from SESSION_SCOPES, not copied from it — so a scope added to a
    // session in a later PR is tested here on the day it is added rather than
    // whenever someone remembers this list exists. If any of these ever reaches
    // this procedure, a user can credit their own balance and the platform
    // mints money on request.
    const sessionScopes = [...SESSION_SCOPES];

    for (const scope of sessionScopes) {
      const api = await caller([scope]);
      expect(codeOf(await api.deposit.credit(body).catch((e: unknown) => e))).toBe('FORBIDDEN');
    }
    // Not even all of them at once.
    const everything = await caller(sessionScopes);
    expect(codeOf(await everything.deposit.credit(body).catch((e: unknown) => e))).toBe('FORBIDDEN');
    expect(money.calls.filter((c) => c.method === 'credit')).toHaveLength(0);
  });

  it('refuses the merchant scopes too — taking a payment is not minting a balance', async () => {
    for (const scope of ['pay:write', 'pay:refund', 'pay:payout']) {
      const api = await caller([scope]);
      expect(codeOf(await api.deposit.credit(body).catch((e: unknown) => e))).toBe('FORBIDDEN');
    }
  });

  it('refuses an anonymous caller', async () => {
    const api = await caller([]);
    await expect(api.deposit.credit(body)).rejects.toThrow(/Authentication required/);
  });

  it('REQUIRES A SECOND FACTOR — admin:treasury is INTERACTIVE_ONLY', async () => {
    const api = await caller(['admin:treasury'], { mfa: false });
    const err = await api.deposit.credit(body).catch((e: unknown) => e);

    expect(codeOf(err)).toBe('UNAUTHORIZED');
    expect((err as Error).message).toMatch(/two-factor/i);
    expect(money.calls.filter((c) => c.method === 'credit')).toHaveLength(0);
  });

  it('can never be granted to a long-lived API key', async () => {
    // The other half of the INTERACTIVE_ONLY protection, and the reason this
    // scope was chosen: a leaked bot key cannot reach this endpoint at all.
    expect(INTERACTIVE_ONLY_SCOPES).toContain('admin:treasury');
    expect(() => assertKeyScopesAllowed(['admin:treasury'])).toThrow(/interactive/i);
  });

  it('names the CALLER as the crediting operator, whatever the body says', async () => {
    const operator = '55555555-5555-4555-8555-555555555551';
    const api = await caller(['admin:treasury'], { userId: operator });
    await api.deposit.credit({ ...body, creditedBy: 'somebody-else' } as never);

    const call = money.calls.find((c) => c.method === 'credit')!;
    expect((call.args[0] as { creditedBy: string }).creditedBy).toBe(operator);
  });

  it('takes money as a decimal string and hands the service a scaled bigint', async () => {
    const api = await caller(['admin:treasury']);
    await api.deposit.credit({ ...body, amount: '100.000000000000000001' });

    const call = money.calls.find((c) => c.method === 'credit')!;
    expect((call.args[0] as { amount: unknown }).amount).toBe(amt('100.000000000000000001'));
  });

  it('rejects a JSON number, a negative amount, and more precision than the ledger carries', async () => {
    const api = await caller(['admin:treasury']);
    for (const amount of [100.5 as never, '-1', '', '1e3', '1.0000000000000000001']) {
      await expect(api.deposit.credit({ ...body, amount })).rejects.toThrow();
    }
    expect(money.calls).toHaveLength(0);
  });

  it('requires a rail reference — it is half the idempotency key', async () => {
    const api = await caller(['admin:treasury']);
    await expect(api.deposit.credit({ ...body, railRef: '' })).rejects.toThrow();
    expect(money.calls).toHaveLength(0);
  });

  it('maps a reused rail reference to CONFLICT, so a client does not retry it forever', async () => {
    money.fail(new PayError('already credited as 5', 'pay.deposit_conflict'));
    const api = await caller(['admin:treasury']);
    expect(codeOf(await api.deposit.credit(body).catch((e: unknown) => e))).toBe('CONFLICT');
  });

  it('maps a non-creditable rail to FORBIDDEN and an unknown one to BAD_REQUEST', async () => {
    money.fail(new PayError('not creditable', 'pay.rail_not_creditable'));
    const forbidden = await caller(['admin:treasury']);
    expect(codeOf(await forbidden.deposit.credit(body).catch((e: unknown) => e))).toBe('FORBIDDEN');

    money.fail(new PayError('no such rail', 'pay.rail_unknown'));
    const bad = await caller(['admin:treasury']);
    expect(codeOf(await bad.deposit.credit(body).catch((e: unknown) => e))).toBe('BAD_REQUEST');
  });

  it('never returns the crediting operator to the wire', async () => {
    const api = await caller(['admin:treasury']);
    const record = await api.deposit.credit(body);
    expect(JSON.stringify(record)).not.toContain('operator-identity-that-must-not-leak');
  });
});

describe('leftover treasury mutates consume identity approval', () => {
  it('resolveReview refuses missing approval ids and does not write', async () => {
    const merchant = await caller(['pay:write']);
    const id = `rev-dual-${Date.now()}`;
    await merchant.fraud.enqueueReview({
      id,
      merchantId: MERCHANT,
      amount: '99',
      assetId: 'USDT',
      recentPaymentCount: 50,
      thresholds: { maxPaymentsInWindow: 5, velocityCountAction: 'review' },
    });
    const api = await caller(['admin:treasury']);
    await expect(api.fraud.resolveReview({ id, outcome: 'allow', confirmOperatorId: CONFIRM })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    await expect(api.fraud.resolveReview({ id, outcome: 'allow', confirmOperatorId: USER, approvalId: 'appr-1' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(defaultFraudReviewQueue.get(id)?.status).toBe('open');
  });

  it('resolveReview allow/decline with MFA plus a consumed approval', async () => {
    const merchant = await caller(['pay:write']);
    const allowId = `rev-allow-${Date.now()}`;
    const declineId = `rev-decline-${Date.now()}`;
    for (const id of [allowId, declineId]) {
      await merchant.fraud.enqueueReview({
        id,
        merchantId: MERCHANT,
        amount: '99',
        assetId: 'USDT',
        recentPaymentCount: 50,
        thresholds: { maxPaymentsInWindow: 5, velocityCountAction: 'review' },
      });
    }
    const api = await caller(['admin:treasury']);
    await expect(
      api.fraud.resolveReview({ id: allowId, outcome: 'allow', confirmOperatorId: CONFIRM, ...APPROVED }),
    ).resolves.toMatchObject({
      id: allowId,
      status: 'allowed',
      confirmOperatorId: CONFIRM,
    });
    await expect(
      api.fraud.resolveReview({ id: declineId, outcome: 'decline', confirmOperatorId: CONFIRM, ...APPROVED }),
    ).resolves.toMatchObject({
      id: declineId,
      status: 'declined',
      confirmOperatorId: CONFIRM,
    });
  });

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
  it('openDispute and contestDispute refuse missing approval ids without mutating', async () => {
    const api = await caller(['admin:treasury']);
    const disputeId = `dsp-dual-${Date.now()}`;
    await expect(
      api.fraud.openDispute({
        disputeId,
        paymentId: PAYMENT,
        merchantId: MERCHANT,
        amount: '40.50',
        assetId: 'USDT',
        confirmOperatorId: CONFIRM,
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(defaultDisputeCaseStore.get(disputeId)).toBeNull();

    const opened = await api.fraud.openDispute({
      disputeId,
      paymentId: PAYMENT,
      merchantId: MERCHANT,
      amount: '40.50',
      assetId: 'USDT',
      confirmOperatorId: CONFIRM,
      ...APPROVED,
    });
    expect(opened).toMatchObject({ disputeId, status: 'open', confirmOperatorId: CONFIRM });
    await expect(api.fraud.contestDispute({ disputeId, confirmOperatorId: CONFIRM })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(defaultDisputeCaseStore.get(disputeId)?.status).toBe('open');
    await expect(api.fraud.contestDispute({ disputeId, confirmOperatorId: CONFIRM, ...APPROVED })).resolves.toMatchObject({
      disputeId,
      status: 'contested',
      confirmOperatorId: CONFIRM,
    });
  });

  it('listOpenReviews stays single-operator — read is not mutate; omit limit refuses', async () => {
    const api = await caller(['admin:treasury']);
    await expect(api.fraud.listOpenReviews()).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await expect(api.fraud.listOpenReviews({ limit: 50 })).resolves.toEqual(expect.any(Array));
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

  it('serves an elevated session holding trade:withdraw', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    await expect(api.withdrawal.create(body)).resolves.toMatchObject({ id: WITHDRAWAL, status: 'sent' });
  });

  it('REQUIRES MFA — the INTERACTIVE_ONLY guarantee, verified on THIS endpoint', async () => {
    // `trade:withdraw` is in INTERACTIVE_ONLY_SCOPES, so `requireScope` refuses
    // a session that has not passed 2FA even though the scope is present.
    // Asserted against the real procedure, not against the guard in isolation.
    const api = await caller(['trade:withdraw'], { tier: 'basic', mfa: false });
    const err = await api.withdrawal.create(body).catch((e: unknown) => e);

    expect(codeOf(err)).toBe('UNAUTHORIZED');
    expect((err as Error).message).toMatch(/two-factor/i);
    expect(money.calls.filter((c) => c.method === 'withdraw')).toHaveLength(0);
  });

  it('can never be granted to a long-lived API key', async () => {
    expect(INTERACTIVE_ONLY_SCOPES).toContain('trade:withdraw');
    expect(() => assertKeyScopesAllowed(['trade:read', 'trade:withdraw'])).toThrow(/trade:withdraw/);
    // A bot key with everything else is still refused this one.
    expect(() => assertKeyScopesAllowed(['trade:read', 'trade:write'])).not.toThrow();
  });

  it('IS NOT REACHABLE FROM A NORMAL SESSION — trade:write does not imply it', async () => {
    // `defaultScopes()` withholds `trade:withdraw`; `auth.stepUp` is what adds
    // it. If `trade:write` ever implied it, an XSS-stolen access token would
    // drain accounts.
    const api = await caller(['trade:write', 'trade:read', 'ledger:read'], { tier: 'basic' });
    const err = await api.withdrawal.create(body).catch((e: unknown) => e);

    expect(codeOf(err)).toBe('FORBIDDEN');
    expect((err as Error).message).toContain('trade:withdraw');
  });

  it('refuses an anonymous caller', async () => {
    const api = await caller([]);
    await expect(api.withdrawal.create(body)).rejects.toThrow(/Authentication required/);
  });

  it('applies the LEDGER matrix rule — `basic`, the tier that admitted the value', async () => {
    // `{ module: 'ledger' }`: the rule that governs moving a custodial balance
    // out is the rule for the module that holds it. Gating above the tier that
    // admitted the value would build a one-way door.
    const unverified = await caller(['trade:withdraw'], { tier: 'none' });
    const err = await unverified.withdrawal.create(body).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('FORBIDDEN');
    expect((err as Error).message).toMatch(/basic/);

    const verified = await caller(['trade:withdraw'], { tier: 'basic' });
    await expect(verified.withdrawal.create(body)).resolves.toBeDefined();
  });

  it('carries the network and the accepted quote of a send out of the platform to the send (J-wallet-05 #6)', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    await api.withdrawal.create({ ...body, railId: 'crypto-native', networkId: 'ethereum', quoteRef: 'q-1' });
    const call = money.calls.find((c) => c.method === 'withdraw')!;
    expect(call.args[0]).toMatchObject({ rail: 'crypto-native', networkId: 'ethereum', quoteRef: 'q-1' });
  });

  it('refuses a malformed network or quote reference before the send is asked', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    for (const bad of [{ networkId: 'Ethereum Mainnet' }, { quoteRef: 'q 1' }, { quoteRef: '' }]) {
      const err = await api.withdrawal.create({ ...body, railId: 'crypto-native', ...bad }).catch((e: unknown) => e);
      expect(codeOf(err)).toBe('BAD_REQUEST');
    }
    expect(money.calls.filter((c) => c.method === 'withdraw')).toHaveLength(0);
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

  it('a limit refusal reaches the client with the remaining allowance, over the real wire', async () => {
    money.fail(new PayGuardRefusal('pay.guard_withdrawal_limit_exceeded', 'refused', { perTx: '10', rolling24h: '5.5' }));
    const res = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request('http://localhost/trpc/withdrawal.create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      router,
      createContext: async () => ctx(['trade:withdraw'], { tier: 'basic' }),
    });
    expect(res.status).toBe(403);
    const data = ((await res.json()) as { error: { data: Record<string, unknown> } }).error.data;
    expect(data.cause).toEqual({ code: 'pay.guard_withdrawal_limit_exceeded' });
    expect(data.allowance).toEqual({ perTx: '10', rolling24h: '5.5' });
  });

  it('a refusal that is not a limit carries no allowance', async () => {
    money.fail(new PayGuardRefusal('pay.guard_withdrawal_limit_unset', 'refused', { perTx: '10', rolling24h: '5.5' }));
    const res = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request('http://localhost/trpc/withdrawal.create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      router,
      createContext: async () => ctx(['trade:withdraw'], { tier: 'basic' }),
    });
    const data = ((await res.json()) as { error: { data: Record<string, unknown> } }).error.data;
    expect(data.cause).toEqual({ code: 'pay.guard_withdrawal_limit_unset' });
    expect(data.allowance).toBeUndefined();
  });

  it('REQUIRES clientRef — without one a retry is a second debit', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    await expect(api.withdrawal.create({ ...body, clientRef: undefined } as never)).rejects.toThrow();
    await expect(api.withdrawal.create({ ...body, clientRef: '' })).rejects.toThrow();
    expect(money.calls).toHaveLength(0);
  });

  it('takes money as a decimal string and hands the service a scaled bigint', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    await api.withdrawal.create({ ...body, amount: '40.000000000000000001' });

    const call = money.calls.find((c) => c.method === 'withdraw')!;
    expect((call.args[0] as { amount: unknown }).amount).toBe(amt('40.000000000000000001'));
  });

  it('rejects a JSON number and a negative amount at the boundary', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    for (const amount of [40.5 as never, '-1', '', 'forty']) {
      await expect(api.withdrawal.create({ ...body, amount })).rejects.toThrow();
    }
    expect(money.calls).toHaveLength(0);
  });

  it('requires a destination with somewhere to send to', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    await expect(api.withdrawal.create({ ...body, destination: { kind: 'bank', ref: '' } })).rejects.toThrow();
    await expect(api.withdrawal.create({ ...body, destination: { kind: '', ref: 'GB82WEST12345698765432' } })).rejects.toThrow();
    expect(money.calls).toHaveLength(0);
  });

  it('returns every amount as a decimal string that survives JSON', async () => {
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    const record = await api.withdrawal.create(body);

    expect(record.amount).toBe('40');
    expect(typeof record.amount).toBe('string');
    expect(() => JSON.stringify(record)).not.toThrow();
  });

  it('maps a rail refusal to BAD_REQUEST and keeps the rail code', async () => {
    money.fail(new PayError('Beneficiary account closed', 'pay.rail_failed', { failureCode: 'bank.rejected' }));
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    const err = await api.withdrawal.create(body).catch((e: unknown) => e);

    expect(codeOf(err)).toBe('BAD_REQUEST');
    expect((err as Error).message).toContain('pay.rail_failed');
  });

  it('maps a reused client reference to CONFLICT', async () => {
    money.fail(new PayError('already names a withdrawal', 'pay.withdrawal_conflict'));
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    expect(codeOf(await api.withdrawal.create(body).catch((e: unknown) => e))).toBe('CONFLICT');
  });

  it('lets an insufficient-funds error through untranslated', async () => {
    // Not a BAD_REQUEST dressed up: a client that retries a withdrawal it
    // cannot afford just fails again.
    money.fail(new Error('ledger.insufficient_funds'));
    const api = await caller(['trade:withdraw'], { tier: 'basic' });
    const err = await api.withdrawal.create(body).catch((e: unknown) => e);
    expect((err as Error).message).toContain('ledger.insufficient_funds');
  });
});

describe('withdrawal reads', () => {
  const codeOf = (err: unknown) => (err as { code?: string }).code;

  it('are served to an ordinary session, long after the elevation expires', async () => {
    // `trade:read`, not `trade:withdraw`. A user checking whether their money
    // arrived should not have to re-do 2FA five minutes later.
    const api = await caller(['trade:read'], { tier: 'basic' });
    await expect(api.withdrawal.get({ withdrawalId: WITHDRAWAL })).resolves.toMatchObject({ id: WITHDRAWAL });
    await expect(api.withdrawal.mine({ limit: 50 })).resolves.toHaveLength(1);
  });

  it('REFUSE ANOTHER ACCOUNT’S WITHDRAWAL — a scope is not an ownership check', async () => {
    money.ownedBy('88888888-8888-4888-8888-888888888888');
    const api = await caller(['trade:read'], { tier: 'basic' });

    const err = await api.withdrawal.get({ withdrawalId: WITHDRAWAL }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('FORBIDDEN');
  });

  it('still serve the owner their own withdrawal', async () => {
    const api = await caller(['trade:read'], { tier: 'basic' });
    await expect(api.withdrawal.get({ withdrawalId: WITHDRAWAL })).resolves.toMatchObject({ id: WITHDRAWAL, userId: USER });
  });

  it('map a missing withdrawal to NOT_FOUND', async () => {
    money.fail(new PayError('gone', 'pay.withdrawal_not_found'));
    const api = await caller(['trade:read'], { tier: 'basic' });
    expect(codeOf(await api.withdrawal.get({ withdrawalId: WITHDRAWAL }).catch((e: unknown) => e))).toBe('NOT_FOUND');
  });

  it('report the withdrawable balance from the ledger, as a decimal string', async () => {
    const api = await caller(['ledger:read'], { tier: 'basic' });
    await expect(api.withdrawal.balance({ assetId: 'USDT' })).resolves.toEqual({ available: '60.5' });
  });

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

  it('do not let a bare merchant scope read a user’s withdrawals', async () => {
    const api = await caller(['pay:read']);
    expect(codeOf(await api.withdrawal.get({ withdrawalId: WITHDRAWAL }).catch((e: unknown) => e))).toBe('FORBIDDEN');
    expect(codeOf(await api.withdrawal.balance({ assetId: 'USDT' }).catch((e: unknown) => e))).toBe('FORBIDDEN');
  });
});

// ── The public checkout contract ─────────────────────────────────────────────
//
// `checkout.open` is a `publicProcedure` that takes money from somebody who is
// not logged in. There is no principal, so there is no scope to protect it with
// — which means the CONTRACT is the protection, and these tests are what say so.

describe('hosted checkout is public, and safe because of its shape', () => {
  const codeOf = (err: unknown) => (err as { code?: string }).code;

  it('serves an anonymous caller with no principal at all', async () => {
    const api = await caller([]);
    await expect(api.checkout.open({ token: 'pl_a_link_token_value' })).resolves.toMatchObject({
      sessionToken: 'cs_generated_session_token',
    });
    await expect(api.checkout.status({ sessionToken: 'cs_generated_session_token' })).resolves.toMatchObject({ status: 'open' });
  });

  /**
   * THE INPUT THAT DOES NOT EXIST. There is no `railAdapter` on `checkout.open`
   * and there will not be one — a hosted checkout that can name a rail is the
   * route back to the sandbox-withdrawal P0, this time with a stranger's money.
   * zod strips it, and this test fails the day somebody adds it.
   */
  it('gives the caller no way to name a rail', async () => {
    const api = await caller([]);
    await api.checkout.open({ token: 'pl_a_link_token_value', railAdapter: 'card-sandbox' } as never);

    const call = stub.calls.find((c) => c.method === 'openCheckoutSession')!;
    expect(call.args[0]).toEqual({
      linkToken: 'pl_a_link_token_value',
      amount: undefined,
      assetId: undefined,
      geoCountry: undefined,
      method: undefined,
    });
    expect(JSON.stringify(call.args[0])).not.toContain('card-sandbox');
  });

  it('takes a payer amount as a decimal string and hands the service a scaled bigint', async () => {
    const api = await caller([]);
    await api.checkout.open({ token: 'pl_a_link_token_value', amount: '7.25', assetId: 'USDT' });

    const call = stub.calls.find((c) => c.method === 'openCheckoutSession')!;
    expect(call.args[0]).toMatchObject({ amount: amt('7.25'), assetId: 'USDT' });
  });

  it('D26-P1-P3: forwards payer country and never a risk band from the public door', async () => {
    const api = await caller([]);
    await api.checkout.open({ token: 'pl_a_link_token_value', geoCountry: 'DE', riskBand: 'low' } as never);
    const call = stub.calls.find((c) => c.method === 'openCheckoutSession')!;
    expect(call.args[0]).toMatchObject({ geoCountry: 'DE' });
    expect(JSON.stringify(call.args[0])).not.toContain('riskBand');
  });

  it('refuses a JSON number for an amount, on the public surface as everywhere else', async () => {
    const api = await caller([]);
    const err = await api.checkout.open({ token: 'pl_a_link_token_value', amount: 7.25 as never }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('BAD_REQUEST');
  });

  /** Nothing in the response identifies anything but this session. */
  it('returns no merchant, payment, link or rail identifier to an anonymous caller', async () => {
    const api = await caller([]);
    const { session } = await api.checkout.open({ token: 'pl_a_link_token_value' });

    const body = JSON.stringify(session);
    expect(body).not.toContain(MERCHANT);
    expect(body).not.toContain(PAYMENT);
    expect(body).not.toContain(LINK);
    expect(body).not.toContain('crypto-native');
    expect(body).not.toContain('card-sandbox');
  });

  /**
   * SERVICE_UNAVAILABLE, not BAD_REQUEST and not INTERNAL_SERVER_ERROR.
   *
   * The request was well-formed and the platform cannot serve it, because it has
   * no rail that would actually take the payer's money. BAD_REQUEST sends a
   * merchant's engineer hunting a bug that is not in their integration; a 500
   * reads as "retry", which is the one thing that can never fix this.
   */
  it('maps a posture refusal to SERVICE_UNAVAILABLE', async () => {
    stub.fail(new PublicCheckoutUnavailable(null, 'sandbox'));
    const api = await caller([]);
    const err = await api.checkout.open({ token: 'pl_a_link_token_value' }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('SERVICE_UNAVAILABLE');
  });

  it('maps unset rails and unset PSP to SERVICE_UNAVAILABLE by their typed codes', async () => {
    const api = await caller([]);

    stub.fail(new PublicCheckoutUnavailable(null, 'none-configured'));
    const railsUnset = await api.checkout.open({ token: 'pl_a_link_token_value' }).catch((e: unknown) => e);
    expect(codeOf(railsUnset)).toBe('SERVICE_UNAVAILABLE');
    expect(String((railsUnset as Error).message)).toContain('pay.checkout_rails_unset');

    stub.fail(new PublicCheckoutUnavailable(null, 'psp-unset'));
    const pspUnset = await api.checkout.open({ token: 'pl_a_link_token_value' }).catch((e: unknown) => e);
    expect(codeOf(pspUnset)).toBe('SERVICE_UNAVAILABLE');
    expect(String((pspUnset as Error).message)).toContain('pay.psp_unset');
  });

  it('maps an exhausted link to CONFLICT and a busy one to TOO_MANY_REQUESTS', async () => {
    const api = await caller([]);

    stub.fail(new PayError('used up', 'pay.link_exhausted'));
    expect(codeOf(await api.checkout.open({ token: 'pl_a_link_token_value' }).catch((e: unknown) => e))).toBe('CONFLICT');

    stub.fail(new PayError('too many', 'pay.checkout_busy'));
    expect(codeOf(await api.checkout.open({ token: 'pl_a_link_token_value' }).catch((e: unknown) => e))).toBe('TOO_MANY_REQUESTS');
  });

  it('maps an unknown session token to NOT_FOUND', async () => {
    stub.fail(new PayError('nope', 'pay.checkout_session_not_found'));
    const api = await caller([]);
    expect(codeOf(await api.checkout.status({ sessionToken: 'cs_unknown_token' }).catch((e: unknown) => e))).toBe('NOT_FOUND');
  });
});

describe('payment links are capability URLs on the wire too', () => {
  const codeOf = (err: unknown) => (err as { code?: string }).code;

  /**
   * The bug this test exists for: `createLink` used to pass `expiresAt: null`
   * when the caller omitted one, and the service reads `null` as "never
   * expires". An omitted expiry has to mean the DEFAULT lifetime, not forever.
   */
  it('passes an omitted expiry through as undefined, never as null', async () => {
    const api = await caller(['pay:write']);
    await api.merchant.createLink({ merchantId: MERCHANT, label: 'Invoice' });

    const call = stub.calls.find((c) => c.method === 'createPaymentLink')!;
    expect((call.args[0] as { expiresAt?: unknown }).expiresAt).toBeUndefined();
  });

  it('returns an expiry the merchant can show, and the bound they asked for', async () => {
    const api = await caller(['pay:write']);
    await expect(api.merchant.createLink({ merchantId: MERCHANT, label: 'Invoice', maxUses: 1 })).resolves.toMatchObject({
      expiresAt: '2026-08-29T00:00:00.000Z',
      maxUses: null,
    });

    const call = stub.calls.find((c) => c.method === 'createPaymentLink')!;
    expect((call.args[0] as { maxUses?: unknown }).maxUses).toBe(1);
  });

  it('refuses a blank idempotency key before minting', async () => {
    const api = await caller(['pay:write']);
    const err = await api.merchant.createLink({ merchantId: MERCHANT, label: 'Invoice', idempotencyKey: '   ' }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('BAD_REQUEST');
    expect((err as { message?: string }).message).toContain('pay.idempotency_required');
    expect(stub.calls.filter((c) => c.method === 'createPaymentLink')).toHaveLength(0);
  });

  it('forwards the idempotency key and maps a body conflict to CONFLICT', async () => {
    const api = await caller(['pay:write']);
    await api.merchant.createLink({ merchantId: MERCHANT, label: 'Invoice', idempotencyKey: ' link-1 ' });
    expect(stub.calls.find((c) => c.method === 'createPaymentLink')!.args[0]).toMatchObject({ idempotencyKey: ' link-1 ' });

    stub.fail(new PayError('Idempotency-Key was already used with a different request body', 'pay.idempotency_conflict'));
    const err = await api.merchant
      .createLink({ merchantId: MERCHANT, label: 'Invoice', idempotencyKey: 'link-1' })
      .catch((e: unknown) => e);
    expect(codeOf(err)).toBe('CONFLICT');
  });

  it('forwards a catalogue price and maps its refusals', async () => {
    const api = await caller(['pay:write']);
    const priceId = '33333333-3333-4333-8333-333333333333';
    await api.merchant.createLink({ merchantId: MERCHANT, label: 'TEST Hoodie', priceId, idempotencyKey: 'link-p' });
    expect(stub.calls.find((c) => c.method === 'createPaymentLink')!.args[0]).toMatchObject({ priceId, idempotencyKey: 'link-p' });
    expect(codeOf(await api.merchant.createLink({ merchantId: MERCHANT, label: 'TEST', priceId: 'p-1' }).catch((e: unknown) => e))).toBe(
      'BAD_REQUEST',
    );

    for (const [code, trpc] of [
      ['pay.price_not_found', 'NOT_FOUND'],
      ['pay.price_archived', 'PRECONDITION_FAILED'],
      ['pay.product_archived', 'PRECONDITION_FAILED'],
      ['pay.link_price_not_one_time', 'BAD_REQUEST'],
      ['pay.link_price_terms_differ', 'BAD_REQUEST'],
    ] as const) {
      stub.fail(new PayError('refused', code));
      const err = await api.merchant.createLink({ merchantId: MERCHANT, label: 'TEST', priceId }).catch((e: unknown) => e);
      expect(codeOf(err)).toBe(trpc);
      expect((err as { message?: string }).message).toContain(code);
    }
  });

  it('refuses a maxUses of zero rather than creating a link nobody can pay', async () => {
    const api = await caller(['pay:write']);
    const err = await api.merchant.createLink({ merchantId: MERCHANT, label: 'Invoice', maxUses: 0 }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('BAD_REQUEST');
  });

  it('still needs pay:write to mint one — a link is a bearer credential', async () => {
    const api = await caller(['pay:read']);
    const err = await api.merchant.createLink({ merchantId: MERCHANT, label: 'Invoice' }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('FORBIDDEN');
  });
});

describe('fraud doors are fenced to the merchant on the case', () => {
  const stranger = '99999999-9999-4999-8999-999999999999';

  it('getDispute answers not-found for a missing id and for another merchant, without the id', async () => {
    const disputes = new MemoryDisputeCaseStore();
    disputes.open({ disputeId: 'dp-owned', paymentId: PAYMENT, merchantId: MERCHANT, amount: '10', assetId: 'USDT', reasonCode: '4853' });
    const fenced = createPayRouter(stub.service, rails, money.service, null, undefined, stubApprovalConsumer(CONFIRM), null, disputes);
    const owner = fenced.createCaller(await ctx(['pay:read']));
    const found = await owner.fraud.getDispute({ disputeId: 'dp-owned' });
    expect(found.merchantId).toBe(MERCHANT);

    const other = fenced.createCaller(await ctx(['pay:read'], { userId: stranger }));
    const foreign = await other.fraud.getDispute({ disputeId: 'dp-owned' }).catch((e: unknown) => e);
    const missing = await owner.fraud.getDispute({ disputeId: 'dp-missing' }).catch((e: unknown) => e);
    for (const err of [foreign, missing]) {
      expect(err).toMatchObject({ code: 'NOT_FOUND', message: expect.stringContaining('pay.dispute_not_found') });
      expect((err as { message: string }).message).not.toContain('dp-owned');
      expect((err as { message: string }).message).not.toContain('dp-missing');
    }
  });

  it('enqueueReview refuses another merchant before the queue is written', async () => {
    const id = `rev-fence-${Date.now()}`;
    const other = await caller(['pay:write'], { userId: stranger });
    await expect(
      other.fraud.enqueueReview({
        id,
        merchantId: MERCHANT,
        amount: '99',
        assetId: 'USDT',
        recentPaymentCount: 50,
        thresholds: { maxPaymentsInWindow: 5, velocityCountAction: 'review' },
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(defaultFraudReviewQueue.get(id)).toBeNull();
  });
});

describe('a stored pay scope is rechecked against the live owner grant', () => {
  it('refuses pay:read after KYB rejection and pay:write after suspension, and still allows a caller with no merchant', async () => {
    const rejected = router.createCaller({
      ...(await ctx(['pay:read'])),
      ownerPayGrant: {
        assertStillGranted: (principal, scope) =>
          assertOwnerPayScopeStillGranted(principal, scope, async () => ({
            id: MERCHANT,
            userId: principal.userId,
            kybStatus: 'rejected',
            status: 'active',
          })),
      },
    });
    await expect(rejected.merchant.me()).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'pay.owner_grant_withdrawn' });

    const suspended = router.createCaller({
      ...(await ctx(['pay:write'])),
      ownerPayGrant: {
        assertStillGranted: (principal, scope) =>
          assertOwnerPayScopeStillGranted(principal, scope, async () => ({
            id: MERCHANT,
            userId: principal.userId,
            kybStatus: 'approved',
            status: 'suspended',
          })),
      },
    });
    await expect(
      suspended.payment.create({ merchantId: MERCHANT, amount: '1', assetId: 'USDT', method: 'card', railAdapter: 'card-sandbox' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', message: 'pay.owner_grant_withdrawn' });

    const team = router.createCaller({
      ...(await ctx(['pay:read'])),
      ownerPayGrant: {
        assertStillGranted: (principal, scope) => assertOwnerPayScopeStillGranted(principal, scope, async () => null),
      },
    });
    await expect(team.merchant.me()).resolves.toMatchObject({ id: MERCHANT });
  });
});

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

import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { parseAmount } from '@intafaced/ledger-client';
import { ActionApprovalConsumeError, p2pActionPayloadHash, type ActionApprovalConsumer } from './action-approval-consume.js';
import { createP2pRouter } from './router.js';
import {
  assertDisputeListLimit,
  assertLateSettlementsListLimit,
  assertOfferListLimit,
  assertTradeListLimit,
  P2pError,
  type P2pService,
} from './p2p-service.js';
import {
  assertAccessLogLimit,
  assertInstrumentListLimit,
  assertMethodSchemaListLimit,
  type InstrumentService,
} from './instrument-service.js';
import { parseFieldSpecs } from './instruments.js';
import { assertMerchantHistoryLimit } from './merchant-service.js';
import type { MerchantStatus } from './merchant-programme.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

beforeEach(() => {
  vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', 'none');
  vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', 'test-fixture:p2p-recovery');
  vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'false');
});
afterEach(() => vi.unstubAllEnvs());

const SECRET = 'a-p2p-mount-test-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const REQUESTER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function consumedApproval(approverId: string | null, requesterId = REQUESTER) {
  return {
    async consume() {
      return {
        approvalId: 'appr-1',
        operationId: 'op-1',
        payloadHash: 'sha256:abc',
        targetService: 'svc-p2p',
        targetId: 'p2p.method_register',
        expectedVersion: '1',
        actionType: 'p2p.method_register',
        requesterId,
        approverId,
        policyVersion: 'v1',
        createdAt: '2026-09-09T12:00:00.000Z',
        expiresAt: '2026-09-09T12:10:00.000Z',
        status: 'CONSUMED' as const,
      };
    },
  };
}

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-p2p' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['p2p:read'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

const anonymous = () => edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });

function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

function forged(p: Principal = principal()) {
  return edgeContext({
    headers: { 'x-intafaced-principal': encodePrincipal(p), 'x-intafaced-region': 'DE' },
    id: 'req-forged',
  });
}

function stubP2p(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    listOffers: async () => [],
    listOfferBoard: async () => ({ offers: [], nextCursor: null }),
    releasedTradeCounts: async () => new Map<string, number>(),
    tradesInWindow: async () => 0,
    completionRatesOf: async () => ({
      completionRate30d: null,
      completionRateTotal: null,
      completed30d: 0,
      counted30d: 0,
      completedTotal: 0,
      countedTotal: 0,
    }),
    assertNotBlocked: async () => undefined,
    payTimingOf: async () => ({ avgPaySecs: null, paySamples: 0 }),
    reminderState: async () => ({ count: 0, lastAt: null, nextAt: null, max: null }),
    mismatchReport: async () => null,
    paymentValidationBlocker: () => 'rail.bank',
    reviewRating: async () => null,
    ...overrides,
  } as unknown as P2pService;
}

function stubInstruments(overrides: Partial<Record<string, unknown>> = {}) {
  const refuse = async () => {
    throw new Error('the mount let an unauthorised caller reach a payment instrument');
  };
  return {
    listMethodSchemas: refuse,
    listInstruments: refuse,
    revealOwn: refuse,
    revealForTrade: refuse,
    accessLogFor: refuse,
    boardSettlements: async () => new Map(),
    ...overrides,
  } as unknown as InstrumentService;
}

const routerFor = (p2p: P2pService, instruments: InstrumentService = stubInstruments()) => createP2pRouter(p2p, instruments);

function merchantStub(status: MerchantStatus | null) {
  return {
    get: async (userId: string) =>
      status === null
        ? null
        : {
            userId,
            status,
            appliedCompletionRate: 1,
            appliedTradesTotal: 100,
            appliedAt: new Date('2026-01-01T00:00:00.000Z'),
            decidedAt: new Date('2026-01-02T00:00:00.000Z'),
          },
  };
}

describe('svc-p2p mount — authorisation', () => {
  it('refuses an anonymous caller on a scoped procedure, and reads nothing', async () => {
    let read = false;
    const p2p = stubP2p({
      listOffers: async () => {
        read = true;
        return [];
      },
    });

    await expect(routerFor(p2p).createCaller(anonymous()).offers.list({})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(read).toBe(false);
  });

  it('refuses a self-asserted principal, however privileged it claims to be', async () => {
    const ctx = forged(principal({ scopes: ['p2p:read', 'p2p:write', 'admin:treasury'], tier: 'full', mfa: true }));
    expect(ctx.principal).toBeNull();

    await expect(routerFor(stubP2p()).createCaller(ctx).offers.list({})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('offers.list omit is PRECONDITION_FAILED — never invents a 50-row page', async () => {
    const p2p = stubP2p({
      listOfferBoard: async (filter: { limit?: number } = {}) => {
        assertOfferListLimit(filter.limit);
        return { offers: [], nextCursor: null };
      },
    });
    const caller = routerFor(p2p).createCaller(signed());
    await expect(caller.offers.list({})).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.offer_list_limit_unset',
    });
    await expect(caller.offers.list()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.offer_list_limit_unset',
    });
    await expect(caller.offers.list({ limit: 50 })).resolves.toEqual([]);
    await expect(caller.offers.page({})).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.offer_list_limit_unset',
    });
    await expect(caller.offers.page({ limit: 50 })).resolves.toEqual({ offers: [], nextCursor: null });
  });

  it('trades.list omit is PRECONDITION_FAILED — never invents a 50-row page', async () => {
    const p2p = stubP2p({
      listTrades: async (_userId: string, limit?: number) => {
        assertTradeListLimit(limit);
        return [];
      },
    });
    const caller = routerFor(p2p).createCaller(signed());
    await expect(caller.trades.list({})).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.trade_list_limit_unset',
    });
    await expect(caller.trades.list()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.trade_list_limit_unset',
    });
    await expect(caller.trades.list({ limit: 50 })).resolves.toEqual([]);
  });

  it('instruments.methods.list omit is PRECONDITION_FAILED — never invents a 50-row page', async () => {
    const instruments = stubInstruments({
      listMethodSchemas: async (filter: { limit?: number } = {}) => {
        assertMethodSchemaListLimit(filter.limit);
        return [];
      },
    });
    const caller = routerFor(stubP2p(), instruments).createCaller(signed());
    await expect(caller.instruments.methods.list({})).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.method_schema_list_limit_unset',
    });
    await expect(caller.instruments.methods.list()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.method_schema_list_limit_unset',
    });
    await expect(caller.instruments.methods.list({ limit: 50 })).resolves.toEqual([]);
  });

  it('instruments.list omit is PRECONDITION_FAILED — never invents a 50-row page', async () => {
    const instruments = stubInstruments({
      listInstruments: async (_ownerId: string, _includeRemoved?: boolean, limit?: number) => {
        assertInstrumentListLimit(limit);
        return [];
      },
    });
    const caller = routerFor(stubP2p(), instruments).createCaller(signed());
    await expect(caller.instruments.list({})).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.instrument_list_limit_unset',
    });
    await expect(caller.instruments.list()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.instrument_list_limit_unset',
    });
    await expect(caller.instruments.list({ limit: 50 })).resolves.toEqual([]);
  });

  it('instruments.create refuses a missing or non-UUID instrumentId as BAD_REQUEST, before the service is asked', async () => {
    const caller = routerFor(stubP2p()).createCaller(signed(principal({ scopes: ['p2p:read', 'p2p:write'] })));
    const add = { methodId: 'sepa', country: 'DE', fiatCurrency: 'EUR', details: { iban: 'DE00' }, stepUpApprovalId: 'appr-1' };
    await expect(caller.instruments.create({ ...add, instrumentId: 'not-a-uuid' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(caller.instruments.create(add as never)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('instruments.accessLog omit is PRECONDITION_FAILED — never invents a 100-row page', async () => {
    const instruments = stubInstruments({
      accessLogFor: async (_ownerId: string, limit?: number) => {
        assertAccessLogLimit(limit);
        return [];
      },
    });
    const caller = routerFor(stubP2p(), instruments).createCaller(signed());
    await expect(caller.instruments.accessLog({})).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.access_log_limit_unset',
    });
    await expect(caller.instruments.accessLog()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.access_log_limit_unset',
    });
    await expect(caller.instruments.accessLog({ limit: 100 })).resolves.toEqual([]);
  });
});

describe('svc-p2p mount — instruments.methods schema dual-control', () => {
  const CONFIRM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const APPROVED = { approvalId: 'appr-1', operationId: 'op-1' };
  const FIELDS = [{ key: 'iban', label: 'IBAN', required: true }] as const;

  function schemaStub() {
    const calls: unknown[] = [];
    return {
      calls,
      instruments: stubInstruments({
        registerMethodSchema: async (input: unknown) => {
          calls.push(['register', input]);
          return {
            methodId: 'bank_transfer',
            country: 'DE',
            label: 'SEPA',
            fields: [...FIELDS],
            enabled: true,
            settlement: { instant: true },
            kind: 'transfer' as const,
            noteRules: null,
            cashRules: null,
          };
        },
        setMethodSchemaEnabled: async (methodId: string, country: string, enabled: boolean, reason?: string) => {
          calls.push(['setEnabled', { methodId, country, enabled, ...(reason ? { reason } : {}) }]);
          return {
            methodId,
            country,
            label: 'SEPA',
            fields: [...FIELDS],
            enabled,
            settlement: { instant: true },
            kind: 'transfer' as const,
            noteRules: null,
            cashRules: null,
          };
        },
      }),
    };
  }

  const registerInput = {
    methodId: 'bank_transfer',
    country: 'DE',
    label: 'SEPA',
    fields: [{ key: 'iban', label: 'IBAN' }],
  };

  it('refuses register without MFA even with admin:compliance — no invented second factor', async () => {
    const { calls, instruments } = schemaStub();
    const caller = createP2pRouter(stubP2p(), instruments).createCaller(signed(principal({ scopes: ['admin:compliance'], mfa: false })));
    await expect(caller.instruments.methods.register({ ...registerInput, confirmOperatorId: CONFIRM, ...APPROVED })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(calls).toEqual([]);
  });

  it('refuses setEnabled without MFA even with admin:compliance — no invented second factor', async () => {
    const { calls, instruments } = schemaStub();
    const caller = createP2pRouter(stubP2p(), instruments).createCaller(signed(principal({ scopes: ['admin:compliance'], mfa: false })));
    await expect(
      caller.instruments.methods.setEnabled({
        methodId: 'bank_transfer',
        country: 'DE',
        enabled: false,
        reason: 'regulation',
        confirmOperatorId: CONFIRM,
        ...APPROVED,
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(calls).toEqual([]);
  });

  it('refuses register when the consumed approver is the requester and does not write', async () => {
    const { calls, instruments } = schemaStub();
    const caller = createP2pRouter(stubP2p(), instruments, undefined, { approvals: consumedApproval(REQUESTER) }).createCaller(
      signed(principal({ scopes: ['admin:compliance'], mfa: true })),
    );
    await expect(caller.instruments.methods.register({ ...registerInput, ...APPROVED })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(calls).toEqual([]);
  });

  function hashBoundApproval(payloadHash: string): ActionApprovalConsumer {
    return {
      async consume(input) {
        if (input.payloadHash !== payloadHash) {
          throw new ActionApprovalConsumeError('payload hash does not match the approved action', 'action_approval.consume_failed');
        }
        return {
          ...input,
          actionType: input.targetId,
          requesterId: REQUESTER,
          approverId: CONFIRM,
          policyVersion: 'v1',
          createdAt: '2026-09-09T12:00:00.000Z',
          expiresAt: '2026-09-09T12:10:00.000Z',
          status: 'CONSUMED',
        };
      },
    };
  }

  function registerSchemaHash(fields: unknown, enabled: boolean | undefined): string {
    return p2pActionPayloadHash('p2p.method_register', {
      methodId: registerInput.methodId,
      country: registerInput.country,
      label: registerInput.label,
      fields: JSON.stringify(parseFieldSpecs(fields)),
      enabled: enabled === undefined ? 'preserve-or-default' : enabled ? 'true' : 'false',
    });
  }

  const compliance = (approvals: ActionApprovalConsumer) => {
    const { calls, instruments } = schemaStub();
    const caller = createP2pRouter(stubP2p(), instruments, undefined, { approvals }).createCaller(
      signed(principal({ scopes: ['admin:compliance'], mfa: true })),
    );
    return { calls, caller };
  };

  it('refuses a different field list than the approved schema and does not write', async () => {
    const approved = registerSchemaHash([{ key: 'iban', label: 'IBAN' }], true);
    const { calls, caller } = compliance(hashBoundApproval(approved));
    await expect(
      caller.instruments.methods.register({
        ...registerInput,
        fields: [{ key: 'swift', label: 'SWIFT' }],
        enabled: true,
        ...APPROVED,
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(calls).toEqual([]);
  });

  it('refuses a different enabled flag than the approved schema and does not write', async () => {
    const approved = registerSchemaHash(registerInput.fields, false);
    const { calls, caller } = compliance(hashBoundApproval(approved));
    await expect(caller.instruments.methods.register({ ...registerInput, enabled: true, ...APPROVED })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    await expect(caller.instruments.methods.register({ ...registerInput, ...APPROVED })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(calls).toEqual([]);
  });

  it('binds the cash and payment-note rules to the approval: the approved rules register, other rules refuse', async () => {
    const fields = [{ key: 'iban', label: 'IBAN' }];
    const noteRules = { guidance: 'Write only the order number.', forbidden: ['USDT'] };
    const cashRules = { meetingGuidance: 'Meet in public.', proof: 'Count together.', releaseWindowSeconds: 600 };
    const hash = p2pActionPayloadHash('p2p.method_register', {
      methodId: registerInput.methodId,
      country: registerInput.country,
      label: registerInput.label,
      fields: JSON.stringify(parseFieldSpecs(fields)),
      enabled: 'preserve-or-default',
      noteRules: JSON.stringify(noteRules),
      cashRules: JSON.stringify(cashRules),
    });
    const approved = compliance(hashBoundApproval(hash));
    await expect(
      approved.caller.instruments.methods.register({ ...registerInput, fields, noteRules, cashRules, ...APPROVED }),
    ).resolves.toMatchObject({ methodId: 'bank_transfer', confirmOperatorId: CONFIRM });
    expect(approved.calls).toEqual([['register', expect.objectContaining({ noteRules, cashRules })]]);

    const swapped = compliance(hashBoundApproval(hash));
    await expect(
      swapped.caller.instruments.methods.register({
        ...registerInput,
        fields,
        noteRules,
        cashRules: { ...cashRules, releaseWindowSeconds: 86_400 },
        ...APPROVED,
      }),
    ).rejects.toThrow();
    const dropped = compliance(hashBoundApproval(hash));
    await expect(dropped.caller.instruments.methods.register({ ...registerInput, fields, noteRules, ...APPROVED })).rejects.toThrow();
    expect([...swapped.calls, ...dropped.calls]).toEqual([]);
  });
});

describe('svc-p2p mount — merchant API access', () => {
  it('refuses a key without approved standing on every merchant door that needs it, and still answers it on apiAccess', async () => {
    const keyCtx = signed(principal({ kid: 'merchant-key-1', scopes: ['p2p:read', 'p2p:write'] }));
    const caller = createP2pRouter(stubP2p(), stubInstruments(), undefined, {}, merchantStub('applied') as never).createCaller(keyCtx);
    const doors: Array<[string, () => Promise<unknown>]> = [
      ['presence', () => caller.merchants.presence()],
      ['setPresence', () => caller.merchants.setPresence({ mode: 'online' })],
      ['todos', () => caller.merchants.todos({ limit: 20 })],
      ['stats', () => caller.merchants.stats()],
      ['advertiserTerms', () => caller.merchants.advertiserTerms()],
      ['postingEligibility', () => caller.merchants.postingEligibility({ fiatCurrency: 'EUR' })],
      ['me', () => caller.merchants.me()],
      ['offerLimits', () => caller.merchants.offerLimits()],
      ['myOfferCeiling', () => caller.merchants.myOfferCeiling()],
      ['submitApplication', () => caller.merchants.submitApplication()],
      ['withdraw', () => caller.merchants.withdraw({ reason: 'Trading less' })],
    ];
    for (const [name, call] of doors) {
      await expect(call(), name).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/approved merchant/i) });
    }
    await expect(caller.merchants.apiAccess()).resolves.toMatchObject({
      eligible: false,
      credential: 'api_key',
      merchantStatus: 'applied',
    });
  });

  it('refuses a key without approved standing on every trade door, before the door reads or moves anything', async () => {
    const keyCtx = signed(principal({ kid: 'merchant-key-1', scopes: ['p2p:read', 'p2p:write'] }));
    const caller = createP2pRouter(stubP2p(), stubInstruments(), undefined, {}, merchantStub('applied') as never).createCaller(keyCtx);
    const tradeId = '44444444-4444-4444-8444-444444444444';
    const offerId = '33333333-3333-4333-8333-333333333333';
    const quoteId = '55555555-5555-4555-8555-555555555555';
    const take = { offerId, amount: '10', method: 'sepa' };
    const doors: Array<[string, () => Promise<unknown>]> = [
      ['stepUpWindow', () => caller.trades.stepUpWindow()],
      ['releaseStepUpWindow', () => caller.trades.releaseStepUpWindow()],
      ['take', () => caller.trades.take({ ...take, tradeId })],
      ['contractEscrow', () => caller.trades.contractEscrow({ asset: 'USDC' })],
      ['attachContractDeal', () => caller.trades.attachContractDeal({ tradeId, dealId: '7' })],
      ['syncContractDeal', () => caller.trades.syncContractDeal({ tradeId })],
      ['markFiatSent', () => caller.trades.markFiatSent({ tradeId })],
      ['confirmReceived', () => caller.trades.confirmReceived({ tradeId })],
      ['remind', () => caller.trades.remind({ tradeId })],
      ['reportSensitiveRemark', () => caller.trades.reportSensitiveRemark({ caseId: quoteId, tradeId, remark: 'for crypto' })],
      ['remarkCase', () => caller.trades.remarkCase({ tradeId })],
      ['reportMismatch', () => caller.trades.reportMismatch({ tradeId, kind: 'under', amountReceived: '90' })],
      ['validatePayment', () => caller.trades.validatePayment({ tradeId })],
      ['cancel', () => caller.trades.cancel({ tradeId })],
      ['requestCancel', () => caller.trades.requestCancel({ tradeId })],
      ['get', () => caller.trades.get({ tradeId })],
      ['list', () => caller.trades.list({ limit: 50 })],
      ['page', () => caller.trades.page({ limit: 20 })],
      ['quote', () => caller.trades.quote(take)],
      ['lockQuote', () => caller.trades.lockQuote({ ...take, quoteId })],
      ['export', () => caller.trades.export({ from: '2026-11-01', to: '2026-11-20' })],
      ['receipt', () => caller.trades.receipt({ tradeId })],
      ['paymentInstrument', () => caller.trades.paymentInstrument({ tradeId })],
    ];
    for (const [name, call] of doors) {
      await expect(call(), name).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/approved merchant/i) });
    }
  });

  it('refuses a key without approved standing on every offer door, before the door reads or moves anything', async () => {
    const keyCtx = signed(principal({ kid: 'merchant-key-1', scopes: ['p2p:read', 'p2p:write'] }));
    const caller = createP2pRouter(stubP2p(), stubInstruments(), undefined, {}, merchantStub('applied') as never).createCaller(keyCtx);
    const offerId = '33333333-3333-4333-8333-333333333333';
    const linkId = '66666666-6666-4666-8666-666666666666';
    const post = {
      side: 'sell',
      asset: 'USDC',
      fiatCurrency: 'EUR',
      priceType: 'fixed',
      price: '1',
      minAmount: '10',
      maxAmount: '100',
    } as const;
    const doors: Array<[string, () => Promise<unknown>]> = [
      ['create', () => caller.offers.create({ ...post, methods: ['sepa'], offerId })],
      ['list', () => caller.offers.list({ limit: 50 })],
      ['page', () => caller.offers.page({ limit: 20 })],
      ['get', () => caller.offers.get({ offerId })],
      ['mine', () => caller.offers.mine({ status: 'active', limit: 20 })],
      ['editQuota', () => caller.offers.editQuota()],
      ['relist', () => caller.offers.relist({ offerId })],
      ['bulk', () => caller.offers.bulk({ action: 'pause', offerIds: [offerId], idempotencyKey: 'bulk:pause:1' })],
      ['setVisibility', () => caller.offers.setVisibility({ offerId, visibility: 'private' })],
      ['shareLinks.create', () => caller.offers.shareLinks.create({ linkId, offerId })],
      ['shareLinks.list', () => caller.offers.shareLinks.list({ offerId })],
      ['shareLinks.revoke', () => caller.offers.shareLinks.revoke({ linkId })],
      ['close', () => caller.offers.close({ offerId })],
      ['pause', () => caller.offers.pause({ offerId })],
      ['resume', () => caller.offers.resume({ offerId })],
      ['update', () => caller.offers.update({ offerId, idempotencyKey: 'edit:offer:1', price: '1.01' })],
    ];
    for (const [name, call] of doors) {
      await expect(call(), name).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/approved merchant/i) });
    }
  });

  it('refuses a key without approved standing on every payment-instrument door, before the door reads or moves anything', async () => {
    const keyCtx = signed(principal({ kid: 'merchant-key-1', scopes: ['p2p:read', 'p2p:write'] }));
    const caller = createP2pRouter(stubP2p(), stubInstruments(), undefined, {}, merchantStub('applied') as never).createCaller(keyCtx);
    const instrumentId = '66666666-6666-4666-8666-666666666666';
    const doors: Array<[string, () => Promise<unknown>]> = [
      ['methods.list', () => caller.instruments.methods.list({ limit: 50 })],
      [
        'create',
        () =>
          caller.instruments.create({
            instrumentId,
            methodId: 'sepa',
            country: 'DE',
            fiatCurrency: 'EUR',
            details: { iban: 'DE00' },
            stepUpApprovalId: 'appr-1',
          }),
      ],
      ['update', () => caller.instruments.update({ instrumentId, label: 'Salary', stepUpApprovalId: 'appr-1' })],
      ['removalImpact', () => caller.instruments.removalImpact({ instrumentId })],
      ['remove', () => caller.instruments.remove({ instrumentId, stepUpApprovalId: 'appr-1' })],
      ['list', () => caller.instruments.list({ limit: 50 })],
      ['reveal', () => caller.instruments.reveal({ instrumentId })],
      ['revealMasked', () => caller.instruments.revealMasked({ instrumentId })],
      ['accessLog', () => caller.instruments.accessLog({ limit: 50 })],
    ];
    for (const [name, call] of doors) {
      await expect(call(), name).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringMatching(/approved merchant/i) });
    }
  });
});

describe('svc-p2p mount — the moderator queue', () => {
  const SELLER = USER;
  const BUYER = '33333333-3333-4333-8333-333333333333';

  const dispute = {
    id: '44444444-4444-4444-8444-444444444444',
    tradeId: '55555555-5555-4555-8555-555555555555',
    openedBy: BUYER,
    openedVia: 'party' as const,
    reason: 'nothing arrived',
    chatThreadId: '77777777-7777-4777-8777-777777777777',
    evidence: [
      { seq: 1, submittedBy: BUYER, submittedAt: new Date('2026-08-04T00:00:00.000Z'), item: { ref: 'BUYER-RECEIPT' } },
      { seq: 2, submittedBy: SELLER, submittedAt: new Date('2026-08-04T01:00:00.000Z'), item: { ref: 'SELLER-STATEMENT' } },
    ],
    moderatorId: null,
    resolution: null,
    resolutionNotes: null,
    status: 'open' as const,
    deadlineAt: new Date('2026-08-01T00:00:00.000Z'),
    openedAt: new Date('2026-07-25T00:00:00.000Z'),
    resolvedAt: null,
    lastSeenByModeratorAt: null,
    moderatorViews: 0,
    escalatedAt: null,
    escalations: 0,
  };

  const trade = { id: dispute.tradeId, sellerId: SELLER, buyerId: BUYER };

  function disputesStub(seen: { asModerator: number } = { asModerator: 0 }) {
    return stubP2p({
      listDisputes: async (input: { limit?: number }) => {
        assertDisputeListLimit(input.limit);
        seen.asModerator++;
        return { disputes: [dispute], nextCursor: null };
      },
      getTrade: async () => trade,
      getDispute: async () => dispute,
      getDisputeAsModerator: async () => {
        seen.asModerator++;
        return dispute;
      },
    });
  }

  it('gives a PARTY only the evidence they filed themselves', async () => {
    const ctx = signed(principal({ scopes: ['p2p:read'] }));
    const got = await createP2pRouter(disputesStub(), stubInstruments()).createCaller(ctx).disputes.get({ tradeId: dispute.tradeId });

    expect(got.evidence).toHaveLength(1);
    expect(got.evidence[0]!.submittedBy).toBe(SELLER);
  });

  it('pulls merchant standing for the party who lost a moderated dispute (release → seller)', async () => {
    const MOD = BUYER;
    const suspended: Array<{ userId: string; tradeId: string; disputeId: string; actorId: string }> = [];
    const resolvedTrade = {
      id: dispute.tradeId,
      offerId: dispute.tradeId,
      takerId: BUYER,
      makerId: SELLER,
      sellerId: SELLER,
      buyerId: BUYER,
      asset: 'USDT',
      amount: 100n,
      fiatCurrency: 'EUR',
      fiatAmount: 100n,
      price: 1n,
      method: 'sepa',
      feeBps: 0,
      status: 'released' as const,
      resolution: 'released' as const,
      resolutionReason: 'moderator:release',
      chatThreadId: '77777777-7777-4777-8777-777777777777',
      deadlines: {},
      deadlineAt: null,
      createdAt: new Date('2026-07-20T00:00:00.000Z'),
      escrowedAt: new Date('2026-07-20T00:00:00.000Z'),
      fiatSentAt: null,
      resolvedAt: new Date('2026-08-04T02:00:00.000Z'),
      settledAt: new Date('2026-08-04T02:00:00.000Z'),
    };
    const p2p = stubP2p({
      getTrade: async () => resolvedTrade,
      resolveDispute: async () => resolvedTrade,
      getDispute: async () => ({ ...dispute, status: 'resolved' as const, resolution: 'release' as const }),
    });
    const merchants = {
      ...merchantStub('approved'),
      suspendIfStandingBrokenByDisputeLaw: async (input: {
        userId: string;
        tradeId: string;
        disputeId: string;
        actorId: string;
        actorScope: string;
      }) => {
        suspended.push({
          userId: input.userId,
          tradeId: input.tradeId,
          disputeId: input.disputeId,
          actorId: input.actorId,
        });
        return null;
      },
    };
    const ctx = signed(principal({ userId: MOD, sub: MOD, scopes: ['p2p:read'] }));

    await createP2pRouter(p2p, stubInstruments(), undefined, { moderatorUserIds: [MOD] }, merchants as never)
      .createCaller(ctx)
      .disputes.resolve({ tradeId: dispute.tradeId, resolution: 'release' });

    expect(suspended).toEqual([{ userId: SELLER, tradeId: dispute.tradeId, disputeId: dispute.id, actorId: MOD }]);
  });

  it('attributes a refund loss to the buyer for merchant suspension', async () => {
    const MOD = '77777777-7777-4777-8777-777777777777';
    const suspended: string[] = [];
    const resolvedTrade = {
      id: dispute.tradeId,
      offerId: dispute.tradeId,
      takerId: BUYER,
      makerId: SELLER,
      sellerId: SELLER,
      buyerId: BUYER,
      asset: 'USDT',
      amount: 100n,
      fiatCurrency: 'EUR',
      fiatAmount: 100n,
      price: 1n,
      method: 'sepa',
      feeBps: 0,
      status: 'cancelled' as const,
      resolution: 'refunded' as const,
      resolutionReason: 'moderator:refund',
      chatThreadId: '77777777-7777-4777-8777-777777777777',
      deadlines: {},
      deadlineAt: null,
      createdAt: new Date('2026-07-20T00:00:00.000Z'),
      escrowedAt: new Date('2026-07-20T00:00:00.000Z'),
      fiatSentAt: null,
      resolvedAt: new Date('2026-08-04T02:00:00.000Z'),
      settledAt: new Date('2026-08-04T02:00:00.000Z'),
    };
    const p2p = stubP2p({
      getTrade: async () => resolvedTrade,
      resolveDispute: async () => resolvedTrade,
      getDispute: async () => ({ ...dispute, status: 'resolved' as const, resolution: 'refund' as const }),
    });
    const merchants = {
      ...merchantStub('approved'),
      suspendIfStandingBrokenByDisputeLaw: async (input: { userId: string }) => {
        suspended.push(input.userId);
        return null;
      },
    };
    const ctx = signed(principal({ userId: MOD, sub: MOD, scopes: ['p2p:read'] }));

    await createP2pRouter(p2p, stubInstruments(), undefined, { moderatorUserIds: [MOD] }, merchants as never)
      .createCaller(ctx)
      .disputes.resolve({ tradeId: dispute.tradeId, resolution: 'refund' });

    expect(suspended).toEqual([BUYER]);
  });
});

describe('svc-p2p mount — trade/dispute read IDOR', () => {
  const SELLER = USER;
  const BUYER = '33333333-3333-4333-8333-333333333333';
  const STRANGER = '66666666-6666-4666-8666-666666666666';
  const tradeId = '55555555-5555-4555-8555-555555555555';

  const foreignTrade = {
    id: tradeId,
    offerId: tradeId,
    sellerId: SELLER,
    buyerId: BUYER,
    asset: 'USDT',
    amount: 100n,
    fiatCurrency: 'EUR',
    fiatAmount: 100n,
    price: 1n,
    priceType: 'fixed' as const,
    method: 'sepa',
    feeBps: 100,
    status: 'escrowed' as const,
    resolution: null,
    resolutionReason: null,
    chatThreadId: null,
    deadlines: {},
    deadlineAt: new Date(TEST_NOW_MS),
    createdAt: new Date(TEST_NOW_MS),
    escrowedAt: new Date(TEST_NOW_MS),
    fiatSentAt: null,
    resolvedAt: null,
    settledAt: null,
    escalatedAt: null,
    escalations: 0,
    settlement: { instant: true } as const,
  };

  it("hides another pair's trade as the same NOT_FOUND as a missing trade", async () => {
    const ctx = signed(principal({ userId: STRANGER, sub: STRANGER, scopes: ['p2p:read'] }));
    const shape = async (p2p: P2pService) => {
      try {
        await createP2pRouter(p2p, stubInstruments()).createCaller(ctx).trades.get({ tradeId });
        return null;
      } catch (e) {
        const err = e as { code?: string; message?: string };
        return { code: err.code, message: err.message };
      }
    };
    const missing = await shape(
      stubP2p({
        getTrade: async () => {
          throw new P2pError(`Trade ${tradeId} not found`, 'p2p.trade_not_found');
        },
      }),
    );
    let reads = 0;
    const strangerHit = await shape(
      stubP2p({
        getTrade: async () => {
          reads++;
          return foreignTrade;
        },
      }),
    );
    expect(strangerHit).toEqual(missing);
    expect(missing).toEqual({ code: 'NOT_FOUND', message: `Trade ${tradeId} not found` });
    expect(reads).toBe(1);
  });

  it('gives a party the readable status, the frozen fee rate, and the release split of a released order only', async () => {
    const ctx = signed(principal({ userId: BUYER, sub: BUYER, scopes: ['p2p:read'] }));
    const read = (patch: Record<string, unknown>) =>
      createP2pRouter(stubP2p({ getTrade: async () => ({ ...foreignTrade, termsSnapshot: null, ...patch }) as never }), stubInstruments())
        .createCaller(ctx)
        .trades.get({ tradeId });
    const fifty = parseAmount('50');
    expect(await read({ amount: fifty })).toMatchObject({
      displayStatus: 'waiting_for_buyer_to_pay',
      feeBps: 100,
      fee: null,
      netAmount: null,
    });
    const done = await read({ amount: fifty, status: 'released', resolution: 'released', resolutionReason: 'confirmed' });
    expect(done).toMatchObject({ displayStatus: 'completed', fee: '0.5', netAmount: '49.5' });
    const refunded = await read({ amount: fifty, status: 'cancelled', resolution: 'refunded', resolutionReason: 'timeout.escrowed' });
    expect(refunded).toMatchObject({ displayStatus: 'cancelled_by_timeout', fee: null, netAmount: null });
    const odd = await read({ amount: parseAmount('0.000000000000000003'), feeBps: 1, status: 'released', resolution: 'released' });
    expect(odd).toMatchObject({ fee: '0.000000000000000001', netAmount: '0.000000000000000002' });
    const nothing = await read({ amount: 1n, feeBps: 1, status: 'released', resolution: 'released' });
    expect(nothing).toMatchObject({ fee: null, netAmount: null });
    expect(await read({ amount: fifty, feeBps: 0, status: 'released', resolution: 'released' })).toMatchObject({
      fee: '0',
      netAmount: '50',
    });
  });

  it("hides another pair's dispute as NOT_FOUND rather than FORBIDDEN or 500", async () => {
    let reads = 0;
    const dispute = {
      id: '44444444-4444-4444-8444-444444444444',
      tradeId,
      openedBy: BUYER,
      openedVia: 'party' as const,
      reason: 'nothing arrived',
      chatThreadId: '77777777-7777-4777-8777-777777777777',
      evidence: [],
      moderatorId: null,
      resolution: null,
      resolutionNotes: null,
      status: 'open' as const,
      deadlineAt: new Date('2026-08-01T00:00:00.000Z'),
      openedAt: new Date('2026-07-25T00:00:00.000Z'),
      resolvedAt: null,
      lastSeenByModeratorAt: null,
      moderatorViews: 0,
      escalatedAt: null,
      escalations: 0,
    };
    const p2p = stubP2p({
      getTrade: async () => {
        reads++;
        return foreignTrade;
      },
      getDispute: async () => dispute,
    });
    const ctx = signed(principal({ userId: STRANGER, sub: STRANGER, scopes: ['p2p:read'] }));
    const present = await createP2pRouter(p2p, stubInstruments())
      .createCaller(ctx)
      .disputes.get({ tradeId })
      .then(
        () => null,
        (e: { code?: string; message?: string }) => ({ code: e.code, message: e.message }),
      );
    const absent = await createP2pRouter(
      stubP2p({
        getTrade: async () => {
          throw new P2pError(`Trade ${tradeId} not found`, 'p2p.trade_not_found');
        },
      }),
      stubInstruments(),
    )
      .createCaller(ctx)
      .disputes.get({ tradeId })
      .then(
        () => null,
        (e: { code?: string; message?: string }) => ({ code: e.code, message: e.message }),
      );
    expect(present).toEqual(absent);
    expect(absent).toEqual({ code: 'NOT_FOUND', message: `Trade ${tradeId} not found` });
    expect(reads).toBe(1);
  });
});

describe('svc-p2p mount — late settlements ops', () => {
  it('ops.lateSettlements omit is PRECONDITION_FAILED — never invents a 100-row page', async () => {
    const p2p = stubP2p({
      listLateSettlements: async (limit?: number) => {
        assertLateSettlementsListLimit(limit);
        return [];
      },
    });
    const caller = createP2pRouter(p2p, stubInstruments()).createCaller(signed(principal({ scopes: ['p2p:read', 'admin:compliance'] })));
    await expect(caller.ops.lateSettlements({})).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.late_settlements_list_limit_unset',
    });
    await expect(caller.ops.lateSettlements()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.late_settlements_list_limit_unset',
    });
    await expect(caller.ops.lateSettlements({ limit: 100 })).resolves.toEqual({ trades: [] });
  });
});

describe('svc-p2p mount — offer methods shape', () => {
  it('named-refuses live offers.create until OWNER KMS — createOffer never runs', async () => {
    let created = 0;
    const p2p = stubP2p({
      createOffer: async () => {
        created++;
        throw new Error('create must not run');
      },
    });
    const ctx = signed(principal({ scopes: ['p2p:read', 'p2p:write'] }));
    await expect(
      createP2pRouter(p2p, stubInstruments())
        .createCaller(ctx)
        .offers.create({
          side: 'sell',
          asset: 'USDT',
          fiatCurrency: 'EUR',
          priceType: 'fixed',
          price: '1',
          minAmount: '10',
          maxAmount: '100',
          methods: ['sepa'],
          idempotencyKey: 'kms-refuse-key',
        }),
    ).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.instrument_kms_required',
      cause: { code: 'p2p.instrument_kms_required' },
    });
    expect(created).toBe(0);
  });
});

describe('svc-p2p mount — merchants.decide dual-control', () => {
  const CONFIRM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const APPROVED = { approvalId: 'appr-1', operationId: 'op-1' };
  const TARGET = '33333333-3333-4333-8333-333333333333';

  function decideStub() {
    const calls: unknown[] = [];
    return {
      calls,
      merchants: {
        ...merchantStub('applied'),
        transition: async (input: unknown) => {
          calls.push(input);
          return {
            userId: TARGET,
            status: 'suspended',
            appliedCompletionRate: 1,
            appliedTradesTotal: 100,
            appliedAt: new Date('2026-01-01T00:00:00.000Z'),
            decidedAt: new Date('2026-01-02T00:00:00.000Z'),
          };
        },
      },
    };
  }

  it('refuses without MFA even with admin:compliance — no invented second factor', async () => {
    const { calls, merchants } = decideStub();
    const caller = createP2pRouter(stubP2p(), stubInstruments(), undefined, {}, merchants as never).createCaller(
      signed(principal({ scopes: ['admin:compliance'], mfa: false })),
    );
    await expect(
      caller.merchants.decide({ userId: TARGET, to: 'suspended', reason: 'operator freeze', confirmOperatorId: CONFIRM, ...APPROVED }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(calls).toEqual([]);
  });

  it('refuses decide when the consumed approver is the requester and does not write', async () => {
    const { calls, merchants } = decideStub();
    const caller = createP2pRouter(
      stubP2p(),
      stubInstruments(),
      undefined,
      { approvals: consumedApproval(REQUESTER) },
      merchants as never,
    ).createCaller(signed(principal({ scopes: ['admin:compliance'], mfa: true })));
    await expect(
      caller.merchants.decide({ userId: TARGET, to: 'suspended', reason: 'operator freeze', ...APPROVED }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(calls).toEqual([]);
  });
});

describe('svc-p2p mount — merchants.history limit unset', () => {
  it('omit is PRECONDITION_FAILED — never invents a 50-row page', async () => {
    const merchants = {
      ...merchantStub('approved'),
      history: async (_userId: string, limit?: number) => {
        assertMerchantHistoryLimit(limit);
        return [];
      },
    };
    const caller = createP2pRouter(stubP2p(), stubInstruments(), undefined, {}, merchants as never).createCaller(
      signed(principal({ scopes: ['admin:compliance'] })),
    );
    await expect(caller.merchants.history({ userId: USER })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'p2p.merchant_history_limit_unset',
    });
    await expect(caller.merchants.history({ userId: USER, limit: 50 })).resolves.toEqual([]);
  });
});

describe('svc-p2p strict screening control', () => {
  it('refuses an actually blank screening list before reading offers or touching escrow', async () => {
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'true');
    vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', '');
    vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', '');
    let reads = 0;
    const p2p = stubP2p({
      listOffers: async () => {
        reads += 1;
        return [];
      },
    });
    await expect(
      createP2pRouter(p2p, stubInstruments())
        .createCaller(signed(principal({ scopes: ['p2p:read'] })))
        .offers.list({ limit: 10 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'denied.screening_unconfigured' } });
    expect(reads).toBe(0);
  });
});

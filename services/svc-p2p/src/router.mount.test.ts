import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client';
import { z } from 'zod';
import { ActionApprovalConsumeError, p2pActionPayloadHash, type ActionApprovalConsumer } from './action-approval-consume.js';
import { createP2pRouter } from './router.js';
import { assertOfferListLimit, P2pError, type P2pService } from './p2p-service.js';
import { type InstrumentService } from './instrument-service.js';
import { parseFieldSpecs } from './instruments.js';
import type { MerchantStatus } from './merchant-programme.js';

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

beforeEach(() => {
  vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', 'none');
  vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', 'test-fixture:p2p-recovery');
  vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'false');
});
afterEach(() => vi.unstubAllEnvs());

const SECRET = 'a-p2p-mount-test-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
/** Consumed-row requester. Distinct from the session principal on purpose. */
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

const customerAmount = z
  .string()
  .refine((value) => {
    try {
      return parseAmount(value) >= 0n;
    } catch {
      return false;
    }
  }, 'Expected an unsigned exact decimal string')
  .refine((value) => /^\d+(\.\d{1,18})?$/.test(value));

const customerOfferSchema = z.object({
  id: z.string().guid(),
  makerId: z.string(),
  side: z.enum(['buy', 'sell']),
  asset: z.string().min(1).max(16),
  fiatCurrency: z.string(),
  priceType: z.enum(['fixed', 'float']),
  price: customerAmount,
  minAmount: customerAmount,
  maxAmount: customerAmount,
  remainingAmount: customerAmount,
  methods: z.array(z.unknown()),
  nonInstantMethods: z.array(z.object({ methodId: z.string(), windowSeconds: z.number().int().positive().nullable() })).optional(),
  acceptsNonInstant: z.boolean().optional(),
  terms: z.string(),
  status: z.enum(['active', 'paused', 'closed']),
  createdAt: z.string(),
});

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-p2p' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['p2p:read'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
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



  it('parses offers.list with the customer offer schema', async () => {
    const offerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const p2p = stubP2p({
      listOfferBoard: async () => ({
        offers: [
          {
            id: offerId,
            makerId: USER,
            side: 'sell' as const,
            asset: 'USDT',
            fiatCurrency: 'USD',
            priceType: 'fixed' as const,
            price: parseAmount('1'),
            minAmt: parseAmount('10'),
            maxAmt: parseAmount('100'),
            totalAmt: parseAmount('500'),
            remainingAmt: parseAmount('500'),
            methods: ['sepa'],
            terms: 'pay within 15 minutes',
            acceptsNonInstant: false,
            status: 'active' as const,
            closeReason: null,
            statusSince: new Date('2026-10-17T00:00:00.000Z'),
            relistedFrom: null,
            createdAt: new Date('2026-10-17T00:00:00.000Z'),
          },
        ],
        nextCursor: 'cursor-must-not-be-the-reply',
      }),
      releasedTradeCounts: async () => new Map<string, number>([[offerId, 2]]),
    });
    const reply = await routerFor(p2p).createCaller(signed()).offers.list({ limit: 50 });
    expect(z.array(customerOfferSchema).parse(reply)).toEqual([
      {
        id: offerId,
        makerId: USER,
        side: 'sell',
        asset: 'USDT',
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: '1',
        minAmount: '10',
        maxAmount: '100',
        remainingAmount: '500',
        methods: ['sepa'],
        nonInstantMethods: [],
        acceptsNonInstant: false,
        terms: 'pay within 15 minutes',
        status: 'active',
        createdAt: '2026-10-17T00:00:00.000Z',
      },
    ]);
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




  it('instruments.create refuses a missing or non-UUID instrumentId as BAD_REQUEST, before the service is asked', async () => {
    const caller = routerFor(stubP2p()).createCaller(signed(principal({ scopes: ['p2p:read', 'p2p:write'] })));
    const add = { methodId: 'sepa', country: 'DE', fiatCurrency: 'EUR', details: { iban: 'DE00' }, stepUpApprovalId: 'appr-1' };
    await expect(caller.instruments.create({ ...add, instrumentId: 'not-a-uuid' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(caller.instruments.create(add as never)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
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








  it('refuses register when the consumed approver is missing and does not write', async () => {
    const { calls, instruments } = schemaStub();
    const caller = createP2pRouter(stubP2p(), instruments, undefined, { approvals: consumedApproval(null) }).createCaller(
      signed(principal({ scopes: ['admin:compliance'], mfa: true })),
    );
    await expect(caller.instruments.methods.register({ ...registerInput, ...APPROVED })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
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

  it('refuses setEnabled when the consumed approver is missing and does not write', async () => {
    const { calls, instruments } = schemaStub();
    const caller = createP2pRouter(stubP2p(), instruments, undefined, { approvals: consumedApproval(null) }).createCaller(
      signed(principal({ scopes: ['admin:compliance'], mfa: true })),
    );
    await expect(
      caller.instruments.methods.setEnabled({
        methodId: 'bank_transfer',
        country: 'DE',
        enabled: false,
        reason: 'regulation',
        ...APPROVED,
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(calls).toEqual([]);
  });

  it('refuses setEnabled when the consumed approver is the requester and does not write', async () => {
    const { calls, instruments } = schemaStub();
    const caller = createP2pRouter(stubP2p(), instruments, undefined, { approvals: consumedApproval(REQUESTER) }).createCaller(
      signed(principal({ scopes: ['admin:compliance'], mfa: true })),
    );
    await expect(
      caller.instruments.methods.setEnabled({
        methodId: 'bank_transfer',
        country: 'DE',
        enabled: false,
        reason: 'regulation',
        ...APPROVED,
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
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

  it('refuses register when the approval bound only methodId, country, and label, and does not write', async () => {
    const unbound = p2pActionPayloadHash('p2p.method_register', {
      methodId: registerInput.methodId,
      country: registerInput.country,
      label: registerInput.label,
    });
    const { calls, caller } = compliance(hashBoundApproval(unbound));
    await expect(caller.instruments.methods.register({ ...registerInput, ...APPROVED })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    await expect(caller.instruments.methods.register({ ...registerInput, enabled: false, ...APPROVED })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(calls).toEqual([]);
  });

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

  it('registers when enabled is omitted and the approval bound preserve-or-default', async () => {
    const fields = registerInput.fields;
    const { calls, caller } = compliance(hashBoundApproval(registerSchemaHash(fields, undefined)));
    await expect(caller.instruments.methods.register({ ...registerInput, fields, ...APPROVED })).resolves.toMatchObject({
      methodId: 'bank_transfer',
      country: 'DE',
      confirmOperatorId: CONFIRM,
    });
    expect(calls).toEqual([
      [
        'register',
        {
          methodId: 'bank_transfer',
          country: 'DE',
          label: 'SEPA',
          fields,
        },
      ],
    ]);
  });

  it('registers when the approval hash matches the fields and enabled that are written', async () => {
    const fields = [{ key: 'iban', label: 'IBAN' }];
    const { calls, caller } = compliance(hashBoundApproval(registerSchemaHash(fields, false)));
    await expect(caller.instruments.methods.register({ ...registerInput, fields, enabled: false, ...APPROVED })).resolves.toMatchObject({
      methodId: 'bank_transfer',
      country: 'DE',
      confirmOperatorId: CONFIRM,
    });
    expect(calls).toEqual([
      [
        'register',
        {
          methodId: 'bank_transfer',
          country: 'DE',
          label: 'SEPA',
          fields,
          enabled: false,
        },
      ],
    ]);
  });


  const rawIbanFields = [{ key: 'IBAN', label: ' IBAN ', required: 'no' }];
  const storedIbanFields = [{ key: 'iban', label: 'IBAN', required: true }];

  function registerParsingStoredSpecs() {
    const stored: Array<{
      methodId: string;
      country: string;
      label: string;
      fields: ReturnType<typeof parseFieldSpecs>;
      enabled: boolean;
    }> = [];
    const instruments = stubInstruments({
      registerMethodSchema: async (input: { methodId: string; country: string; label: string; fields: unknown; enabled?: boolean }) => {
        const fields = parseFieldSpecs(input.fields);
        const enabled = input.enabled ?? true;
        stored.push({ methodId: input.methodId, country: input.country, label: input.label, fields, enabled });
        return {
          methodId: input.methodId,
          country: input.country,
          label: input.label,
          fields,
          enabled,
          settlement: { instant: true },
          kind: 'transfer' as const,
          noteRules: null,
          cashRules: null,
        };
      },
    });
    const callerFor = (payloadHash: string) =>
      createP2pRouter(stubP2p(), instruments, undefined, { approvals: hashBoundApproval(payloadHash) }).createCaller(
        signed(principal({ scopes: ['admin:compliance'], mfa: true })),
      );
    return { stored, callerFor };
  }

  function registerPayloadHash(fields: unknown, enabled: boolean | undefined): string {
    return p2pActionPayloadHash('p2p.method_register', {
      methodId: registerInput.methodId,
      country: registerInput.country,
      label: registerInput.label,
      fields: JSON.stringify(fields),
      enabled: enabled === undefined ? 'preserve-or-default' : enabled ? 'true' : 'false',
    });
  }

  it('refuses an approval of the un-normalized IBAN field list and does not store the normalized schema', async () => {
    const { stored, callerFor } = registerParsingStoredSpecs();
    const caller = callerFor(registerPayloadHash(rawIbanFields, undefined));
    await expect(caller.instruments.methods.register({ ...registerInput, fields: rawIbanFields, ...APPROVED })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
    });
    expect(stored).toEqual([]);
  });

  it('registers when the approval bound the stored IBAN field specs and the enabled flag that is written', async () => {
    const { stored, callerFor } = registerParsingStoredSpecs();
    const caller = callerFor(registerPayloadHash(storedIbanFields, undefined));
    await expect(caller.instruments.methods.register({ ...registerInput, fields: rawIbanFields, ...APPROVED })).resolves.toMatchObject({
      methodId: 'bank_transfer',
      country: 'DE',
      label: 'SEPA',
      fields: storedIbanFields,
      enabled: true,
      confirmOperatorId: CONFIRM,
    });
    expect(stored).toEqual([
      {
        methodId: 'bank_transfer',
        country: 'DE',
        label: 'SEPA',
        fields: storedIbanFields,
        enabled: true,
      },
    ]);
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
      ['sellBalance', () => caller.offers.sellBalance({ asset: 'USDC' })],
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
    deadlineAt: new Date(),
    createdAt: new Date(),
    escrowedAt: new Date(),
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

describe('svc-p2p mount — the public surface', () => {
  it('names a local-test key provider without calling it a configured KMS', async () => {
    await expect(
      createP2pRouter(stubP2p(), stubInstruments(), undefined, { instrumentKeyProvider: 'local-test' }).createCaller(anonymous()).health(),
    ).resolves.toMatchObject({ instrumentKmsConfigured: false, instrumentKeyProvider: 'local-test' });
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




  it('refuses decide when the consumed approver is missing and does not write', async () => {
    const { calls, merchants } = decideStub();
    const caller = createP2pRouter(
      stubP2p(),
      stubInstruments(),
      undefined,
      { approvals: consumedApproval(null) },
      merchants as never,
    ).createCaller(signed(principal({ scopes: ['admin:compliance'], mfa: true })));
    await expect(
      caller.merchants.decide({ userId: TARGET, to: 'suspended', reason: 'operator freeze', ...APPROVED }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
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

describe('svc-p2p mount — sensitive-remark cases (P-ads-merchant-19, J-p2p-04 #5)', () => {
  const TRADE = '44444444-4444-4444-8444-444444444444';
  const CASE = '55555555-5555-4555-8555-555555555555';
  const opened = {
    id: CASE,
    tradeId: TRADE,
    reporterId: USER,
    reportedId: '66666666-6666-4666-8666-666666666666',
    reporterRole: 'seller' as const,
    remark: 'USDT',
    status: 'open' as const,
    openedAt: new Date('2026-10-25T10:00:00.000Z'),
  };
  const writer = () => signed(principal({ scopes: ['p2p:read', 'p2p:write'] }));

  it('reports as the signed-in party, trimmed, and maps a repeat to CONFLICT and a bad quote to BAD_REQUEST', async () => {
    const seen: unknown[] = [];
    let answer: () => unknown = () => opened;
    const p2p = stubP2p({
      reportSensitiveRemark: async (input: unknown) => {
        seen.push(input);
        return answer();
      },
    });
    const caller = createP2pRouter(p2p, stubInstruments()).createCaller(writer());
    expect(await caller.trades.reportSensitiveRemark({ caseId: CASE, tradeId: TRADE, remark: '  USDT  ' })).toMatchObject({
      id: CASE,
      openedAt: '2026-10-25T10:00:00.000Z',
    });
    expect(seen).toEqual([{ caseId: CASE, tradeId: TRADE, reporterId: USER, remark: 'USDT' }]);
    answer = () => {
      throw new P2pError('exists', 'p2p.remark_case_exists');
    };
    await expect(caller.trades.reportSensitiveRemark({ caseId: CASE, tradeId: TRADE, remark: 'x' })).rejects.toMatchObject({
      code: 'CONFLICT',
      cause: { code: 'p2p.remark_case_exists' },
    });
    answer = () => {
      throw new P2pError('invalid', 'p2p.remark_invalid');
    };
    await expect(caller.trades.reportSensitiveRemark({ caseId: CASE, tradeId: TRADE, remark: 'x' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      cause: { code: 'p2p.remark_invalid' },
    });
    await expect(caller.trades.reportSensitiveRemark({ caseId: CASE, tradeId: TRADE, remark: 'x'.repeat(281) })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    expect(seen).toHaveLength(3);
  });

  it('reads the caller’s own case and whether they were reported, and lists the open cases to moderators only', async () => {
    let seen: { mine: typeof opened | null; againstMe: { caseId: string; openedAt: Date } | null } = { mine: opened, againstMe: null };
    let listed = 0;
    const p2p = stubP2p({
      remarkCasesOn: async (tradeId: string, userId: string) => (tradeId === TRADE && userId === USER ? seen : null),
      listRemarkCases: async () => {
        listed += 1;
        return [opened];
      },
    });
    const MODERATOR = '77777777-7777-4777-8777-777777777777';
    const caller = createP2pRouter(p2p, stubInstruments(), undefined, { moderatorUserIds: [MODERATOR] }).createCaller(writer());
    expect(await caller.trades.remarkCase({ tradeId: TRADE })).toEqual({
      mine: expect.objectContaining({ id: CASE, remark: 'USDT' }),
      againstMe: null,
    });
    seen = { mine: null, againstMe: { caseId: CASE, openedAt: opened.openedAt } };
    expect(await caller.trades.remarkCase({ tradeId: TRADE })).toEqual({
      mine: null,
      againstMe: { caseId: CASE, openedAt: '2026-10-25T10:00:00.000Z' },
    });
    await expect(caller.disputes.remarkCases({ limit: 10 })).rejects.toMatchObject({ cause: { code: 'p2p.not_a_moderator' } });
    expect(listed).toBe(0);
    const moderator = createP2pRouter(p2p, stubInstruments(), undefined, { moderatorUserIds: [USER] }).createCaller(writer());
    expect(await moderator.disputes.remarkCases({ limit: 10 })).toEqual({ cases: [expect.objectContaining({ id: CASE })] });
  });
});

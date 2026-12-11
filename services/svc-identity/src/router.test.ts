import { randomBytes } from 'node:crypto';
import { affiliatePayoutLedgerOver } from './ledger-client.js';
import { describe, expect, it, beforeEach } from 'vitest';
import { fakeSql, partial } from '@intafaced/service-kit/testing';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createIdentityRouter } from './router.js';
import { requestIpAls } from './auth/auth-service-ip.js';
import { identityActionPayloadHash, stubActionApprovals } from './auth/privileged-dual-control.js';
import { AuthError, type ApiKeyActionScope, type AuthService, type KycRecordView } from './auth/auth-service.js';
import type { RankService } from './rank/rank-service.js';
import type { FreezeService } from './affiliates/freeze-service.js';
import { MemoryAccrualStore } from './affiliates/accrual-store.js';
import type { CommissionRow } from './affiliates/commission.js';
import { MemoryLedger, formatAmount, houseFees, parseAmount, recipes, rewardsEngine, userAvailable } from '@intafaced/ledger-client';
import { MemoryKycDocumentStore } from './kyc/document-store.js';
import type { BindProviderRefInput, BindProviderRefResult, DocumentReview } from './kyc/provider-ref-bind.js';
import { MemoryWaitlistStore } from './waitlist/waitlist-store.js';
import { WaitlistService } from './waitlist/waitlist-service.js';
import { MemoryShareStore } from './affiliates/share-service.js';
import { parseKycRejectReasons } from './kyc/cases.js';
import { KycProfileDesk, KycProfileError, type KycProfileErrorCode } from './kyc/profile.js';
import { IDENTITY_KYC_PROFILE_GET, IDENTITY_KYC_PROFILE_PROCEDURES } from '@intafaced/contracts/identity-kyc-profile-procedures';
import { IDENTITY_KYC_GET_DOCUMENT } from '@intafaced/contracts/identity-kyc-procedures';
import type { ProcedureSample } from '@intafaced/contracts/procedure';

const authConfig = {
  secret: 'an-identity-router-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const USER = '11111111-1111-4111-8111-111111111111';
const OPERATOR = '22222222-2222-4222-8222-222222222222';
const RECORD = '33333333-3333-4333-8333-333333333333';
const SESSION = '44444444-4444-4444-8444-444444444444';
const CONFIRM_KYC = '66666666-6666-4666-8666-666666666666';
const kycDual = { approvalId: 'appr-1', operationId: 'op-1' };
const capabilitiesRead = {
  mapped: true,
  capabilities: (['custody_crypto', 'custody_fiat', 'transfer_crypto', 'transfer_fiat', 'trade_crypto'] as const).map((capability) => ({
    capability,
    state: 'unrequested' as const,
    grantedAt: null,
    reasonCode: null,
    reasonText: null,
    changedAt: null,
  })),
};

async function ctx(
  scopes: string[],
  opts: { mfa?: boolean; userId?: string; region?: string; service?: string | null; apiKeyId?: string; stepUpScopes?: string[] } = {},
): Promise<Context> {
  const region = opts.region ?? 'DE';
  if (scopes.length === 0) {
    return { principal: null, service: opts.service ?? null, region, requestId: 'req-1' };
  }

  const { token } = await issueAccessToken(
    {
      userId: opts.userId ?? USER,
      sessionId: SESSION,
      scopes,
      tier: 'none',
      mfa: opts.mfa ?? true,
      ...(opts.apiKeyId ? { apiKeyId: opts.apiKeyId } : {}),
      ...(opts.stepUpScopes ? { stepUpScopes: opts.stepUpScopes } : {}),
    },
    authConfig,
  );
  return {
    principal: await verifyAccessToken(token, authConfig),
    service: opts.service ?? null,
    region,
    requestId: 'req-1',
  };
}

function kycRecord(overrides: Partial<KycRecordView> = {}): KycRecordView {
  return {
    id: RECORD,
    userId: USER,
    tier: 'basic',
    jurisdiction: 'DE',
    providerRef: 'provider-pointer-that-must-not-leak',
    status: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    expiresAt: null,
    createdAt: new Date('2026-07-27T12:00:00.000Z'),
    ...overrides,
  };
}

interface Stub {
  auth: AuthService;
  rank: RankService;
  calls: Array<{ method: string; args: unknown[] }>;
  fail(err: unknown): void;
}

function stubServices(): Stub {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  let nextError: unknown = null;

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

  const auth = partial<AuthService>({
    submitKyc: record('submitKyc', () => kycRecord()),
    listKycRecords: record('listKycRecords', () => [kycRecord()]),
    kycTradingOnly: record('kycTradingOnly', () => false),
    listPendingKyc: record('listPendingKyc', () => [{ ...kycRecord(), screeningHeld: false }]),
    listKycCases: record('listKycCases', () => []),
    listKycCasesForStaff: record('listKycCasesForStaff', () => []),
    assertKycApprovable: record('assertKycApprovable', () => undefined),
    assertKycRejectable: record('assertKycRejectable', () => undefined),
    listKycCapabilities: record('listKycCapabilities', () => capabilitiesRead),
    kycAttempts: record('kycAttempts', () => ({ limit: null, denialsInWindow: null, lockedUntil: null })),
    assertKycCapabilityDeactivatable: record('assertKycCapabilityDeactivatable', () => undefined),
    deactivateKycCapability: record('deactivateKycCapability', () => capabilitiesRead),
    getKycRecord: record('getKycRecord', () => kycRecord()),
    kycTier: record('kycTier', () => 'none' as const),
    accountState: record('accountState', (userId: string) => ({
      userId,
      status: 'active' as const,
      kycTier: 'basic' as const,
      archived: false,
    })),
    approveKycRecord: record('approveKycRecord', () =>
      kycRecord({ status: 'approved', reviewedBy: OPERATOR, reviewedAt: new Date('2026-07-28T09:00:00.000Z') }),
    ),
    rejectKycRecord: record('rejectKycRecord', () => kycRecord({ status: 'rejected', reviewedBy: OPERATOR })),
    stepUp: record('stepUp', () => ({
      accessToken: 'elevated.token.value',
      expiresAt: new Date('2026-07-28T09:05:00.000Z'),
      scopes: ['trade:withdraw'],
    })),
    stepUpPay: record('stepUpPay', () => ({
      accessToken: 'pay.step.token',
      expiresAt: new Date('2026-07-28T09:10:00.000Z'),
      scopes: ['identity:read', 'pay:refund'],
      refreshable: false as const,
    })),
    startWebauthnStepUp: record('startWebauthnStepUp', () => ({
      challenge: 'chal-stepup',
      timeout: 60000,
      rpId: 'localhost',
      allowCredentials: [{ type: 'public-key' as const, id: 'cred-1' }],
      userVerification: 'preferred' as const,
    })),
    withApiKeyAction: <T>(input: { proof?: unknown }, run: (scope: ApiKeyActionScope) => Promise<T>): Promise<T> => {
      if (!input.proof) return Promise.reject(new AuthError('A fresh confirmation is required. Confirm again.', 'auth.step_up_required'));
      return run({
        tx: fakeSql<ApiKeyActionScope['tx']>(),
        createApiKey: (i) => auth.createApiKey(i),
        revokeApiKey: async () => true,
      });
    },
    createApiKey: record('createApiKey', () => ({ id: 'key-1', key: 'ifc_secret', prefix: 'ifc_abc', mode: 'live' as const })),
    exchangeApiKey: record('exchangeApiKey', () => ({
      accessToken: 'api.key.jwt',
      expiresAt: new Date('2026-07-28T09:15:00.000Z'),
      userId: USER,
      keyId: '55555555-5555-4555-8555-555555555555',
      scopes: ['trade:read'],
      mode: 'live' as const,
    })),
    verifyApiKey: record('verifyApiKey', () => ({
      userId: USER,
      scopes: ['trade:read'],
      keyId: '55555555-5555-4555-8555-555555555555',
      mode: 'live' as const,
    })),
    startWebauthnRegistration: record('startWebauthnRegistration', () => ({
      challenge: 'chal-reg',
      rp: { name: 'INTAFACED', id: 'localhost' },
      user: { id: 'dXNlcg', name: 'u@example.com', displayName: 'user' },
      pubKeyCredParams: [{ type: 'public-key' as const, alg: -7 }],
      timeout: 60_000,
      excludeCredentials: [],
      authenticatorSelection: {
        residentKey: 'preferred' as const,
        userVerification: 'required' as const,
        requireResidentKey: false as const,
      },
      attestation: 'none' as const,
    })),
    confirmWebauthnRegistration: record('confirmWebauthnRegistration', () => ({ credentialId: 'cred-1' })),
    startWebauthnAuthentication: record('startWebauthnAuthentication', () => ({
      challenge: 'chal-auth',
      timeout: 60_000,
      rpId: 'localhost',
      allowCredentials: [{ type: 'public-key' as const, id: 'cred-1' }],
      userVerification: 'required' as const,
    })),
    confirmWebauthnAuthentication: record('confirmWebauthnAuthentication', () => ({
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: new Date('2026-07-28T09:15:00.000Z'),
      sessionId: SESSION,
      userId: USER,
      mfaRequired: false,
    })),
    listWebauthnCredentials: record('listWebauthnCredentials', () => [{ credentialId: 'cred-1', createdAt: '2026-07-28T09:00:00.000Z' }]),
    register: record('register', () => ({
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: new Date('2026-07-28T09:15:00.000Z'),
      sessionId: SESSION,
      userId: USER,
      mfaRequired: false,
    })),
  });

  const rank = partial<RankService>({
    awardXp: record('awardXp', () => ({
      snapshot: { rank: 1, xp: 100n },
      applied: true,
      rankChanged: false,
    })),
    perks: record('perks', () => ({ rank: 1, feeDiscountBps: 0, p2pLimitMultiplier: 1 })),
  });

  return {
    auth,
    rank,
    calls,
    fail: (err) => {
      nextError = err;
    },
  };
}

const KYC_REASONS = parseKycRejectReasons(
  JSON.stringify([{ code: 'document_unreadable', reason: 'TEST reason', guidance: 'TEST guidance' }]),
);

let stub: Stub;
let router: ReturnType<typeof createIdentityRouter>;

beforeEach(() => {
  stub = stubServices();
  router = createIdentityRouter(stub.auth, stub.rank, {
    registrationOpen: true,
    actionApprovals: stubActionApprovals(CONFIRM_KYC),
    kycRejectReasons: KYC_REASONS,
  });
});

const caller = async (scopes: string[], opts?: Parameters<typeof ctx>[1]) => router.createCaller(await ctx(scopes, opts));
const codeOf = (err: unknown) => (err as { code?: string }).code;


describe('kyc.approve is the operator action that grants custodial access', () => {






  it('REFUSES THE PERSON WHOSE KYC IT IS, before the approval is spent', async () => {
    const self = await caller(['admin:compliance'], { userId: USER });
    for (const run of [
      () => self.kyc.approve({ recordId: RECORD, ...kycDual }),
      () => self.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable', ...kycDual }),
    ]) {
      const err = await run().catch((e: unknown) => e);
      expect(codeOf(err)).toBe('FORBIDDEN');
      expect((err as { cause?: { code?: string } }).cause?.code).toBe('auth.kyc_self_review');
    }
    const named = await caller(['admin:compliance'], { userId: OPERATOR });
    const err = await named.kyc.approve({ recordId: RECORD, ...kycDual, confirmOperatorId: USER }).catch((e: unknown) => e);
    expect((err as { cause?: { code?: string } }).cause?.code).toBe('auth.kyc_self_review');
    expect(stub.calls.filter((c) => c.method === 'approveKycRecord' || c.method === 'rejectKycRecord')).toHaveLength(0);
  });

  it('refuses a proposer or approver whose KYC it is, a typed-in variant of their id, and a missing record, all without spending the approval', async () => {
    const consumed: string[] = [];
    let parties: { requesterId: string; approverId: string | null } | null = null;
    const approvals = {
      ...stubActionApprovals(CONFIRM_KYC),
      async consume(...args: Parameters<ReturnType<typeof stubActionApprovals>['consume']>) {
        consumed.push(args[1].approvalId);
        return stubActionApprovals(CONFIRM_KYC).consume(...args);
      },
      async partiesOf() {
        return parties;
      },
    };
    const api = createIdentityRouter(stub.auth, stub.rank, { actionApprovals: approvals, kycRejectReasons: KYC_REASONS }).createCaller(
      await ctx(['admin:compliance'], { userId: OPERATOR }),
    );
    const refusals = [
      { requesterId: USER, approverId: CONFIRM_KYC },
      { requesterId: CONFIRM_KYC, approverId: ` ${USER.toUpperCase()} ` },
    ];
    for (const row of refusals) {
      parties = row;
      for (const run of [
        () => api.kyc.approve({ recordId: RECORD, ...kycDual }),
        () => api.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable', ...kycDual }),
      ]) {
        const err = await run().catch((e: unknown) => e);
        expect((err as { cause?: { code?: string } }).cause?.code).toBe('auth.kyc_self_review');
      }
    }
    parties = null;
    const typed = await api.kyc.approve({ recordId: RECORD, ...kycDual, confirmOperatorId: USER.toUpperCase() }).catch((e: unknown) => e);
    expect((typed as { cause?: { code?: string } }).cause?.code).toBe('auth.kyc_self_review');

    stub.auth.getKycRecord = async () => null;
    const missing = await api.kyc.approve({ recordId: RECORD, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(missing)).toBe('NOT_FOUND');

    expect(consumed).toEqual([]);
    expect(stub.calls.filter((c) => c.method === 'approveKycRecord' || c.method === 'rejectKycRecord')).toHaveLength(0);
  });

  it('hands both people on the consumed approval to the decision, which refuses either being the subject', async () => {
    const api = await caller(['admin:compliance'], { userId: OPERATOR });
    await api.kyc.approve({ recordId: RECORD, ...kycDual });
    await api.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable', ...kycDual });
    for (const method of ['approveKycRecord', 'rejectKycRecord']) {
      const call = stub.calls.find((c) => c.method === method)!;
      expect((call.args[0] as { approvalParties?: string[] }).approvalParties).toEqual(['requester', CONFIRM_KYC]);
    }
  });






  it('refuses kyc.approve with CONFLICT (kyc.screening_held) before spending a four-eyes approval', async () => {
    const consumed: unknown[] = [];
    const heldAuth: AuthService = Object.assign(Object.create(stub.auth) as AuthService, {
      async assertKycApprovable() {
        throw new AuthError('Held on a sanctions match', 'kyc.screening_held');
      },
    });
    const approvals = {
      async consume(input: unknown) {
        consumed.push(input);
        return { requesterId: OPERATOR, approverId: '44444444-4444-4444-8444-444444444444' };
      },
    };
    const router = createIdentityRouter(heldAuth, stub.rank, { actionApprovals: approvals as never });
    const api = router.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR }));
    const err = await api.kyc.approve({ recordId: RECORD, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('CONFLICT');
    expect((err as { cause?: { code?: string } }).cause?.code).toBe('kyc.screening_held');
    expect(consumed).toEqual([]);
    expect(stub.calls.filter((c) => c.method === 'approveKycRecord')).toHaveLength(0);
  });



  it('refuses an API-key (agent) principal writing reviewed_by', async () => {
    const api = await caller(['admin:compliance'], {
      userId: OPERATOR,
      apiKeyId: '55555555-5555-4555-8555-555555555555',
    });
    const err = await api.kyc.approve({ recordId: RECORD }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('FORBIDDEN');
    expect((err as Error).message).toMatch(/cannot be used from an API key/);
    expect((err as { cause?: { code?: string } }).cause?.code).toBe('scope.interactive_only');
    expect(stub.calls.filter((c) => c.method === 'approveKycRecord')).toHaveLength(0);
  });

  it('refuses a blank reviewer principal userId before consuming four-eyes approval', async () => {
    const base = await ctx(['admin:compliance'], { userId: OPERATOR });
    const api = router.createCaller({
      ...base,
      principal: { ...base.principal!, userId: '   ' },
    });
    const approveErr = await api.kyc.approve({ recordId: RECORD, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(approveErr)).toBe('BAD_REQUEST');
    expect((approveErr as { cause?: { code?: string } }).cause?.code).toBe('auth.kyc_reviewer_required');

    const rejectErr = await api.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable', ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(rejectErr)).toBe('BAD_REQUEST');
    expect((rejectErr as { cause?: { code?: string } }).cause?.code).toBe('auth.kyc_reviewer_required');
    expect(stub.calls.filter((c) => c.method === 'approveKycRecord' || c.method === 'rejectKycRecord')).toHaveLength(0);
  });
});





describe('kyc.profile and kyc.documentTypes (I-kyc-compliance-08)', () => {



  it('each record sends every refusal it lists with the status it lists', async () => {
    for (const record of IDENTITY_KYC_PROFILE_PROCEDURES) {
      for (const [code, status] of Object.entries(record.refusals)) {
        const refuse = () => {
          throw new KycProfileError(code, code as KycProfileErrorCode);
        };
        const desk = partial<KycProfileDesk>({
          assertConfigured: () => undefined,
          read: refuse,
          start: refuse,
          upload: refuse,
          submit: refuse,
          getSubmissionFor: refuse,
          documentTypes: refuse,
        });
        const api = createIdentityRouter(stub.auth, stub.rank, {
          kycProfile: desk,
          actionApprovals: stubActionApprovals(CONFIRM_KYC, OPERATOR),
        }).createCaller(await ctx(['identity:read', 'identity:write', 'admin:compliance'], { userId: OPERATOR, mfa: true }));
        const samples: readonly ProcedureSample[] = record.samples;
        const accepted = samples.find((sample) => sample.verdict === 'accept')?.input;
        const calls: Record<string, () => Promise<unknown>> = {
          'kyc.documentTypes.read': () => api.kyc.documentTypes.read(accepted as never),
          'kyc.profile.read': () => api.kyc.profile.read(),
          'kyc.profile.start': () => api.kyc.profile.start(accepted as never),
          'kyc.profile.upload': () => api.kyc.profile.upload(accepted as never),
          'kyc.profile.submit': () => api.kyc.profile.submit(accepted as never),
          'kyc.profile.get': () => api.kyc.profile.get({ ...(accepted as { recordId: string }), ...kycDual }),
        };
        const err = await calls[record.path]!().catch((e: unknown) => e);
        expect(codeOf(err), `${record.name} ${code}`).toBe(status);
        expect((err as { cause?: { code?: string } }).cause?.code).toBe(code);
      }
    }
  });
});

describe('kyc.profile.get is compliance-only with MFA and four-eyes (#6596)', () => {
  const RECORD_ID = '55555555-5555-4555-8555-555555555555';
  const SAMPLE_SUBMISSION = {
    recordId: RECORD_ID,
    userId: USER,
    tier: 'basic' as const,
    fields: {
      residence: 'DE',
      nationality: 'DE',
      legalName: 'TEST Anna Muster',
      localName: null,
      dateOfBirth: '1990-01-31',
      documentType: 'passport',
      documentNumber: 'TEST123',
      addressLine: 'TEST Str. 1',
      city: 'Berlin',
      postalCode: '10115',
      documentId: '66666666-6666-4666-8666-666666666666',
    },
    submittedAt: '2026-12-03T02:00:00.000Z',
  };

  it('is mounted behind admin:compliance and refuses non-compliance scopes before touching the desk', async () => {
    expect(IDENTITY_KYC_PROFILE_GET.access).toEqual({ caller: 'scope', scope: 'admin:compliance' });
    let opened = 0;
    const desk = partial<KycProfileDesk>({
      assertConfigured: () => undefined,
      getSubmissionFor: async (recordId, reader) => {
        opened += 1;
        expect(recordId).toBe(RECORD_ID);
        expect(reader).toEqual({ kind: 'compliance', operatorId: OPERATOR });
        return SAMPLE_SUBMISSION;
      },
    });
    const r = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycProfile: desk,
      actionApprovals: stubActionApprovals(CONFIRM_KYC, OPERATOR),
    });
    for (const scopes of [['identity:read', 'identity:write'], ['admin:read'], ['admin:write'], ['support:ops']]) {
      const caller = r.createCaller(await ctx(scopes, { userId: OPERATOR, mfa: true }));
      const err = await caller.kyc.profile.get({ recordId: RECORD_ID, ...kycDual }).catch((e: unknown) => e);
      expect(codeOf(err), scopes.join()).toBe('FORBIDDEN');
    }
    expect(opened).toBe(0);

    const compliance = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const res = await compliance.kyc.profile.get({ recordId: RECORD_ID, ...kycDual });
    expect(res).toEqual(SAMPLE_SUBMISSION);
    expect(res).not.toHaveProperty('ciphertext');
    expect(res).not.toHaveProperty('nonce');
    expect(opened).toBe(1);
  });

  it('requires MFA and refuses before spending the approval', async () => {
    const spent: string[] = [];
    const desk = partial<KycProfileDesk>({
      assertConfigured: () => undefined,
      getSubmissionFor: async () => SAMPLE_SUBMISSION,
    });
    const r = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycProfile: desk,
      actionApprovals: {
        consume: async (service, input) => {
          spent.push(input.approvalId);
          return stubActionApprovals(CONFIRM_KYC, OPERATOR).consume(service, input);
        },
      },
    });
    const noMfa = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: false }));
    const err = await noMfa.kyc.profile.get({ recordId: RECORD_ID, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('UNAUTHORIZED');
    expect(spent).toEqual([]);
  });

  it('requires a four-eyes approval bound to kyc.profile.get and recordId, never a typed-in confirmOperatorId', async () => {
    const seenHashes: string[] = [];
    const desk = partial<KycProfileDesk>({
      assertConfigured: () => undefined,
      getSubmissionFor: async () => SAMPLE_SUBMISSION,
    });
    const r = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycProfile: desk,
      actionApprovals: {
        consume: async (service, input) => {
          seenHashes.push(input.payloadHash);
          return stubActionApprovals(CONFIRM_KYC, OPERATOR).consume(service, input);
        },
      },
    });
    const op = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));

    const missing = await op.kyc.profile.get({ recordId: RECORD_ID }).catch((e: unknown) => e);
    expect(codeOf(missing)).toBe('PRECONDITION_FAILED');
    expect((missing as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    const typed = await op.kyc.profile.get({ recordId: RECORD_ID, confirmOperatorId: CONFIRM_KYC }).catch((e: unknown) => e);
    expect(codeOf(typed)).toBe('PRECONDITION_FAILED');
    expect((typed as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');
    expect(seenHashes).toEqual([]);

    await op.kyc.profile.get({ recordId: RECORD_ID, ...kycDual });
    expect(seenHashes).toEqual([identityActionPayloadHash('kyc.profile.get', { recordId: RECORD_ID })]);
  });

  it('opens only for the operator who asked: anyone else is refused before the approval is spent, and after', async () => {
    const spent: string[] = [];
    const desk = partial<KycProfileDesk>({
      assertConfigured: () => undefined,
      getSubmissionFor: async () => SAMPLE_SUBMISSION,
    });
    const consumeAsOther = stubActionApprovals(CONFIRM_KYC, CONFIRM_KYC);
    const withParties = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycProfile: desk,
      actionApprovals: {
        consume: async (service, input) => {
          spent.push(input.approvalId);
          return consumeAsOther.consume(service, input);
        },
        partiesOf: async () => ({ requesterId: CONFIRM_KYC, approverId: OPERATOR }),
      },
    });
    const approver = withParties.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const before = await approver.kyc.profile.get({ recordId: RECORD_ID, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(before)).toBe('FORBIDDEN');
    expect(String((before as Error).message)).toMatch(/kyc_profile\.reader_not_requester/);
    expect(spent).toEqual([]);

    const noParties = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycProfile: desk,
      actionApprovals: stubActionApprovals(CONFIRM_KYC, CONFIRM_KYC),
    });
    const other = noParties.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const after = await other.kyc.profile.get({ recordId: RECORD_ID, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(after)).toBe('FORBIDDEN');
    expect(after).not.toHaveProperty('fields');
  });

  it('refuses an unwired desk or blank IDENTITY_KYC_DOC_KEY before the approval is spent', async () => {
    const spent: string[] = [];
    const approvals = {
      consume: async (service: string, input: Parameters<ReturnType<typeof stubActionApprovals>['consume']>[1]) => {
        spent.push(input.approvalId);
        return stubActionApprovals(CONFIRM_KYC, OPERATOR).consume(service, input);
      },
    };
    const unwired = createIdentityRouter(stub.auth, stub.rank, { registrationOpen: true, actionApprovals: approvals });
    const opUnwired = unwired.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const r1 = await opUnwired.kyc.profile.get({ recordId: RECORD_ID, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(r1)).toBe('PRECONDITION_FAILED');
    expect((r1 as { cause?: { code?: string } }).cause?.code).toBe('kyc.profile_unconfigured');

    const keyless = new KycProfileDesk(fakeSql(), null, {
      documentTypes: null,
      uploadCaps: null,
      vault: undefined,
      submit: () => Promise.reject(new Error('no')),
    });
    const blankKey = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycProfile: keyless,
      actionApprovals: approvals,
    });
    const opKeyless = blankKey.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const r2 = await opKeyless.kyc.profile.get({ recordId: RECORD_ID, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(r2)).toBe('PRECONDITION_FAILED');
    expect((r2 as { cause?: { code?: string } }).cause?.code).toBe('kyc.profile_unconfigured');
    expect(spent).toEqual([]);
  });

  it('maps missing profile to NOT_FOUND and unreadable ciphertext to INTERNAL_SERVER_ERROR', async () => {
    const answers = [new KycProfileError('missing', 'kyc.profile_not_found'), new KycProfileError('unreadable', 'kyc.profile_unreadable')];
    const desk = partial<KycProfileDesk>({
      assertConfigured: () => undefined,
      getSubmissionFor: async () => {
        throw answers.shift();
      },
    });
    const r = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycProfile: desk,
      actionApprovals: stubActionApprovals(CONFIRM_KYC, OPERATOR),
    });
    const op = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const missing = await op.kyc.profile.get({ recordId: RECORD_ID, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(missing)).toBe('NOT_FOUND');
    expect((missing as { cause?: { code?: string } }).cause?.code).toBe('kyc.profile_not_found');
    const unreadable = await op.kyc.profile.get({ recordId: RECORD_ID, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(unreadable)).toBe('INTERNAL_SERVER_ERROR');
  });
});


describe('kyc.capabilities (I-kyc-compliance-07)', () => {



  it('kyc.gates.read answers only svc-pay, svc-trade and svc-bank, bound to the requested userId, and refuses unknown users', async () => {
    for (const service of ['svc-pay', 'svc-trade', 'svc-bank'] as const) {
      const api = await caller([], { service });
      expect(await api.kyc.gates.read({ userId: USER })).toEqual({ userId: USER, ...capabilitiesRead });
    }
    expect(codeOf(await (await caller([], { service: 'svc-support' })).kyc.gates.read({ userId: USER }).catch((e: unknown) => e))).toBe(
      'FORBIDDEN',
    );
    expect(codeOf(await (await caller(['admin:compliance'])).kyc.gates.read({ userId: USER }).catch((e: unknown) => e))).toBe(
      'UNAUTHORIZED',
    );
    const missing: AuthService = Object.assign(Object.create(stub.auth) as AuthService, {
      async listKycCapabilities() {
        throw new AuthError('User not found', 'auth.not_found');
      },
    });
    const api = createIdentityRouter(missing, stub.rank, { kycCapabilityReasons: KYC_REASONS }).createCaller(
      await ctx([], { service: 'svc-trade' }),
    );
    const notFound = await api.kyc.gates.read({ userId: USER }).catch((e: unknown) => e);
    expect(codeOf(notFound)).toBe('NOT_FOUND');
    expect((notFound as { cause?: { code?: string } }).cause?.code).toBe('auth.not_found');
  });
});

describe('kyc.history and kyc.historyFor', () => {

  it("keeps any person's cases behind admin:compliance and reads the staff view", async () => {
    const user = await caller(['identity:read']);
    expect(codeOf(await user.kyc.historyFor({ userId: OPERATOR, limit: 5 }).catch((e: unknown) => e))).toBe('FORBIDDEN');
    const operator = await caller(['admin:compliance'], { userId: OPERATOR });
    await operator.kyc.historyFor({ userId: USER, limit: 5 });
    expect(stub.calls.filter((c) => c.method === 'listKycCasesForStaff').map((c) => c.args[0])).toEqual([USER]);
    expect(stub.calls.filter((c) => c.method === 'listKycCases')).toHaveLength(0);
  });

});



describe('auth.stepUpPay is the confirm-it-is-you door for pay:refund and pay:payout', () => {
  const MERCHANT = '55555555-5555-4555-8555-555555555555';

  it('passes the session, the merchant, the scopes, and the factor proof', async () => {
    const api = await caller(['identity:read']);
    const minted = await api.auth.stepUpPay({
      merchantId: MERCHANT,
      scopes: ['pay:refund'],
      factorProof: { totpCode: '123456' },
    });
    expect(minted.refreshable).toBe(false);
    expect(minted.accessToken).toBe('pay.step.token');
    const call = stub.calls.find((c) => c.method === 'stepUpPay');
    expect(call?.args[0]).toMatchObject({
      userId: USER,
      sessionId: SESSION,
      merchantId: MERCHANT,
      scopes: ['pay:refund'],
      factorProof: { totpCode: '123456' },
    });
  });

  it('maps a stale factor and a missing role without minting through a 500', async () => {
    stub.fail(new AuthError('This confirmation timed out. Confirm again.', 'auth.step_up_expired'));
    const stale = await caller(['identity:read']);
    const expired = await stale.auth
      .stepUpPay({ merchantId: MERCHANT, scopes: ['pay:refund'], factorProof: { proofId: '66666666-6666-4666-8666-666666666666' } })
      .catch((e: unknown) => e);
    expect(codeOf(expired)).toBe('PRECONDITION_FAILED');
    expect((expired as Error).message).toMatch(/auth\.step_up_expired/);

    stub.fail(new AuthError('Your role on this merchant does not allow refunds.create', 'pay.role_not_allowed'));
    const refused = await caller(['identity:read']);
    const role = await refused.auth
      .stepUpPay({ merchantId: MERCHANT, scopes: ['pay:refund'], factorProof: { totpCode: '123456' } })
      .catch((e: unknown) => e);
    expect(codeOf(role)).toBe('FORBIDDEN');
    expect((role as Error).message).toMatch(/pay\.role_not_allowed/);
    expect((role as Error).message).toMatch(/refunds\.create/);
  });
});


describe('apiKeys.create passes the GRANTING session as the ceiling', () => {
  const factorProof = { proofId: '77777777-7777-4777-8777-777777777777' };
  const argsOf = (method: string) => stub.calls.filter((c) => c.method === method).map((c) => c.args[0] as Record<string, unknown>);



  it('refuses create without a fresh factor and never reaches the service', async () => {
    const api = await caller(['identity:write', 'trade:read']);
    const err = await api.apiKeys.create({ name: 'bot', scopes: ['trade:read'] }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('PRECONDITION_FAILED');
    expect((err as Error).message).toMatch(/auth\.step_up_required/);
    expect(argsOf('createApiKey')).toHaveLength(0);
  });



  it('refuses pay:refund on a key unless the access token is a pay step-up', async () => {
    const api = await caller(['identity:write', 'pay:refund']);
    const err = await api.apiKeys.create({ name: 'bot', scopes: ['pay:refund'] }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('PRECONDITION_FAILED');
    expect((err as Error).message).toMatch(/auth\.step_up_required/);
    expect(argsOf('createApiKey')).toHaveLength(0);
  });

  it('passes payStepUp when the token stp claim lists the requested pay scope', async () => {
    const api = await caller(['identity:write', 'pay:refund'], { stepUpScopes: ['pay:refund'] });
    const created = await api.apiKeys.create({ name: 'bot', scopes: ['pay:refund'], factorProof });
    const [args] = argsOf('createApiKey');
    expect(args!.payStepUp).toBe(true);
    expect(args!.scopes).toEqual(['pay:refund']);
    expect(created.scopes).toEqual(['pay:refund']);
  });


  it.each([[['trade:write']], [['copy:lead']], [['trade:write', 'copy:lead']], [['copy:follow']]])(
    'refuses order and copy-trading scopes %j and points callers to developerKeys.create',
    async (scopes) => {
      const api = await caller(['identity:write', 'trade:read', 'trade:write', 'copy:lead', 'copy:follow']);
      const err = await api.apiKeys.create({ name: 'bot', scopes, factorProof }).catch((e: unknown) => e);
      expect(codeOf(err)).toBe('BAD_REQUEST');
      expect((err as Error).message).toMatch(/developerKeys\.create.*\[identity\.use_developer_keys_create\]/);
      expect(argsOf('createApiKey')).toHaveLength(0);
    },
  );

  it('refuses a delegate key calling apiKeys.create with copy:lead as FORBIDDEN before the legacy-door check', async () => {
    const api = await caller(['identity:write', 'copy:lead'], {
      apiKeyId: '55555555-5555-4555-8555-555555555555',
    });
    const err = await api.apiKeys.create({ name: 'nested-lead', scopes: ['copy:lead'] }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('FORBIDDEN');
    expect((err as Error).message).toBe('A delegate cannot grant further');
    expect(argsOf('createApiKey')).toHaveLength(0);
  });
});



describe('auth.register optional referrerId', () => {
  const REFERRER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  it('records the client address on the session, not the request id', async () => {
    const api = createIdentityRouter(stub.auth, stub.rank, { registrationOpen: true, directRegister: true }).createCaller(await ctx([]));
    await requestIpAls.run('203.0.113.10', () =>
      api.auth.register({
        handle: 'newbie',
        email: 'newbie@example.com',
        password: 'correct horse battery staple',
      }),
    );
    const arg = stub.calls.find((c) => c.method === 'register')!.args[0] as { ip?: string };
    expect(arg.ip).toBe('203.0.113.10');
  });

  it('leaves the session address empty when no client address was seen', async () => {
    const api = createIdentityRouter(stub.auth, stub.rank, { registrationOpen: true, directRegister: true }).createCaller(await ctx([]));
    await api.auth.register({
      handle: 'newbie',
      email: 'newbie@example.com',
      password: 'correct horse battery staple',
    });
    const arg = stub.calls.find((c) => c.method === 'register')!.args[0] as { ip?: string };
    expect(arg.ip).toBeUndefined();
  });



});



describe('affiliates.payout on the mount', () => {
  const PAYER_U = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const BENE0 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const BENE1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const FEE_EVT = 'fee-evt-mount-1';
  const ASSET_U = 'USDT';
  const CONFIRM = '55555555-5555-4555-8555-555555555555';

  const publishedLaw = {
    published: true as const,
    tiers: [
      { hop: 0, rate: '0.130' },
      { hop: 1, rate: '0.07' },
    ],
  };

  function accrualRow(over: Partial<CommissionRow> = {}): CommissionRow {
    return {
      feeEventId: FEE_EVT,
      beneficiaryId: BENE0,
      payerId: PAYER_U,
      hop: 0,
      rate: '0.130',
      feeAmount: '100',
      commissionAmount: '13',
      asset: ASSET_U,
      accruedAt: new Date('2026-08-09T12:00:00.000Z'),
      sourceModule: 'identity',
      ...over,
    };
  }

  async function fundedLedger(): Promise<MemoryLedger> {
    const ledger = new MemoryLedger();
    await ledger.post(
      recipes.deposit({ userId: PAYER_U, assetId: ASSET_U, amount: parseAmount('1000'), rail: 'crypto-native', railRef: 'mount-seed' }),
    );
    await ledger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: FEE_EVT,
        userId: PAYER_U,
        module: 'identity',
        assetId: ASSET_U,
        amount: parseAmount('100'),
      }),
    );
    return ledger;
  }

  async function mounted(
    opts: {
      law?: typeof publishedLaw | undefined;
      ledger?: MemoryLedger;
      depth?: number | undefined;
      account?: { userId: string; status: 'frozen' | 'closed' };
    } = {},
  ) {
    const store = new MemoryAccrualStore();
    await store.saveRows([accrualRow(), accrualRow({ beneficiaryId: BENE1, hop: 1, rate: '0.07', commissionAmount: '7' })]);
    const account = opts.account;
    const auth = account
      ? (Object.assign(Object.create(stub.auth) as AuthService, {
          accountState: async (userId: string) => ({
            userId,
            status: userId === account.userId ? account.status : ('active' as const),
            kycTier: 'basic' as const,
            archived: false,
          }),
        }) as AuthService)
      : stub.auth;
    const r = createIdentityRouter(auth, stub.rank, {
      registrationOpen: true,
      accruals: store,
      accrualTierLaw: opts.law,
      programmeDepth: 'depth' in opts ? opts.depth : 5,
      ledger: opts.ledger && affiliatePayoutLedgerOver(opts.ledger),
      freeze: partial<FreezeService>({ frozenIds: async () => new Set<string>() }),
      actionApprovals: stubActionApprovals(CONFIRM),
    });
    return { store, router: r };
  }

  const bal = async (l: MemoryLedger, ref: Parameters<MemoryLedger['balance']>[0]) => formatAmount((await l.balance(ref)).amount);




  for (const status of ['frozen', 'closed'] as const) {
    it(`a ${status} beneficiary account refuses the payout, dry run included, and moves nothing`, async () => {
      const ledger = await fundedLedger();
      const { router: r } = await mounted({ law: publishedLaw, ledger, account: { userId: BENE1, status } });
      const api = r.createCaller(await ctx(['admin:write'], { userId: OPERATOR }));
      for (const dryRun of [true, false]) {
        const err = await api.affiliates
          .payout({ feeEventId: FEE_EVT, dryRun, approvalId: 'appr-1', operationId: 'op-1' })
          .catch((e: unknown) => e);
        expect(codeOf(err)).toBe('PRECONDITION_FAILED');
        expect((err as { cause?: { code?: string } }).cause?.code).toBe('affiliate.payout.beneficiary_cannot_receive');
      }
      expect(await bal(ledger, houseFees('identity', ASSET_U))).toBe('100');
      expect(await bal(ledger, userAvailable(BENE0, ASSET_U))).toBe('0');
      expect(await bal(ledger, userAvailable(BENE1, ASSET_U))).toBe('0');
      expect(await bal(ledger, rewardsEngine(ASSET_U))).toBe('0');
    });
  }









});


describe('kyc document procedures — meta only, no free cross-user bytes', () => {
  const DOC_USER = USER;
  const OTHER = '99999999-9999-4999-8999-999999999999';

  function vaultRouter(
    bind?: (input: BindProviderRefInput) => Promise<BindProviderRefResult>,
    reviews: Map<string, DocumentReview> = new Map(),
  ) {
    const store = new MemoryKycDocumentStore(randomBytes(32).toString('base64'));
    const asked: Array<{ userId: string; ids: readonly string[] }> = [];
    const r = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycDocs: store,
      bindKycProviderRef: bind,
      kycDocumentReviews: async (userId, ids) => {
        asked.push({ userId, ids });
        return reviews;
      },
      actionApprovals: stubActionApprovals(CONFIRM_KYC),
    });
    return { store, r, asked };
  }



  it.each(['eA==!', 'eA', 'eA===', 'e A==', 'eB=='])(
    'storeDocument rejects noncanonical base64 %s before storing bytes',
    async (bytesBase64) => {
      const { r, store } = vaultRouter();
      const op = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
      const result = await op.kyc
        .storeDocument({ userId: DOC_USER, contentType: 'image/png', bytesBase64, ...kycDual })
        .catch((error: unknown) => error);
      expect(codeOf(result)).toBe('BAD_REQUEST');
      expect(await store.listMetaForUser(DOC_USER, 200)).toEqual([]);
    },
  );


  const KYC_RECORD = '77777777-7777-4777-8777-777777777777';





});

describe('kyc.getDocument is compliance-only bytes, never a public/user read', () => {
  it('getDocument is mounted behind admin:compliance', async () => {
    expect(IDENTITY_KYC_GET_DOCUMENT.access).toEqual({ caller: 'scope', scope: 'admin:compliance' });
    const documentDoors = Object.keys(router._def.procedures).filter(
      (p) => p.startsWith('kyc.') && /Documents?$/.test(p.split('.').pop() ?? ''),
    );
    expect(documentDoors.sort()).toEqual(['kyc.bindDocument', 'kyc.getDocument', 'kyc.listDocuments', 'kyc.storeDocument']);
    const store = new MemoryKycDocumentStore(randomBytes(32).toString('base64'));
    const meta = await store.put({ userId: USER, contentType: 'image/png', bytes: Buffer.from('secret-scan') });
    const r = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycDocs: store,
      actionApprovals: stubActionApprovals(CONFIRM_KYC, OPERATOR),
    });
    for (const scopes of [['admin:read'], ['admin:write'], ['support:ops']]) {
      const op = r.createCaller(await ctx(scopes, { userId: OPERATOR, mfa: true }));
      const err = await op.kyc.getDocument({ documentId: meta.id, ...kycDual }).catch((e: unknown) => e);
      expect(codeOf(err), scopes.join()).toBe('FORBIDDEN');
    }
    const compliance = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    expect((await compliance.kyc.getDocument({ documentId: meta.id, ...kycDual })).bytesBase64).toBe(
      Buffer.from('secret-scan').toString('base64'),
    );
  });




});

function waitlistRouter(overrides: Record<string, boolean> = {}) {
  const store = new MemoryWaitlistStore();
  const waitlist = new WaitlistService(store, { drop: '0', overrides });
  return {
    store,
    api: createIdentityRouter(stub.auth, stub.rank, { registrationOpen: true, waitlist }),
  };
}

describe('waitlist door — unbuilt / flag / operator', () => {

  it('enrolls publicly when the flag is on', async () => {
    const { api } = waitlistRouter();
    const out = await api.createCaller(await ctx([])).waitlist.enroll({ email: 'ada@example.com' });
    expect(out.created).toBe(true);
    expect(out.position).toBe(1);
    expect(out.referralCode).toMatch(/^[a-f0-9]{12}$/);
    expect(out.referredBy).toBeNull();
  });

  it('attaches a referral on a later enroll and refuses a different one', async () => {
    const { api } = waitlistRouter();
    const caller = api.createCaller(await ctx([]));
    const ref = await caller.waitlist.enroll({ email: 'ref@example.com' });
    const other = await caller.waitlist.enroll({ email: 'other@example.com' });
    const first = await caller.waitlist.enroll({ email: 'ada@example.com' });
    const attached = await caller.waitlist.enroll({ email: 'ada@example.com', referralCode: ref.referralCode });
    expect(attached.created).toBe(false);
    expect(attached.position).toBe(first.position);
    expect(attached.referredBy).toBe(ref.referralCode);
    const err = await caller.waitlist.enroll({ email: 'ada@example.com', referralCode: other.referralCode }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('CONFLICT');
    expect(String((err as { message?: string }).message)).toContain('[waitlist.referral_locked]');
    expect(String((err as { message?: string }).message)).toContain('already has a referral code');
  });





});


describe('affiliates createShare / revokeShare / shareHits', () => {
  const VISITOR = '99999999-9999-4999-8999-999999999999';

  function shareRouter() {
    const store = new MemoryShareStore();
    store.rememberUser(USER);
    const attributeCalls: Array<{ userId: string; referrerId: string }> = [];
    const share = {
      createShare: async (referrerId: string) => store.createShare(referrerId),
      revokeShare: async (referrerId: string) => store.revokeShare(referrerId),
      shareHits: async (token: string) => store.shareHits(token),
      referrerOf: async (token: string) => store.referrerOf(token),
    } as import('./affiliates/share-service.js').ShareService;
    const referral = {
      attribute: async (input: { userId: string; referrerId: string }) => {
        attributeCalls.push(input);
        return { userId: input.userId, referrerId: input.referrerId, attributedAt: new Date() };
      },
    } as import('./affiliates/referral-service.js').ReferralService;
    return {
      api: createIdentityRouter(stub.auth, stub.rank, { registrationOpen: true, share, referral }),
      store,
      share,
      referral,
      attributeCalls,
    };
  }











  it('signing up from an invitation link attributes the new account to its referrer; a revoked link attributes it to no one', async () => {
    const { store, share, referral, attributeCalls } = shareRouter();
    const live = store.createShare(USER);
    const auth = partial<typeof stub.auth>({
      ...stub.auth,
      signUpFinish: (async () => ({
        session: { userId: VISITOR, sessionId: VISITOR, accessToken: 'a', refreshToken: 'r', expiresAt: new Date() },
        checked: { state: 'cleared' },
      })) as never,
    });
    const anon = createIdentityRouter(auth, stub.rank, { registrationOpen: true, share, referral }).createCaller(await ctx([]));
    const form = {
      flowId: '77777777-7777-4777-8777-777777777777',
      ticket: 'a-test-ticket-0123456789',
      legalName: 'TEST Friend',
      email: 'friend@example.com',
      password: 'a-long-test-password',
      country: 'DE',
      dateOfBirth: '1990-05-01',
      accountType: 'individual' as const,
    };
    await anon.auth.signUpFinish({ ...form, inviteToken: live.token });
    store.revokeShare(USER);
    await anon.auth.signUpFinish({ ...form, inviteToken: live.token });
    expect(attributeCalls).toEqual([{ userId: VISITOR, referrerId: USER }]);
  });

});

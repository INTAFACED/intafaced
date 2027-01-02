import { randomBytes } from 'node:crypto';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { fakeSql, partial } from '@intafaced/service-kit/testing';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createIdentityRouter } from './router.js';
import { identityActionPayloadHash, stubActionApprovals } from './auth/privileged-dual-control.js';
import { AuthError, type ApiKeyActionScope, type AuthService, type KycRecordView } from './auth/auth-service.js';
import type { RankService } from './rank/rank-service.js';
import { MemoryKycDocumentStore } from './kyc/document-store.js';
import type { BindProviderRefInput, BindProviderRefResult, DocumentReview } from './kyc/provider-ref-bind.js';
import { MemoryWaitlistStore } from './waitlist/waitlist-store.js';
import { WaitlistService } from './waitlist/waitlist-service.js';
import { parseKycRejectReasons } from './kyc/cases.js';
import { KycCapabilityError } from './kyc/capabilities.js';
import { KycProfileDesk } from './kyc/profile.js';
import { IDENTITY_KYC_PROFILE_GET } from '@intafaced/contracts/identity-kyc-profile-procedures';
import { IDENTITY_KYC_GET_DOCUMENT } from '@intafaced/contracts/identity-kyc-procedures';
import { KycSelfieError, type KycSelfieDesk } from './kyc/selfie.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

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

describe('rank.awardXp refuses user sessions, including defaultScopes()', () => {
  const award = {
    userId: USER,
    sourceModule: 'svc-p2p',
    action: 'trade.completed.seller',
    xpDelta: 50,
    idempotencyKey: 'idem-award-1-long-enough',
  };

  it('refuses the full default session scope list', async () => {
    const sessionScopes = [...SESSION_SCOPES];
    const api = await caller(sessionScopes);
    const err = await api.rank.awardXp(award).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('UNAUTHORIZED');
    expect(stub.calls.filter((c) => c.method === 'awardXp')).toHaveLength(0);
  });
});

describe('kyc.approve is the operator action that grants custodial access', () => {
  it('REQUIRES A SECOND FACTOR, even with the right scope', async () => {
    const api = await caller(['admin:compliance'], { userId: OPERATOR, mfa: false });
    const err = await api.kyc.approve({ recordId: RECORD }).catch((e: unknown) => e);

    expect(codeOf(err)).toBe('UNAUTHORIZED');
    expect((err as Error).message).toMatch(/two-factor/i);
    expect(stub.calls.filter((c) => c.method === 'approveKycRecord')).toHaveLength(0);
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

  it('holds the same bar on reject', async () => {
    const unauthorised = await caller(['identity:write']);
    expect(codeOf(await unauthorised.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable' }).catch((e: unknown) => e))).toBe(
      'FORBIDDEN',
    );

    const noMfa = await caller(['admin:compliance'], { userId: OPERATOR, mfa: false });
    expect(codeOf(await noMfa.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable' }).catch((e: unknown) => e))).toBe(
      'UNAUTHORIZED',
    );

    const operator = await caller(['admin:compliance'], { userId: OPERATOR });
    await expect(operator.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable', ...kycDual })).resolves.toMatchObject({
      status: 'rejected',
    });
  });

  it('approve/reject without a distinct confirmOperatorId refuses and does not review', async () => {
    const api = await caller(['admin:compliance'], { userId: OPERATOR });

    const missing = await api.kyc.approve({ recordId: RECORD }).catch((e: unknown) => e);
    expect(codeOf(missing)).toBe('PRECONDITION_FAILED');
    expect(String((missing as { message?: string }).message)).toMatch(/typed-in second name|approvalId/);
    expect((missing as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    const same = await api.kyc.approve({ recordId: RECORD, confirmOperatorId: OPERATOR }).catch((e: unknown) => e);
    expect(codeOf(same)).toBe('PRECONDITION_FAILED');
    expect((same as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    const rejectMissing = await api.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable' }).catch((e: unknown) => e);
    expect(codeOf(rejectMissing)).toBe('PRECONDITION_FAILED');
    expect((rejectMissing as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    expect(stub.calls.filter((c) => c.method === 'approveKycRecord')).toHaveLength(0);
    expect(stub.calls.filter((c) => c.method === 'rejectKycRecord')).toHaveLength(0);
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

  it('refuses an agent service caller writing reviewed_by even with compliance + MFA', async () => {
    const api = await caller(['admin:compliance'], { userId: OPERATOR, service: 'svc-agents' });
    const err = await api.kyc.approve({ recordId: RECORD }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('FORBIDDEN');
    expect((err as Error).message).toMatch(/agent must never write reviewed_by/);
    expect(stub.calls.filter((c) => c.method === 'approveKycRecord')).toHaveLength(0);

    const rejectErr = await api.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable' }).catch((e: unknown) => e);
    expect(codeOf(rejectErr)).toBe('FORBIDDEN');
    expect(stub.calls.filter((c) => c.method === 'rejectKycRecord')).toHaveLength(0);
  });
});

describe('kyc.submit', () => {
  it('strips a client-supplied providerRef — free text must not enter the pointer column', async () => {
    const api = await caller(['identity:write']);
    await api.kyc.submit({ tier: 'basic', jurisdiction: 'DE', providerRef: 'DOB:1990-01-01' } as never);
    const call = stub.calls.find((c) => c.method === 'submitKyc')!;
    expect(call.args[0]).toEqual({ userId: USER, tier: 'basic', jurisdiction: 'DE' });
    expect(call.args[0]).not.toHaveProperty('providerRef');
  });
});

describe('kyc.reject names a reason from the owner list (I-kyc-compliance-01)', () => {
  it('the four-eyes approval binds the reason, the note and whether it shows, not only the record', async () => {
    const hashes: string[] = [];
    const approvals = {
      ...stubActionApprovals(CONFIRM_KYC),
      async consume(...args: Parameters<ReturnType<typeof stubActionApprovals>['consume']>) {
        hashes.push(args[1].payloadHash);
        return stubActionApprovals(CONFIRM_KYC).consume(...args);
      },
    };
    const api = createIdentityRouter(stub.auth, stub.rank, { actionApprovals: approvals, kycRejectReasons: KYC_REASONS }).createCaller(
      await ctx(['admin:compliance'], { userId: OPERATOR }),
    );
    await api.kyc.reject({
      recordId: RECORD,
      reasonCode: 'document_unreadable',
      customerNote: ' TEST note ',
      noteVisible: true,
      ...kycDual,
    });
    await api.kyc.reject({ recordId: RECORD, reasonCode: 'document_unreadable', ...kycDual });
    expect(hashes).toEqual([
      identityActionPayloadHash('kyc.reject', {
        recordId: RECORD,
        reasonCode: 'document_unreadable',
        customerNote: 'TEST note',
        noteVisible: 'true',
      }),
      identityActionPayloadHash('kyc.reject', {
        recordId: RECORD,
        reasonCode: 'document_unreadable',
        customerNote: '',
        noteVisible: 'false',
      }),
    ]);
    expect(new Set(hashes).size).toBe(2);
  });
});

describe('kyc.selfie (I-kyc-compliance-09)', () => {
  it("decide: MFA, never the reviewer's own, refused before the approval is spent; the approval binds selfie and decision", async () => {
    const SELFIE = '77777777-7777-4777-8777-777777777777';
    const hashes: string[] = [];
    const approvals = {
      ...stubActionApprovals(CONFIRM_KYC),
      async consume(...args: Parameters<ReturnType<typeof stubActionApprovals>['consume']>) {
        hashes.push(args[1].payloadHash);
        return stubActionApprovals(CONFIRM_KYC).consume(...args);
      },
    };
    const decided: unknown[] = [];
    const desk = (state: 'provided' | 'decided_other') =>
      partial<KycSelfieDesk>({
        async assertDecidable() {
          if (state === 'decided_other') throw new KycSelfieError('decided', 'kyc.selfie_decided');
          return USER;
        },
        async decide(input: unknown) {
          decided.push(input);
          return {
            id: SELFIE,
            status: 'accepted',
            via: 'this_device',
            createdAt: '2026-10-29T00:00:00.000Z',
            documentId: CONFIRM_KYC,
            captureCheck: 'not_checked',
            decidedAt: '2026-10-29T00:01:00.000Z',
          };
        },
      });
    const make = async (opts: { mfa?: boolean; userId?: string } = {}, state: 'provided' | 'decided_other' = 'provided') =>
      createIdentityRouter(stub.auth, stub.rank, { actionApprovals: approvals, kycSelfie: desk(state) }).createCaller(
        await ctx(['admin:compliance'], { userId: OPERATOR, ...opts }),
      );
    const input = { selfieId: SELFIE, decision: 'accepted' as const, ...kycDual };
    expect(codeOf(await (await make({ mfa: false })).kyc.selfie.decide(input).catch((e: unknown) => e))).toBe('UNAUTHORIZED');
    const own = await (await make({ userId: USER })).kyc.selfie.decide(input).catch((e: unknown) => e);
    expect((own as { cause?: { code?: string } }).cause?.code).toBe('auth.kyc_self_review');
    const other = await (await make({}, 'decided_other')).kyc.selfie.decide(input).catch((e: unknown) => e);
    expect(codeOf(other)).toBe('CONFLICT');
    expect(hashes).toEqual([]);
    expect(codeOf(await (await caller(['identity:write'])).kyc.selfie.decide(input).catch((e: unknown) => e))).toBe('FORBIDDEN');
    expect(await (await make()).kyc.selfie.decide(input)).toMatchObject({ status: 'accepted', captureCheck: 'not_checked' });
    expect(hashes).toEqual([identityActionPayloadHash('kyc.selfie.decide', { selfieId: SELFIE, decision: 'accepted' })]);
    expect(decided).toEqual([
      { selfieId: SELFIE, decision: 'accepted', reviewerId: OPERATOR, approvalParties: ['requester', CONFIRM_KYC] },
    ]);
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
});

describe('kyc.capabilities (I-kyc-compliance-07)', () => {
  it('set switches one off with a listed code; the four-eyes approval binds the person, the capability and the code', async () => {
    const hashes: string[] = [];
    const approvals = {
      ...stubActionApprovals(CONFIRM_KYC),
      async consume(...args: Parameters<ReturnType<typeof stubActionApprovals>['consume']>) {
        hashes.push(args[1].payloadHash);
        return stubActionApprovals(CONFIRM_KYC).consume(...args);
      },
    };
    const api = createIdentityRouter(stub.auth, stub.rank, { actionApprovals: approvals, kycCapabilityReasons: KYC_REASONS }).createCaller(
      await ctx(['admin:compliance'], { userId: OPERATOR }),
    );
    await api.kyc.capabilities.set({
      userId: USER,
      capability: 'trade_crypto',
      state: 'inactive',
      reasonCode: 'document_unreadable',
      ...kycDual,
    });
    expect(hashes).toEqual([
      identityActionPayloadHash('kyc.capabilities.set', {
        userId: USER,
        capability: 'trade_crypto',
        state: 'inactive',
        reasonCode: 'document_unreadable',
      }),
    ]);
    const call = stub.calls.find((c) => c.method === 'deactivateKycCapability')!;
    expect(call.args[0]).toMatchObject({
      userId: USER,
      capability: 'trade_crypto',
      reasonCode: 'document_unreadable',
      reviewerId: OPERATOR,
    });
  });

  it('refuses before the approval is spent: no MFA, own account, unlisted code, a state other than inactive, a recorded other code', async () => {
    const consumed: unknown[] = [];
    const approvals = {
      ...stubActionApprovals(CONFIRM_KYC),
      async consume(...args: Parameters<ReturnType<typeof stubActionApprovals>['consume']>) {
        consumed.push(args);
        return stubActionApprovals(CONFIRM_KYC).consume(...args);
      },
    };
    const make = async (opts: { mfa?: boolean; userId?: string } = {}, auth: AuthService = stub.auth) =>
      createIdentityRouter(auth, stub.rank, { actionApprovals: approvals, kycCapabilityReasons: KYC_REASONS }).createCaller(
        await ctx(['admin:compliance'], { userId: OPERATOR, ...opts }),
      );
    const input = {
      userId: USER,
      capability: 'trade_crypto' as const,
      state: 'inactive' as const,
      reasonCode: 'document_unreadable',
      ...kycDual,
    };
    expect(codeOf(await (await make({ mfa: false })).kyc.capabilities.set(input).catch((e: unknown) => e))).toBe('UNAUTHORIZED');
    const own = await (await make({ userId: USER })).kyc.capabilities.set(input).catch((e: unknown) => e);
    expect((own as { cause?: { code?: string } }).cause?.code).toBe('auth.kyc_self_review');
    const unlisted = await (await make()).kyc.capabilities.set({ ...input, reasonCode: 'not_listed' }).catch((e: unknown) => e);
    expect((unlisted as { cause?: { code?: string } }).cause?.code).toBe('kyc.reason_code_unknown');
    expect(codeOf(await (await make()).kyc.capabilities.set({ ...input, state: 'active' } as never).catch((e: unknown) => e))).toBe(
      'BAD_REQUEST',
    );
    const recorded: AuthService = Object.assign(Object.create(stub.auth) as AuthService, {
      async assertKycCapabilityDeactivatable() {
        throw new KycCapabilityError('trade_crypto is already inactive with name_mismatch', 'kyc.capability_state');
      },
    });
    const conflict = await (await make({}, recorded)).kyc.capabilities.set(input).catch((e: unknown) => e);
    expect(codeOf(conflict)).toBe('CONFLICT');
    const rejectOnly = createIdentityRouter(stub.auth, stub.rank, {
      actionApprovals: approvals,
      kycRejectReasons: KYC_REASONS,
    }).createCaller(await ctx(['admin:compliance'], { userId: OPERATOR }));
    const unset = await rejectOnly.kyc.capabilities.set(input).catch((e: unknown) => e);
    expect((unset as { cause?: { code?: string } }).cause?.code).toBe('kyc.reason_codes_unset');
    expect(consumed).toEqual([]);
    expect(stub.calls.filter((c) => c.method === 'deactivateKycCapability')).toHaveLength(0);
  });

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

describe('kyc.status', () => {
  it('NEVER RETURNS THE PROVIDER POINTER OR THE REVIEWER (§10 PII isolation)', async () => {
    const api = await caller(['identity:read']);
    const status = await api.kyc.status({ limit: 200 });

    expect(JSON.stringify(status)).not.toContain('provider-pointer-that-must-not-leak');
    expect(status.records[0]).not.toHaveProperty('providerRef');
    expect(status.records[0]).not.toHaveProperty('reviewedBy');
    expect(status.records[0]).not.toHaveProperty('bytes');
    expect(status.records[0]).not.toHaveProperty('bytesBase64');
    expect(status.records[0]).not.toHaveProperty('ciphertext');
    expect(JSON.stringify(status)).not.toMatch(/"bytes"|"ciphertext"|"provider_ref"/);
  });
});

describe('auth.register REGISTRATION_OPEN refuse-closed', () => {
  const signup = {
    handle: 'newbie',
    email: 'newbie@example.com',
    password: 'correct horse battery staple',
  };

  it('unset refuses identity.registration_open_unset and does not register', async () => {
    const api = createIdentityRouter(stub.auth, stub.rank, { actionApprovals: stubActionApprovals(CONFIRM_KYC) }).createCaller(
      await ctx([]),
    );
    const err = await api.auth.register(signup).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('PRECONDITION_FAILED');
    expect((err as Error).message).toContain('identity.registration_open_unset');
    expect(stub.calls.filter((c) => c.method === 'register')).toHaveLength(0);
  });

  it('refuses every procedure when WebAuthn is disabled', async () => {
    const disabled = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      webauthnEnabled: false,
      actionApprovals: stubActionApprovals(),
    });
    const api = disabled.createCaller(await ctx(['identity:read']));
    expect(codeOf(await api.webauthn.registerOptions().catch((e: unknown) => e))).toBe('FORBIDDEN');
    expect(codeOf(await api.webauthn.authOptions({ identifier: 'alice' }).catch((e: unknown) => e))).toBe('FORBIDDEN');
    expect(stub.calls.filter((c) => c.method.startsWith('startWebauthn') || c.method.startsWith('confirmWebauthn'))).toHaveLength(0);
  });
});

describe('affiliates freeze and unfreeze', () => {
  const NODE = '55555555-5555-4555-8555-555555555555';
  const CHILD = '77777777-7777-4777-8777-777777777777';
  const freezeDual = { approvalId: 'appr-1', operationId: 'op-1' };

  it('freeze/unfreeze without a distinct confirmOperatorId refuse and do not write', async () => {
    const held = new Set<string>([NODE]);
    let writes = 0;
    const freeze = partial<import('./affiliates/freeze-service.js').FreezeService>({
      frozenIds: async () => new Set(held),
      list: async () => [],
      freeze: async (input: { beneficiaryId: string; frozenBy: string; reason: string }) => {
        writes += 1;
        held.add(input.beneficiaryId);
        return {
          beneficiaryId: input.beneficiaryId,
          frozenBy: input.frozenBy,
          reason: input.reason,
          frozenAt: new Date('2026-08-07T16:00:00.000Z'),
        };
      },
      unfreeze: async (beneficiaryId: string) => {
        writes += 1;
        held.delete(beneficiaryId);
        return {
          beneficiaryId,
          frozenBy: OPERATOR,
          reason: 'prior',
          frozenAt: new Date('2026-08-07T15:00:00.000Z'),
        };
      },
    });
    const api = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      freeze,
      actionApprovals: stubActionApprovals(CONFIRM_KYC),
    }).createCaller(await ctx(['admin:write'], { userId: OPERATOR }));

    const missing = await api.affiliates.freeze({ beneficiaryId: CHILD, reason: 'ops hold' }).catch((e: unknown) => e);
    expect(codeOf(missing)).toBe('PRECONDITION_FAILED');
    expect(String((missing as { message?: string }).message)).toMatch(/typed-in second name|approvalId/);
    expect((missing as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    const same = await api.affiliates
      .freeze({ beneficiaryId: CHILD, reason: 'ops hold', confirmOperatorId: OPERATOR })
      .catch((e: unknown) => e);
    expect(codeOf(same)).toBe('PRECONDITION_FAILED');
    expect((same as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    const thawMissing = await api.affiliates.unfreeze({ beneficiaryId: NODE }).catch((e: unknown) => e);
    expect(codeOf(thawMissing)).toBe('PRECONDITION_FAILED');
    const thawSame = await api.affiliates.unfreeze({ beneficiaryId: NODE, confirmOperatorId: OPERATOR }).catch((e: unknown) => e);
    expect(codeOf(thawSame)).toBe('PRECONDITION_FAILED');

    expect(writes).toBe(0);
    expect(held.has(CHILD)).toBe(false);
    expect(held.has(NODE)).toBe(true);
  });

  it('freeze/unfreeze without MFA refuse and do not write', async () => {
    let writes = 0;
    const freeze = partial<import('./affiliates/freeze-service.js').FreezeService>({
      frozenIds: async () => new Set<string>(),
      list: async () => [],
      freeze: async () => {
        writes += 1;
        throw new Error('must not freeze without MFA');
      },
      unfreeze: async () => {
        writes += 1;
        throw new Error('must not unfreeze without MFA');
      },
    });
    const api = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      freeze,
      actionApprovals: stubActionApprovals(CONFIRM_KYC),
    }).createCaller(await ctx(['admin:write'], { userId: OPERATOR, mfa: false }));
    const freezeErr = await api.affiliates.freeze({ beneficiaryId: CHILD, reason: 'ops hold', ...freezeDual }).catch((e: unknown) => e);
    expect(codeOf(freezeErr)).toBe('UNAUTHORIZED');
    const thawErr = await api.affiliates.unfreeze({ beneficiaryId: CHILD, ...freezeDual }).catch((e: unknown) => e);
    expect(codeOf(thawErr)).toBe('UNAUTHORIZED');
    expect(writes).toBe(0);
  });
});

describe('kyc document procedures — meta only, no free cross-user bytes', () => {
  const DOC_USER = USER;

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

  it('storeDocument requires admin:compliance + MFA and returns meta only', async () => {
    const { r } = vaultRouter();
    const user = r.createCaller(await ctx(['identity:write'], { userId: DOC_USER }));
    expect(
      codeOf(
        await user.kyc
          .storeDocument({
            userId: DOC_USER,
            contentType: 'image/jpeg',
            bytesBase64: Buffer.from('scan').toString('base64'),
          })
          .catch((e: unknown) => e),
      ),
    ).toBe('FORBIDDEN');

    const noMfa = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: false }));
    expect(
      codeOf(
        await noMfa.kyc
          .storeDocument({
            userId: DOC_USER,
            contentType: 'image/jpeg',
            bytesBase64: Buffer.from('scan').toString('base64'),
          })
          .catch((e: unknown) => e),
      ),
    ).toBe('UNAUTHORIZED');

    const op = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const meta = await op.kyc.storeDocument({
      userId: DOC_USER,
      contentType: 'image/jpeg',
      bytesBase64: Buffer.from('passport-bytes').toString('base64'),
      ...kycDual,
    });
    expect(meta.userId).toBe(DOC_USER);
    expect(meta.contentType).toBe('image/jpeg');
    expect(meta.byteLength).toBe(Buffer.byteLength('passport-bytes'));
    expect(meta.storedBy).toBe(OPERATOR);
    expect(meta).not.toHaveProperty('bytes');
    expect(meta).not.toHaveProperty('bytesBase64');
    expect(meta).not.toHaveProperty('ciphertext');
  });

  it('two people agree to this document for this person, and to how long an approval lasts, and never to their own', async () => {
    const bound: string[] = [];
    let parties: { requesterId: string; approverId: string | null } | null = null;
    const store = new MemoryKycDocumentStore(randomBytes(32).toString('base64'));
    const r = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycDocs: store,
      bindKycProviderRef: async () => {
        throw new Error('nothing is attached here');
      },
      actionApprovals: {
        async consume(service, input) {
          bound.push(input.payloadHash);
          return stubActionApprovals(CONFIRM_KYC).consume(service, input);
        },
        partiesOf: async () => parties,
      },
    });
    const as = async (userId: string) => r.createCaller(await ctx(['admin:compliance'], { userId })).kyc;
    const op = await as(OPERATOR);
    const scan = { userId: DOC_USER, contentType: 'image/jpeg', bytesBase64: Buffer.from('scan').toString('base64'), ...kycDual };
    await op.storeDocument(scan);
    await op.storeDocument({ ...scan, contentType: 'image/png' });
    await op.storeDocument({ ...scan, bytesBase64: Buffer.from('another').toString('base64') });
    await op.approve({ recordId: RECORD, ...kycDual });
    await op.approve({ recordId: RECORD, expiresAt: '2030-01-01T00:00:00.000Z', ...kycDual });
    expect(new Set(bound).size).toBe(5);
    expect(bound[3]).toBe(identityActionPayloadHash('kyc.approve', { recordId: RECORD }));

    const own = [
      async () => (await as(DOC_USER)).storeDocument(scan),
      async () => (await as(DOC_USER)).bindDocument({ recordId: RECORD, documentId: RECORD, ...kycDual }),
    ];
    const agreedByOwner = [() => op.storeDocument(scan), () => op.bindDocument({ recordId: RECORD, documentId: RECORD, ...kycDual })];
    for (const [who, runs] of [
      [null, own],
      [{ requesterId: OPERATOR, approverId: DOC_USER }, agreedByOwner],
    ] as const) {
      parties = who;
      for (const run of runs) {
        const err = await run().catch((e: unknown) => e);
        expect((err as { cause?: { code?: string } }).cause?.code).toBe('auth.kyc_self_review');
      }
    }
    expect(bound).toHaveLength(5);
  });

  it('storeDocument without a distinct confirmOperatorId refuses and does not put', async () => {
    const { r, store } = vaultRouter();
    const op = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const bytes = {
      userId: DOC_USER,
      contentType: 'image/jpeg',
      bytesBase64: Buffer.from('scan').toString('base64'),
    };

    const missing = await op.kyc.storeDocument(bytes).catch((e: unknown) => e);
    expect(codeOf(missing)).toBe('PRECONDITION_FAILED');
    expect(String((missing as { message?: string }).message)).toMatch(/typed-in second name|approvalId/);
    expect((missing as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    const same = await op.kyc.storeDocument({ ...bytes, confirmOperatorId: OPERATOR }).catch((e: unknown) => e);
    expect(codeOf(same)).toBe('PRECONDITION_FAILED');
    expect((same as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    expect(await store.listMetaForUser(DOC_USER, 200)).toEqual([]);
  });

  it('bindDocument without a distinct confirmOperatorId refuses and does not bind', async () => {
    const docId = '55555555-5555-4555-8555-555555555555';
    let bound = 0;
    const bind = async (input: BindProviderRefInput): Promise<BindProviderRefResult> => {
      bound += 1;
      return {
        recordId: input.recordId,
        userId: DOC_USER,
        providerRef: input.documentId,
        document: {
          id: input.documentId,
          userId: DOC_USER,
          contentType: 'image/jpeg',
          byteLength: 12,
          storedBy: OPERATOR,
          createdAt: new Date('2026-08-10T00:00:00.000Z'),
        },
      };
    };
    const { r } = vaultRouter(bind);
    const op = r.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));

    const missing = await op.kyc.bindDocument({ recordId: RECORD, documentId: docId }).catch((e: unknown) => e);
    expect(codeOf(missing)).toBe('PRECONDITION_FAILED');
    expect(String((missing as { message?: string }).message)).toMatch(/typed-in second name|approvalId/);
    expect((missing as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    const same = await op.kyc.bindDocument({ recordId: RECORD, documentId: docId, confirmOperatorId: OPERATOR }).catch((e: unknown) => e);
    expect(codeOf(same)).toBe('PRECONDITION_FAILED');
    expect((same as { cause?: { code?: string } }).cause?.code).toBe('action_approval.missing');

    expect(bound).toBe(0);
  });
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

  it('getDocument is opened only by the operator who asked: anyone else is refused before the approval is spent, and after', async () => {
    const store = new MemoryKycDocumentStore(randomBytes(32).toString('base64'));
    const meta = await store.put({ userId: USER, contentType: 'image/png', bytes: Buffer.from('secret-scan') });
    const spent: string[] = [];
    const consumeAsRequester = stubActionApprovals(CONFIRM_KYC, CONFIRM_KYC);
    const withParties = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycDocs: store,
      actionApprovals: {
        consume: async (service, input) => {
          spent.push(input.approvalId);
          return consumeAsRequester.consume(service, input);
        },
        partiesOf: async () => ({ requesterId: CONFIRM_KYC, approverId: OPERATOR }),
      },
    });
    const approver = withParties.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const before = await approver.kyc.getDocument({ documentId: meta.id, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(before)).toBe('FORBIDDEN');
    expect(String((before as Error).message)).toMatch(/kyc_doc\.reader_not_requester/);
    expect(spent).toEqual([]);

    const noParties = createIdentityRouter(stub.auth, stub.rank, {
      registrationOpen: true,
      kycDocs: store,
      actionApprovals: stubActionApprovals(CONFIRM_KYC, CONFIRM_KYC),
    });
    const other = noParties.createCaller(await ctx(['admin:compliance'], { userId: OPERATOR, mfa: true }));
    const after = await other.kyc.getDocument({ documentId: meta.id, ...kycDual }).catch((e: unknown) => e);
    expect(codeOf(after)).toBe('FORBIDDEN');
    expect(after).not.toHaveProperty('bytesBase64');
  });
});

describe('waitlist waves — second-person release', () => {
  function wavesRouter(waveSize: number | undefined, approvals?: Parameters<typeof createIdentityRouter>[2]['actionApprovals']) {
    const store = new MemoryWaitlistStore();
    const waitlist = new WaitlistService(store, { drop: '0' }, { waveSize });
    const api = createIdentityRouter(stub.auth, stub.rank, { registrationOpen: true, waitlist, actionApprovals: approvals });
    return { api, store };
  }

  async function seed({ api, store }: ReturnType<typeof wavesRouter>) {
    const pub = api.createCaller(await ctx([]));
    for (const name of ['a', 'b', 'c']) await pub.waitlist.enroll({ email: `${name}@example.com` });
    const c = (await store.getByEmail('c@example.com'))!;
    await pub.waitlist.enroll({ email: 'c1@example.com', referralCode: c.referralCode });
    return { c };
  }

  it('release without an approval refuses action_approval.missing and releases nobody', async () => {
    const consumed: unknown[] = [];
    const list = wavesRouter(2, {
      async consume(service, input) {
        consumed.push(input);
        return stubActionApprovals().consume(service, input);
      },
    });
    const { c } = await seed(list);
    const op = list.api.createCaller(await ctx(['admin:write'], { userId: OPERATOR }));
    const err = await op.waitlist.waves.release({ waveNumber: 1 }).catch((e: unknown) => e);
    expect(codeOf(err)).toBe('PRECONDITION_FAILED');
    expect(String((err as { message?: string }).message)).toContain('action_approval.missing');
    expect(await list.store.standing(c)).toMatchObject({ rank: 1, release: null });
    expect(consumed).toEqual([]);
  });

  it('release needs admin:write and a second factor', async () => {
    const list = wavesRouter(2, stubActionApprovals());
    await seed(list);
    const { api } = list;
    const reader = api.createCaller(await ctx(['admin:read'], { userId: OPERATOR }));
    expect(codeOf(await reader.waitlist.waves.release({ waveNumber: 1, approvalId: 'a', operationId: 'o' }).catch((e: unknown) => e))).toBe(
      'FORBIDDEN',
    );
    const noMfa = api.createCaller(await ctx(['admin:write'], { userId: OPERATOR, mfa: false }));
    const mfaErr = await noMfa.waitlist.waves.release({ waveNumber: 1, approvalId: 'a', operationId: 'o' }).catch((e: unknown) => e);
    expect(String((mfaErr as { message?: string }).message)).toContain('two-factor');
    const user = api.createCaller(await ctx(['identity:read']));
    expect(codeOf(await user.waitlist.waves.list().catch((e: unknown) => e))).toBe('FORBIDDEN');
  });
});

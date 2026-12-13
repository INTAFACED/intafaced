export const owner = '00000000-0000-4000-8000-000000000001';
export const trpc = (data) => ({ result: { data } });
export const failure = {
  status: 503,
  json: { error: { message: 'Isolated read failed', code: -32603, data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 } } },
};

export const rank = () => ({
  userId: owner,
  rank: 2,
  xp: '2500',
  seasonXp: '400',
  nextRankAt: '1500',
  updatedAt: '2026-10-10T08:00:00.000Z',
});
export const perks = () => ({
  feeDiscountBps: 50,
  p2pLimitMultiplier: 1.5,
  copyFollowerCap: 10,
  lobbyHostRights: false,
  cardTier: 'none',
  otcAccess: false,
  launchpadTier: 0,
});
export const passkeys = () => [
  { credentialId: 'dGVzdC1rZXktMQ', publicKey: 'x', counter: 0, createdAt: '2026-10-09T10:00:00.000Z', transports: ['internal'] },
];
export const sessions = () => ({
  userId: owner,
  sessions: [
    seat('11111111-1111-4111-8111-111111111111', '2026-10-10T09:41:00.000Z'),
    seat('22222222-2222-4222-8222-222222222222', '2026-10-09T09:41:00.000Z'),
  ],
  nextCursor: null,
});
export const recentSessions = () => ({
  userId: owner,
  sessions: [
    seat('11111111-1111-4111-8111-111111111111', new Date(Date.now() - 5 * 60_000).toISOString()),
    seat('22222222-2222-4222-8222-222222222222', new Date(Date.now() - 10 * 60_000).toISOString()),
  ],
  nextCursor: null,
});
export const noSessions = () => ({ userId: owner, sessions: [], nextCursor: null });
function seat(id, createdAt) {
  return {
    id,
    familyId: id,
    createdAt,
    lastUsedAt: createdAt,
    device: null,
    userAgent: null,
    ip: null,
    country: null,
    isCurrent: false,
    revoked: false,
  };
}
export const kyc = (tier, records = []) => ({ tier, tradingOnly: false, records });
export const kycRecord = () => ({
  id: '33333333-3333-4333-8333-333333333333',
  userId: owner,
  tier: 'basic',
  jurisdiction: 'US',
  status: 'approved',
  reviewedAt: '2026-10-09T12:00:00.000Z',
  expiresAt: null,
  createdAt: '2026-10-08T12:00:00.000Z',
});
export const apiKeys = () => [
  {
    id: 'key-1',
    name: 'Test key',
    prefix: 'if_test',
    scopes: ['read'],
    lastUsedAt: null,
    revoked: false,
    mode: 'sandbox',
    requireSignature: false,
    requireNonEmptyIpAllowlist: false,
    ipAllowlist: [],
  },
];
const testKey = (over) => ({
  mode: 'live',
  ipAllowlist: [],
  requireSignature: false,
  expiresAt: null,
  lastUsedAt: null,
  revoked: false,
  revokedAt: null,
  revokedBy: null,
  revokeReason: null,
  accountId: null,
  kind: 'personal',
  ...over,
});
export const developerKeys = () => ({
  keys: [
    testKey({
      id: '7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
      name: 'Grid bot',
      prefix: 'ifc_7Qd2f3',
      scopes: ['trade:read', 'trade:write'],
      createdAt: '2026-10-06T09:00:00.000Z',
      expiresAt: '2027-01-06T09:00:00.000Z',
      lastUsedAt: '2026-10-21T10:00:00.000Z',
    }),
    testKey({
      id: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
      name: 'Tax export',
      prefix: 'ifc_2Mx99b',
      scopes: ['trade:read'],
      createdAt: '2026-10-09T09:00:00.000Z',
      lastUsedAt: '2026-10-20T08:00:00.000Z',
    }),
    testKey({
      id: '55555555-5555-4555-8555-555555555555',
      name: 'My assistant',
      prefix: 'ifc_K41p0e',
      scopes: ['trade:read', 'trade:write'],
      kind: 'agent',
      createdAt: '2026-10-08T09:00:00.000Z',
      expiresAt: '2026-11-08T09:00:00.000Z',
      lastUsedAt: '2026-10-21T11:46:00.000Z',
    }),
    testKey({
      id: '4d5e6f7a-8b9c-4d0e-9f2a-3b4c5d6e7f80',
      name: 'bot-old',
      prefix: 'ifc_9Tz0c1',
      scopes: ['trade:read', 'trade:write'],
      createdAt: '2026-09-02T09:00:00.000Z',
      lastUsedAt: '2026-10-01T09:00:00.000Z',
      revoked: true,
      revokedAt: '2026-10-01T10:00:00.000Z',
      revokedBy: 'owner',
      revokeReason: 'Leaked in a log',
    }),
  ],
  cap: { limit: 3, live: 3 },
});
export const developerKeyCalls = ({ keyId }) => ({
  keyId,
  asOf: '2026-10-21T12:00:00.000Z',
  total: { '7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d': 1284, '55555555-5555-4555-8555-555555555555': 62 }[keyId] ?? 0,
  calls:
    {
      '7a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d': [
        {
          requestId: 'req_TEST_01',
          method: 'POST',
          path: '/api/v1/orders',
          status: 201,
          errorCode: null,
          outsideIpList: false,
          at: '2026-10-21T11:58:02.000Z',
        },
        {
          requestId: 'req_TEST_02',
          method: 'DELETE',
          path: '/api/v1/orders',
          status: 200,
          errorCode: null,
          outsideIpList: false,
          at: '2026-10-21T11:58:01.000Z',
        },
      ],
      '55555555-5555-4555-8555-555555555555': [
        {
          requestId: 'req_TEST_03',
          method: 'POST',
          path: '/api/v1/orders',
          status: 429,
          errorCode: 'rate_limited',
          outsideIpList: false,
          at: '2026-10-21T11:57:44.000Z',
        },
      ],
      '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e': [
        {
          requestId: 'req_TEST_04',
          method: 'GET',
          path: '/api/v1/history',
          status: 200,
          errorCode: null,
          outsideIpList: false,
          at: '2026-10-20T08:00:00.000Z',
        },
      ],
    }[keyId] ?? [],
});
export const attempts = () => ({ limit: null, denialsInWindow: null, lockedUntil: null });

const at = '2026-10-08T12:00:00.000Z';
const actions = [
  'sign_in',
  'trade',
  'create_api_key',
  'change_password',
  'change_signin_methods',
  'reset_password',
  'reset_second_factor',
  'add_recovery_keys',
  'add_withdrawal_address',
  'withdraw_to_address',
];
const levels = ['none', 'basic', 'full', 'institutional'];
const features = ['deposit', 'withdraw', 'trade', 'card', 'earn', 'rewards'];
export const settled = {
  'accountStatus.mine': () => ({ state: 'active', reasonCode: null, since: null, restrictions: [], canStill: actions, cannot: [] }),
  'accountAppeal.mine': () => ({ windowDays: 30, appeals: [] }),
  'membership.offer': () => ({ offered: false, code: 'identity.membership_not_offered' }),
  'business.list': () => [],
  'eligibility.get': () => ({ rules: { countries: [], entityTypes: [], productRestrictions: [] }, verdict: null }),
  'account.compromised.mine': () => ({ case: null }),
  'accountClosure.status': () => ({ closure: null }),
  'accountClosure.check': () => ({ blockers: [], balances: [] }),
  'auth.selfFreezeStatus': () => ({ frozen: false, reason: null, since: null }),
  factorStatus: () => ({
    password: true,
    authenticator: { on: false, label: null },
    passkeys: { count: 1, kinds: { platform: 1, cross_device: 0, security_key: 0, unknown: 0 } },
    recoveryCodesLeft: 0,
    secondStepRequired: { floor: ['money_out', 'security_change'], policy: null },
    checklist: [
      { key: 'second_factor', done: true },
      { key: 'passkey', done: true },
      { key: 'authenticator', done: false },
      { key: 'recovery_codes', done: false },
    ],
  }),
  listPasskeys: () => ({
    passkeys: [{ credentialId: 'dGVzdC1rZXktMQ', label: null, kind: 'platform', createdAt: at, lastUsedAt: null, purposes: ['signin'] }],
    maxPerAccount: 10,
    secondStep: true,
  }),
  'mfaReset.status': () => ({ waiting: null }),
  'profile.antiPhishing.get': () => ({ code: null, updatedAt: null }),
  'recovery.keys.list': () => ({
    heir: null,
    threshold: null,
    keys: [],
    activeKeys: 0,
    ready: false,
    missing: ['heir', 'threshold', 'keys'],
  }),
  'securityLock.read': () => ({ userId: owner, locked: false, lockedAt: null, setBy: null, unlockRequestedAt: null, unlocksAt: null }),
  sessionSettings: () => ({
    owner: { idleSeconds: 3600, maxDevices: 10 },
    own: { idleSeconds: null },
    range: { minSeconds: 300, maxSeconds: 86400 },
    appliedIdleSeconds: 3600,
    absoluteSeconds: 2592000,
  }),
  signinMethods: () => ({
    password: true,
    emailCode: { on: true, address: 'test@example.com', proved: true },
    passkeys: 1,
    wallets: [],
    providers: [],
    phone: null,
  }),
  'totpManage.status': () => ({ enabled: false, label: null, enrolledAt: null, recoveryCodesLeft: 0 }),
  'trustedDevices.list': () => ({ check: 'off', devices: [], waiting: [] }),
  'deviceKey.view': () => ({ key: null, trustedDevice: false }),
  'kyc.capabilities.get': () => ({
    mapped: true,
    capabilities: ['custody_crypto', 'custody_fiat', 'transfer_crypto', 'transfer_fiat', 'trade_crypto'].map((capability) => ({
      capability,
      state: 'active',
      grantedAt: 'basic',
      reasonCode: null,
      reasonText: null,
      changedAt: at,
    })),
  }),
  'kyc.history': () => ({ cases: [] }),
  'kyc.levels.describe': () => ({
    held: 'basic',
    region: 'US',
    regionResolved: true,
    levels: levels.map((level) => ({
      level,
      current: level === 'basic',
      features: features.map((feature) => ({ feature, state: 'allowed', perOffer: false })),
      requirements: { published: false },
      reviewHours: null,
    })),
  }),
  'kyc.profile.read': () => ({ draft: null, unreadableDraft: false, uploadCaps: null, documentCheck: 'connected' }),
  'kyc.proofOfAddress.read': () => ({
    requested: false,
    residence: null,
    maxAgeDays: null,
    documents: { country: null, published: false, accepted: [], rejected: [] },
    latest: null,
    uploadCaps: null,
  }),
  'kyc.tradingChecks.read': () => ({ state: 'cleared', country: 'US', listSet: true }),
  'withdrawal.tierLimits': () => ({ enforced: false, limits: [] }),
};

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const LAPTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1 Version/18.0 Mobile Safari/604.1';
export const me = () => ({ userId: owner, handle: 'test_friend', emailVerified: true, createdAt: ago(53 * 24 * 60) });
export const profile = () => ({ displayName: 'Tester 4821', locale: 'en', region: null, version: 1 });
export const securityLog = ({ limit = 100 } = {}) => ({ events: testSecurityLog().slice(0, limit), more: false });
function testSecurityLog() {
  const event = (id, kind, minutes, rest = {}) => ({ id, kind, at: ago(minutes), method: null, subject: null, userAgent: null, ...rest });
  return [
    event('signed_in:1', 'signed_in', 60, { method: 'passkey', userAgent: LAPTOP }),
    event('signed_in:2', 'signed_in', 185, { method: 'passkey', userAgent: PHONE }),
    event('key_created:1', 'api_key_created', 4 * 24 * 60, { subject: 'Tax export' }),
    event('factor:1', 'totp_added', 53 * 24 * 60),
    event('signed_in:3', 'signed_in', 53 * 24 * 60 + 5, { method: 'sign_up', userAgent: LAPTOP }),
  ];
}

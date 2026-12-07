// Mocked answers for the Account screen test. Labelled test data only: made-up ids, no real account.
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
/** One live sign-in, every field svc-identity's `listSessions` answers with: last used when it began, on no device it names. */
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
/** svc-identity's `kyc.status` answer: the tier, the records, and whether the level is the trading checks' alone. */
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

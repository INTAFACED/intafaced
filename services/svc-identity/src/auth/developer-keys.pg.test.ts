import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { issueAccessToken, SESSION_SCOPES, verifyAccessToken, type Scope } from '@intafaced/auth';
import { mergeRouters } from '@intafaced/contracts';
import { apiKeyCreateRequestId } from '@intafaced/contracts/api-keys';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { AuthService, type KycTier } from './auth-service.js';
import { parseApiKeyCapByTier, passkeyMintRule } from './developer-keys.js';
import { parseRatePolicy, type RatePolicy } from './api-rate-limits.js';
import { totp } from './totp.js';
import { createIdentityRouter } from '../router.js';
import { createDeveloperKeysRouter } from '../developer-keys-router.js';
import { createApiKeyAttributionRouter } from '../api-key-attribution-router.js';
import { createApiKeyIpRouter } from '../api-key-ip-router.js';
import { createApiKeyOriginRouter } from '../api-key-origin-router.js';
import { createApiKeyProductRouter } from '../api-key-product-router.js';
import { rotateApiKey } from './rotate-api-key.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '').split('/')[0] ?? '';
  if (name.length > 0 && !name.endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const DATABASE_URL = testDatabaseUrl();
const PASSWORD_SESSION = { mfa: false, privileged: false } as const;
const tokenConfig = {
  secret: 'an-identity-developer-keys-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const available = await postgresAvailable(DATABASE_URL);

if (!available) {
  describe.skip('developer keys (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: DATABASE_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(
    db.sql,
    bus,
    rank,
    tokenConfig,
    undefined,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
    undefined,
    undefined,
    undefined,
    () => caps,
  );
  await rank.seedTiers();

  let caps: ReadonlyMap<KycTier, number> | null = parseApiKeyCapByTier('none=3');
  const TEST_RATES = parseRatePolicy(
    JSON.stringify({
      tiers: [
        { id: 'base', burst: 60, refillPerMinute: 1200 },
        { id: 'sandbox', burst: 30, refillPerMinute: 600 },
        { id: 'user', burst: 75, refillPerMinute: 1200 },
      ],
    }),
  );
  let ratePolicy: RatePolicy | null = TEST_RATES;
  let passkeyRule = false;
  const sealKey = randomBytes(32);
  let signingEncKey: Buffer | null = sealKey;
  let signingWindowSeconds: number | null = 300;
  let rotateOverlapMaxSeconds: number | null = 3600;
  let leadAnswer: 'lead' | 'not_lead' | 'unavailable' | null = 'not_lead';
  let n = 0;
  const unique = () => `dk${process.pid}${++n}`;

  beforeEach(async () => {
    caps = parseApiKeyCapByTier('none=3');
    ratePolicy = TEST_RATES;
    passkeyRule = false;
    signingEncKey = sealKey;
    signingWindowSeconds = 300;
    rotateOverlapMaxSeconds = 3600;
    leadAnswer = 'not_lead';
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  const appRouter = mergeRouters(
    createIdentityRouter(auth, rank, { registrationOpen: true }),
    createApiKeyAttributionRouter(auth),
    createApiKeyIpRouter(db.sql, auth, auth),
    createApiKeyOriginRouter(db.sql, auth, auth),
    createApiKeyProductRouter(db.sql, auth, auth),
    createDeveloperKeysRouter({
      sql: db.sql,
      gate: auth,
      kycTier: (userId, executor) => auth.kycTier(userId, executor),
      get capByTier() {
        return caps;
      },
      get ratePolicy() {
        return ratePolicy;
      },
      get signingEncKey() {
        return signingEncKey;
      },
      get signingWindowSeconds() {
        return signingWindowSeconds;
      },
      get rotateOverlapMaxSeconds() {
        return rotateOverlapMaxSeconds;
      },
      get leadCheck() {
        const answer = leadAnswer;
        return answer === null ? undefined : async () => answer;
      },
      mayMint: async (userId, factor) => {
        if (passkeyRule) await passkeyMintRule(db.sql)(userId, factor);
      },
    }),
  );

  async function register() {
    const handle = unique();
    return auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
  }

  async function caller(session: { userId: string; sessionId: string; accessToken: string }, apiKeyId?: string, extra: Scope[] = []) {
    const base = await verifyAccessToken(session.accessToken, tokenConfig);
    const principal =
      apiKeyId || extra.length > 0
        ? await verifyAccessToken(
            (
              await issueAccessToken(
                {
                  userId: session.userId,
                  sessionId: session.sessionId,
                  scopes: [...base.scopes, ...extra],
                  tier: 'none',
                  mfa: false,
                  ...(apiKeyId ? { apiKeyId } : {}),
                },
                tokenConfig,
              )
            ).token,
            tokenConfig,
          )
        : base;
    return appRouter.createCaller({ principal, service: null, region: 'DE', requestId: 'r' });
  }

  async function proof(session: { userId: string; sessionId: string }, rotates: string | null = null) {
    const proofId = randomUUID();
    await db.sql`
      INSERT INTO pay_step_up_proofs (proof_id, user_id, session_id, method, verified_at, expires_at, bound_action, bound_key_id)
      VALUES (${proofId}, ${session.userId}, ${session.sessionId}, 'totp', now(), now() + interval '5 minutes', ${rotates ? 'rotate' : 'create'}, ${rotates})
    `;
    return { proofId };
  }

  const keysOf = async (userId: string) => db.sql<Array<{ name: string; key_hash: string; revoked: boolean }>>`
    SELECT name, key_hash, revoked FROM api_keys WHERE user_id = ${userId} ORDER BY created_at`;

  const ask = (userId: string, name: string, extra: { scopes?: string[]; ips?: string[]; expiresAt?: string } = {}) => {
    const body = {
      name,
      scopes: extra.scopes ?? ['trade:read'],
      ...(extra.ips ? { ips: extra.ips } : {}),
      ...(extra.expiresAt ? { expiresAt: extra.expiresAt } : {}),
    };
    return { ...body, requestId: apiKeyCreateRequestId(userId, [], body) };
  };

  describe('developerKeys.create', () => {
    it('refuses with no second factor and makes nothing', async () => {
      const s = await register();
      await expect((await caller(s)).developerKeys.create(ask(s.userId, 'bot-1'))).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('[auth.step_up_required]'),
      });
      expect(await keysOf(s.userId)).toHaveLength(0);
    });

    it('shows the key once, stores only its hash, binds the IP list and end date, and lists them', async () => {
      const s = await register();
      const started = await auth.startTotpEnrolment(s.userId, PASSWORD_SESSION);
      await auth.confirmTotpEnrolment(s.userId, PASSWORD_SESSION, started.secret, totp(started.secret));
      const step = Math.floor(Date.now() / 30_000) + 1;
      const code = totp(started.secret, { at: new Date(step * 30_000) });
      const expiresAt = '2099-01-01T00:00:00.000Z';
      const c = await caller(s);
      const made = await c.developerKeys.create({
        ...ask(s.userId, 'bot-1', { ips: [' 203.0.113.7 ', '2001:db8::1'], expiresAt }),
        factorProof: { totpCode: code },
      });
      expect(made.key).toMatch(/^ifc_/);
      expect(made.replayed).toBe(false);
      expect(made.record).toMatchObject({
        name: 'bot-1',
        mode: 'live',
        scopes: ['trade:read'],
        ipAllowlist: ['2001:db8::1', '203.0.113.7'],
        expiresAt,
      });
      expect(made.key!.startsWith(made.record.prefix)).toBe(true);
      const stored = await db.sql`SELECT * FROM api_keys WHERE user_id = ${s.userId}`;
      expect(JSON.stringify(stored)).not.toContain(made.key);
      const list = await c.developerKeys.list({ limit: 50 });
      expect(list.keys).toEqual([made.record]);
      expect(list.cap).toEqual({ limit: 3, live: 1 });
      const audit = await db.sql`SELECT action, factor FROM api_key_action_audit WHERE user_id = ${s.userId}`;
      expect(audit).toEqual([{ action: 'create', factor: 'totp' }]);
    });

    it('answers a repeat of the same request id with the record and no secret, and refuses it for another key', async () => {
      const s = await register();
      const c = await caller(s);
      const asked = ask(s.userId, 'bot-1');
      const first = await c.developerKeys.create({ ...asked, factorProof: await proof(s) });
      const again = await c.developerKeys.create(asked);
      expect(again).toEqual({ record: first.record, key: null, signingSecret: null, replayed: true });
      await expect(c.developerKeys.create({ ...asked, scopes: ['trade:read', 'trade:write'] })).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringContaining('[identity.key_request_conflict]'),
      });
      expect(await keysOf(s.userId)).toHaveLength(1);
    });

    it('refuses a second live key with the same name in any case, and allows it once the first is revoked', async () => {
      const s = await register();
      const c = await caller(s);
      const first = await c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: await proof(s) });
      await expect(c.developerKeys.create({ ...ask(s.userId, 'BOT-1'), factorProof: await proof(s) })).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringContaining('[identity.key_name_taken]'),
      });
      await c.apiKeys.revoke({ keyId: first.record.id });
      const listed = [{ id: first.record.id, revoked: true }];
      const body = { name: 'BOT-1', scopes: ['trade:read'] };
      await c.developerKeys.create({ ...body, requestId: apiKeyCreateRequestId(s.userId, listed, body), factorProof: await proof(s) });
      expect((await keysOf(s.userId)).map((k) => [k.name, k.revoked])).toEqual([
        ['bot-1', true],
        ['BOT-1', false],
      ]);
    });

    it.each([
      [{ scopes: [] }, 'auth.scope_empty'],
      [{ scopes: ['trade:nonsense'] }, 'auth.scope_unknown'],
      [{ scopes: ['trade:withdraw'] }, 'auth.scope_interactive_only'],
      [{ scopes: ['admin:write'] }, 'auth.scope_interactive_only'],
      [{ scopes: ['agents:execute'] }, 'auth.scope_interactive_only'],
      [{ scopes: ['pay:read'] }, 'auth.scope_not_held'],
      [{ ips: ['10.0.0.0/8'] }, 'auth.ip_invalid'],
      [{ name: '   ' }, 'identity.key_name_invalid'],
      [{ expiresAt: '2020-01-01T00:00:00.000Z' }, 'identity.key_expiry_invalid'],
    ])('refuses %j with %s and spends no factor', async (change, code) => {
      const s = await register();
      const c = await caller(s);
      const p = await proof(s);
      const body = { name: 'bot-1', scopes: ['trade:read'], ...change };
      await expect(
        c.developerKeys.create({ ...body, requestId: apiKeyCreateRequestId(s.userId, [], body), factorProof: p }),
      ).rejects.toMatchObject({
        message: expect.stringContaining(`[${code}]`),
      });
      expect(await keysOf(s.userId)).toHaveLength(0);
      const unspent = await db.sql`SELECT 1 FROM pay_step_up_proofs WHERE proof_id = ${p.proofId} AND consumed_at IS NULL`;
      expect(unspent).toHaveLength(1);
    });

    it('mints a key that may place orders with signing on and a sealed secret, shown once', async () => {
      const s = await register();
      const c = await caller(s);
      const asked = ask(s.userId, 'trader', { scopes: ['trade:read', 'trade:write'] });
      const made = await c.developerKeys.create({ ...asked, factorProof: await proof(s) });
      expect(made.signingSecret).toMatch(/^ifs_/);
      const [row] = await db.sql<Array<{ require_signature: boolean; request_signing_secret: string | null }>>`
        SELECT require_signature, request_signing_secret FROM api_keys WHERE id = ${made.record.id}
      `;
      expect(row!.require_signature).toBe(true);
      expect(row!.request_signing_secret).toBeTruthy();
      expect(row!.request_signing_secret).not.toContain(made.signingSecret!);
      expect((await c.developerKeys.create(asked)).signingSecret).toBeNull();
      const reader = await c.developerKeys.create({ ...ask(s.userId, 'reader'), factorProof: await proof(s) });
      expect(reader.signingSecret).toBeNull();
      const [readRow] = await db.sql<Array<{ require_signature: boolean }>>`
        SELECT require_signature FROM api_keys WHERE id = ${reader.record.id}
      `;
      expect(readRow!.require_signature).toBe(false);
    });

    it('a copy:lead key only for an approved lead, as svc-trade answers; refused before the factor is spent otherwise (J-copy-bots-otc-07 #1 #2)', async () => {
      for (const [answer, code] of [
        ['not_lead', 'identity.key_lead_not_approved'],
        ['unavailable', 'identity.key_lead_check_unavailable'],
        [null, 'identity.key_lead_check_unavailable'],
      ] as const) {
        leadAnswer = answer;
        const s = await register();
        const c = await caller(s);
        const p = await proof(s);
        await expect(
          c.developerKeys.create({ ...ask(s.userId, 'lead', { scopes: ['trade:read', 'trade:write', 'copy:lead'] }), factorProof: p }),
        ).rejects.toMatchObject({ message: expect.stringContaining(`[${code}]`) });
        expect(await keysOf(s.userId)).toHaveLength(0);
        expect(await db.sql`SELECT 1 FROM pay_step_up_proofs WHERE proof_id = ${p.proofId} AND consumed_at IS NULL`).toHaveLength(1);
      }
      leadAnswer = 'lead';
      const s = await register();
      const made = await (
        await caller(s)
      ).developerKeys.create({
        ...ask(s.userId, 'lead', { scopes: ['trade:read', 'trade:write', 'copy:lead'] }),
        factorProof: await proof(s),
      });
      expect(made.record.scopes).toEqual(expect.arrayContaining(['copy:lead']));
      leadAnswer = 'unavailable';
      const plain = await (
        await caller(s)
      ).developerKeys.create({ ...ask(s.userId, 'reader', { scopes: ['trade:read'] }), factorProof: await proof(s) });
      expect(plain.record.scopes).toEqual(['trade:read']);
    });

    it('refuses a key that may place orders while signing is not set up, before the factor is spent', async () => {
      signingEncKey = null;
      const s = await register();
      const c = await caller(s);
      const p = await proof(s);
      await expect(
        c.developerKeys.create({ ...ask(s.userId, 'trader', { scopes: ['trade:write'] }), factorProof: p }),
      ).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('[identity.key_signing_unset]'),
      });
      expect(await keysOf(s.userId)).toHaveLength(0);
      expect(await db.sql`SELECT 1 FROM pay_step_up_proofs WHERE proof_id = ${p.proofId} AND consumed_at IS NULL`).toHaveLength(1);
    });

    it('refuses a key that may place orders while the owner signing window is blank, before the factor is spent', async () => {
      signingWindowSeconds = null;
      const s = await register();
      const c = await caller(s);
      const p = await proof(s);
      await expect(
        c.developerKeys.create({ ...ask(s.userId, 'trader', { scopes: ['trade:write'] }), factorProof: p }),
      ).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('[identity.key_signing_unset]'),
      });
      expect(await keysOf(s.userId)).toHaveLength(0);
      expect(await db.sql`SELECT 1 FROM pay_step_up_proofs WHERE proof_id = ${p.proofId} AND consumed_at IS NULL`).toHaveLength(1);
    });

    it('never leaves a key that must sign without a secret: a mint path that issues no secret does not turn signing on', async () => {
      const s = await register();
      const trader = await auth.createApiKey({
        userId: s.userId,
        name: 'legacy-trader',
        scopes: ['trade:read', 'trade:write'],
        grantorScopes: ['trade:read', 'trade:write'],
      });
      const reader = await auth.createApiKey({
        userId: s.userId,
        name: 'legacy-reader',
        scopes: ['trade:read'],
        grantorScopes: ['trade:read'],
      });
      const rows = await db.sql<Array<{ id: string; require_signature: boolean; request_signing_secret: string | null }>>`
        SELECT id, require_signature, request_signing_secret FROM api_keys WHERE id IN (${trader.id}, ${reader.id})
      `;
      expect(rows).toHaveLength(2);
      for (const row of rows)
        expect({ id: row.id, signs: row.require_signature, secret: row.request_signing_secret }).toEqual({
          id: row.id,
          signs: false,
          secret: null,
        });
      const unusable =
        await db.sql`SELECT id FROM api_keys WHERE user_id = ${s.userId} AND require_signature = true AND request_signing_secret IS NULL`;
      expect(unusable).toEqual([]);
    });

    it('refuses an account without a verified passkey with a typed code, before the factor is spent', async () => {
      passkeyRule = true;
      const s = await register();
      const c = await caller(s);
      const p = await proof(s);
      await expect(c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: p })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('[auth.passkey_missing]'),
      });
      expect(await keysOf(s.userId)).toHaveLength(0);
      expect(await db.sql`SELECT 1 FROM pay_step_up_proofs WHERE proof_id = ${p.proofId} AND consumed_at IS NULL`).toHaveLength(1);
    });

    it('lets a passkey that has not been used yet through only to a step-up that verifies it', async () => {
      passkeyRule = true;
      const s = await register();
      const c = await caller(s);
      const enrolled = { credentialId: 'cred-1', publicKey: 'pk', counter: 0 };
      await db.sql`UPDATE users SET webauthn_creds = ${db.sql.json([enrolled])} WHERE id = ${s.userId}`;
      const p = await proof(s);
      await expect(c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: p })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('[auth.passkey_verify_unavailable]'),
      });
      expect(await db.sql`SELECT 1 FROM pay_step_up_proofs WHERE proof_id = ${p.proofId} AND consumed_at IS NULL`).toHaveLength(1);
      await expect(c.developerKeys.create(ask(s.userId, 'bot-1'))).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('[auth.step_up_required]'),
      });
      expect(await keysOf(s.userId)).toHaveLength(0);
      await db.sql`UPDATE users SET webauthn_creds = ${db.sql.json([{ ...enrolled, lastVerifiedAt: '2099-01-01T00:00:00.000Z' }])} WHERE id = ${s.userId}`;
      const made = await c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: p });
      expect(made.key).toMatch(/^ifc_/);
    });

    it('refuses while the cap is blank, or not set for this verification level', async () => {
      const s = await register();
      const c = await caller(s);
      for (const blank of [null, parseApiKeyCapByTier('full=3')]) {
        caps = blank;
        await expect(c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: await proof(s) })).rejects.toMatchObject({
          code: 'PRECONDITION_FAILED',
          message: expect.stringContaining('[identity.key_cap_unset]'),
        });
        expect((await c.developerKeys.list({ limit: 50 })).cap).toEqual({ limit: null, live: 0 });
      }
      expect(await keysOf(s.userId)).toHaveLength(0);
    });

    it('refuses while no rate budget is set for a live key (no tiers, no base tier, or no per-user budget): no key is issued (J-cex-spot-15 #7)', async () => {
      const s = await register();
      const c = await caller(s);
      const tiers = (ids: string[]) =>
        parseRatePolicy(
          JSON.stringify({
            tiers: JSON.parse(
              JSON.stringify({
                tiers: [
                  { id: 'base', burst: 60, refillPerMinute: 1200 },
                  { id: 'sandbox', burst: 30, refillPerMinute: 600 },
                  { id: 'user', burst: 75, refillPerMinute: 1200 },
                ],
              }),
            ).tiers.filter((t: { id: string }) => ids.includes(t.id)),
          }),
        );
      for (const blank of [null, tiers(['sandbox', 'user']), tiers(['base', 'sandbox'])]) {
        ratePolicy = blank;
        await expect(c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: await proof(s) })).rejects.toMatchObject({
          code: 'PRECONDITION_FAILED',
          message: expect.stringContaining('[identity.rate_limits_unset]'),
        });
      }
      expect(await keysOf(s.userId)).toHaveLength(0);
      ratePolicy = TEST_RATES;
      expect((await c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: await proof(s) })).key).toMatch(/^ifc_/);
      expect(await keysOf(s.userId)).toHaveLength(1);
    });

    it('refuses the fourth live key at a cap of three; revoked and ended keys do not count', async () => {
      const s = await register();
      const c = await caller(s);
      const made = [];
      for (const name of ['a', 'b', 'c']) made.push(await c.developerKeys.create({ ...ask(s.userId, name), factorProof: await proof(s) }));
      await expect(c.developerKeys.create({ ...ask(s.userId, 'd'), factorProof: await proof(s) })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('[identity.key_cap_reached]'),
      });
      await c.apiKeys.revoke({ keyId: made[0]!.record.id });
      await db.sql`UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = ${made[1]!.record.id}`;
      await c.developerKeys.create({ ...ask(s.userId, 'd'), factorProof: await proof(s) });
      await c.developerKeys.create({ ...ask(s.userId, 'e'), factorProof: await proof(s) });
      expect((await c.developerKeys.list({ limit: 50 })).cap).toEqual({ limit: 3, live: 3 });
    });

    // Catches: a door that makes keys without asking the account's cap; no type ties a mint to the cap, and the other cases only ask the developer page.
    it('refuses the pay portal and every older key door past the cap, and lets a rotation through (#15347)', async () => {
      const s = await register();
      const c = await caller(s, undefined, ['pay:read']);
      for (const name of ['a', 'b', 'c']) await c.developerKeys.create({ ...ask(s.userId, name), factorProof: await proof(s) });
      const asked = { name: 'pos', scopes: ['pay:read'], mode: 'sandbox' as const };
      const doors = [
        async () => c.apiKeys.create({ ...asked, factorProof: await proof(s) }),
        async () => c.attribution.mint({ ...asked, factorProof: await proof(s) }),
        async () => c.mintApiKeyWithIpAllowlist({ ...asked, ips: ['203.0.113.7'], factorProof: await proof(s) }),
        async () => c.mintApiKeyWithOriginAllowlist({ ...asked, origins: ['https://example.com'], factorProof: await proof(s) }),
        async () => c.mintApiKeyWithProductScope({ ...asked, products: ['pay'], factorProof: await proof(s) }),
      ];
      for (const door of doors) {
        await expect(door()).rejects.toMatchObject({
          code: 'PRECONDITION_FAILED',
          message: expect.stringContaining('[identity.key_cap_reached]'),
        });
      }
      const [first] = await db.sql<Array<{ id: string }>>`SELECT id FROM api_keys WHERE user_id = ${s.userId} LIMIT 1`;
      await rotateApiKey(auth, db.sql, { userId: s.userId, keyId: first!.id, grantorScopes: SESSION_SCOPES });
      expect((await c.developerKeys.list({ limit: 50 })).cap).toEqual({ limit: 3, live: 3 });
      caps = null;
      await expect(doors[0]!()).rejects.toMatchObject({ message: expect.stringContaining('[identity.key_cap_unset]') });
      expect((await keysOf(s.userId)).filter((key) => !key.revoked)).toHaveLength(3);
    });

    // Catches: a rotation that leaves two live replacements after a lost reply, keeps the old key past its overlap, or is made for somebody else's key or by a key; the recorded answers replay refusals only.
    it('a key is replaced once, by its signed-in owner, and the old one ends after the overlap', async () => {
      const [s, stranger] = [await register(), await register()];
      const c = await caller(s);
      const made = await c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: await proof(s) });
      const keyId = made.record.id;
      const passkey = [{ credentialId: 'cred-1', publicKey: 'pk', counter: 0, lastVerifiedAt: '2099-01-01T00:00:00.000Z' }];
      await db.sql`UPDATE users SET webauthn_creds = ${db.sql.json(passkey)}`;
      const [asked] = await db.sql<Array<{ id: string }>>`
        INSERT INTO api_key_rotation_requests (user_id, key_id, overlap_seconds) VALUES (${s.userId}, ${keyId}, 60) RETURNING id`;
      const refuses = (call: Promise<unknown>, code: string) =>
        expect(call).rejects.toMatchObject({ message: expect.stringContaining(`[${code}]`) });
      const approve = { requestId: asked!.id };

      await refuses((await caller(stranger)).developerKeys.rotate({ keyId, overlapSeconds: 60 }), 'identity.key_not_found');
      await refuses((await caller(stranger)).developerKeys.approveRotation(approve), 'identity.rotation_request_not_found');
      await expect((await caller(s, keyId)).developerKeys.approveRotation(approve)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await refuses(c.developerKeys.rotate({ keyId, overlapSeconds: 60 }), 'auth.step_up_required');
      await refuses(c.developerKeys.rotate({ keyId, overlapSeconds: 3601 }), 'identity.key_rotate_overlap_too_long');
      rotateOverlapMaxSeconds = null;
      await refuses(c.developerKeys.rotate({ keyId, overlapSeconds: 60 }), 'identity.key_rotate_overlap_unset');
      rotateOverlapMaxSeconds = 3600;
      expect(await keysOf(s.userId)).toHaveLength(1);

      const done = await c.developerKeys.approveRotation({ ...approve, factorProof: await proof(s, keyId) });
      expect(done.key).toMatch(/^ifc_/);
      const [old] = await db.sql<Array<{ left: number }>>`
        SELECT extract(epoch FROM expires_at - now())::int AS left FROM api_keys WHERE id = ${keyId}`;
      expect(old!.left).toBeGreaterThan(0);
      expect(old!.left).toBeLessThanOrEqual(60);
      const again = await c.developerKeys.rotate({ keyId, overlapSeconds: 60, factorProof: await proof(s, keyId) });
      expect(again).toMatchObject({ replayed: true, key: null, record: { id: done.record.id } });
      expect(await keysOf(s.userId)).toHaveLength(2);
    });

    // Catches: a replacement that may do more than the key it replaces: from any address, without signing, past its end date or on the main account; or a dead key brought back.
    it('a replacement keeps every limit of the key it replaces, and a dead key gets none', async () => {
      const s = await register();
      const c = await caller(s);
      const passkey = [{ credentialId: 'cred-1', publicKey: 'pk', counter: 0, lastVerifiedAt: '2099-01-01T00:00:00.000Z' }];
      await db.sql`UPDATE users SET webauthn_creds = ${db.sql.json(passkey)}`;
      const limited = { ips: ['203.0.113.7'], expiresAt: '2099-01-01T00:00:00.000Z' };
      const made = await c.developerKeys.create({ ...ask(s.userId, 'bot-1', limited), factorProof: await proof(s) });
      const [sub] = await db.sql<Array<{ id: string }>>`
        INSERT INTO sub_accounts (parent_user_id, label) VALUES (${s.userId}, 'TEST desk') RETURNING id`;
      await db.sql`
        UPDATE api_keys SET require_signature = true, kind = 'agent', account_id = ${sub!.id} WHERE id = ${made.record.id}`;
      const limits = async (id: string) =>
        (
          await db.sql`
            SELECT scopes, ip_allowlist, expires_at, require_signature, kind, account_id, product_scopes FROM api_keys WHERE id = ${id}`
        )[0];
      const before = await limits(made.record.id);
      const done = await c.developerKeys.rotate({
        keyId: made.record.id,
        overlapSeconds: 0,
        factorProof: await proof(s, made.record.id),
      });
      expect(await limits(done.record.id)).toEqual(before);
      expect(done.signingSecret).toEqual(expect.any(String));

      const ended = done.record.id;
      await db.sql`UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = ${ended}`;
      await expect(c.developerKeys.rotate({ keyId: ended, overlapSeconds: 0, factorProof: await proof(s, ended) })).rejects.toMatchObject({
        message: expect.stringContaining('[identity.key_not_live]'),
      });
    });

    // Catches: a rotation or an update that turns a sandbox key, which moves no real money, into a live one.
    it('keeps a rotated sandbox key in its sandbox, and never lets a key change its environment', async () => {
      const s = await register();
      const c = await caller(s, undefined, ['pay:read']);
      const made = await c.apiKeys.create({ name: 'pos', scopes: ['pay:read'], mode: 'sandbox', factorProof: await proof(s) });
      const [box] = await db.sql<Array<{ id: string }>>`
        INSERT INTO developer_sandboxes (user_id, name, request_id) VALUES (${s.userId}, 'development', 'request-1') RETURNING id`;
      await db.sql`INSERT INTO developer_sandbox_keys (api_key_id, sandbox_id) VALUES (${made.id}, ${box!.id})`;
      const rotated = await rotateApiKey(auth, db.sql, { userId: s.userId, keyId: made.id, grantorScopes: ['pay:read'] });
      expect(rotated.mode).toBe('sandbox');
      const modeOf = async (id: string) => (await db.sql<Array<{ mode: string }>>`SELECT mode FROM api_keys WHERE id = ${id}`)[0]?.mode;
      expect(await modeOf(rotated.id)).toBe('sandbox');
      expect(await db.sql`SELECT sandbox_id FROM developer_sandbox_keys WHERE api_key_id = ${rotated.id}`).toEqual([
        { sandbox_id: box!.id },
      ]);
      await expect(db.sql`UPDATE api_keys SET mode = 'live' WHERE id = ${rotated.id}`).rejects.toThrow(/environment/);
      expect(await modeOf(rotated.id)).toBe('sandbox');
    });

    it('lets only one of two creates racing for the last place through', async () => {
      const s = await register();
      const c = await caller(s);
      caps = parseApiKeyCapByTier('none=1');
      const [p1, p2] = [await proof(s), await proof(s)];
      const results = await Promise.allSettled([
        c.developerKeys.create({ ...ask(s.userId, 'x'), factorProof: p1 }),
        c.developerKeys.create({ ...ask(s.userId, 'y'), factorProof: p2 }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(String(refused.reason.message)).toContain('[identity.key_cap_reached]');
      expect(await keysOf(s.userId)).toHaveLength(1);
    });

    it('makes one key when the same request id arrives twice at once', async () => {
      for (let round = 0; round < 8; round += 1) {
        const s = await register();
        const c = await caller(s);
        const asked = ask(s.userId, 'bot-1');
        const [p1, p2] = [await proof(s), await proof(s)];
        const results = await Promise.all([
          c.developerKeys.create({ ...asked, factorProof: p1 }),
          c.developerKeys.create({ ...asked, factorProof: p2 }),
        ]);
        expect(results.filter((r) => r.key !== null)).toHaveLength(1);
        expect(results[0]!.record.id).toBe(results[1]!.record.id);
        expect(await keysOf(s.userId)).toHaveLength(1);
      }
    });

    it('lets only one of two different requests for the same name through', async () => {
      const s = await register();
      const c = await caller(s);
      const [p1, p2] = [await proof(s), await proof(s)];
      const results = await Promise.allSettled([
        c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: p1 }),
        c.developerKeys.create({ ...ask(s.userId, 'BOT-1', { scopes: ['trade:read', 'trade:write'] }), factorProof: p2 }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(String(refused.reason.message)).toContain('[identity.key_name_taken]');
      expect(await keysOf(s.userId)).toHaveLength(1);
    });

    it('frees the name of a key that has ended', async () => {
      const s = await register();
      const c = await caller(s);
      const made = await c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: await proof(s) });
      await db.sql`UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = ${made.record.id}`;
      const again = await c.developerKeys.create({ ...ask(s.userId, 'bot-1', { scopes: ['trade:write'] }), factorProof: await proof(s) });
      expect(again.key).toMatch(/^ifc_/);
    });

    it('refuses an API key or a sub-account caller on every door', async () => {
      const s = await register();
      const c = await caller(s);
      const made = await c.developerKeys.create({ ...ask(s.userId, 'bot-1'), factorProof: await proof(s) });
      const asKey = await caller(s, made.record.id);
      for (const call of [
        () => asKey.developerKeys.create({ ...ask(s.userId, 'bot-2'), factorProof: { proofId: randomUUID() } }),
        () => asKey.developerKeys.list({ limit: 50 }),
        () => asKey.developerKeys.scopes(),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining('[identity.delegated_refused]') });
      }
      expect(await keysOf(s.userId)).toHaveLength(1);
    });

    it('describes the scopes a key may hold, and why withdraw never can', async () => {
      const s = await register();
      const { scopes } = await (await caller(s)).developerKeys.scopes();
      expect(scopes).toContainEqual({ scope: 'trade:read', access: 'read', onKey: true, blockedBy: null });
      expect(scopes).toContainEqual({ scope: 'trade:write', access: 'write', onKey: true, blockedBy: null });
      expect(scopes).toContainEqual({ scope: 'trade:withdraw', access: 'write', onKey: false, blockedBy: 'interactive_only' });
      expect(scopes.some((entry) => entry.scope.startsWith('admin:'))).toBe(false);
    });
  });
}

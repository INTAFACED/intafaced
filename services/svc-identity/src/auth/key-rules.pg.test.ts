import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { partial } from '@intafaced/service-kit/testing';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { listApiKeyCalls, recordApiKeyCall } from './api-key-calls.js';
import { installApiKeyRequestSignExchange, requestSignAls, issueSigningSecret, sealSigningSecret } from './api-key-request-sign.js';
import { RankService } from '../rank/rank-service.js';
import { createLimitRequest, parseRatePolicy, reviewLimitRequest } from './api-rate-limits.js';
import { AuthService } from './auth-service.js';
import { createDeveloperKey, parseApiKeyCapByTier, type DeveloperKeysDeps } from './developer-keys.js';
import { hashToken } from './passwords.js';
import { revokeAllApiKeys } from './revoke-all-api-keys.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));
const POLICY = parseRatePolicy(
  JSON.stringify({
    tiers: [
      { id: 'base', burst: 60, refillPerMinute: 1200 },
      { id: 'user', burst: 120, refillPerMinute: 2400 },
    ],
    grantCeilingPerMinute: 6000,
  }),
);

const db: TestDatabase = await createTestDatabase({ service: 'identity', migrations });
afterAll(() => db.drop());

const person = async (): Promise<string> => {
  const id = randomUUID();
  const handle = `k${id.replaceAll('-', '').slice(0, 16)}`;
  await db.sql`INSERT INTO users (id, handle, email, password_hash)
    VALUES (${id}, ${handle}, ${`${handle}@example.com`}, 'test-password-hash')`;
  return id;
};
const keyOf = async (userId: string): Promise<string> => {
  const id = randomUUID();
  await db.sql`INSERT INTO api_keys (id, user_id, name, key_hash, key_prefix, scopes)
    VALUES (${id}, ${userId}, ${`TEST key ${id.slice(0, 8)}`}, ${`hash:${id}`}, 'fixture', ${['trade:read']})`;
  return id;
};

// Catches: a second reviewer overturning a decided request for a higher limit, or a person deciding their own; only a browser walk decided one twice.
it('a request for a higher limit is decided once, and never by the person who asked', async () => {
  const [owner, reviewer] = [await person(), await person()];
  const keyId = await keyOf(owner);
  const asked = await createLimitRequest(db.sql, POLICY, owner, {
    requestId: randomUUID(),
    keyId,
    askedPerMinute: 3000,
    spikeStartsOn: null,
    spikeEndsOn: null,
    note: 'TEST more calls',
  });
  const decide = (actor: string, decision: { decision: 'grant'; grantedPerMinute: number } | { decision: 'refuse' }) =>
    reviewLimitRequest(db.sql, POLICY, actor, { id: asked.id, reason: 'TEST reason', ...decision } as never);

  await expect(decide(owner, { decision: 'grant', grantedPerMinute: 3000 })).rejects.toMatchObject({ code: 'identity.limit_review_own' });
  await decide(reviewer, { decision: 'refuse' });
  await expect(decide(reviewer, { decision: 'grant', grantedPerMinute: 3000 })).rejects.toMatchObject({
    code: 'identity.limit_request_decided',
  });
  const [key] = await db.sql<
    Array<{ granted: number | null }>
  >`SELECT rate_refill_per_minute_granted AS granted FROM api_keys WHERE id = ${keyId}`;
  expect(key!.granted).toBeNull();
});

// Catches: a sub-account's key made for somebody else's sub-account, or while nobody has set how many it may hold.
it('a key for a sub-account needs an own sub-account and a published number of keys', async () => {
  const [owner, other] = [await person(), await person()];
  const account = async (userId: string) => {
    const id = randomUUID();
    await db.sql`INSERT INTO sub_accounts (id, parent_user_id, label) VALUES (${id}, ${userId}, ${`Part ${id.slice(0, 8)}`})`;
    return id;
  };
  const make = (accountId: string, portfolioKeyCap: number | null) =>
    createDeveloperKey(
      partial<DeveloperKeysDeps>({
        sql: db.sql,
        kycTier: async () => 'none',
        capByTier: parseApiKeyCapByTier('none=3'),
        ratePolicy: POLICY,
        portfolioKeyCap,
        mayMint: async () => {
          throw new Error('every check passed');
        },
      }),
      { userId: owner, sid: randomUUID(), scopes: ['trade:read'] },
      { requestId: randomUUID(), name: 'TEST desk key', scopes: ['trade:read'], accountId } as never,
    );
  const mine = await account(owner);
  await expect(make(mine, null)).rejects.toMatchObject({ code: 'identity.portfolio_key_cap_unset' });
  await expect(make(await account(other), 1)).rejects.toMatchObject({ code: 'identity.key_account_denied' });
  await expect(make(mine, 1)).rejects.toThrow('every check passed');
});

// Catches: a key that goes on trading after its last day, after it was switched off, or after the sub-account it belongs to was closed.
it('a key opens the account only until its last day, while it is on and while its sub-account is open', async () => {
  const bus = new MemoryEventBus('svc-identity');
  const auth = new AuthService(db.sql, bus, new RankService(db.sql, bus), {
    secret: 'a-key-rules-test-secret-that-is-long-enough',
    issuer: 'intafaced',
    audience: 'intafaced.api',
    accessTtlSeconds: 900,
    refreshTtlSeconds: 2_592_000,
  });
  const owner = await person();
  const part = randomUUID();
  await db.sql`INSERT INTO sub_accounts (id, parent_user_id, label) VALUES (${part}, ${owner}, 'Part')`;
  const secret = `test-key-${randomUUID()}`;
  const id = await keyOf(owner);
  await db.sql`UPDATE api_keys SET key_hash = ${hashToken(secret)}, account_id = ${part}, expires_at = now() + interval '1 hour' WHERE id = ${id}`;
  const opens = () => auth.exchangeApiKey(secret);
  await expect(opens()).resolves.toMatchObject({ userId: owner, keyId: id });

  await db.sql`UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = ${id}`;
  await expect(opens()).rejects.toMatchObject({ code: 'auth.api_key_expired' });
  await db.sql`UPDATE api_keys SET expires_at = NULL WHERE id = ${id}`;
  await expect(opens()).resolves.toMatchObject({ keyId: id });

  await db.sql`UPDATE sub_accounts SET revoked = true WHERE id = ${part}`;
  await expect(opens()).rejects.toMatchObject({ code: 'auth.api_key_revoked' });
  await db.sql`UPDATE sub_accounts SET revoked = false WHERE id = ${part}`;
  await db.sql`UPDATE api_keys SET revoked = true WHERE id = ${id}`;
  await expect(opens()).rejects.toMatchObject({ code: 'auth.api_key_revoked' });
});

// Catches: one person switching off all the keys of another.
it('nobody revokes the keys of another person', async () => {
  const [owner, stranger] = [await person(), await person()];
  const keyId = await keyOf(owner);
  await expect(revokeAllApiKeys(db.sql, stranger, owner)).resolves.toEqual({ userId: owner, revoked: 0 });
  const revoked = async () => (await db.sql<Array<{ revoked: boolean }>>`SELECT revoked FROM api_keys WHERE id = ${keyId}`)[0]!.revoked;
  expect(await revoked()).toBe(false);
  await expect(revokeAllApiKeys(db.sql, owner, owner)).resolves.toEqual({ userId: owner, revoked: 1 });
  expect(await revoked()).toBe(true);
});

// Catches: a key that must sign its calls working for an unsigned, changed, repeated, old or future-dated one; svc-edge's signing test runs a copy of this check that nothing calls.
it('a key that signs its calls is refused for an unsigned, changed, repeated, stale or future call, and while no time window is set', async () => {
  const owner = await person();
  const keyId = await keyOf(owner);
  const key = `TEST-${keyId}`;
  const seal = randomBytes(32);
  const signingSecret = issueSigningSecret();
  await db.sql`
    UPDATE api_keys SET key_hash = ${hashToken(key)}, require_signature = true, request_signing_secret = ${sealSigningSecret(seal, signingSecret)}
    WHERE id = ${keyId}`;
  const doorWith = (windowSeconds: number | null) => {
    const auth = partial<AuthService>({ exchangeApiKey: (async () => ({ userId: owner })) as never });
    installApiKeyRequestSignExchange(auth, db.sql, seal, windowSeconds);
    return auth;
  };
  const door = doorWith(60);
  const now = Math.floor(Date.now() / 1000);
  const signed = (at = now, nonce: string = randomUUID()) => {
    const call = { method: 'POST', path: '/api/v1/trade/orders', timestamp: String(at), nonce };
    const bodyHash = createHash('sha256').update('{"quantity":"1"}').digest('hex');
    const text = ['INTAFACED-REQ-V1', call.method, call.path, call.timestamp, call.nonce, bodyHash].join('\n');
    return { ...call, bodyHash, signature: createHmac('sha256', signingSecret).update(text).digest('hex') };
  };
  const send = (call: ReturnType<typeof signed> | undefined, auth = door) => requestSignAls.run(call, () => auth.exchangeApiKey(key));

  const good = signed();
  await expect(send(good)).resolves.toMatchObject({ userId: owner, requireSignature: true });
  await expect(send(good)).rejects.toMatchObject({ code: 'auth.request_replay' });
  await expect(send(undefined)).rejects.toMatchObject({ code: 'auth.request_unsigned' });
  const changed = { ...signed(), bodyHash: createHash('sha256').update('{"quantity":"9"}').digest('hex') };
  await expect(send(changed)).rejects.toMatchObject({ code: 'auth.request_tampered' });
  await expect(send(signed(now - 600))).rejects.toMatchObject({ code: 'auth.request_stale' });
  await expect(send(signed(now + 600))).rejects.toMatchObject({ code: 'auth.request_future' });
  await expect(send(signed(), doorWith(null))).rejects.toMatchObject({ code: 'auth.request_window_unset' });
});

// Catches: one person reading the calls another person's key made; the types know only a key id, and the replay of recorded answers holds no calls.
it("a key's list of calls opens only for its owner", async () => {
  const [owner, stranger] = [await person(), await person()];
  const keyId = await keyOf(owner);
  await recordApiKeyCall(db.sql, {
    requestId: randomUUID(),
    keyHash: `hash:${keyId}`,
    method: 'GET',
    path: '/api/v1/trade/orders',
    status: 200,
    clientIp: '203.0.113.7',
    at: '2026-06-01T00:00:00.000Z',
  });
  await expect(listApiKeyCalls(db.sql, stranger, { keyId, limit: 10 })).rejects.toMatchObject({ code: 'identity.key_not_found' });
  await expect(listApiKeyCalls(db.sql, owner, { keyId, limit: 10 })).resolves.toMatchObject({ total: 1 });
});

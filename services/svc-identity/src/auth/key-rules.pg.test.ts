import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { partial } from '@intafaced/service-kit/testing';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { createLimitRequest, parseRatePolicy, reviewLimitRequest } from './api-rate-limits.js';
import { createDeveloperKey, parseApiKeyCapByTier, type DeveloperKeysDeps } from './developer-keys.js';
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

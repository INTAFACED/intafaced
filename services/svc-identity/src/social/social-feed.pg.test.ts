/**
 * The desk's Social feed against Postgres (intafaced issue 14557), through the `social` router as the app calls it: a person
 * who has not joined is refused; a joined person posts and reads everyone joined, newest first; the same post sent again is
 * one post; a private profile shows no name; an API key is refused.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { socialPostRequestId } from '@intafaced/contracts/identity-social-procedures';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { createSocialFeedRouter } from '../social-feed-router.js';
import { SocialFeedService } from './social-feed.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const authConfig = {
  secret: 'an-identity-social-feed-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const SESSION = '44444444-4444-4444-8444-444444444444';
const ADA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

if (!(await postgresAvailable(URL))) {
  describe.skip('the Social feed (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_social_feed',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const r = createSocialFeedRouter(new SocialFeedService(db.sql));

  async function as(userId: string, apiKey = false) {
    const { token } = await issueAccessToken(
      {
        userId,
        sessionId: SESSION,
        scopes: ['identity:read', 'identity:write'],
        tier: 'none',
        mfa: false,
        ...(apiKey ? { apiKeyId: 'key-1' } : {}),
      },
      authConfig,
    );
    const ctx: Context = { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'r' };
    return r.createCaller(ctx);
  }
  async function person(id: string, handle: string, social: Record<string, boolean> | null, displayName?: string) {
    await db.sql`INSERT INTO users (id, handle, email, password_hash) VALUES (${id}, ${handle}, ${`${handle}@example.com`}, 'x')`;
    if (displayName) await db.sql`INSERT INTO profiles (user_id, display_name) VALUES (${id}, ${displayName})`;
    if (social)
      await db.sql`INSERT INTO user_preferences (user_id, namespace, value, version) VALUES (${id}, 'social.settings', ${db.sql.json(social)}, 1)`;
  }
  const post = async (userId: string, body: string, seen = 0) =>
    (await as(userId)).social.post({ body, clientRequestId: socialPostRequestId(userId, seen, body) });

  beforeEach(async () => {
    await db.truncateAll();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('the Social feed', () => {
    it('refuses a person who has not joined, to read or to post, and writes nothing', async () => {
      await person(ADA, 'ada_l', null);
      await person(BO, 'bob_b', { joined: false });
      await expect((await as(ADA)).social.feed({})).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { code: 'identity.social_not_joined' },
      });
      await expect(post(BO, 'hello')).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'identity.social_not_joined' } });
      expect(await db.sql`SELECT 1 FROM social_posts`).toHaveLength(0);
    });

    it('a joined person posts and every joined person reads it, newest first, named by display name or handle', async () => {
      await person(ADA, 'ada_l', { joined: true }, 'Ada L');
      await person(BO, 'bob_b', { joined: true });
      const first = await post(ADA, '  First post  ');
      expect(first).toMatchObject({ author: 'Ada L', mine: true, body: 'First post' });
      await post(BO, 'Second');
      const seenByBo = await (await as(BO)).social.feed({});
      expect(seenByBo.posts.map((p) => [p.body, p.author, p.mine])).toEqual([
        ['Second', 'bob_b', true],
        ['First post', 'Ada L', false],
      ]);
    });

    it('the same post sent again is one post; the same key with other words is refused', async () => {
      await person(ADA, 'ada_l', { joined: true });
      const key = socialPostRequestId(ADA, 0, 'Once');
      const a = await (await as(ADA)).social.post({ body: 'Once', clientRequestId: key });
      const b = await (await as(ADA)).social.post({ body: 'Once', clientRequestId: key });
      expect(b.id).toBe(a.id);
      await expect((await as(ADA)).social.post({ body: 'Other', clientRequestId: key })).rejects.toMatchObject({
        code: 'CONFLICT',
        cause: { code: 'identity.social_post_conflict' },
      });
      expect(await db.sql`SELECT 1 FROM social_posts`).toHaveLength(1);
    });

    it('a private profile shows no name; a member who left is not read', async () => {
      await person(ADA, 'ada_l', { joined: true, privateProfile: true }, 'Ada L');
      await person(BO, 'bob_b', { joined: true });
      await person(CY, 'cyd_c', { joined: true });
      await post(ADA, 'From a private member');
      await post(CY, 'Then I left');
      await db.sql`UPDATE user_preferences SET value = ${db.sql.json({})} WHERE user_id = ${CY}`;
      const feed = await (await as(BO)).social.feed({});
      expect(feed.posts.map((p) => [p.body, p.author])).toEqual([['From a private member', null]]);
    });

    it('refuses an empty or too long post, and an API key', async () => {
      await person(ADA, 'ada_l', { joined: true });
      await expect(post(ADA, '   ')).rejects.toMatchObject({ code: 'BAD_REQUEST', cause: { code: 'identity.social_post_invalid' } });
      await expect(post(ADA, 'x'.repeat(501))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'identity.social_post_invalid' },
      });
      await expect((await as(ADA, true)).social.feed({})).rejects.toMatchObject({ cause: { code: 'identity.social_delegated' } });
      expect(await db.sql`SELECT 1 FROM social_posts`).toHaveLength(0);
    });
  });
}

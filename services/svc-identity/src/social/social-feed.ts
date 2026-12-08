/**
 * The desk's Social feed (intafaced issue 14557). A person who joined Social (`social.settings`.joined, kept by the preferences
 * door) reads the newest posts of everyone still joined, and writes their own plain-text posts. A member who keeps a private
 * profile is shown without a name. A post's `client_request_id` is its business key: the same key again answers the post
 * already written, and the same key with other words is refused. Nothing here moves money or is read by an authorisation.
 */
import type { Sql } from 'postgres';
import { z } from 'zod';
import { SOCIAL_FEED_LIMIT, SOCIAL_POST_MAX, type SocialFeed, type SocialPost } from '@intafaced/contracts/identity-social-procedures';
import { SOCIAL_SETTINGS_NAMESPACE } from '../preferences/social-settings.js';

export type SocialRefusal =
  'identity.social_not_joined' | 'identity.social_delegated' | 'identity.social_post_invalid' | 'identity.social_post_conflict';

const COPY: Readonly<Record<SocialRefusal, string>> = {
  'identity.social_not_joined': 'Join Social with your account first.',
  'identity.social_delegated': 'Social is for the person signed in, not an API key or a sub-account.',
  'identity.social_post_invalid': `A post is 1 to ${SOCIAL_POST_MAX} characters.`,
  'identity.social_post_conflict': 'This post was already sent with other words. Nothing new was posted.',
};

export class SocialFeedError extends Error {
  constructor(readonly code: SocialRefusal) {
    super(COPY[code]);
    this.name = 'SocialFeedError';
  }
}

export interface SocialPrincipal {
  userId: string;
  kid?: string | null;
  sub_account?: string | null;
}

const PostRow = z.object({
  id: z.string(),
  author_id: z.string(),
  body: z.string(),
  created_at: z.date(),
  display_name: z.string().nullable(),
  handle: z.string().nullable(),
  private_profile: z.boolean().nullable(),
});
type PostRow = z.infer<typeof PostRow>;

const JoinedRow = z.object({ joined: z.boolean().nullable() });

function postOf(row: PostRow, userId: string): SocialPost {
  const name = row.private_profile === true ? null : row.display_name?.trim() || row.handle || null;
  return { id: row.id, author: name, mine: row.author_id === userId, body: row.body, createdAt: row.created_at.toISOString() };
}

export class SocialFeedService {
  constructor(private readonly sql: Sql) {}

  async feed(principal: SocialPrincipal): Promise<SocialFeed> {
    const userId = await this.joined(principal);
    const rows = PostRow.array().parse(
      await this.sql`
        SELECT p.id, p.author_id, p.body, p.created_at, pr.display_name, u.handle::text AS handle,
               (sp.value->>'privateProfile')::boolean AS private_profile
          FROM social_posts p
          JOIN users u ON u.id = p.author_id
          JOIN user_preferences sp ON sp.user_id = p.author_id AND sp.namespace = ${SOCIAL_SETTINGS_NAMESPACE}
          LEFT JOIN profiles pr ON pr.user_id = p.author_id
         WHERE (sp.value->>'joined')::boolean IS TRUE
         ORDER BY p.created_at DESC, p.id DESC
         LIMIT ${SOCIAL_FEED_LIMIT}`,
    );
    return { posts: rows.map((row) => postOf(row, userId)) };
  }

  async post(principal: SocialPrincipal, input: { body: string; clientRequestId: string }): Promise<SocialPost> {
    const userId = await this.joined(principal);
    const body = input.body.trim();
    const key = input.clientRequestId.trim();
    if (body.length < 1 || [...body].length > SOCIAL_POST_MAX || key.length < 1 || key.length > 200) {
      throw new SocialFeedError('identity.social_post_invalid');
    }
    // One statement: a retry of the same key, even racing the first, lands on the row the first wrote.
    await this.sql`
      INSERT INTO social_posts (author_id, body, client_request_id)
      VALUES (${userId}, ${body}, ${key})
      ON CONFLICT (author_id, client_request_id) DO NOTHING`;
    const [row] = PostRow.array().parse(
      await this.sql`
        SELECT p.id, p.author_id, p.body, p.created_at, pr.display_name, u.handle::text AS handle,
               (sp.value->>'privateProfile')::boolean AS private_profile
          FROM social_posts p
          JOIN users u ON u.id = p.author_id
          LEFT JOIN user_preferences sp ON sp.user_id = p.author_id AND sp.namespace = ${SOCIAL_SETTINGS_NAMESPACE}
          LEFT JOIN profiles pr ON pr.user_id = p.author_id
         WHERE p.author_id = ${userId} AND p.client_request_id = ${key}`,
    );
    if (!row) throw new Error('social post neither written nor found');
    if (row.body !== body) throw new SocialFeedError('identity.social_post_conflict');
    return postOf(row, userId);
  }

  /** The caller, if they are a person (no API key, no sub-account) who joined Social. */
  private async joined(principal: SocialPrincipal): Promise<string> {
    if (principal.kid || principal.sub_account) throw new SocialFeedError('identity.social_delegated');
    const userId = principal.userId.toLowerCase();
    const [row] = JoinedRow.array().parse(
      await this.sql`
        SELECT (value->>'joined')::boolean AS joined FROM user_preferences
         WHERE user_id = ${userId} AND namespace = ${SOCIAL_SETTINGS_NAMESPACE}`,
    );
    if (row?.joined !== true) throw new SocialFeedError('identity.social_not_joined');
    return userId;
  }
}

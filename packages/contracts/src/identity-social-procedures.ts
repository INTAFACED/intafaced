import { z } from 'zod';
import { defineProcedure } from './procedure.js';

/**
 * svc-identity `social.*`: the desk's Social feed (the redesign's S19, intafaced issue 14557). People who joined Social
 * (`social.settings`.joined) read the newest posts of everyone who joined, and write their own. A post is plain text; a
 * member whose profile is private is shown without a name. Nothing here moves money or is read by an authorisation.
 */

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

/** The longest post, in characters. */
export const SOCIAL_POST_MAX = 500;
/** How many posts the feed reads, newest first. */
export const SOCIAL_FEED_LIMIT = 50;

export const socialPostSchema = z
  .object({
    id: z.string().guid(),
    /** The author's display name or handle; null when the author keeps a private profile or has set neither. */
    author: z.string().nullable(),
    /** Whether the caller wrote it. */
    mine: z.boolean(),
    body: z.string().min(1).max(SOCIAL_POST_MAX),
    createdAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type SocialPost = z.infer<typeof socialPostSchema>;

export const socialFeedSchema = z.object({ posts: z.array(socialPostSchema).max(SOCIAL_FEED_LIMIT) }).strict();
export type SocialFeed = z.infer<typeof socialFeedSchema>;

const refusals = {
  'identity.social_not_joined': 'FORBIDDEN',
  'identity.social_delegated': 'FORBIDDEN',
} as const;

/** The newest posts of people who joined Social. Refused to a person who has not joined; an API key or a sub-account is refused before it runs. */
export const IDENTITY_SOCIAL_FEED = defineProcedure({
  ...base,
  name: 'identity.social.feed',
  kind: 'query',
  path: 'social.feed',
  access: { caller: 'person' },
  refusals,
  input: z.object({}).strict().optional(),
  output: socialFeedSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

/**
 * Post to Social. `clientRequestId` is the business key of this post (`socialPostRequestId`): the same key again answers the
 * same post and writes nothing; the same key with other words is refused.
 */
export const IDENTITY_SOCIAL_POST = defineProcedure({
  ...base,
  name: 'identity.social.post',
  kind: 'mutation',
  path: 'social.post',
  access: { caller: 'person' },
  refusals: {
    ...refusals,
    'identity.social_post_invalid': 'BAD_REQUEST',
    'identity.social_post_conflict': 'CONFLICT',
  },
  input: z
    .object({
      // Wide wire bound only; the service trims it and answers identity.social_post_invalid when empty or too long.
      body: z.string().max(SOCIAL_POST_MAX * 4),
      clientRequestId: z.string().min(1).max(200),
    })
    .strict(),
  output: socialPostSchema,
  samples: [
    { verdict: 'accept', input: { body: 'Hello', clientRequestId: 'social-post:u:0:5' } },
    { verdict: 'refuse', input: { body: 'Hello' } },
  ],
});

/**
 * The business key of a person's next post: who, how many posts of theirs the feed showed when they wrote it, and the words.
 * Sending the same draft again reuses it; their next post, read back into the feed, takes the next number.
 */
export function socialPostRequestId(userId: string, ownPostsSeen: number, body: string): string {
  let hash = 0;
  for (const ch of body.trim()) hash = (Math.imul(hash, 31) + (ch.codePointAt(0) ?? 0)) >>> 0;
  return `social-post:${userId.toLowerCase()}:${ownPostsSeen}:${hash.toString(36)}`;
}

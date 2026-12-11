import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const SOCIAL_POST_MAX = 500;
export const SOCIAL_FEED_LIMIT = 50;

export const socialPostSchema = z
  .object({
    id: z.string().guid(),
    author: z.string().nullable(),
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

export function socialPostRequestId(userId: string, ownPostsSeen: number, body: string): string {
  let hash = 0;
  for (const ch of body.trim()) hash = (Math.imul(hash, 31) + (ch.codePointAt(0) ?? 0)) >>> 0;
  return `social-post:${userId.toLowerCase()}:${ownPostsSeen}:${hash.toString(36)}`;
}

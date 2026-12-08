import { router, TRPCError } from '@intafaced/contracts/trpc';
import { IDENTITY_SOCIAL_FEED, IDENTITY_SOCIAL_POST } from '@intafaced/contracts/identity-social-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';
import { SocialFeedError, type SocialFeedService } from './social/social-feed.js';
import { toTrpcError } from './router.js';

/** A person who has not joined, or an API key or sub-account, is 403; a post out of bounds 400; a reused key with other words 409. */
function mapError(err: unknown): never {
  if (err instanceof SocialFeedError) {
    const code =
      err.code === 'identity.social_post_invalid' ? 'BAD_REQUEST' : err.code === 'identity.social_post_conflict' ? 'CONFLICT' : 'FORBIDDEN';
    throw new TRPCError({ code, message: err.message, cause: err });
  }
  throw toTrpcError(err);
}

/** Top-level `social`: the desk's Social feed (intafaced issue 14557). `feed` reads the newest posts; `post` writes one. */
export function createSocialFeedRouter(social: SocialFeedService) {
  return router({
    social: router({
      feed: mountRecord(
        IDENTITY_SOCIAL_FEED,
        async ({ ctx }) => {
          try {
            return await social.feed(ctx.principal);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      post: mountRecord(
        IDENTITY_SOCIAL_POST,
        async ({ ctx, input }) => {
          try {
            return await social.post(ctx.principal, input);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
    }),
  });
}

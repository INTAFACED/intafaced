import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createSupportRouter } from './router.js';
import { SupportService } from './support-service.js';

/**
 * J-support-public-20 #5: a reply or a staff-only note that holds a card number or a recovery phrase is refused by its
 * code through the router, from the customer and from the desk, and no comment is stored.
 */

const authConfig = {
  secret: 'a-support-comment-secrets-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const SESSION = '66666666-6666-4666-8666-666666666666';
const CUSTOMER_SCOPES = ['support:read', 'support:write'];

async function ctx(userId: string, scopes: string[]): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-comment-secrets' };
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (err: { message?: string; code?: string }) => err.message?.split(' ')[0] ?? err.code,
  );

const CARD = 'TEST my card is 4111 1111 1111 1111';
const PHRASE = 'TEST abandon ability able about above absent absorb abstract absurd abuse access accident';

describe('a comment holding a secret is refused and nothing is stored', () => {
  it('refuses an article feedback comment holding one, and keeps no vote and opens no request (#10355)', async () => {
    const support = new SupportService(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      null,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      null,
      { feedbackRateLimit: 10, feedbackRateWindowSeconds: 3600 },
    );
    await support.publishKb({
      id: 'kb-secret',
      titleKey: 'support.kb.kb-secret.title',
      bodyKey: 'support.kb.kb-secret.body',
      baseRevision: 0,
    });
    const customer = createSupportRouter(support).createCaller(await ctx(CUSTOMER, CUSTOMER_SCOPES));
    for (const comment of [CARD, PHRASE])
      expect(
        await code(
          customer.kbFeedback({ id: 'kb-secret', helpful: false, comment, openRequest: true, clientRequestId: `fb:${comment.length}` }),
        ),
      ).toBe('support.comment_secret_refused');
    expect(await customer.listMine({ limit: 50 })).toHaveLength(0);
    expect(await support.kbFeedbackSummary({ limit: 10 })).toEqual([]);
  });
});

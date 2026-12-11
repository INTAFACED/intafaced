import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { router } from '@intafaced/contracts/trpc';
import type { SupportChat } from './chat.js';
import { chatProcedures } from './chat-router.js';
import { mapError } from './router.js';

/**
 * A signed caller without `support:write` on a customer chat door is refused 403 FORBIDDEN with `scope.denied`,
 * as the scoped doors refuse it, never a 500. The chat is never reached.
 */

const USER = '11111111-1111-4111-8111-111111111111';
const SESSION_ID = '33333333-3333-4333-8333-333333333333';
const ACCESS = `${'a'.repeat(42)}A`;

// Every member of this chat throws, so a door that reaches the chat fails the test.
const unreached = new Proxy({} as SupportChat, {
  get: () => () => {
    throw new Error('the chat was reached');
  },
});

const authConfig = {
  secret: 'a-support-chat-scope-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const { token } = await issueAccessToken({ userId: USER, sessionId: SESSION_ID, scopes: [], tier: 'none', mfa: true }, authConfig);
const ctx: Context = { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-chat-scope' };
const caller = router(chatProcedures(unreached, mapError)).createCaller(ctx);

const doors: Array<[string, () => Promise<unknown>]> = [
  ['chatSend', () => caller.chatSend({ sessionId: SESSION_ID, accessToken: ACCESS, clientMessageId: 'chat-send-1', body: 'hi' })],
  ['chatPoll', () => caller.chatPoll({ sessionId: SESSION_ID, accessToken: ACCESS, after: 0 })],
  ['chatClose', () => caller.chatClose({ sessionId: SESSION_ID, accessToken: ACCESS })],
  ['chatContinueByEmail', () => caller.chatContinueByEmail({ sessionId: SESSION_ID, accessToken: ACCESS })],
];

describe('customer chat doors refuse a token without support:write', () => {
  it.each(doors)('%s answers FORBIDDEN scope.denied', async (_door, call) => {
    const err = await call().then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 'FORBIDDEN', message: 'Scope "support:write" is required', cause: { code: 'scope.denied' } });
  });
});

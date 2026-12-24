import { AuthError, verifyAccessToken, type Principal, type TokenConfig } from '@intafaced/auth';
import type { EdgeLimit, RouteCost } from '@intafaced/contracts/api-rate-limits';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { KeyCounts } from './rate-bucket.js';
import { AuthorityUnavailableError, sendAuthorityUnavailable } from './session-live.js';

const RATE_COSTS_PATH = '/api/edge/rate-limits/costs' as const;
const KEY_USAGE_PATH = '/api/edge/rate-limits/keys/:keyId/usage' as const;
const ACCOUNT_USAGE_PATH = '/api/edge/rate-limits/usage' as const;

const KEY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface RateLimitsDoorDeps {
  readonly tokens: TokenConfig;
  readonly sessionLive: (principal: Principal) => Promise<void>;
  readonly buckets: KeyCounts;
  readonly costs: readonly RouteCost[];
  readonly edgeLimit: EdgeLimit;
  readonly now?: () => number;
}

function bearer(header: string | undefined): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return match?.[1] ?? null;
}

function refuse(reply: FastifyReply, err: AuthError | AuthorityUnavailableError): FastifyReply {
  reply.header('cache-control', 'no-store');
  if (err instanceof AuthorityUnavailableError) return sendAuthorityUnavailable(reply);
  return reply.code(401).send({ error: err.message, code: err.code });
}

export function registerRateLimitsDoor(app: FastifyInstance, deps: RateLimitsDoorDeps): void {
  const clock = deps.now ?? Date.now;

  app.get(RATE_COSTS_PATH, async (_req, reply) =>
    reply
      .code(200)
      .header('cache-control', 'no-store')
      .send({ asOf: new Date(clock()).toISOString(), costs: deps.costs, edgeLimit: deps.edgeLimit }),
  );

  async function signedIn(
    header: string | undefined,
    words: string,
  ): Promise<Principal | { refused: AuthError | AuthorityUnavailableError }> {
    try {
      const token = bearer(header);
      if (!token) throw new AuthError(words, 'token.invalid');
      const principal = await verifyAccessToken(token, deps.tokens);
      await deps.sessionLive(principal);
      return principal;
    } catch (err) {
      if (err instanceof AuthError || err instanceof AuthorityUnavailableError) return { refused: err };
      throw err;
    }
  }

  app.get<{ Params: { keyId: string } }>(KEY_USAGE_PATH, async (req, reply) => {
    const principal = await signedIn(req.headers.authorization, 'Sign in to read a key’s usage');
    if ('refused' in principal) return refuse(reply, principal.refused);
    const keyId = req.params.keyId.toLowerCase();
    if (!KEY_ID.test(keyId)) {
      return reply.code(400).header('cache-control', 'no-store').send({ error: 'A key id is a UUID', code: 'edge.request_invalid' });
    }
    return reply
      .code(200)
      .header('cache-control', 'no-store')
      .send(await deps.buckets.usage(keyId, principal.userId, clock()));
  });

  app.get(ACCOUNT_USAGE_PATH, async (req, reply) => {
    const principal = await signedIn(req.headers.authorization, 'Sign in to read your keys’ usage');
    if ('refused' in principal) return refuse(reply, principal.refused);
    return reply
      .code(200)
      .header('cache-control', 'no-store')
      .send(await deps.buckets.accountUsage(principal.userId, clock()));
  });
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';
import { AccountClosureService, ClosureError, publishedFinalizeLimit } from './closure-service.js';

function authorized(req: FastifyRequest, secret: string, s2s?: IdentityS2s): boolean {
  if (typeof secret !== 'string' || secret.length === 0) return false;
  try {
    return serviceOfRequest(req, secret, 'require', s2s).service !== null;
  } catch {
    return false;
  }
}

function bodyLimit(body: unknown): unknown {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
  if (!('limit' in body)) return undefined;
  return (body as { limit?: unknown }).limit;
}

const CLOSED_PER_LOOK = 20;

/** The day a person was told is the day it happens: whoever's waiting time is over is looked at once more, and then closed or told why not. */
export function closeDueAccounts(
  closure: Pick<AccountClosureService, 'finalize'>,
  log: Pick<FastifyInstance['log'], 'info' | 'warn'>,
): () => void {
  let looking = false;
  return () => {
    if (looking) return;
    looking = true;
    void closure
      .finalize(CLOSED_PER_LOOK)
      .then(({ closed, blocked }) => {
        if (closed + blocked > 0) log.info({ closed, blocked }, 'identity.accounts_closed');
      })
      .catch((err: unknown) => log.warn({ err: err instanceof Error ? err.message : String(err) }, 'identity.account_close_failed'))
      .finally(() => {
        looking = false;
      });
  };
}

export function registerClosureFinalize(
  app: FastifyInstance,
  deps: { secret: string; s2s?: IdentityS2s; closure: AccountClosureService },
): void {
  app.post('/internal/jobs/finalize-account-closures', async (req, reply) => {
    if (!authorized(req, deps.secret, deps.s2s)) {
      return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    }
    const limit = publishedFinalizeLimit(bodyLimit(req.body));
    if (limit === null) {
      return reply.code(400).send({
        error: 'finalize limit is unset',
        code: 'identity.close_finalize_limit_unset',
      });
    }
    try {
      return await deps.closure.finalize(limit);
    } catch (err) {
      if (err instanceof ClosureError && err.code === 'identity.close_finalize_limit_unset') {
        return reply.code(400).send({ error: err.message, code: err.code });
      }
      throw err;
    }
  });
}

export function registerGraceClosureFinalize(
  app: FastifyInstance,
  deps: {
    secret: string;
    s2s?: IdentityS2s;
    controls: { finalizeGraceClosures(limit: number): Promise<{ closed: string[]; held: unknown[] }> };
  },
): void {
  app.post('/internal/jobs/finalize-grace-closures', async (req, reply) => {
    if (!authorized(req, deps.secret, deps.s2s)) {
      return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    }
    const limit = publishedFinalizeLimit(bodyLimit(req.body));
    if (limit === null) return reply.code(400).send({ error: 'finalize limit is unset', code: 'identity.close_finalize_limit_unset' });
    return deps.controls.finalizeGraceClosures(limit);
  });
}

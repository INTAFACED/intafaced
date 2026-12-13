import type { FastifyReply, FastifyRequest } from 'fastify';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { TRPCError } from '@intafaced/contracts/trpc';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';
import { logMappedUpstreamError, toCcxtError } from '../ccxt-errors.js';

const HTTP_STATUS: Record<string, [number, string]> = {
  NOT_FOUND: [404, 'NotFound'],
  CONFLICT: [409, 'BadRequest'],
  FORBIDDEN: [403, 'PermissionDenied'],
  SERVICE_UNAVAILABLE: [503, 'ExchangeNotAvailable'],
  BAD_REQUEST: [400, 'BadRequest'],
};

export interface BotRestAuthDeps {
  requirePrincipal: (req: FastifyRequest, reply: FastifyReply) => Principal | null;
  requireTradeJurisdiction: (req: FastifyRequest, reply: FastifyReply, principal: Principal) => boolean;
}

export function trpcRefusalOf(mapError: (err: unknown) => unknown): RefusalOf {
  return (err) => {
    const wire = mapError(err);
    if (!(wire instanceof TRPCError)) return undefined;
    const cause: unknown = wire.cause;
    const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
    return typeof code === 'string' ? { code, error: wire } : undefined;
  };
}

export function createBotRestHelper<S>(opts: {
  service: S | null | undefined;
  deps: BotRestAuthDeps;
  isOwnError: (err: unknown) => boolean;
  mapError: (err: unknown) => unknown;
  unavailable: () => Error;
  causeData?: (cause: unknown) => unknown;
}) {
  function refuse(reply: FastifyReply, error: unknown) {
    if (!opts.isOwnError(error)) {
      const shared = toCcxtError(error);
      if (shared) {
        logMappedUpstreamError(reply.log, error, shared);
        return reply.code(shared.status).send(shared.body);
      }
    }
    const mapped = opts.mapError(error);
    if (!(mapped instanceof TRPCError)) throw error;
    const [status, code] = HTTP_STATUS[mapped.code] ?? [400, 'BadRequest'];
    const cause: unknown = mapped.cause;
    const intafacedCode =
      typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string' ? cause.code : null;
    const data = opts.causeData
      ? opts.causeData(cause)
      : typeof cause === 'object' && cause !== null && 'data' in cause
        ? cause.data
        : undefined;
    return reply.code(status).send({ code, message: mapped.message, intafacedCode, ...(data ? { data } : {}) });
  }

  function admit(req: FastifyRequest, reply: FastifyReply, scope: Scope): Principal | null {
    const principal = opts.deps.requirePrincipal(req, reply);
    if (!principal) return null;
    try {
      requireScope(principal, scope);
    } catch (error) {
      refuse(reply, error);
      return null;
    }
    return opts.deps.requireTradeJurisdiction(req, reply, principal) ? principal : null;
  }

  async function answer(reply: FastifyReply, run: (s: S) => Promise<unknown>) {
    try {
      if (!opts.service) throw opts.unavailable();
      return reply.code(200).send(await run(opts.service));
    } catch (error) {
      return refuse(reply, error);
    }
  }

  return { refuse, admit, answer };
}

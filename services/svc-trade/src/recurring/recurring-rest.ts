import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { TRPCError } from '@intafaced/contracts/trpc';
import { RECURRING_FREQUENCIES } from '@intafaced/contracts/trade-recurring-procedures';
import { logMappedUpstreamError, toCcxtError } from '../ccxt-errors.js';
import { privateRead, privateWrite } from '../route-inventory.js';
import { RecurringError, type RecurringBuys, type RecurringView } from './recurring-buys.js';
import { recurringTrpcError } from './router.js';

export interface RecurringRestDeps {
  requirePrincipal: (req: FastifyRequest, reply: FastifyReply) => Principal | null;
  requireTradeJurisdiction: (req: FastifyRequest, reply: FastifyReply, principal: Principal) => boolean;
  regionOf: (req: FastifyRequest) => string | undefined;
}

const typed = z.string().max(64).optional().nullable();

const createBody = z.object({
  clientId: z.string().max(120),
  owner: z.string().max(64).optional().nullable(),
  basket: z
    .array(z.object({ symbol: z.string().min(3).max(64), weightPct: typed, lowestPrice: typed, highestPrice: typed }))
    .min(1)
    .max(10),
  amount: typed,
  frequency: z.enum(RECURRING_FREQUENCIES),
  maxInvestment: typed,
});

const amendBody = z.object({ amount: typed, maxInvestment: typed });
const topUpBody = z.object({ clientId: z.string().max(120), amount: typed });

const HTTP_STATUS: Record<string, [number, string]> = {
  NOT_FOUND: [404, 'NotFound'],
  CONFLICT: [409, 'BadRequest'],
  FORBIDDEN: [403, 'PermissionDenied'],
  SERVICE_UNAVAILABLE: [503, 'ExchangeNotAvailable'],
  BAD_REQUEST: [400, 'BadRequest'],
};

const SIGN_IN_SESSION =
  'Approve the recurring-buy agent permission with your wallet in your own signed-in session (Recurring buys, Manage): no API key can grant it. Until then the rule buys nothing.';

function presentRecurringRule(view: RecurringView) {
  return { id: view.ruleId, ...view, ...(view.status === 'signing' ? { approve: SIGN_IN_SESSION } : {}) };
}

function presentRecurringRuns(view: RecurringView) {
  return [...view.slots].sort((a, b) => a.slot - b.slot).map(({ slot, ...rest }) => ({ run: slot, ...rest }));
}

function refuse(reply: FastifyReply, error: unknown) {
  if (!(error instanceof RecurringError)) {
    const shared = toCcxtError(error);
    if (shared) {
      logMappedUpstreamError(reply.log, error, shared);
      return reply.code(shared.status).send(shared.body);
    }
  }
  const mapped = recurringTrpcError(error);
  if (!(mapped instanceof TRPCError)) throw error;
  const [status, code] = HTTP_STATUS[mapped.code] ?? [400, 'BadRequest'];
  const cause: unknown = mapped.cause;
  const own = typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string' ? cause.code : null;
  const data = cause instanceof RecurringError ? cause.data : undefined;
  return reply.code(status).send({ code, message: mapped.message, intafacedCode: own, ...(data ? { data } : {}) });
}

function malformed(reply: FastifyReply, what: string, error: z.ZodError) {
  return refuse(
    reply,
    new RecurringError(`The ${what} is malformed: ${error.issues[0]?.message ?? 'invalid body'}`, 'trade.recurring_field_invalid', {
      field: String(error.issues[0]?.path.join('.') ?? ''),
    }),
  );
}

export function attachRecurringRestRoutes(app: FastifyInstance, recurring: RecurringBuys | null, deps: RecurringRestDeps): void {
  function admit(req: FastifyRequest, reply: FastifyReply, scope: Scope): Principal | null {
    const principal = deps.requirePrincipal(req, reply);
    if (!principal) return null;
    try {
      requireScope(principal, scope);
    } catch (error) {
      refuse(reply, error);
      return null;
    }
    return deps.requireTradeJurisdiction(req, reply, principal) ? principal : null;
  }

  async function answer(reply: FastifyReply, run: (r: RecurringBuys) => Promise<unknown>) {
    try {
      if (!recurring) {
        throw new RecurringError(
          'Recurring buys trade on your own venue account, and no venue is connected',
          'trade.recurring_unavailable',
        );
      }
      return reply.code(200).send(await run(recurring));
    } catch (error) {
      return refuse(reply, error);
    }
  }

  app.get('/api/v1/recurring', privateRead, async (req, reply) => {
    const principal = admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (r) => (await r.list(principal)).map(presentRecurringRule));
  });

  app.get<{ Params: { id: string } }>('/api/v1/recurring/:id', privateRead, async (req, reply) => {
    const principal = admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (r) => presentRecurringRule(await r.get(principal, req.params.id)));
  });

  app.get<{ Params: { id: string } }>('/api/v1/recurring/:id/runs', privateRead, async (req, reply) => {
    const principal = admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (r) => presentRecurringRuns(await r.get(principal, req.params.id)));
  });

  app.post('/api/v1/recurring', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = createBody.safeParse(req.body);
    if (!body.success) return malformed(reply, 'recurring buy request', body.error);
    const { clientId, ...rest } = body.data;
    return answer(reply, async (r) =>
      presentRecurringRule(await r.create(principal, { clientRequestId: clientId, funding: 'venue', ...rest }, deps.regionOf(req) ?? '')),
    );
  });

  app.patch<{ Params: { id: string } }>('/api/v1/recurring/:id', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = amendBody.safeParse(req.body);
    if (!body.success) return malformed(reply, 'change', body.error);
    return answer(reply, async (r) => presentRecurringRule(await r.update(principal, { ruleId: req.params.id, ...body.data })));
  });

  app.post<{ Params: { id: string } }>('/api/v1/recurring/:id/top-up', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = topUpBody.safeParse(req.body);
    if (!body.success) return malformed(reply, 'top-up', body.error);
    return answer(reply, async (r) => presentRecurringRule(await r.topUp(principal, { ruleId: req.params.id, ...body.data })));
  });

  app.post<{ Params: { id: string } }>('/api/v1/recurring/:id/stop', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (r) => presentRecurringRule(await r.terminate(principal, req.params.id)));
  });
}

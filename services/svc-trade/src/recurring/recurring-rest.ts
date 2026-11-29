/**
 * The recurring buy's public API (CB-bots-api-signal-12; J-copy-bots-otc-19 #6): the same `RecurringBuys` the web's
 * `trade.bots.recurring.*` doors call, so a key gets the web's rules, codes and idempotency. The rule trades only on the
 * person's own venue account, under the recurring-buy agent permission their wallet signs; INTAFACED holds and moves
 * nothing, and no key can withdraw.
 *
 *   GET   /api/v1/recurring                 scope: trade:read + jurisdiction(module=trade)  (the caller's rules, newest first)
 *   GET   /api/v1/recurring/:id             scope: trade:read + jurisdiction
 *   GET   /api/v1/recurring/:id/runs        scope: trade:read + jurisdiction  (each run in order, with its status and orders)
 *   POST  /api/v1/recurring                 scope: trade:write + jurisdiction  (idempotent on clientId)
 *   POST  /api/v1/recurring/:id/permission  scope: trade:write + jurisdiction  (the wallet's signed agent permission)
 *   PATCH /api/v1/recurring/:id             scope: trade:write + jurisdiction  (the next runs' amount, the most to invest)
 *   POST  /api/v1/recurring/:id/top-up      scope: trade:write + jurisdiction  (idempotent on clientId; the owner's cap)
 *   POST  /api/v1/recurring/:id/stop        scope: trade:write + jurisdiction  (ends it; what it bought is sold once)
 *
 * Refusals carry the service's own code as `intafacedCode`, with the web's status: a field or a cap 400, verification
 * 403, a missing rule 404, a reused key with another body 409, no venue connected 503, and the refusal's data as `data`.
 * A scope, auth or trade refusal answers as every other private route does.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { TRPCError } from '@intafaced/contracts/trpc';
import { RECURRING_FREQUENCIES } from '@intafaced/contracts/trade-recurring-procedures';
import { toCcxtError } from '../ccxt-errors.js';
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

const permissionBody = z.object({
  actionKey: z.string().min(3).max(200),
  signature: z.object({
    digest: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
    signedBy: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  }),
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

/** A rule as the API reads it: `id` first, then every field the web's view carries. */
function presentRecurringRule(view: RecurringView) {
  return { id: view.ruleId, ...view };
}

/** The rule's runs in order, each with its number, status, what it spent and its venue orders. */
function presentRecurringRuns(view: RecurringView) {
  return [...view.slots].sort((a, b) => a.slot - b.slot).map(({ slot, ...rest }) => ({ run: slot, ...rest }));
}

function refuse(reply: FastifyReply, error: unknown) {
  if (!(error instanceof RecurringError)) {
    const shared = toCcxtError(error);
    if (shared) return reply.code(shared.status).send(shared.body);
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

  app.post<{ Params: { id: string } }>('/api/v1/recurring/:id/permission', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = permissionBody.safeParse(req.body);
    if (!body.success) return malformed(reply, 'agent permission', body.error);
    return answer(reply, async (r) => presentRecurringRule(await r.submitPermission(principal, { ruleId: req.params.id, ...body.data })));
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

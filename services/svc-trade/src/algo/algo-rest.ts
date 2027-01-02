import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client';
import { invalidOrder, toCcxtError } from '../ccxt-errors.js';
import { letsKeys, privateRead, privateWrite } from '../route-inventory.js';
import { TradeError } from '../spot/types.js';
import { DeskError } from './desk-error.js';
import { SpotConditionalError } from '../venue/spot-conditionals.js';
import { UserVenueDoorError } from '../venue/user-venue-door.js';
import { venueRefusalReply } from '../venue/user-venue-rest.js';
import type { VenueAlgoOrders } from '../venue/venue-algo.js';

export interface AlgoRestDeps {
  requirePrincipal: (req: FastifyRequest, reply: FastifyReply) => Principal | null;
  requireTradeJurisdiction: (req: FastifyRequest, reply: FastifyReply, principal: Principal) => boolean;
  venueAlgo?: VenueAlgoOrders | null;
  regionOf?: (req: FastifyRequest) => string;
}

function refuse(reply: FastifyReply, error: unknown) {
  if (error instanceof SpotConditionalError) {
    return reply.code(error.status).send({ code: 'BadRequest', error: error.code, intafacedCode: error.code, message: error.message });
  }
  if (error instanceof DeskError) {
    const status = error.code.endsWith('_not_found') ? 404 : 400;
    return reply
      .code(status)
      .send({ code: status === 404 ? 'OrderNotFound' : 'BadRequest', message: error.message, intafacedCode: error.code });
  }
  const mapped = toCcxtError(error);
  if (!mapped) return venueRefusalReply(reply, error);
  const data = error instanceof TradeError ? error.data : undefined;
  return reply.code(mapped.status).send({ ...mapped.body, ...(data ? { data } : {}) });
}

const amendBody = z
  .object({
    totalQty: z
      .string()
      .regex(/^\d+(\.\d+)?$/)
      .optional(),
    triggerPrice: z
      .string()
      .regex(/^\d+(\.\d+)?$/)
      .optional(),
  })
  .strict()
  .refine((b) => b.totalQty !== undefined || b.triggerPrice !== undefined, { message: 'name a totalQty, a triggerPrice, or both' });

function malformed(reply: FastifyReply, issues: z.ZodIssue[]) {
  const issue = issues[0];
  const res = invalidOrder(`The algo request is malformed: ${issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'invalid'}`);
  return reply.code(res.status).send(res.body);
}

export function attachAlgoRestRoutes(app: FastifyInstance, deps: AlgoRestDeps): void {
  function admit(req: FastifyRequest, reply: FastifyReply, scope: Scope): Principal | null {
    const principal = deps.requirePrincipal(req, reply);
    if (!principal) return null;
    try {
      requireScope(principal, scope);
    } catch (error) {
      refuse(reply, error);
      return null;
    }
    if (scope === 'trade:write' && !deps.requireTradeJurisdiction(req, reply, principal)) return null;
    return principal;
  }

  async function answerVenue(reply: FastifyReply, run: (v: VenueAlgoOrders) => Promise<unknown>) {
    try {
      if (!deps.venueAlgo) {
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset), so no algo order runs on a venue account',
          'trade.user_venue_off',
          404,
        );
      }
      return reply.code(200).send(await run(deps.venueAlgo));
    } catch (error) {
      return refuse(reply, error);
    }
  }

  function create(req: FastifyRequest, reply: FastifyReply) {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    return answerVenue(reply, (v) => v.create(principal, req.body ?? {}, deps.regionOf?.(req) ?? ''));
  }

  app.post('/api/v1/algo', privateWrite, create);

  app.post('/api/v1/algo/orders', privateWrite, create);

  for (const path of ['/api/v1/algo/:id', '/api/v1/algo/orders/:id']) {
    app.get<{ Params: { id: string } }>(path, privateRead, async (req, reply) => {
      const principal = admit(req, reply, 'trade:read');
      if (!principal) return;
      return answerVenue(reply, (v) => v.get(principal, req.params.id));
    });
  }

  app.patch<{ Params: { id: string } }>('/api/v1/algo/:id', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    return answerVenue(reply, async (v) => {
      await v.get(principal, req.params.id);
      throw new TradeError(
        'This door does not amend an algo order. Amend a TWAP’s quantity down or its trigger with PATCH /api/v1/algo/orders/:id.',
        'trade.algo_params_immutable',
        { algoId: req.params.id },
      );
    });
  });

  app.post<{ Params: { id: string } }>('/api/v1/algo/:id/cancel', letsKeys('stops', privateWrite), async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    return answerVenue(reply, (v) => v.cancel(principal, req.params.id));
  });

  app.patch<{ Params: { id: string } }>('/api/v1/algo/orders/:id', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = amendBody.safeParse(req.body ?? {});
    if (!body.success) return malformed(reply, body.error.issues);
    const change = {
      ...(body.data.totalQty === undefined ? {} : { totalQty: parseAmount(body.data.totalQty) }),
      ...(body.data.triggerPrice === undefined ? {} : { triggerPrice: parseAmount(body.data.triggerPrice) }),
    };
    return answerVenue(reply, (v) => v.amend(principal, req.params.id, change));
  });

  app.delete<{ Params: { id: string } }>('/api/v1/algo/orders/:id', letsKeys('stops', privateWrite), async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    return answerVenue(reply, (v) => v.cancel(principal, req.params.id));
  });
}

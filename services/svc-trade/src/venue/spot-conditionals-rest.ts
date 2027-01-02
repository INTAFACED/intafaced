import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { encodeVenueWire } from '@intafaced/venue-contracts';
import { asksOnly, letsKeys, orderWrite, privateRead, privateWrite } from '../route-inventory.js';
import { SpotConditionalError, type VenueSpotConditionals } from './spot-conditionals.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueRefusalReply, type UserVenueRestDeps } from './user-venue-rest.js';

const SPOT_ORDERS_PATH = '/api/v1/venue/spot-orders';

export function attachSpotConditionalRoutes(
  app: FastifyInstance,
  spot: VenueSpotConditionals | null,
  deps: UserVenueRestDeps & { readonly regionOf?: (req: FastifyRequest) => string },
): void {
  function admit(req: FastifyRequest, reply: FastifyReply, scope: Scope): Principal | null {
    const principal = deps.requirePrincipal(req, reply);
    if (!principal) return null;
    try {
      requireScope(principal, scope);
    } catch (error) {
      void venueRefusalReply(reply, error);
      return null;
    }
    return deps.requireTradeJurisdiction(req, reply, principal) ? principal : null;
  }

  async function answer(
    reply: FastifyReply,
    run: (s: VenueSpotConditionals) => Promise<unknown>,
    statusOf: (v: unknown) => number = () => 200,
  ) {
    try {
      if (!spot) {
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      }
      const value = await run(spot);
      return reply.code(statusOf(value)).send(encodeVenueWire(value));
    } catch (error) {
      if (error instanceof SpotConditionalError) {
        return reply.code(error.status).send({ code: 'BadRequest', error: error.code, intafacedCode: error.code, message: error.message });
      }
      return venueRefusalReply(reply, error);
    }
  }

  const raw = (req: FastifyRequest): Record<string, unknown> => {
    const b = req.body;
    return b !== null && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  };

  app.get<{ Querystring: { owner?: string } }>(SPOT_ORDERS_PATH, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (s) => ({ orders: await s.list(principal, req.query.owner ?? '') }));
  });

  app.post(SPOT_ORDERS_PATH, letsKeys('trades', orderWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(
      reply,
      (s) => s.create(principal, raw(req), deps.regionOf?.(req) ?? ''),
      (v) => ((v as { restsOn?: string }).restsOn === 'engine' ? 201 : 200),
    );
  });

  app.post(`${SPOT_ORDERS_PATH}/review`, letsKeys('trades', asksOnly(privateWrite)), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, (s) => s.review(principal, raw(req)));
  });

  app.patch<{ Params: { id: string } }>(`${SPOT_ORDERS_PATH}/:id`, orderWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, (s) => s.modify(principal, req.params.id, raw(req)));
  });

  app.delete<{ Params: { id: string } }>(`${SPOT_ORDERS_PATH}/:id`, orderWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, (s) => s.cancel(principal, req.params.id));
  });

  app.get<{ Querystring: { owner?: string } }>('/api/v1/venue/spot-agent', privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, (s) => s.agent(principal, req.query.owner ?? ''));
  });

  app.post('/api/v1/venue/spot-agent/prepare', privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    const owner = raw(req).owner;
    return answer(reply, (s) => s.prepareAgent(principal, typeof owner === 'string' ? owner : ''));
  });

  app.post('/api/v1/venue/spot-agent/revoke', privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    const owner = raw(req).owner;
    return answer(reply, (s) => s.revokeAgent(principal, typeof owner === 'string' ? owner : ''));
  });
}

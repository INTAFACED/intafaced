import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { encodeVenueWire } from '@intafaced/venue-contracts';
import { letsKeys, orderWrite, privateRead, privateWrite } from '../route-inventory.js';
import { ProtectionError, type VenueProtections } from './protections.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueRefusalReply, type UserVenueRestDeps } from './user-venue-rest.js';

const PROTECTIONS_PATH = '/api/v1/venue/protections';

export function attachProtectionRoutes(
  app: FastifyInstance,
  protections: VenueProtections | null,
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
    run: (p: VenueProtections) => Promise<unknown>,
    statusOf: (value: unknown) => number = () => 200,
  ) {
    try {
      if (!protections) {
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      }
      const value = await run(protections);
      return reply.code(statusOf(value)).send(encodeVenueWire(value));
    } catch (error) {
      if (error instanceof ProtectionError) {
        return reply.code(error.status).send({ code: 'BadRequest', error: error.code, intafacedCode: error.code, message: error.message });
      }
      return venueRefusalReply(reply, error);
    }
  }

  const raw = (req: FastifyRequest): Record<string, unknown> => {
    const b = req.body;
    return b !== null && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  };

  app.get<{ Querystring: { owner?: string; restsOn?: string } }>(PROTECTIONS_PATH, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    const { owner = '', restsOn } = req.query;
    return answer(reply, async (p) => ({ protections: await p.list(principal, owner, restsOn === 'engine' ? restsOn : undefined) }));
  });

  app.post(PROTECTIONS_PATH, letsKeys('trades', orderWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(
      reply,
      (p) => p.create(principal, raw(req), deps.regionOf?.(req) ?? ''),
      (v) => ((v as { restsOn?: string }).restsOn === 'engine' ? 201 : 200),
    );
  });

  app.post(`${PROTECTIONS_PATH}/breakeven`, letsKeys('trades', orderWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, (p) => p.breakeven(principal, raw(req)));
  });

  app.post(`${PROTECTIONS_PATH}/move`, letsKeys('only_tighter', orderWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, (p) => p.move(principal, raw(req)));
  });

  app.delete<{ Params: { id: string } }>(`${PROTECTIONS_PATH}/:id`, orderWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, (p) => p.cancel(principal, req.params.id));
  });

  app.get<{ Querystring: { owner?: string } }>('/api/v1/venue/protection-agent', privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, (p) => p.agent(principal, req.query.owner ?? ''));
  });

  app.post('/api/v1/venue/protection-agent/prepare', privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    const owner = raw(req).owner;
    return answer(reply, (p) => p.prepareAgent(principal, typeof owner === 'string' ? owner : ''));
  });

  app.post('/api/v1/venue/protection-agent/revoke', privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    const owner = raw(req).owner;
    return answer(reply, (p) => p.revokeAgent(principal, typeof owner === 'string' ? owner : ''));
  });
}

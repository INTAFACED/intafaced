/**
 * The REST routes of a position's protections on the person's own venue account (J-derivatives-03; src/venue/protections.ts):
 *
 *   GET    /api/v1/venue/protections?owner=             every protection: the venue's trigger orders and our engine's stops
 *   POST   /api/v1/venue/protections                    { owner, symbol, kind, side, quantity, triggerPrice?, limitPrice?,
 *                                                         trailingDistance?, triggerSource, clientOrderId, attachTo? }:
 *                                                         a kind the venue takes answers the unsigned order for the wallet
 *                                                         (sent through /api/v1/venue/submit); one it lacks answers 201 armed
 *                                                         on our engine
 *   POST   /api/v1/venue/protections/breakeven          { owner, symbol, clientOrderId, signer? }: the fee-adjusted
 *                                                         breakeven of the open perp position and the unsigned actions,
 *                                                         in order, that leave exactly one reduce-only stop there
 *   POST   /api/v1/venue/protections/move               { owner, symbol, venueClientOrderId, triggerPrice, signer? }: the
 *                                                         one unsigned action that moves a resting stop or take profit in
 *                                                         place, on a venue that moves trigger orders in place
 *   DELETE /api/v1/venue/protections/:id                an engine stop that has not fired
 *   GET    /api/v1/venue/protection-agent?owner=        the protection key and whether the venue lists it approved
 *   POST   /api/v1/venue/protection-agent/prepare       { owner }: the unsigned approval (or renewal) of that key, for the wallet
 *   POST   /api/v1/venue/protection-agent/revoke        { owner }: stops our signing, cancels armed engine stops, and prepares revoke_agent
 *
 * Reads need trade:read, writes trade:write, and every route the trade jurisdiction. Amounts travel as decimal strings.
 * A refusal answers its code as `error` and `intafacedCode`, with its words as `message`.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { encodeVenueWire } from '@intafaced/venue-contracts';
import { privateRead, privateWrite } from '../route-inventory.js';
import { ProtectionError, type VenueProtections } from './protections.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { refusedAgentKey, venueRefusalReply, type UserVenueRestDeps } from './user-venue-rest.js';

export const PROTECTIONS_PATH = '/api/v1/venue/protections';

export function attachProtectionRoutes(
  app: FastifyInstance,
  protections: VenueProtections | null,
  // The request's region, recorded on an engine stop: the engine checks trading from it again before it sends.
  deps: UserVenueRestDeps & { readonly regionOf?: (req: FastifyRequest) => string },
): void {
  async function admit(req: FastifyRequest, reply: FastifyReply, scope: Scope): Promise<Principal | null> {
    const principal = deps.requirePrincipal(req, reply);
    if (!principal) return null;
    // A key connected to an agent account trades only through the assistant's own route (J-agents-21 #9).
    if (await refusedAgentKey(reply, principal, deps)) return null;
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

  app.get<{ Querystring: { owner?: string } }>(PROTECTIONS_PATH, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (p) => ({ protections: await p.list(principal, req.query.owner ?? '') }));
  });

  app.post(PROTECTIONS_PATH, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    // A stop armed on our engine is made here (201); a venue trigger order is made only once the wallet signs it (200).
    return answer(
      reply,
      (p) => p.create(principal, raw(req), deps.regionOf?.(req) ?? ''),
      (v) => ((v as { restsOn?: string }).restsOn === 'engine' ? 201 : 200),
    );
  });

  app.post(`${PROTECTIONS_PATH}/breakeven`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    // Nothing is sent: each step is signed by the person and sent through /api/v1/venue/submit, in order.
    return answer(reply, (p) => p.breakeven(principal, raw(req)));
  });

  app.post(`${PROTECTIONS_PATH}/move`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    // Nothing is sent: the person signs the one move and sends it through /api/v1/venue/submit.
    return answer(reply, (p) => p.move(principal, raw(req)));
  });

  app.delete<{ Params: { id: string } }>(`${PROTECTIONS_PATH}/:id`, privateWrite, async (req, reply) => {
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

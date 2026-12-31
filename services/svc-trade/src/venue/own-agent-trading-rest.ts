import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { VenueWireError, decodeVenueWire, encodeVenueWire, type VenueSignature } from '@intafaced/venue-contracts';
import { privateRead, privateWrite } from '../route-inventory.js';
import { agentAccountReply } from './agent-account-rest.js';
import type { OwnAgentRebalance } from './own-agent-rebalance.js';
import type { OwnAgentTrading } from './own-agent-trading.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueRefusalReply, type UserVenueRestDeps } from './user-venue-rest.js';

const OWN_AGENTS_PATH = '/api/v1/venue/own-agents';

export function attachOwnAgentTradingRoutes(
  app: FastifyInstance,
  trading: OwnAgentTrading | null,
  deps: UserVenueRestDeps,
  rebalance: OwnAgentRebalance | null = null,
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

  async function answer(reply: FastifyReply, run: (t: OwnAgentTrading) => Promise<unknown>, status = 200) {
    try {
      if (!trading) {
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      }
      return reply.code(status).send(encodeVenueWire(await run(trading)));
    } catch (error) {
      return agentAccountReply(reply, error);
    }
  }

  function body(req: FastifyRequest): Record<string, unknown> {
    const raw = req.body ?? {};
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new VenueWireError('the body must be a JSON object');
    return raw as Record<string, unknown>;
  }

  type Agent = { Params: { agentId: string } };
  type Allowance = { Params: { agentId: string; id: string } };

  app.get<Agent>(`${OWN_AGENTS_PATH}/:agentId/allowances`, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (t) => ({ allowances: await t.list(principal, req.params.agentId) }));
  });

  app.post<Agent>(`${OWN_AGENTS_PATH}/:agentId/allowances`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (t) => t.grant(principal, req.params.agentId, body(req)));
  });

  app.post<Allowance>(`${OWN_AGENTS_PATH}/:agentId/allowances/:id/submit`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (t) => {
      const b = decodeVenueWire<{ actionKey?: string; signature?: VenueSignature }>(body(req));
      return t.submit(principal, req.params.agentId, req.params.id, b.actionKey, b.signature as VenueSignature);
    });
  });

  app.post<Allowance>(`${OWN_AGENTS_PATH}/:agentId/allowances/:id/abandon`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (t) => t.abandon(principal, req.params.agentId, req.params.id));
  });

  app.post<Allowance>(`${OWN_AGENTS_PATH}/:agentId/allowances/:id/revoke`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (t) => t.revoke(principal, req.params.agentId, req.params.id));
  });

  app.post<Agent>(`${OWN_AGENTS_PATH}/:agentId/orders/preview`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (t) => t.preview(principal, req.params.agentId, body(req)));
  });

  app.post<Agent>(`${OWN_AGENTS_PATH}/:agentId/orders`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    try {
      if (!trading) {
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      }
      const view = await trading.place(principal, req.params.agentId, body(req), 'hand');
      return reply.code(view.state === 'accepted' ? 200 : 202).send(encodeVenueWire(view));
    } catch (error) {
      return agentAccountReply(reply, error);
    }
  });

  app.get<Agent>(`${OWN_AGENTS_PATH}/:agentId/orders`, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (t) => ({ orders: await t.orders(principal, req.params.agentId) }));
  });

  app.get<Agent>(`${OWN_AGENTS_PATH}/:agentId/pnl`, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (t) => t.pnl(principal, req.params.agentId));
  });

  async function planned(reply: FastifyReply, run: (r: OwnAgentRebalance) => Promise<unknown>) {
    return answer(reply, async () => {
      if (!rebalance) {
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      }
      return run(rebalance);
    });
  }

  app.get<Agent>(`${OWN_AGENTS_PATH}/:agentId/rebalances`, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return planned(reply, async (r) => ({ rebalances: await r.list(principal, req.params.agentId) }));
  });

  app.post<Agent>(`${OWN_AGENTS_PATH}/:agentId/rebalances`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return planned(reply, async (r) => r.propose(principal, req.params.agentId, body(req)));
  });

  app.post<Allowance>(`${OWN_AGENTS_PATH}/:agentId/rebalances/:id/approve`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return planned(reply, async (r) => r.approve(principal, req.params.agentId, { proposalId: req.params.id }));
  });

  app.post<Allowance>(`${OWN_AGENTS_PATH}/:agentId/rebalances/:id/reject`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return planned(reply, async (r) => r.reject(principal, req.params.agentId, req.params.id));
  });
}

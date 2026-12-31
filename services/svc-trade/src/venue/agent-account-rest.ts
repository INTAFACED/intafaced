import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import { VenueRefusalError, VenueWireError, decodeVenueWire, encodeVenueWire, type VenueSignature } from '@intafaced/venue-contracts';
import { letsKeys, privateRead, privateWrite } from '../route-inventory.js';
import { AgentAccountError, type AgentAccounts } from './agent-account.js';
import { AgentVenueRefusal, type AgentOrders } from './agent-orders.js';
import { activityCsv, type AgentActivity } from './agent-order-calls.js';
import { AGENT_ORDERS_PATH } from './agent-key-confinement.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueRefusalReply, type UserVenueRestDeps } from './user-venue-rest.js';

const AGENT_ACCOUNTS_PATH = '/api/v1/venue/agent-accounts';
export { AGENT_ORDERS_PATH };

export function agentAccountReply(reply: FastifyReply, err: unknown) {
  if (err instanceof AgentAccountError) {
    return reply.code(err.status).send({
      code:
        err.status === 404
          ? 'NotFound'
          : err.status === 400
            ? 'BadRequest'
            : err.status === 503
              ? 'ExchangeNotAvailable'
              : err.status === 423
                ? 'AccountSuspended'
                : 'InvalidOrder',
      message: err.message,
      intafacedCode: err.code,
      ...err.detail,
    });
  }
  if (err instanceof AgentVenueRefusal) {
    return reply.code(422).send({
      code: 'InvalidOrder',
      message: err.message,
      intafacedCode: `trade.venue.${err.refusal.code}`,
      refusal: err.refusal,
      venue: { id: err.refusal.venueId, displayName: err.venueName },
      actionKey: err.actionKey,
    });
  }
  return venueRefusalReply(reply, err);
}

export function refusalCodeOf(err: unknown): string | null {
  if (err instanceof AgentAccountError || err instanceof UserVenueDoorError || err instanceof StepUpCheckError) return err.code;
  if (err instanceof AgentVenueRefusal || err instanceof VenueRefusalError) return `trade.venue.${err.refusal.code}`;
  if (err instanceof VenueWireError) return 'trade.venue_request_invalid';
  return null;
}

export function attachAgentAccountRoutes(
  app: FastifyInstance,
  accounts: AgentAccounts | null,
  deps: UserVenueRestDeps,
  orders: AgentOrders | null = null,
  activity: AgentActivity | null = null,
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

  function off(): never {
    throw new UserVenueDoorError('the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)', 'trade.user_venue_off', 404);
  }

  async function answerOrders(reply: FastifyReply, run: (o: AgentOrders) => Promise<unknown>) {
    try {
      return reply.code(200).send(encodeVenueWire(await run(orders ?? off())));
    } catch (error) {
      return agentAccountReply(reply, error);
    }
  }

  async function answer(reply: FastifyReply, run: (a: AgentAccounts) => Promise<unknown>) {
    try {
      if (!accounts)
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      return reply.code(200).send(encodeVenueWire(await run(accounts)));
    } catch (error) {
      return agentAccountReply(reply, error);
    }
  }

  function body<T>(req: FastifyRequest): T {
    const raw = req.body ?? {};
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new VenueWireError('the body must be a JSON object');
    return decodeVenueWire<T>(raw);
  }

  type Id = { Params: { id: string } };
  type KeyId = { Params: { keyId: string } };

  app.get(`${AGENT_ACCOUNTS_PATH}/terms`, privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (a) => a.terms());
  });

  app.get<{ Querystring: { owner?: string } }>(`${AGENT_ACCOUNTS_PATH}/opening`, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (a) => a.openingFor(principal, req.query.owner));
  });

  app.get(AGENT_ACCOUNTS_PATH, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (a) => ({ accounts: await a.list(principal) }));
  });

  app.post(AGENT_ACCOUNTS_PATH, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (a) => a.create(principal, body(req)));
  });

  app.get(`${AGENT_ACCOUNTS_PATH}/connections`, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answerOrders(reply, async (o) => ({
      connections: await o.connections(principal),
      revokesWaiting: await o.revokesWaiting(principal),
    }));
  });

  app.post<Id>(`${AGENT_ACCOUNTS_PATH}/:id/connections`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answerOrders(reply, async (o) => o.connect(principal, req.params.id, body(req)));
  });

  app.post<KeyId>(`${AGENT_ACCOUNTS_PATH}/connections/:keyId/revoke`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answerOrders(reply, async (o) => {
      const b = body<{ actionKey?: string; signature?: VenueSignature }>(req);
      return o.revoke(principal, req.params.keyId, b);
    });
  });

  app.get<KeyId & { Querystring: { limit?: string; format?: string } }>(
    `${AGENT_ACCOUNTS_PATH}/connections/:keyId/activity`,
    privateRead,
    async (req, reply) => {
      const principal = await admit(req, reply, 'trade:read');
      if (!principal) return;
      const format = req.query.format ?? 'json';
      if (format !== 'json' && format !== 'csv') {
        return reply
          .code(400)
          .send({ code: 'BadRequest', message: 'format must be json or csv', intafacedCode: 'agents.account_request_invalid' });
      }
      try {
        if (!activity) off();
        const view = await activity.list(principal, req.params.keyId, req.query.limit);
        if (format === 'csv') {
          return reply
            .code(200)
            .header('content-type', 'text/csv; charset=utf-8')
            .header('content-disposition', `attachment; filename="assistant-activity-${view.keyId}.csv"`)
            .send(activityCsv(view.rows));
        }
        return reply.code(200).send(encodeVenueWire(view));
      } catch (error) {
        return agentAccountReply(reply, error);
      }
    },
  );

  async function recordOrderCall(
    req: FastifyRequest,
    principal: Principal,
    answered: { clientOrderId: string | null; venueOrderId: string | null; code: string | null },
  ) {
    const requestId = req.headers['x-request-id'];
    const keyId = (principal.kid ?? '').toLowerCase();
    if (!activity || typeof requestId !== 'string' || requestId === '' || requestId.length > 128 || !keyId) return;
    const ok = await activity.record({ requestId, keyId, userId: principal.userId, ...answered, at: new Date() });
    if (!ok) req.log.warn({ requestId }, 'trade: assistant order call not recorded');
  }

  app.post(AGENT_ORDERS_PATH, letsKeys('trades', privateWrite), async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const named = (req.body as { clientOrderId?: unknown } | null)?.clientOrderId;
    const clientOrderId = typeof named === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(named.trim()) ? named.trim() : null;
    try {
      const view = await (orders ?? off()).place(principal, body(req));
      await recordOrderCall(req, principal, { clientOrderId, venueOrderId: view.order?.venueOrderId ?? null, code: null });
      return reply.code(view.state === 'accepted' ? 200 : 202).send(encodeVenueWire(view));
    } catch (error) {
      await recordOrderCall(req, principal, { clientOrderId, venueOrderId: null, code: refusalCodeOf(error) });
      return agentAccountReply(reply, error);
    }
  });

  app.get<Id>(`${AGENT_ACCOUNTS_PATH}/:id`, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (a) => a.advance(principal, req.params.id));
  });

  app.post<Id>(`${AGENT_ACCOUNTS_PATH}/:id/submit`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (a) => {
      const b = body<{ actionKey?: string; signature?: VenueSignature }>(req);
      return a.submit(principal, req.params.id, b.actionKey, b.signature as VenueSignature);
    });
  });

  app.post<Id>(`${AGENT_ACCOUNTS_PATH}/:id/abandon`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (a) => a.abandon(principal, req.params.id));
  });

  app.post<Id>(`${AGENT_ACCOUNTS_PATH}/:id/fund`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (a) => a.fund(principal, req.params.id, body(req)));
  });

  app.post<Id>(`${AGENT_ACCOUNTS_PATH}/:id/withdraw`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (a) => a.withdraw(principal, req.params.id, body(req)));
  });

  app.post<Id>(`${AGENT_ACCOUNTS_PATH}/:id/cap`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (a) => a.setCap(principal, req.params.id, body(req)));
  });

  app.post<Id>(`${AGENT_ACCOUNTS_PATH}/:id/limits`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (a) => a.setLimits(principal, req.params.id, body(req)));
  });

  app.post<Id>(`${AGENT_ACCOUNTS_PATH}/:id/close`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (a) => a.close(principal, req.params.id));
  });
}

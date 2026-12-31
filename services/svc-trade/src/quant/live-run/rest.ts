import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER } from '@intafaced/contracts/edge';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { VenueWireError, decodeVenueWire, encodeVenueWire, type VenueSignature } from '@intafaced/venue-contracts';
import { letsKeys, privateRead, privateWrite } from '../../route-inventory.js';
import { agentAccountReply } from '../../venue/agent-account-rest.js';
import { UserVenueDoorError } from '../../venue/user-venue-door.js';
import { venueRefusalReply, type UserVenueRestDeps } from '../../venue/user-venue-rest.js';
import { LiveRunError, type LiveRuns } from './live-runs.js';

const LIVE_RUNS_PATH = '/api/v1/quant/live-runs';

const KEY_NO_DEPLOY = {
  code: 'NotFound',
  message: 'There is no endpoint to deploy a strategy with an API key; a strategy goes live only from the screen',
  intafacedCode: 'quant.key_no_such_endpoint',
  docs: '/developers/quant',
} as const;

function liveRunReply(reply: FastifyReply, err: unknown) {
  if (err instanceof LiveRunError) {
    return reply
      .code(err.status)
      .send({ code: err.status === 404 ? 'NotFound' : 'InvalidOrder', message: err.message, intafacedCode: err.code, ...err.detail });
  }
  return agentAccountReply(reply, err);
}

function forwardedOf(req: FastifyRequest): Record<string, string> {
  const h = (name: string) => {
    const v = req.headers[name];
    return Array.isArray(v) ? v[0] : v;
  };
  const raw = h(EDGE_PRINCIPAL_HEADER);
  const sig = h(EDGE_SIGNATURE_HEADER);
  if (!raw || !sig) return {};
  return { [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: sig, 'x-intafaced-region': h('x-intafaced-region') ?? 'XX' };
}

export function attachLiveRunRoutes(
  app: FastifyInstance,
  runs: LiveRuns | null,
  deps: UserVenueRestDeps & { readonly regionOf: (req: FastifyRequest) => string },
): void {
  function admit(req: FastifyRequest, reply: FastifyReply, scope: Scope, keyAllowed = true): Principal | null {
    const principal = deps.requirePrincipal(req, reply);
    if (!principal) return null;
    if (!keyAllowed && principal.kid) {
      void reply.code(404).send(KEY_NO_DEPLOY);
      return null;
    }
    try {
      requireScope(principal, scope);
    } catch (error) {
      void venueRefusalReply(reply, error);
      return null;
    }
    return deps.requireTradeJurisdiction(req, reply, principal) ? principal : null;
  }

  async function answer(reply: FastifyReply, run: (r: LiveRuns) => Promise<unknown>) {
    try {
      if (!runs)
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      return reply.code(200).send(encodeVenueWire(await run(runs)));
    } catch (error) {
      return liveRunReply(reply, error);
    }
  }

  function body(req: FastifyRequest): Record<string, unknown> {
    const raw = req.body ?? {};
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new VenueWireError('the body must be a JSON object');
    return raw as Record<string, unknown>;
  }

  type Run = { Params: { id: string } };

  app.get(LIVE_RUNS_PATH, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (r) => ({ runs: await r.list(principal) }));
  });

  app.post(LIVE_RUNS_PATH, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write', false);
    if (!principal) return;
    return answer(reply, async (r) => {
      const asked = body(req);
      if ('signal' in asked)
        throw new LiveRunError(
          'quant.signal_start_elsewhere',
          'a strategy that trades on signals is started from its own screen, where its test is looked at first; nothing was stored',
          409,
        );
      return r.start(principal, forwardedOf(req), asked, deps.regionOf(req));
    });
  });

  app.get<Run>(`${LIVE_RUNS_PATH}/:id`, privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (r) => r.get(principal, req.params.id));
  });

  app.post<Run>(`${LIVE_RUNS_PATH}/:id/submit`, letsKeys('trades', privateWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (r) => {
      const b = decodeVenueWire<{ actionKey?: string; signature?: VenueSignature }>(body(req));
      return r.submit(principal, req.params.id, b.actionKey, b.signature as VenueSignature);
    });
  });

  app.post<Run>(`${LIVE_RUNS_PATH}/:id/stop`, letsKeys('stops', privateWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (r) => r.stop(principal, req.params.id, body(req)));
  });

  app.post<Run>(`${LIVE_RUNS_PATH}/:id/liquidate`, letsKeys('stops', privateWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (r) => r.liquidate(principal, req.params.id, body(req)));
  });

  app.post<Run>(`${LIVE_RUNS_PATH}/:id/orders`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (r) => r.manualOrder(principal, req.params.id, body(req)));
  });

  app.post<Run>(`${LIVE_RUNS_PATH}/:id/test/kill-process`, privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (r) => r.killProcess(principal, req.params.id));
  });
}

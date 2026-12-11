import type { FastifyInstance, FastifyRequest } from 'fastify';
import { refuseUnsetCancelOnDisconnect, type OmsCodRefusal } from './oms-cod-refuse.js';
import { killInFlightExecution, type OmsKillResult } from './oms-kill.js';
import { drainInFlightAlgo, type OmsDrainResult } from './oms-drain.js';
import {
  matchingVenueHaltRefuse,
  resolveMatchingVenueHalt,
  type MatchingVenueHaltPort,
  type MatchingVenueHaltRefuse,
} from './oms-matching-venue-halt.js';
import type { EmsOrderStore } from './oms-ems-store.js';
import { authorizeOmsWriteRequest, type OmsWriteS2s } from './oms-write-hmac.js';

type OmsKillDoorBody = {
  readonly account?: string;
  readonly session?: string;
  readonly parentClientOrderId?: string;
  readonly executionGroupId?: string;
  readonly cancelOnDisconnect?: string | boolean | null;
  readonly cod?: string | boolean | null;
  readonly emsStore?: EmsOrderStore;
};

export type OmsKillDoorDeps = {
  readonly edgeContext: (req: { headers: FastifyRequest['headers']; id: string }) => {
    principal?: { userId?: string; scopes?: readonly string[] } | null;
  };
  readonly emsStore?: EmsOrderStore;
  readonly matchingVenueHalt?: MatchingVenueHaltPort;
  readonly internalSecret?: string | null;
  readonly s2s?: OmsWriteS2s;
};

type OmsVenueHaltDoorOk = {
  readonly ok: true;
  readonly venueHalted: false;
};

function handleOmsKillDoor(body: OmsKillDoorBody): Promise<OmsKillResult> {
  return killInFlightExecution({
    account: body.account,
    session: body.session,
    emsStore: body.emsStore,
  });
}

function handleOmsDrainDoor(body: OmsKillDoorBody): Promise<OmsDrainResult> {
  return drainInFlightAlgo({
    parentClientOrderId: body.parentClientOrderId,
    executionGroupId: body.executionGroupId,
    emsStore: body.emsStore,
  });
}

async function handleOmsCodDoor(body: OmsKillDoorBody): Promise<OmsCodRefusal | OmsKillResult> {
  const policy = refuseUnsetCancelOnDisconnect(body.cancelOnDisconnect ?? body.cod);
  if (!policy.ok) return policy;
  const session = body.session?.trim() ?? '';
  if (!session) {
    return {
      ok: false,
      reason: 'missing_scope',
      detail: 'session is required for cancel-on-disconnect — refusing to invent a flatten',
    };
  }
  return killInFlightExecution({
    session,
    emsStore: body.emsStore,
  });
}

async function handleOmsVenueHaltDoor(port: MatchingVenueHaltPort): Promise<MatchingVenueHaltRefuse | OmsVenueHaltDoorOk> {
  const source = await resolveMatchingVenueHalt(port);
  const refused = matchingVenueHaltRefuse(source);
  if (refused) return refused;
  return { ok: true, venueHalted: false };
}

export function registerOmsKillDoor(app: FastifyInstance, deps: OmsKillDoorDeps): void {
  app.post('/execution/oms/kill', async (req, reply) => {
    const auth = authorizeOmsWriteRequest(req, deps.internalSecret, deps.s2s);
    if (!auth.ok) return reply.code(auth.status).send(auth.body);
    const body = (req.body ?? {}) as OmsKillDoorBody;
    return reply.send(await handleOmsKillDoor({ ...body, emsStore: body.emsStore ?? deps.emsStore }));
  });

  app.post('/execution/oms/drain', async (req, reply) => {
    const auth = authorizeOmsWriteRequest(req, deps.internalSecret, deps.s2s);
    if (!auth.ok) return reply.code(auth.status).send(auth.body);
    const body = (req.body ?? {}) as OmsKillDoorBody;
    return reply.send(await handleOmsDrainDoor({ ...body, emsStore: body.emsStore ?? deps.emsStore }));
  });

  app.post('/execution/oms/cod', async (req, reply) => {
    const auth = authorizeOmsWriteRequest(req, deps.internalSecret, deps.s2s);
    if (!auth.ok) return reply.code(auth.status).send(auth.body);
    const body = (req.body ?? {}) as OmsKillDoorBody;
    return reply.send(await handleOmsCodDoor({ ...body, emsStore: body.emsStore ?? deps.emsStore }));
  });

  app.post('/execution/oms/venue-halt', async (req, reply) => {
    const auth = authorizeOmsWriteRequest(req, deps.internalSecret, deps.s2s);
    if (!auth.ok) return reply.code(auth.status).send(auth.body);
    return reply.send(await handleOmsVenueHaltDoor(deps.matchingVenueHalt));
  });
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { refuseUnsetBuyingPower, type OmsBuyingPowerRefusal } from './oms-buying-power.js';
import { authorizeOmsWriteRequest, type OmsWriteS2s } from './oms-write-hmac.js';

type OmsBuyingPowerDoorBody = {
  readonly buyingPower?: unknown;
};

function buyingPowerDoorBody(raw: unknown): OmsBuyingPowerDoorBody {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const record = raw as Record<string, unknown>;
  if (!Object.hasOwn(record, 'buyingPower')) return {};
  return { buyingPower: record.buyingPower };
}

type OmsBuyingPowerDoorOk = {
  readonly ok: true;
  readonly buyingPower: string;
};

type OmsBuyingPowerDoorResult = OmsBuyingPowerDoorOk | OmsBuyingPowerRefusal;

export type OmsBuyingPowerDoorDeps = {
  readonly edgeContext: (req: { headers: FastifyRequest['headers']; id: string }) => {
    principal?: { userId?: string; scopes?: readonly string[] } | null;
  };
  readonly internalSecret?: string | null;
  readonly s2s?: OmsWriteS2s;
};

function handleOmsBuyingPowerDoor(body: OmsBuyingPowerDoorBody): OmsBuyingPowerDoorResult {
  return refuseUnsetBuyingPower(body.buyingPower);
}

export function registerOmsBuyingPowerDoor(app: FastifyInstance, deps: OmsBuyingPowerDoorDeps): void {
  app.post('/execution/oms/buying-power', async (req, reply) => {
    const auth = authorizeOmsWriteRequest(req, deps.internalSecret, deps.s2s);
    if (!auth.ok) return reply.code(auth.status).send(auth.body);
    return reply.send(handleOmsBuyingPowerDoor(buyingPowerDoorBody(req.body)));
  });
}

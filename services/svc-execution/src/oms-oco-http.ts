import type { FastifyInstance, FastifyRequest } from 'fastify';
import { refuseLiveOmsOco, type OmsOcoRefusal } from './oms-oco-refuse.js';
import { authorizeOmsWriteRequest, type OmsWriteS2s } from './oms-write-hmac.js';

type OmsOcoDoorBody = {
  readonly oco?: boolean;
  readonly bracket?: boolean;
  readonly takeProfit?: string | null;
  readonly stopLoss?: string | null;
  readonly ocoSiblingId?: string | null;
  readonly kind?: string | null;
};

export type OmsOcoDoorDeps = {
  readonly edgeContext: (req: { headers: FastifyRequest['headers']; id: string }) => {
    principal?: { userId?: string; scopes?: readonly string[] } | null;
  };
  readonly internalSecret?: string | null;
  readonly s2s?: OmsWriteS2s;
};

const ALWAYS_REFUSE: OmsOcoRefusal = {
  ok: false,
  reason: 'oco_unsupported',
  field: 'oco',
  detail: 'live OMS OCO is not matching OCO — refusing rather than placing one side without guaranteed cancel of the other',
};

function handleOmsOcoDoor(body: OmsOcoDoorBody): OmsOcoRefusal {
  return refuseLiveOmsOco(body) ?? ALWAYS_REFUSE;
}

export function registerOmsOcoDoor(app: FastifyInstance, deps: OmsOcoDoorDeps): void {
  app.post('/execution/oms/oco', async (req, reply) => {
    const auth = authorizeOmsWriteRequest(req, deps.internalSecret, deps.s2s);
    if (!auth.ok) return reply.code(auth.status).send(auth.body);
    const body = (req.body ?? {}) as OmsOcoDoorBody;
    return reply.send(handleOmsOcoDoor(body));
  });
}

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RECURRING_FREQUENCIES } from '@intafaced/contracts/trade-recurring-procedures';
import { letsKeys, privateRead, privateWrite } from '../route-inventory.js';
import { createBotRestHelper, type BotRestAuthDeps } from './bot-rest.js';
import { RecurringError, type RecurringBuys, type RecurringView } from './recurring-buys.js';
import { recurringTrpcError } from './router.js';

export interface RecurringRestDeps extends BotRestAuthDeps {
  regionOf: (req: FastifyRequest) => string | undefined;
}

const typed = z.string().max(64).optional().nullable();
const createBody = z.object({
  clientId: z.string().max(120),
  owner: z.string().max(64).optional().nullable(),
  basket: z
    .array(z.object({ symbol: z.string().min(3).max(64), weightPct: typed, lowestPrice: typed, highestPrice: typed }))
    .min(1)
    .max(10),
  amount: typed,
  frequency: z.enum(RECURRING_FREQUENCIES),
  maxInvestment: typed,
});
const amendBody = z.object({ amount: typed, maxInvestment: typed });
const topUpBody = z.object({ clientId: z.string().max(120), amount: typed });

const SIGN_IN_SESSION =
  'Approve the recurring-buy agent permission with your wallet in your own signed-in session (Recurring buys, Manage): no API key can grant it. Until then the rule buys nothing.';

const presentRecurringRule = (view: RecurringView) => ({
  id: view.ruleId,
  ...view,
  ...(view.status === 'signing' ? { approve: SIGN_IN_SESSION } : {}),
});
const presentRecurringRuns = (view: RecurringView) =>
  [...view.slots].sort((a, b) => a.slot - b.slot).map(({ slot, ...rest }) => ({ run: slot, ...rest }));

export function attachRecurringRestRoutes(app: FastifyInstance, recurring: RecurringBuys | null, deps: RecurringRestDeps): void {
  const { refuse, admit, answer } = createBotRestHelper({
    service: recurring,
    deps,
    isOwnError: (e) => e instanceof RecurringError,
    mapError: recurringTrpcError,
    unavailable: () =>
      new RecurringError('Recurring buys trade on your own venue account, and no venue is connected', 'trade.recurring_unavailable'),
    causeData: (cause) => (cause instanceof RecurringError ? cause.data : undefined),
  });
  const malformed = (reply: FastifyReply, what: string, error: z.ZodError) =>
    refuse(
      reply,
      new RecurringError(`The ${what} is malformed: ${error.issues[0]?.message ?? 'invalid body'}`, 'trade.recurring_field_invalid', {
        field: String(error.issues[0]?.path.join('.') ?? ''),
      }),
    );

  app.get('/api/v1/recurring', privateRead, async (req, reply) => {
    const principal = admit(req, reply, 'trade:read');
    if (principal) return answer(reply, async (r) => (await r.list(principal)).map(presentRecurringRule));
  });

  app.get<{ Params: { id: string } }>('/api/v1/recurring/:id', privateRead, async (req, reply) => {
    const principal = admit(req, reply, 'trade:read');
    if (principal) return answer(reply, async (r) => presentRecurringRule(await r.get(principal, req.params.id)));
  });

  app.get<{ Params: { id: string } }>('/api/v1/recurring/:id/runs', privateRead, async (req, reply) => {
    const principal = admit(req, reply, 'trade:read');
    if (principal) return answer(reply, async (r) => presentRecurringRuns(await r.get(principal, req.params.id)));
  });

  app.post('/api/v1/recurring', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = createBody.safeParse(req.body);
    if (!body.success) return malformed(reply, 'recurring buy request', body.error);
    const { clientId, ...rest } = body.data;
    return answer(reply, async (r) =>
      presentRecurringRule(await r.create(principal, { clientRequestId: clientId, funding: 'venue', ...rest }, deps.regionOf(req) ?? '')),
    );
  });

  app.patch<{ Params: { id: string } }>('/api/v1/recurring/:id', letsKeys('only_tighter', privateWrite), async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = amendBody.safeParse(req.body);
    if (!body.success) return malformed(reply, 'change', body.error);
    return answer(reply, async (r) => presentRecurringRule(await r.update(principal, { ruleId: req.params.id, ...body.data })));
  });

  app.post<{ Params: { id: string } }>('/api/v1/recurring/:id/top-up', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = topUpBody.safeParse(req.body);
    if (!body.success) return malformed(reply, 'top-up', body.error);
    return answer(reply, async (r) => presentRecurringRule(await r.topUp(principal, { ruleId: req.params.id, ...body.data })));
  });

  app.post<{ Params: { id: string } }>('/api/v1/recurring/:id/stop', letsKeys('stops', privateWrite), async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (principal) return answer(reply, async (r) => presentRecurringRule(await r.terminate(principal, req.params.id)));
  });
}

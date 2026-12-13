import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { privateRead, privateWrite } from '../route-inventory.js';
import { createBotRestHelper, type BotRestAuthDeps } from './bot-rest.js';
import { GridError } from './errors.js';
import type { GridBotView, GridService } from './grid-service.js';
import { gridTrpcError } from './router.js';

export type GridRestDeps = BotRestAuthDeps;

const decimal = z.string().max(64).optional().nullable();
const createBody = z.object({
  clientId: z.string(),
  symbol: z.string().min(3).max(64),
  direction: z.string().max(16).optional(),
  lowerPrice: decimal,
  upperPrice: decimal,
  grids: z.number().int().optional().nullable(),
  investment: decimal,
});
const stopBody = z.object({ settlement: z.string().max(16).optional() }).optional();
const presentGridBot = (view: GridBotView) => ({ id: view.botId, state: view.status, ...view });

export function attachGridRestRoutes(app: FastifyInstance, grid: GridService | undefined, deps: GridRestDeps): void {
  const { refuse, admit, answer } = createBotRestHelper({
    service: grid,
    deps,
    isOwnError: (e) => e instanceof GridError,
    mapError: gridTrpcError,
    unavailable: () => new GridError('The grid bot service is not mounted', 'trade.grid_unavailable'),
  });
  const invalid = (reply: FastifyReply, message: string) => refuse(reply, new GridError(message, 'trade.grid_request_invalid'));

  app.get('/api/v1/bots/grid', privateRead, async (req, reply) => {
    const principal = admit(req, reply, 'trade:read');
    if (principal) return answer(reply, async (g) => (await g.list(principal)).map(presentGridBot));
  });

  app.get<{ Params: { id: string } }>('/api/v1/bots/grid/:id', privateRead, async (req, reply) => {
    const principal = admit(req, reply, 'trade:read');
    if (principal) return answer(reply, async (g) => presentGridBot(await g.get(principal, req.params.id)));
  });

  app.post('/api/v1/bots/grid', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = createBody.safeParse(req.body);
    if (!body.success) return invalid(reply, `The grid request is malformed: ${body.error.issues[0]?.message ?? 'invalid body'}`);
    const { direction, clientId, grids, ...rest } = body.data;
    if (direction !== undefined && direction !== 'neutral') {
      return refuse(reply, new GridError(`A ${direction} grid is not built: the spot grid is neutral`, 'trade.grid_direction_not_built'));
    }
    return answer(reply, async (g) => presentGridBot(await g.create(principal, { clientRequestId: clientId, gridCount: grids, ...rest })));
  });

  app.post<{ Params: { id: string } }>('/api/v1/bots/grid/:id/stop', privateWrite, async (req, reply) => {
    const principal = admit(req, reply, 'trade:write');
    if (!principal) return;
    const body = stopBody.safeParse(req.body ?? undefined);
    if (!body.success) return invalid(reply, 'The stop request is malformed');
    const settlement = body.data?.settlement ?? 'keep';
    if (settlement !== 'keep') {
      return refuse(
        reply,
        new GridError(`Settlement ${settlement} is not built: a stop keeps what the bot bought`, 'trade.grid_settlement_not_built'),
      );
    }
    return answer(reply, async (g) => presentGridBot(await g.stop(principal, req.params.id)));
  });

  app.post<{ Params: { id: string } }>('/api/v1/bots/grid/:id/withdraw', privateWrite, async (req, reply) => {
    if (!admit(req, reply, 'trade:write')) return;
    return refuse(
      reply,
      new GridError(
        'No API key or bot can withdraw. Withdraw from the venue with your own wallet: you sign it there. Nothing was moved.',
        'trade.api_withdraw_not_allowed',
        { withdrawBy: 'own_wallet_signature', botId: req.params.id },
      ),
    );
  });
}

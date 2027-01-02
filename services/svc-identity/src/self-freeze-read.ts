import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AccountPause, SelfFreezeState } from '@intafaced/contracts/identity';
import type { ServiceBodyBindMode } from '@intafaced/contracts';
import { serviceOfRequest, type IdentityS2s } from './s2s-door.js';

/**
 * Whether an account is frozen, for every service of ours that sends something for a person and asks right before it does. `readSecret` opens this
 * and nothing else, for those that don't hold the word of the whole stack. `pauseOf` answers for everything that pauses an account.
 */
export function registerSelfFreezeRead(
  app: FastifyInstance,
  deps: {
    readonly internalSecret: string;
    readonly bodyBind: ServiceBodyBindMode | undefined;
    readonly readSecret: string | undefined;
    readonly s2s?: IdentityS2s | undefined;
    readonly stateOf: (userId: string) => Promise<SelfFreezeState | null>;
    readonly pauseOf: (userId: string) => Promise<AccountPause | null>;
  },
): void {
  type About = { Params: { userId: string } };
  const says = (read: (userId: string) => Promise<object | null>) => async (req: FastifyRequest<About>, reply: FastifyReply) => {
    const known =
      serviceOfRequest(req, deps.internalSecret, deps.bodyBind, deps.s2s).service ??
      serviceOfRequest(req, deps.readSecret, 'require').service;
    if (known === null) return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    const { userId } = req.params;
    const state = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId) ? await read(userId) : null;
    return state ?? reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  };
  app.get<About>('/internal/self-freeze/:userId', says(deps.stateOf));
  app.get<About>('/internal/account-pause/:userId', says(deps.pauseOf));
}

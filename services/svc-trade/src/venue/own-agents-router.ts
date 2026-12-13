import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import {
  OWN_AGENTS_PLAN_SAVE,
  OWN_AGENTS_PLAN_START,
  OWN_AGENTS_PLAN_STOP,
  OWN_AGENTS_RESULTS,
} from '@intafaced/contracts/trade-own-agents-procedures';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { AgentAccountError } from './agent-account.js';
import type { OwnAgentPlans } from './own-agent-plans.js';
import { ownAgentResults, type OwnAgentResultsDeps } from './own-agent-results.js';
import { ProtectionError } from './protections.js';
import { UserVenueDoorError } from './user-venue-door.js';

const STATUS: Readonly<Record<number, TRPCError['code']>> = {
  400: 'BAD_REQUEST',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'BAD_REQUEST',
  423: 'FORBIDDEN',
};

const refusalOf: RefusalOf = (err) => {
  const refusal = (code: string, status: TRPCError['code'], message: string) => ({
    code,
    error: new TRPCError({ code: status, message, cause: err }),
  });
  if (err instanceof VenueRefusalError)
    return refusal(
      `trade.venue.${err.refusal.code}`,
      err.refusal.code === 'venue_down' ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST',
      err.refusal.detail,
    );
  if (err instanceof AgentAccountError || err instanceof UserVenueDoorError || err instanceof ProtectionError)
    return refusal(err.code, STATUS[err.status] ?? 'SERVICE_UNAVAILABLE', err.message);
  return undefined;
};

export interface OwnAgentsDoor {
  readonly plans: OwnAgentPlans;
  readonly results: OwnAgentResultsDeps;
}

export function ownAgentsRouter(door: OwnAgentsDoor | null | undefined) {
  const on = (): OwnAgentsDoor => {
    if (!door)
      throw new UserVenueDoorError('your agents trade on your own venue account, and no venue is connected', 'trade.user_venue_off', 404);
    return door;
  };
  return router({
    results: mountRecord(
      OWN_AGENTS_RESULTS,
      async ({ ctx, input }) => ownAgentResults(on().results, ctx.principal, input.agentIds),
      refusalOf,
    ),
    plan: router({
      save: mountRecord(OWN_AGENTS_PLAN_SAVE, async ({ ctx, input }) => on().plans.save(ctx.principal, input, ctx.region), refusalOf),
      start: mountRecord(
        OWN_AGENTS_PLAN_START,
        async ({ ctx, input }) => on().plans.start(ctx.principal, input.agentId, ctx.region),
        refusalOf,
      ),
      stop: mountRecord(OWN_AGENTS_PLAN_STOP, async ({ ctx, input }) => on().plans.stop(ctx.principal, input.agentId), refusalOf),
    }),
  });
}

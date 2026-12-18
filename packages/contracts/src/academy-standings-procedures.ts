import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const standingOut = z.object({
  seasonId: z.string().guid(),
  userId: z.string().guid(),
  score: z.number().int(),
  updatedAt: z.iso.datetime({ offset: true }),
  rank: z.number().int(),
});

export const ACADEMY_STANDINGS = defineProcedure({
  ...base,
  name: 'academy.standings',
  kind: 'query',
  path: 'standings',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: {
    'academy.season_not_found': 'NOT_FOUND',
    'academy.standings_limit_unset': 'PRECONDITION_FAILED',
    'academy.tournament_disabled': 'FORBIDDEN',
  },
  input: z.object({ seasonId: z.string().guid(), limit: z.number().optional() }),
  output: z.array(standingOut),
  samples: [
    { verdict: 'accept', input: { seasonId: '33333333-3333-4333-8333-333333333333' } },
    { verdict: 'refuse', input: 42 },
  ],
});

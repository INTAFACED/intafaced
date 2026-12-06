import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';

/**
 * A record for a transport test: one call at `module`/`path` that takes any object and answers what `output` reads, so a
 * test of the client's wire (headers, refusals, sessions) goes through `api.call` as every caller does.
 */
export function wireRecord<O extends z.ZodType = z.ZodUnknown>(module: string, path: string, kind: 'query' | 'mutation', output?: O) {
  return defineProcedure({
    name: `${module}.${path}`,
    service: 'svc-tax',
    module,
    transport: 'trpc',
    kind,
    path,
    access: { caller: 'public' },
    refusals: {},
    input: z.object({}).passthrough(),
    output: (output ?? z.unknown()) as O,
    samples: [
      { verdict: 'accept', input: {} },
      { verdict: 'refuse', input: 42 },
    ],
  });
}

import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';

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

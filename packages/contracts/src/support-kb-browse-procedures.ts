import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { supportKbArticleSchema } from './support.js';

const base = {
  service: 'svc-support',
  module: 'support',
  transport: 'trpc',
  kind: 'query',
  access: { caller: 'public' },
  refusals: {},
} as const;
const limit = z.number().int().positive().max(20);

export const SUPPORT_KB_TOPIC = defineProcedure({
  ...base,
  name: 'support.kbTopic',
  path: 'kbTopic',
  input: z.object({ id: z.string().min(1).max(200), limit }).strict(),
  output: z
    .object({
      topic: z.object({ id: z.string(), name: z.string() }),
      count: z.number().int().positive(),
      articles: z.array(supportKbArticleSchema),
    })
    .nullable(),
  samples: [
    { verdict: 'accept', input: { id: 'kb-deposit-trading', limit: 4 } },
    { verdict: 'refuse', input: { id: 'kb-deposit-trading', limit: 0 } },
  ],
});

export const SUPPORT_KB_NEEDS_SIGN_IN = defineProcedure({
  ...base,
  name: 'support.kbNeedsSignIn',
  path: 'kbNeedsSignIn',
  input: z.object({ id: z.string().min(1).max(200) }).strict(),
  output: z.object({ signIn: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { id: 'kb-deposit-trading' } },
    { verdict: 'refuse', input: { id: '' } },
  ],
});

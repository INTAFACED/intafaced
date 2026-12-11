import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { academyCourseConversationsInputSchema, academyCourseConversationSummarySchema } from './academy-course-messages.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_COURSE_CONVERSATIONS = defineProcedure({
  ...base,
  name: 'academy.courseConversations',
  kind: 'query',
  path: 'courseConversations',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: {},
  input: academyCourseConversationsInputSchema,
  output: z.array(academyCourseConversationSummarySchema),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

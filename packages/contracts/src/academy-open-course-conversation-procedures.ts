import { defineProcedure } from './procedure.js';
import { academyCourseConversationInputSchema, academyCourseConversationSchema } from './academy-course-messages.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_OPEN_COURSE_CONVERSATION = defineProcedure({
  ...base,
  name: 'academy.openCourseConversation',
  kind: 'mutation',
  path: 'openCourseConversation',
  access: { caller: 'scope', scope: 'academy:write', module: 'academy' },
  refusals: { 'academy.conversation_not_found': 'NOT_FOUND' },
  input: academyCourseConversationInputSchema,
  output: academyCourseConversationSchema,
  samples: [
    { verdict: 'accept', input: { conversationId: '33333333-3333-4333-8333-333333333333', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

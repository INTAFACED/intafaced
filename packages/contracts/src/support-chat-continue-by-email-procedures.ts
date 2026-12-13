import { defineProcedure } from './procedure.js';
import { supportChatEmailResultSchema, supportChatSessionInputSchema } from './support-chat.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_CHAT_CONTINUE_BY_EMAIL = defineProcedure({
  ...base,
  name: 'support.chatContinueByEmail',
  kind: 'mutation',
  path: 'chatContinueByEmail',
  access: { caller: 'public' },
  refusals: {},
  input: supportChatSessionInputSchema,
  output: supportChatEmailResultSchema,
  samples: [
    { verdict: 'accept', input: { sessionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

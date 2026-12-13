import { defineProcedure } from './procedure.js';
import { supportChatSessionInputSchema, supportChatSessionSchema } from './support-chat.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_CHAT_CLOSE = defineProcedure({
  ...base,
  name: 'support.chatClose',
  kind: 'mutation',
  path: 'chatClose',
  access: { caller: 'public' },
  refusals: {},
  input: supportChatSessionInputSchema,
  output: supportChatSessionSchema,
  samples: [
    { verdict: 'accept', input: { sessionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

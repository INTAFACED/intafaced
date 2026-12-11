import { defineProcedure } from './procedure.js';
import { supportChatPollInputSchema, supportChatPollSchema } from './support-chat.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_CHAT_POLL = defineProcedure({
  ...base,
  name: 'support.chatPoll',
  kind: 'mutation',
  path: 'chatPoll',
  access: { caller: 'public' },
  refusals: {},
  input: supportChatPollInputSchema,
  output: supportChatPollSchema,
  samples: [
    { verdict: 'accept', input: { sessionId: '11111111-1111-4111-8111-111111111111', after: 0 } },
    { verdict: 'refuse', input: 42 },
  ],
});

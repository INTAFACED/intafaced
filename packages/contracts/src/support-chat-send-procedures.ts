import { defineProcedure } from './procedure.js';
import { supportChatMessageSchema, supportChatSendInputSchema } from './support-chat.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_CHAT_SEND = defineProcedure({
  ...base,
  name: 'support.chatSend',
  kind: 'mutation',
  path: 'chatSend',
  access: { caller: 'public' },
  refusals: {},
  input: supportChatSendInputSchema,
  output: supportChatMessageSchema,
  samples: [
    { verdict: 'accept', input: { sessionId: '11111111-1111-4111-8111-111111111111', clientMessageId: 'ethereum', body: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

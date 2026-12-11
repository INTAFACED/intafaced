import { defineProcedure } from './procedure.js';
import { supportChatOpenInputSchema, supportChatOpenResultSchema } from './support-chat.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_CHAT_OPEN = defineProcedure({
  ...base,
  name: 'support.chatOpen',
  kind: 'mutation',
  path: 'chatOpen',
  access: { caller: 'public' },
  refusals: {},
  input: supportChatOpenInputSchema,
  output: supportChatOpenResultSchema,
  samples: [
    { verdict: 'accept', input: { clientKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', message: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

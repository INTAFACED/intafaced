import { defineProcedure } from './procedure.js';
import { supportChatMessageSchema, supportChatSendInputSchema } from './support-chat.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-support `.*`, one record per call: svc-support mounts each (`mountRecord`) and every app caller calls it by its record. */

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

import { defineProcedure } from './procedure.js';
import { supportChatPollInputSchema, supportChatPollSchema } from './support-chat.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-support `.*`, one record per call: svc-support mounts each (`mountRecord`) and every app caller calls it by its record. */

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

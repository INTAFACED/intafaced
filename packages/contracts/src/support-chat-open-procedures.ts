import { defineProcedure } from './procedure.js';
import { supportChatOpenInputSchema, supportChatOpenResultSchema } from './support-chat.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-support `.*`, one record per call: svc-support mounts each (`mountRecord`) and every app caller calls it by its record. */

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

import { defineProcedure, NO_INPUT } from './procedure.js';
import { supportChatAvailabilitySchema } from './support-chat.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-support `.*`, one record per call: svc-support mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_CHAT_AVAILABILITY = defineProcedure({
  ...base,
  name: 'support.chatAvailability',
  kind: 'query',
  path: 'chatAvailability',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: supportChatAvailabilitySchema,
  samples: [{ verdict: 'accept' }],
});

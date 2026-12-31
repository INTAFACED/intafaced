import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  IDENTITY_ASSISTANT_LIST,
  IDENTITY_ASSISTANT_DECIDE,
  IDENTITY_ASSISTANT_ASK,
} from '@intafaced/contracts/identity-assistant-procedures';
import { codedRefusal } from '../record-refusal.js';
import type { AssistantJobs } from './assistant-jobs.js';

export function createAssistantRouter(jobs: AssistantJobs) {
  return router({
    assistant: router({
      list: mountRecord(IDENTITY_ASSISTANT_LIST, ({ ctx }) => jobs.list(ctx.principal.userId), codedRefusal),
      decide: mountRecord(IDENTITY_ASSISTANT_DECIDE, ({ ctx, input }) => jobs.decide(ctx.principal.userId, input), codedRefusal),
      ask: mountRecord(IDENTITY_ASSISTANT_ASK, ({ input }) => jobs.ask(input), codedRefusal),
    }),
  });
}

import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { readReceipt } from './assistant-receipt.js';
import { readChecks, readResult } from './assistant-results.js';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  IDENTITY_ASSISTANT_LIST,
  IDENTITY_ASSISTANT_DECIDE,
  IDENTITY_ASSISTANT_ASK,
} from '@intafaced/contracts/identity-assistant-procedures';
import { codedRefusal } from '../record-refusal.js';
import type { AssistantJobs } from './assistant-jobs.js';

export function createAssistantRouter(jobs: AssistantJobs, lab?: string, pay?: string) {
  return router({
    assistant: router({
      list: mountRecord(IDENTITY_ASSISTANT_LIST, ({ ctx }) => jobs.list(ctx.principal.userId), codedRefusal),
      decide: mountRecord(
        IDENTITY_ASSISTANT_DECIDE,
        ({ ctx, input }) =>
          jobs.decide(
            ctx.principal.userId,
            input,
            input.action === 'share_test' || input.action === 'check_run' || input.action === 'review_run'
              ? (idea) =>
                  (input.action === 'share_test' ? readResult : readChecks)({
                    base: lab,
                    headers: forwardedPrincipalHeaders(ctx),
                    testId: input.action === 'review_run' ? input.review.testId : input.testId,
                    idea,
                  })
              : input.action === 'share_receipt'
                ? { receipt: (draft) => readReceipt({ id: input.id, draft, base: pay, headers: forwardedPrincipalHeaders(ctx) }) }
                : undefined,
          ),
        codedRefusal,
      ),
      ask: mountRecord(IDENTITY_ASSISTANT_ASK, ({ input }) => jobs.ask(input), codedRefusal),
    }),
  });
}

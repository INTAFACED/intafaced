import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import {
  NOTIFY_SECURITY_PAGE_READ,
  NOTIFY_SECURITY_PAGE_RECORD,
  SECURITY_PAGE_REFUSALS,
} from '@intafaced/contracts/notify-security-page-procedures';
import { SecurityPageError, type SecurityCheckBook } from './book.js';
import { shownProtections } from './page.js';

export type SecurityPageDeps = {
  book: SecurityCheckBook;
  on: boolean;
  now?: () => Date;
};

const STATUS = {
  [SECURITY_PAGE_REFUSALS.off]: 'PRECONDITION_FAILED',
  [SECURITY_PAGE_REFUSALS.conflict]: 'CONFLICT',
  [SECURITY_PAGE_REFUSALS.future]: 'BAD_REQUEST',
} as const;

const securityRefusal: RefusalOf = (err) =>
  err instanceof SecurityPageError
    ? { code: err.code, error: new TRPCError({ code: STATUS[err.code], message: err.code, cause: err }) }
    : undefined;

export function securityPageRouter({ book, on, now = () => new Date() }: SecurityPageDeps) {
  return router({
    read: mountRecord(
      NOTIFY_SECURITY_PAGE_READ,
      async () => {
        if (!on) throw new SecurityPageError(SECURITY_PAGE_REFUSALS.off);
        return shownProtections(await book.latest(), now());
      },
      securityRefusal,
    ),
    record: mountRecord(
      NOTIFY_SECURITY_PAGE_RECORD,
      async ({ ctx, input }) => {
        const stored = await book.record(
          { check: input.check, observedAt: new Date(input.observedAt), result: input.result, source: input.source },
          ctx.principal.userId,
          now(),
        );
        return { check: stored.check, observedAt: stored.observedAt.toISOString(), result: stored.result, source: stored.source };
      },
      securityRefusal,
    ),
  });
}

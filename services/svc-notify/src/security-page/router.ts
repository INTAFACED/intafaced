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
  /** NOTIFY_SECURITY_PAGE_ON: off until the owner approves the page's public text; off, `read` refuses. */
  on: boolean;
  now?: () => Date;
};

const STATUS = {
  [SECURITY_PAGE_REFUSALS.off]: 'PRECONDITION_FAILED',
  [SECURITY_PAGE_REFUSALS.conflict]: 'CONFLICT',
  [SECURITY_PAGE_REFUSALS.future]: 'BAD_REQUEST',
} as const;

/** The Security page's one refusal type in its wire form. */
const securityRefusal: RefusalOf = (err) =>
  err instanceof SecurityPageError
    ? { code: err.code, error: new TRPCError({ code: STATUS[err.code], message: err.code, cause: err }) }
    : undefined;

/**
 * The public Security page. `read` is signed-out and lists only the protections whose live check passes now;
 * while the page is off it refuses `notify.security_page_off` and lists nothing. `record` is a check's report, a founder
 * call under the notice board's scope (`admin:write`, module notify); readings are kept whether the page is on or off.
 */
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

import { REFUSALS, type RefusalCode } from '@intafaced/partner-desk-contract';

const HTTP_STATUS = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  TOO_MANY_REQUESTS: 429,
  SERVICE_UNAVAILABLE: 503,
} as const;

/** A named refusal: nothing was done, and the caller is told why. */
export class Refusal extends Error {
  readonly status: number;
  constructor(
    readonly code: RefusalCode,
    message: string,
    /** What the caller needs to decide what to do, for example the old and the new terms. */
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'Refusal';
    this.status = HTTP_STATUS[REFUSALS[code]];
  }
}

/**
 * The same refusal with "Nothing was sent". Only for whoever has just looked in our own database and found that this order or this
 * approval never left: people act on that sentence. Nobody else says it, least of all the client of the venue, which cannot know.
 */
export const nothingSent = (refusal: Refusal, nextAttempt?: number): Refusal =>
  new Refusal(refusal.code, `${refusal.message} Nothing was sent.`, {
    ...refusal.details,
    ...(nextAttempt === undefined ? {} : { attempt: nextAttempt }),
  });
/**
 * Somebody was told in the meantime that nothing was sent, and this request is from before that. It does nothing. It does not say either that
 * nothing was sent: an attempt with the newer number can be under way right now.
 */
export const oldAttempt = (code: 'order.attempt_old' | 'approval.attempt_old', now: number): Refusal =>
  new Refusal(
    code,
    `This request is from an earlier attempt (the next one is number ${now}), so it did nothing. Read again how it stands before you go on.`,
    {
      attempt: now,
    },
  );

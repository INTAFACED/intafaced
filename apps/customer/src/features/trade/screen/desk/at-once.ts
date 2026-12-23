import { answerIsYoungerThan } from '../../venue/shared-read';

/** What both desks hold an order to that is sent at the press, without its review. */

const BEST_PRICE_HOLDS_MS = 20_000;

/** Older than this, or never read, the best price says the connection may be gone: then the person looks first. */
export const bestIsFresh = (best: { asOf: string } | null | undefined): boolean => answerIsYoungerThan(best, BEST_PRICE_HOLDS_MS);

/** The service prepared nothing because this order isn't one to send without its review, so its review opens. */
export const REVIEWED_INSTEAD: ReadonlySet<string> = new Set([
  'trade.instant_over_cap',
  'trade.instant_cap_unset',
  'trade.instant_cap_invalid',
  'trade.instant_limit_only',
  'trade.instant_worth_unknown',
]);

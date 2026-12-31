import type { PreparedVenueAction, UserVenue } from '@intafaced/venue-contracts';
import type { StoredVenueAction } from './prepared-action-store.js';

/** What the exchange's own book says of a signed withdrawal. `refused`: it gave the money back. Null: the book has nothing of it. */
export async function withdrawalStands(
  { account, nonce }: Pick<PreparedVenueAction, 'account' | 'nonce'>,
  venue: Pick<UserVenue, 'withdrawal'>,
): Promise<'done' | 'on_its_way' | 'refused' | null> {
  const paid = (await venue.withdrawal(account, nonce)).value;
  if (!paid) return null;
  return paid.status === 'done' ? 'done' : paid.status === 'failed' ? 'refused' : 'on_its_way';
}

/**
 * What became of one attempt at a week's withdrawal. A smaller one may follow only an attempt that can't pay any more, so that of a whole week at most
 * one pays.
 * - `taken_back`: it was refused or withdrawn before anybody signed it
 * - `refused`: the exchange turned the signed one down, or gave its money back
 * - `on_its_way`: signed, and it may still pay
 */
export type PaydayAttempt = 'unsent' | 'taken_back' | 'refused' | 'on_its_way' | 'done';

export async function paydayAttempt(
  { signature, lastOutcome, prepared }: Pick<StoredVenueAction, 'signature' | 'lastOutcome' | 'prepared'>,
  venue: Pick<UserVenue, 'withdrawal'>,
): Promise<PaydayAttempt> {
  const refusal = lastOutcome?.definite && !lastOutcome.accepted ? lastOutcome.refusal : null;
  if (!signature) return refusal ? 'taken_back' : 'unsent';
  // The exchange's own book comes first: an answer can be about a second copy, sent when the first one had gone through long ago.
  return (await withdrawalStands(prepared, venue)) ?? (refusal ? 'refused' : 'on_its_way');
}

/** Of a whole week. `none`: nothing of it was made ready, or all of it was taken back unsigned. */
export type PaydayState = 'none' | Exclude<PaydayAttempt, 'taken_back'>;
export const paydayState = (attempts: readonly PaydayAttempt[]): PaydayState =>
  (['done', 'on_its_way', 'unsent', 'refused'] as const).find((one) => attempts.includes(one)) ?? 'none';

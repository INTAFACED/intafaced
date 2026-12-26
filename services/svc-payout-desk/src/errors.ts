import { Refusal } from '@intafaced/feature-kit';

export { Refusal };
export const chainUnavailable = () =>
  new Refusal('payout_desk.chain_unavailable', 'The network did not answer. Nothing was sent; try again.');
/** The service stands still, or its picture of the chain is old. */
export const notUpToDate = (why: string) => new Refusal('payout_desk.not_up_to_date', why);

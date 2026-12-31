import type { Held } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { App } from '../app.js';
import { lower } from '../chain/chain.js';
import { reasonOf, Refusal } from '../errors.js';

/**
 * Asked right before anything goes out that could spend from a wallet, and the answer is never kept. Null: it may go. A wallet that nobody here has
 * proven belongs to no account, so none of them can be frozen.
 */
export async function heldFor(app: App, wallet: Address): Promise<Held | null> {
  const [owner] = await app.sql<{ person: string }[]>`SELECT person FROM wallet_owners WHERE wallet = ${lower(wallet)}`;
  if (owner === undefined) return null;
  try {
    return (await app.freeze.frozen(owner.person)) ? 'frozen' : null;
  } catch (err) {
    app.log.warn({ err: reasonOf(err) }, 'nobody could say whether an account is frozen, so nothing goes out for it');
    return 'unanswered';
  }
}

/** For everything that starts something new. What ends or takes back an order never asks this. */
export async function refuseWhileFrozen(app: App, wallet: Address): Promise<void> {
  const held = await heldFor(app, wallet);
  if (held !== null) throw refusalOf(held);
}
export const refusalOf = (held: Held): Refusal =>
  held === 'frozen'
    ? new Refusal('onchain_desk.frozen', 'Your account is frozen, so nothing new is ordered. What is there already can be ended.')
    : new Refusal('onchain_desk.freeze_unknown', 'We could not check whether your account is frozen, so nothing was ordered. Try again.');

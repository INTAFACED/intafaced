import { FreezeUnanswered, type FreezeReader } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { App } from '../app.js';
import { lower } from '../chain/chain.js';
import { reasonOf, Refusal } from '../errors.js';

/** Why nothing new goes out for a wallet: its owner froze their account, or nobody could say whether they did. */
export type Held = 'frozen' | 'unanswered';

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

const SLOW_MS = 1_000;
const QUIET_MS = 5_000;
/**
 * When svc-identity hangs, everybody would wait for it one after the other, and a stop that has to sell now behind them. So after one question that
 * hung it isn't asked for a few seconds, and nothing goes out in that time. A quick "no answer" is about one person alone and holds up nobody.
 */
export function patiently(reader: FreezeReader): FreezeReader {
  let quietUntil = 0;
  return {
    async frozen(userId) {
      const began = Date.now();
      if (began < quietUntil) throw new FreezeUnanswered('svc-identity hung a moment ago');
      try {
        return await reader.frozen(userId);
      } catch (err) {
        if (Date.now() - began >= SLOW_MS) quietUntil = Date.now() + QUIET_MS;
        throw err;
      }
    },
  };
}

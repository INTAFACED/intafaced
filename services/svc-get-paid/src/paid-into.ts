/**
 * Where somebody is paid: into the wallet that the app gave them, or into one of their own that has signed for it. A link names one wallet for as long as
 * it stands. So whoever changes theirs has the old links say so, and none of them goes on paying the old wallet, or begins to pay the new one, unsaid.
 */
import { hexOf, Refusal } from '@intafaced/feature-kit';
import { FIND_LASTS_SECONDS, paidIntoData, type PaidInto } from '@intafaced/get-paid-contract';
import type { Address } from 'viem';
import type { App } from './app.js';
import { transact, type Db } from './db.js';
import { signedBy } from './network.js';
import { notFrozen, ownersOf, type Row, type Who } from './people.js';
import { oneAtATime } from './purse.js';

const of = ({ wallet, paid_into, handle }: Pick<Row, 'wallet' | 'paid_into' | 'handle'>): PaidInto => ({
  wallet: paid_into ?? wallet,
  own: paid_into !== null,
  seller: handle,
});

/** `now`: nothing but what is true at this moment will do. */
export async function paidWallet(app: App, who: Who, now = false): Promise<Row & { into: Address }> {
  const me = await app.people.me(who, now);
  const into = me.paid_into ?? me.wallet;
  if (into === null) throw new Refusal('get_paid.no_wallet', 'Make your wallet first, or choose one of your own to be paid into.');
  return { ...me, into };
}
export async function paidIntoOf({ sql }: Pick<App, 'sql'>, user: string): Promise<PaidInto> {
  const [row] = await sql<Row[]>`SELECT user_id, handle, wallet, paid_into FROM people WHERE user_id = ${user}`;
  return of(row ?? { wallet: null, paid_into: null, handle: null });
}
/** It changed while they pressed. Whoever holds the lock on this leader asks. */
export async function isStillPaid(tx: Db, user: string, wallet: Address): Promise<boolean> {
  const [row] = await tx<Row[]>`SELECT user_id, handle, wallet, paid_into FROM people WHERE user_id = ${user}`;
  return row !== undefined && (row.paid_into ?? row.wallet) === wallet;
}
/** The same where nobody is signed in who could be asked, as for the key of a shop. */
export async function isPaidNow(app: App, user: string, wallet: Address): Promise<boolean> {
  const { own, wallet: into } = await paidIntoOf(app, user);
  return into === wallet && (own || (await ownersOf(app, wallet)).includes(user));
}

/** What goes back leaves the wallet that was paid, also when they have left that one since. Only where the app has given them a new wallet it leaves that. */
export async function refundsFrom({ sql }: Pick<App, 'sql'>, { user_id, wallet }: Row, paid: Address): Promise<Address> {
  if (wallet === null || paid === wallet) return paid;
  const [own] = await sql`SELECT 1 FROM own_wallets WHERE user_id = ${user_id} AND wallet = ${paid}`;
  return own ? paid : wallet;
}

/**
 * What we were to send for somebody who has signed and not paid yet stays here for good, like a payment whose time is over. A member goes on paying by what
 * they signed.
 */
async function change(app: App, who: Who, paidInto: Address | null, wallet: Address): Promise<PaidInto> {
  await notFrozen(app, [who.id]);
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `leader:${who.id}`);
    await tx`UPDATE people SET paid_into = ${paidInto} WHERE user_id = ${who.id}`;
    if (paidInto !== null) await tx`INSERT INTO own_wallets (user_id, wallet) VALUES (${who.id}, ${paidInto}) ON CONFLICT DO NOTHING`;
    await tx`
      UPDATE offers SET moved_at = CASE WHEN to_wallet = ${wallet} THEN NULL ELSE coalesce(moved_at, now()) END
      WHERE owner = ${who.id} AND state <> 'ended'`;
    await tx`
      UPDATE payments p SET dead_at = now() FROM offers o
      WHERE o.id = p.offer_id AND o.owner = ${who.id} AND o.moved_at IS NOT NULL AND p.kind = 'pay' AND p.how = 'wallet' AND NOT p.wallet_card
        AND p.signature IS NOT NULL AND NOT p.own_send AND NOT p.was_sent AND p.dead_at IS NULL AND p.outcome IS NULL AND p.seen IS NULL
        AND NOT EXISTS (SELECT 1 FROM payments paid WHERE paid.member_id = p.member_id AND paid.kind = 'pay' AND (paid.seen = 'paid' OR paid.outcome = 'paid'))`;
  });
  app.promises?.tellSoon();
  return paidIntoOf(app, who.id);
}

/** The wallet signs itself, so nobody is ever paid into an address that they mistyped or that isn't theirs. */
export async function payInto(
  app: App,
  who: Who,
  { wallet, at, signature }: { wallet: Address; at: number; signature: string },
): Promise<PaidInto> {
  if (Math.abs(Date.now() / 1000 - at) > FIND_LASTS_SECONDS)
    throw new Refusal('get_paid.over', 'This took too long, or the clock of this device is off. Try again.');
  const me = await app.people.me(who, true);
  if (me.handle === null) throw new Refusal('get_paid.names_unavailable', 'We can’t look you up right now. Try again in a moment.');
  const asked = paidIntoData({ wallet, seller: me.handle, at, network: app.network.at });
  if (!(await signedBy(wallet, asked, hexOf(signature))))
    throw new Refusal('get_paid.signature_wrong', 'The signature doesn’t fit, so nothing was changed.');
  // That account would be frozen, and count what leaves its wallet, and nothing of it would reach this one.
  if ((await ownersOf(app, wallet)).some((id) => id !== who.id))
    throw new Refusal('get_paid.wallet_theirs', 'This wallet belongs to another account here. Choose one that is only yours.');
  return change(app, who, wallet === me.wallet ? null : wallet, wallet);
}
/** Back into the wallet that the app gave them. */
export async function payIntoOurs(app: App, who: Who): Promise<PaidInto> {
  const { wallet } = await app.people.me(who, true);
  if (wallet === null) throw new Refusal('get_paid.no_wallet', 'Make your wallet first.');
  return change(app, who, null, wallet);
}

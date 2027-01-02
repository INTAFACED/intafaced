/**
 * Where somebody is paid: into the wallet that the app gave them, or into one of their own that has signed for it. A link names one wallet for as long as
 * it stands. So whoever changes theirs has the old links say so, and none of them goes on paying the old wallet, or begins to pay the new one, unsaid.
 *
 * Another wallet counts a day after it was asked for. They hear of it at once and can stop it until then, and the wallet of before is paid meanwhile. It
 * counts at once where that wallet signs that it agrees, and where nobody has ever had anything to pay them by. Only `NextWallets` makes one count after
 * its day. So a service that is late keeps the old wallet for longer, and never the other way round.
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { hexOf, messageOf, Refusal } from '@intafaced/feature-kit';
import { agreeData, FIND_LASTS_SECONDS, paidIntoData, type PaidInto } from '@intafaced/get-paid-contract';
import type { Address } from 'viem';
import type { App } from './app.js';
import { transact, type Db } from './db.js';
import { ownId } from './ids.js';
import { signedBy } from './network.js';
import { isOverdue, notFrozen, ownersOf, type Row, type Who } from './people.js';
import { oneAtATime } from './purse.js';
import { notice } from './tell.js';

interface AskRow {
  readonly id: string;
  readonly user_id: string;
  /** A wallet of their own, or null: back into the one that the app gave them. */
  readonly wallet: Address | null;
  readonly asked_at: Date;
  readonly counts_at: Date;
  readonly ended_at: Date | null;
  readonly how: 'counted' | 'stopped' | 'replaced' | 'frozen' | null;
}
type Kept = Pick<Row, 'wallet' | 'paid_into' | 'handle'> & { readonly paused_at: Date | null };
const NOBODY: Kept = { wallet: null, paid_into: null, handle: null, paused_at: null };
const openAsk = async (db: Db, user: string): Promise<AskRow | undefined> =>
  (await db<AskRow[]>`SELECT * FROM paid_into_asks WHERE user_id = ${user} AND ended_at IS NULL`)[0];
const keptOf = async (db: Db, user: string): Promise<Kept> =>
  (await db<Kept[]>`SELECT wallet, paid_into, handle, paused_at FROM people WHERE user_id = ${user}`)[0] ?? NOBODY;
function said({ wallet, paid_into, handle, paused_at }: Kept, ask: AskRow | undefined, isReal: boolean): PaidInto {
  const to = ask && (ask.wallet ?? wallet);
  return {
    wallet: paid_into ?? wallet,
    own: paid_into !== null,
    seller: handle,
    ...(isReal ? { ownOnly: true } : {}),
    ...(ask && to
      ? {
          next: {
            id: ask.id,
            wallet: to,
            own: ask.wallet !== null,
            askedAt: ask.asked_at.toISOString(),
            counts: ask.counts_at.toISOString(),
          },
        }
      : {}),
    ...(paused_at === null ? {} : { pausedAt: paused_at.toISOString() }),
  };
}

/**
 * With real money only the seller's own wallet can send a refund, and the one that the app made can't yet. Whatever came into that one could never go back,
 * so there nobody is asked for money into it.
 */
const ownFirst = () =>
  new Refusal(
    'get_paid.own_wallet_first',
    'Set your own wallet first, under Get paid, Paid into. The wallet that the app made for you can’t send a refund with real money yet.',
  );
/** Where whatever they sell from now on is paid. */
export async function sellsInto(app: App, who: Who): Promise<Row & { into: Address }> {
  const me = await app.people.me(who, true);
  if (app.gate.isReal && (me.paid_into === null || me.paid_into === me.wallet)) throw ownFirst();
  return paidWallet(app, who, true);
}
/** `now`: nothing but what is true at this moment will do. */
export async function paidWallet(app: App, who: Who, now = false): Promise<Row & { into: Address }> {
  const me = await app.people.me(who, now);
  const into = me.paid_into ?? me.wallet;
  if (into === null) throw new Refusal('get_paid.no_wallet', 'Make your wallet first, or choose one of your own to be paid into.');
  return { ...me, into };
}
export async function paidIntoOf({ sql, gate }: Pick<App, 'sql' | 'gate'>, user: string): Promise<PaidInto> {
  const [row, ask] = await Promise.all([keptOf(sql, user), openAsk(sql, user)]);
  return said(row, ask, gate.isReal);
}
/** It changed while they pressed. Whoever holds the lock on this leader asks. */
export async function isStillPaid(tx: Db, user: string, wallet: Address): Promise<boolean> {
  const [row] = await tx<Row[]>`SELECT user_id, handle, wallet, paid_into FROM people WHERE user_id = ${user}`;
  return row !== undefined && (row.paid_into ?? row.wallet) === wallet;
}
/** The same where nobody is signed in who could be asked, as for the key of a shop. */
export async function isPaidNow(app: App, user: string, wallet: Address): Promise<boolean> {
  const { own, wallet: into } = await paidIntoOf(app, user);
  return into === wallet && (own || (!app.gate.isReal && (await ownersOf(app, wallet)).includes(user)));
}

/** What goes back leaves the wallet that was paid, also when they have left that one since. Only where the app has given them a new wallet it leaves that. */
export async function refundsFrom({ sql }: Pick<App, 'sql'>, { user_id, wallet }: Row, paid: Address): Promise<Address> {
  if (wallet === null || paid === wallet) return paid;
  const [own] = await sql`SELECT 1 FROM own_wallets WHERE user_id = ${user_id} AND wallet = ${paid}`;
  return own ? paid : wallet;
}

/**
 * What we were to send for somebody who has signed a one-off payment and not paid yet stays here for good, like a payment whose time is over. Members go on
 * paying by what they signed, also those whose first payment is still to come after their free days.
 */
const letGo = (tx: Db, owner: string, which: 'moved' | 'all') => tx`
  UPDATE payments p SET dead_at = now() FROM offers o
  WHERE o.id = p.offer_id AND o.owner = ${owner} AND (o.moved_at IS NOT NULL OR ${which === 'all'}) AND o.kind <> 'member' AND p.kind = 'pay' AND p.how = 'wallet'
    AND NOT p.wallet_card AND p.signature IS NOT NULL AND NOT p.own_send AND NOT p.was_sent AND p.dead_at IS NULL AND p.outcome IS NULL AND p.seen IS NULL`;
/** From now on it is this one. Whoever calls it holds the turn of this seller. */
async function count(tx: Db, user: string, { paidInto, wallet }: { paidInto: Address | null; wallet: Address }): Promise<void> {
  await tx`UPDATE people SET paid_into = ${paidInto} WHERE user_id = ${user}`;
  if (paidInto !== null) await tx`INSERT INTO own_wallets (user_id, wallet) VALUES (${user}, ${paidInto}) ON CONFLICT DO NOTHING`;
  await tx`
    UPDATE offers SET moved_at = CASE WHEN to_wallet = ${wallet} THEN NULL ELSE coalesce(moved_at, now()) END
    WHERE owner = ${user} AND state <> 'ended'`;
  await letGo(tx, user, 'moved');
}
const endAsk = (tx: Db, id: string, how: NonNullable<AskRow['how']>) =>
  tx`UPDATE paid_into_asks SET ended_at = now(), how = ${how} WHERE id = ${id} AND ended_at IS NULL`;
const askKey = (id: string, what: string): string => `get-paid:into:${id}:${what}`;
async function countAsk(tx: Db, ask: AskRow, wallet: Address): Promise<void> {
  await count(tx, ask.user_id, { paidInto: ask.wallet, wallet });
  await endAsk(tx, ask.id, 'counted');
  await notice(tx, { key: askKey(ask.id, 'counts'), user_id: ask.user_id, kind: 'paid_into_counts' });
}

/** Nobody has ever had a link, a sale or a shop to pay them by, so there is nothing that somebody else could turn to another wallet. */
async function hasSold(tx: Db, user: string): Promise<boolean> {
  const [row] = await tx<{ has: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM offers WHERE owner = ${user}) OR EXISTS (SELECT 1 FROM shops WHERE owner = ${user}) AS has`;
  return row?.has !== false;
}
/** `id`: of this one press. Whoever never heard the answer sends it again, and it asks once, also when it was stopped or has counted since. */
async function ask(
  app: App,
  me: Row,
  { id, paidInto, wallet }: { id: string; paidInto: Address | null; wallet: Address },
): Promise<PaidInto> {
  const user = me.user_id;
  await notFrozen(app, [user]);
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `leader:${user}`);
    const [known] = await tx`SELECT 1 FROM paid_into_asks WHERE id = ${id}`;
    if (known) return;
    const { paid_into } = await keptOf(tx, user);
    const open = await openAsk(tx, user);
    const into = paid_into ?? me.wallet;
    if (into === wallet || (open && open.wallet === paidInto)) return;
    if (open) await endAsk(tx, open.id, 'replaced');
    const [made] = await tx<AskRow[]>`INSERT INTO paid_into_asks (id, user_id, wallet) VALUES (${id}, ${user}, ${paidInto}) RETURNING *`;
    if (!made) throw new Error('a change that was asked for is gone');
    if (into === null || !(await hasSold(tx, user))) await countAsk(tx, made, wallet);
    else await notice(tx, { key: askKey(id, 'asked'), user_id: user, kind: 'paid_into_asked', ask: id });
  });
  app.promises?.tellSoon();
  return paidIntoOf(app, user);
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
  if (app.gate.isReal && wallet === me.wallet) throw ownFirst();
  return ask(app, me, { id: ownId(who.id, `into:${wallet}:${at}`), paidInto: wallet === me.wallet ? null : wallet, wallet });
}
/** Back into the wallet that the app gave them. */
export async function payIntoOurs(app: App, who: Who, { id }: { id?: string | undefined }): Promise<PaidInto> {
  if (app.gate.isReal) throw ownFirst();
  const me = await app.people.me(who, true);
  if (me.wallet === null) throw new Refusal('get_paid.no_wallet', 'Make your wallet first.');
  return ask(app, me, { id: ownId(who.id, `into:ours:${id ?? randomUUID()}`), paidInto: null, wallet: me.wallet });
}

const myAsk = async (db: Db, who: Who, id: string): Promise<AskRow> => {
  const [row] = await db<AskRow[]>`SELECT * FROM paid_into_asks WHERE id = ${id} AND user_id = ${who.id}`;
  if (!row) throw new Refusal('get_paid.not_found', 'There is nothing of yours here.');
  return row;
};
const isOff = () => new Refusal('get_paid.over', 'This change was stopped. Nothing was changed.');
/** What was asked for before or in a freeze never counts: whoever got in may have asked for it. */
async function endsFrozen(app: App, { id, user_id, asked_at }: AskRow): Promise<boolean> {
  if (!isOverdue(await app.freeze.paused(user_id), asked_at)) return false;
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `leader:${user_id}`);
    await endAsk(tx, id, 'frozen');
  });
  return true;
}
/** The wallet that is paid until then says yes to this one change. */
export async function agree(app: App, who: Who, { id, signature }: { id: string; signature: string }): Promise<PaidInto> {
  const me = await app.people.me(who, true);
  if (me.handle === null) throw new Refusal('get_paid.names_unavailable', 'We can’t look you up right now. Try again in a moment.');
  const before = await myAsk(app.sql, who, id);
  if (before.how === 'counted') return paidIntoOf(app, who.id);
  if (before.ended_at !== null) throw isOff();
  const [from, wallet] = [me.paid_into ?? me.wallet, before.wallet ?? me.wallet];
  if (from === null || wallet === null) throw isOff();
  const asked = agreeData({ ask: id, from, wallet, seller: me.handle, network: app.network.at });
  if (!(await signedBy(from, asked, hexOf(signature))))
    throw new Refusal('get_paid.signature_wrong', 'The signature doesn’t fit, so nothing was changed.');
  await notFrozen(app, [who.id]);
  if (await endsFrozen(app, before)) throw isOff();
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `leader:${who.id}`);
    const now = await myAsk(tx, who, id);
    if (now.how === 'counted') return;
    const { paid_into } = await keptOf(tx, who.id);
    if (now.ended_at !== null || (paid_into ?? me.wallet) !== from) throw isOff();
    await countAsk(tx, now, wallet);
  });
  app.promises?.tellSoon();
  return paidIntoOf(app, who.id);
}
/** Whoever is first has it: this, or the day that is over. One that comes late stops only the change it names, and never a newer one. */
export async function stopNext(app: App, who: Who, id: string): Promise<PaidInto> {
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `leader:${who.id}`);
    const now = await myAsk(tx, who, id);
    if (now.how === 'counted') throw new Refusal('get_paid.over', 'The new wallet counts already. Pause your links, then change it back.');
    await endAsk(tx, id, 'stopped');
  });
  return paidIntoOf(app, who.id);
}

/** None of their links takes a payment until they say so, and what somebody has signed for one and not sent yet stays here. */
export async function pauseLinks(app: App, who: Who, paused: boolean): Promise<PaidInto> {
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `leader:${who.id}`);
    const was = (await keptOf(tx, who.id)).paused_at;
    if ((was !== null) === paused) return;
    const [now] = await tx<{ paused_at: Date | null }[]>`
      INSERT INTO people (user_id, paused_at) VALUES (${who.id}, ${paused ? new Date() : null})
      ON CONFLICT (user_id) DO UPDATE SET paused_at = excluded.paused_at RETURNING paused_at`;
    if (now?.paused_at == null) return;
    await letGo(tx, who.id, 'all');
    await notice(tx, { key: `get-paid:paused:${who.id}:${now.paused_at.getTime()}`, user_id: who.id, kind: 'links_paused' });
  });
  app.promises?.tellSoon();
  return paidIntoOf(app, who.id);
}
/** `hold`: whoever pauses them at this moment waits until what the caller writes is written, or the caller reads here that they have. */
export async function isPaused(db: Db, owner: string, { hold = false } = {}): Promise<boolean> {
  const [row] = await db<
    { paused_at: Date | null }[]
  >`SELECT paused_at FROM people WHERE user_id = ${owner} ${hold ? db`FOR SHARE` : db``}`;
  return row?.paused_at != null;
}

const AT_ONCE = 50;
/** Makes each one count once its day is over. */
export class NextWallets {
  private readonly over = new AbortController();
  private work: Promise<void> = Promise.resolve();
  constructor(private readonly app: App) {}
  start(): void {
    this.work = this.run();
  }
  async stop(): Promise<void> {
    this.over.abort();
    await this.work;
  }
  private async run(): Promise<void> {
    const { app, over } = this;
    while (!over.signal.aborted) {
      await this.round().catch((err: unknown) => app.log.warn({ err: messageOf(err) }, 'the next wallets could not be looked at'));
      await sleep(app.settings.GET_PAID_POLL_MS, undefined, { signal: over.signal }).catch(() => undefined);
    }
  }
  /** Only one that its owner was told of: a change that nobody has heard of could be stopped by nobody. In no order, so that none holds up the others. */
  async round(): Promise<void> {
    const { app } = this;
    const due = await app.sql<AskRow[]>`
      SELECT a.* FROM paid_into_asks a JOIN notices n ON n.ask = a.id AND n.told_at IS NOT NULL
      WHERE a.ended_at IS NULL AND a.counts_at <= now() ORDER BY random() LIMIT ${AT_ONCE}`;
    for (const one of due)
      await this.judge(one).catch((err: unknown) =>
        app.log.warn({ err: messageOf(err) }, 'a next wallet waits: its account could not be asked about'),
      );
  }
  private async judge(one: AskRow): Promise<void> {
    const { app } = this;
    if (await endsFrozen(app, one)) return;
    await transact(app.sql, async (tx) => {
      await oneAtATime(tx, `leader:${one.user_id}`);
      const [now] = await tx<AskRow[]>`SELECT * FROM paid_into_asks WHERE id = ${one.id} AND ended_at IS NULL AND counts_at <= now()`;
      const wallet = now && (now.wallet ?? (await keptOf(tx, one.user_id)).wallet);
      if (now && wallet) await countAsk(tx, now, wallet);
    });
    app.promises?.tellSoon();
  }
}

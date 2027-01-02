import { hexOf, lowerHex, Refusal } from '@intafaced/feature-kit';
import type { Purchase, Signed, ToSign } from '@intafaced/get-paid-contract';
import { FIND_LASTS_SECONDS, findData, MOST_MONTHS, proveData } from '@intafaced/get-paid-contract';
import { MOST_AT_ONCE } from '@intafaced/money-contract';
import type { Address, Hex } from 'viem';
import { nowOf, type App } from './app.js';
import { transact, type Db } from './db.js';
import { buyersOf, hadFree, takeFree } from './free.js';
import { hashOf, idFrom, newCode, nonceOf, ownId } from './ids.js';
import { judge } from './judge.js';
import { sumOf } from './money.js';
import { addressWaits, DAY, HOUR, isForLater, monthsFrom, READY } from './months.js';
import { signedBy } from './network.js';
import { madeBefore } from './offers.js';
import { isPaused } from './paid-into.js';
import { inTheirAccount, madeWallet, notFrozen, ownersOf, paysItself, walletOf, type Buyer, type Who } from './people.js';
import { heldBack, saidNo, unseen } from './promises.js';
import { keepUp, oneAtATime, seenNow, withMoney } from './purse.js';
import { atMost, paysOf } from './real-money.js';
import {
  caseOf,
  canStopHere,
  isNearEnd,
  isOnlyOnce,
  isSaid,
  isSkipped,
  isTooLate,
  isTrial,
  isUnsigned,
  NOBODY,
  priceOf,
  termsOf,
  toSignOf,
  wholes,
  type MemberRow,
  type OfferRow,
  type PaymentRow,
  type Whole,
  notOnlyOpened,
} from './rows.js';
import { takenBy } from './taken.js';
import { purchaseOf, shutOf, theySend } from './views.js';

const notFound = () => new Refusal('get_paid.not_found', 'There is nothing here.');
const over = (why: string) => new Refusal('get_paid.over', why);
const hadThem = () => over('You had your free days here already. Nothing was sent. Press again to see what it costs from today.');
const tooLate = () => over('This took too long. Open the link again.');
const wrongSignature = () => new Refusal('get_paid.signature_wrong', 'The signature doesn’t fit. Nothing was sent.');
export const SHUT: Record<NonNullable<ReturnType<typeof shutOf>>, string> = {
  closed: 'Nobody new is taken here right now.',
  ended: 'This has ended.',
  paid: 'This is paid already.',
  busy: 'Somebody is paying this at this moment.',
  overdue: 'The time to pay this has passed. Ask for a new one.',
  door: 'The group can’t let anybody in right now. Nothing was charged.',
  service: 'Payments can’t go out right now. Nothing was charged.',
  paused: 'The seller takes no payments for now. Nothing was sent.',
  moved: 'The seller is paid into another wallet now. Ask for a new link. Nothing was sent.',
};
/** So many seconds somebody has to send what they signed from their own wallet. Meanwhile it keeps the sale for them. */
const THEIR_TIME = 600n;
/** So often in a day one wallet can keep a thing that is sold once for itself and then not send the payment. */
const MOST_KEPT = 3;
/** So many purchases of one buyer that nobody has signed. */
const MOST_UNSIGNED = 30;

export async function whole({ sql }: App, buyer: Buyer, id: string): Promise<Whole> {
  // Whoever paid from the wallet of their account without signing in finds it in that account all the same.
  const [found] = await wholes(sql, sql`m.given::text = ${id} AND (m.buyer = ${buyer.of} OR m.user_id = ${buyer.userId})`, 1);
  if (!found) throw notFound();
  return found;
}
const answer = async (app: App, buyer: Buyer, id: string): Promise<Purchase> => purchaseOf(app, await whole(app, buyer, id));

/** The wallet has just signed this for this link and this browser, so whoever asks here has it. */
async function saysSo(
  app: App,
  buyer: Buyer,
  { data, code, wallet, at, signature }: { data: typeof findData; code: string; wallet: Address } & Proof,
): Promise<void> {
  if (Math.abs(Date.now() / 1000 - at) > FIND_LASTS_SECONDS)
    throw over('This took too long, or the clock of this device is off. Try again.');
  const { chainId, token } = app.network.at;
  const asked = data({ wallet, code, at, browser: buyer.of.replace(/^key:/, ''), network: { chainId, token, name: '', coin: '' } });
  if (!(await signedBy(wallet, asked, hexOf(signature)))) throw wrongSignature();
}
interface Proof {
  readonly at: number;
  readonly signature: string;
}
/** Whoever has the wallet has what it bought: it moves to the browser that asked. Only the owner of the wallet learns whether there is anything. */
export async function find(
  app: App,
  buyer: Buyer,
  { code, wallet, at, signature }: { code: string; wallet: Address } & Proof,
): Promise<Purchase> {
  await saysSo(app, buyer, { data: findData, code, wallet, at, signature });
  const [theirs] = await app.sql<{ given: string }[]>`
    UPDATE members SET buyer = ${buyer.of}, proven_at = now() WHERE id = (
      SELECT m.id FROM members m JOIN offers o ON o.id = m.offer_id
      WHERE o.code = ${code} AND m.wallet = ${wallet} AND m.buyer IS NOT NULL AND m.user_id IS NULL
        AND EXISTS (SELECT 1 FROM payments p WHERE p.member_id = m.id AND p.signature IS NOT NULL)
      ORDER BY m.created_at DESC LIMIT 1) RETURNING given`;
  if (!theirs) {
    // Their wallet has just proven itself, so this tells nobody else anything.
    const [signedIn] = await app.sql`
      SELECT 1 FROM members m JOIN offers o ON o.id = m.offer_id WHERE o.code = ${code} AND m.wallet = ${wallet} AND m.user_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM payments p WHERE p.member_id = m.id AND p.signature IS NOT NULL) LIMIT 1`;
    if (signedIn) throw over('You bought this with your INTAFACED account. Open it there.');
    throw notFound();
  }
  return answer(app, buyer, theirs.given);
}

/** From here on only the new key opens it. Whoever was sent the old link has nothing any more. */
export async function rekey(app: App, buyer: Buyer, { id, browser }: { id: string; browser: string }): Promise<Purchase> {
  const { member: m } = await whole(app, buyer, id);
  const next = { ...buyer, of: `key:${browser}` };
  await app.sql`UPDATE members SET buyer = ${next.of} WHERE id = ${m.id} AND buyer = ${buyer.of}`;
  return answer(app, next, id);
}

async function insert(
  tx: Db,
  rows: readonly Pick<
    PaymentRow,
    | 'id'
    | 'member_id'
    | 'offer_id'
    | 'owner'
    | 'n'
    | 'from_wallet'
    | 'to_wallet'
    | 'units'
    | 'covers_from'
    | 'covers_until'
    | 'valid_after'
    | 'valid_before'
    | 'waits'
    | 'own_send'
  >[],
) {
  for (const r of rows)
    await tx`
      INSERT INTO payments (id, kind, member_id, offer_id, owner, n, from_wallet, to_wallet, units, covers_from, covers_until, valid_after, valid_before, waits, own_send, nonce, request_hash)
      VALUES (${r.id}, 'pay', ${r.member_id}, ${r.offer_id}, ${r.owner}, ${r.n}, ${r.from_wallet}, ${r.to_wallet}, ${r.units}, ${r.covers_from}, ${r.covers_until},
        ${r.valid_after}, ${r.valid_before}, ${r.waits}, ${r.own_send}, ${nonceOf(r.id)}, '') ON CONFLICT (id) DO NOTHING`;
}
type For = Pick<MemberRow, 'id'> & { readonly wallet: Address };
const common = (offer: OfferRow, member: For, n: number) => ({
  id: idFrom(member.id, n),
  member_id: member.id,
  offer_id: offer.id,
  owner: offer.owner,
  n,
  from_wallet: member.wallet,
  to_wallet: offer.to_wallet,
  units: offer.units,
  own_send: false,
});
/**
 * `waits`: the first one waits for money from an exchange, and its time begins with that money. So all of them can be taken for so much longer, and none
 * goes before the time it is for. Of minutes there is only the first, because the next would be over before the money comes.
 */
const months = (
  offer: OfferRow,
  member: For,
  { start, from, first, waits = false }: { start: bigint; from: number; first: boolean; waits?: boolean },
) => {
  const every = offer.every ?? 'month',
    more = waits ? addressWaits(every).waits : 0n;
  return monthsFrom(start, every, { count: waits && every === 'minute' ? 1 : MOST_MONTHS, first }).map((m, i) => ({
    ...common(offer, member, from + i),
    covers_from: m.from,
    covers_until: m.until,
    valid_after: m.validAfter,
    valid_before: m.validBefore + more,
    waits,
  }));
};

interface Asked {
  readonly id: string;
  readonly code: string;
  readonly wallet: Address;
  readonly name: string;
  readonly invite?: string | undefined;
  /** The money comes from an exchange, to a wallet that their page made for this. */
  readonly later?: boolean | undefined;
  readonly proof?: Proof | undefined;
}
export async function buySignedIn(app: App, { who, buyer }: { who: Who; buyer: Buyer }, asked: Pick<Asked, 'id' | 'code' | 'invite'>) {
  // Whoever is signed in pays from the wallet that the app made.
  if (app.gate.isReal) throw madeWallet();
  const me = await walletOf(app, who);
  return buy(app, buyer, { ...asked, wallet: me.wallet, name: me.handle === null ? NOBODY : `@${me.handle}` });
}
/**
 * Whether this is the owner of the wallet: an account names its own, and whoever has none has signed with it in this browser before. Until then anybody can
 * name any wallet, so nobody hears what it has bought here, had for free or signed away. Each of those is asked for again once it has signed.
 */
async function isTheirs(tx: Db, buyer: Buyer, wallet: Address): Promise<boolean> {
  if (buyer.userId !== null) return true;
  const [proven] = await tx`SELECT 1 FROM members WHERE buyer = ${buyer.of} AND wallet = ${wallet} AND proven_at IS NOT NULL LIMIT 1`;
  return proven !== undefined;
}
/**
 * What is handed out to sign takes up the founders' day where the money is real, and naming a wallet that isn't theirs would cost a stranger nothing. So
 * there it signs first that it is theirs, which moves nothing. True: it has just done so.
 */
async function proves(
  app: App,
  buyer: Buyer,
  { code, wallet, proof }: Pick<Asked, 'proof'> & { code: string; wallet: Address },
): Promise<boolean> {
  if (!app.gate.isReal || (await isTheirs(app.sql, buyer, wallet))) return false;
  if (!proof) throw new Refusal('get_paid.prove_wallet', 'Your wallet confirms first that it’s yours. That moves no money.');
  await saysSo(app, buyer, { data: proveData, code, wallet, ...proof });
  return true;
}
/** Makes the purchase and says what to sign. Nobody has paid anything yet, and nobody is told of it. */
export async function buy(app: App, buyer: Buyer, asked: Asked): Promise<{ purchase: Purchase; toSign: ToSign[] }> {
  const wallet = lowerHex(asked.wallet);
  const later = asked.later === true;
  const hash = hashOf(['buy', asked.code, wallet, asked.invite ?? null, ...(later ? ['later'] : [])]);
  const known = async (db: Db) => {
    const [row] = await db<MemberRow[]>`SELECT * FROM members WHERE given = ${asked.id} AND buyer = ${buyer.of}`;
    return madeBefore(row, hash);
  };
  if (!(await known(app.sql))) {
    await keepUp(app);
    const { time } = seenNow(app);
    const ends = await app.gate.ends();
    const hasProven = await proves(app, buyer, { ...asked, wallet });
    // Before any words are handed out: those would take up the founders' day for a payment that is refused once it is signed.
    if (app.gate.isReal) await paysItself(app, wallet);
    await withMoney(app, wallet, async (tx, enough) => {
      if (await known(tx)) return;
      const [offer] = await tx<OfferRow[]>`SELECT * FROM offers WHERE code = ${asked.code}`;
      if (!offer) throw notFound();
      const brought = asked.invite !== undefined && offer.kind === 'member';
      if (later && (app.practice === null || asked.invite !== undefined || offer.kind === 'sale'))
        throw new Refusal('get_paid.no_exchange', 'This can’t be paid from an exchange. Pay it from a wallet.');
      const shut = await shutNow(app, tx, offer);
      // Whoever was brought along is no new member, so a link that takes nobody new takes them.
      const ownSend = theySend(app, offer) && buyer.userId === null && !later;
      // Whoever pays from an account or an exchange never sends it themselves.
      if (shut === null && !ownSend && app.sends !== 'on') throw new Refusal('get_paid.shut', SHUT.service);
      if (shut !== null && !(shut === 'closed' && brought)) throw new Refusal('get_paid.shut', SHUT[shut]);
      if (offer.to_wallet === wallet || offer.owner === buyer.userId) throw new Refusal('get_paid.yourself', 'This is your own link.');
      // So many by this person or this browser. Counted by the wallet, a stranger who names it would keep its owner out.
      const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM members m WHERE m.buyer = ${buyer.of} AND m.created_at > now() - interval '1 hour'
          AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.member_id = m.id AND p.signature IS NOT NULL)`;
      if (n >= MOST_UNSIGNED) throw new Refusal('get_paid.too_many', 'You opened this very often. Try again in an hour.');
      const theirs = hasProven || (await isTheirs(tx, buyer, wallet));
      if (theirs) await notTwice(app, tx, { offer, wallet });
      // Whoever was brought had their free days with their leader before, so they begin on the day they have paid until, or now if that is over.
      const isFree =
        offer.kind === 'member' &&
        offer.free_days > 0 &&
        !brought &&
        !(theirs && (await hadFree(tx, offer, { who: buyersOf({ user_id: buyer.userId, wallet }) })));
      // Free days need no money, so then it is like any other wallet: the address needs it by the day of the first payment.
      const waits = later && !isFree;
      const due = offer.due_at === null ? null : BigInt(Math.floor(offer.due_at.getTime() / 1000));
      const { waits: long, more } = addressWaits(null);
      const latest = atMost(time + (waits ? long + more : ownSend ? THEIR_TIME : HOUR), ends);
      const until = due !== null && due < latest ? due : latest;
      if (theirs && ownSend && (await openedAgain(tx, { offer, buyer, asked: { ...asked, wallet }, hash, until })))
        return enough(BigInt(offer.units));
      const member = await seated(tx, { offer, buyer, asked: { ...asked, wallet }, hash, waits });
      if (hasProven) await tx`UPDATE members SET proven_at = now() WHERE id = ${member.id}`;
      // Free days run from the yes. What is made ready here can be signed for some minutes (`isTooLate`), so nobody has less than all of them.
      const starts = member.free_until > time ? member.free_until : isFree ? time + BigInt(offer.free_days) * DAY + READY : time;
      // Whoever is charged on a later day needs the money on that day.
      if (!waits && (offer.kind !== 'member' || starts === time)) await enough(BigInt(offer.units), { onlyHas: !theirs });
      if (offer.kind === 'member') {
        await insert(tx, months(offer, { id: member.id, wallet }, { start: starts, from: 1, first: starts === time, waits }));
      } else {
        await insert(tx, [
          {
            ...common(offer, { id: member.id, wallet }, 1),
            covers_from: null,
            covers_until: null,
            valid_after: 0n,
            valid_before: until,
            waits,
            own_send: ownSend,
          },
        ]);
      }
    });
  }
  return words(app, buyer, asked.id);
}
/** One wallet has one running membership of one offer, and one payment for a thing on its way at a time. A second thing after the first is a second purchase. */
async function notTwice(app: App, tx: Db, { offer, wallet, but }: { offer: OfferRow; wallet: Address; but?: string }): Promise<void> {
  for (const w of await wholes(
    tx,
    tx`m.offer_id = ${offer.id} AND m.wallet = ${wallet} AND m.buyer IS NOT NULL AND m.id::text <> ${but ?? ''} AND ${notOnlyOpened(tx)}`,
  )) {
    // Whoever was brought is in before they sign, and may open their link as often as they like.
    if (isUnsigned(w)) continue;
    const { time } = seenNow(app);
    // It was handed to the network before a freeze kept it back, and until its time is over it can still arrive.
    const isOut = w.payments.some((p) => p.skipped_at !== null && p.was_sent && p.outcome === null && p.valid_before > time);
    const { state } = judge(caseOf(w, time));
    if (isOut || (offer.kind === 'member' ? state !== 'over' && state !== 'to_sign' : state === 'going' || state === 'to_fund'))
      throw new Refusal(
        'get_paid.have_it',
        offer.kind === 'member' && !isOut ? 'This wallet is a member already.' : 'Your payment for this is on its way.',
      );
  }
}
/**
 * Signing keeps what is sold once from everybody else until its time is over, also where they say stop right after it. Whoever does that again and again
 * without paying gets no further turn today. One that we were to send counts only where they stopped it: that it never went is no fault of theirs.
 * Nobody else can have stopped one that is counted here. A seller stops only a place in a membership (`inviteAgain`: `brought`, never on an invoice or a sale),
 * and everything else returns in the first line. The stop itself counts, signed or not: unsigned it keeps the sale just as long.
 */
async function notKeptAgain(app: App, tx: Db, { offer, member: m }: Whole): Promise<void> {
  if (!isOnlyOnce(offer)) return;
  const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM payments WHERE offer_id = ${offer.id} AND from_wallet = ${m.wallet} AND (own_send OR (${offer.kind !== 'member'} AND stop_asked_at IS NOT NULL)) AND signature IS NOT NULL
      AND seen IS DISTINCT FROM 'paid' AND (outcome IN ('missed', 'stopped') OR (outcome IS NULL AND (stop_asked_at IS NOT NULL OR valid_before <= ${seenNow(app).time}))) AND signed_at > now() - interval '1 day'`;
  if (n >= MOST_KEPT)
    throw over('This wallet approved it three times and never paid it. Pay from another wallet, or ask for a new link. Nothing was sent.');
}
/**
 * The same wallet opens the same link again, on its phone after the laptop or after a reload, and has signed nothing yet: it gets the payment of before,
 * under the same number and with new time. So only one of the two can ever be paid, and it counts once. It moves to whoever has just shown that the wallet
 * is theirs. False: there is none.
 */
async function openedAgain(
  tx: Db,
  { offer, buyer, asked, hash, until }: { offer: OfferRow; buyer: Buyer; asked: Asked; hash: string; until: bigint },
): Promise<boolean> {
  if (offer.kind === 'member') return false;
  const [before] = await tx<{ id: string; member_id: string }[]>`
    SELECT p.id, p.member_id FROM payments p JOIN members m ON m.id = p.member_id
    WHERE m.offer_id = ${offer.id} AND m.wallet = ${asked.wallet} AND m.buyer IS NOT NULL AND m.user_id IS NULL AND m.stop_asked_at IS NULL AND NOT m.by_address
      AND p.kind = 'pay' AND p.own_send AND p.signature IS NULL AND NOT p.agreed AND p.units = ${offer.units} AND p.to_wallet = ${offer.to_wallet}
      AND p.seen IS NULL AND p.undone_at IS NULL AND p.outcome IS NULL AND p.dead_at IS NULL AND p.stop_asked_at IS NULL
    ORDER BY p.created_at DESC LIMIT 1 FOR UPDATE OF p, m`;
  if (!before) return false;
  // Never for less time than it was handed out for: the words of before are still good.
  await tx`UPDATE payments SET valid_before = greatest(valid_before, ${until}) WHERE id = ${before.id}`;
  await tx`
    UPDATE members SET given = ${asked.id}, buyer = ${buyer.of}, name = ${asked.name}, request_hash = ${hash}, proven_at = now() WHERE id = ${before.member_id}`;
  return true;
}
/**
 * Whoever a leader has brought along takes the place that waits for them. Everybody else gets a new one. While nobody has signed for such a place, it is
 * whoever's opened it last, with a door of its own: nothing that somebody before them did there counts for them.
 */
async function seated(
  tx: Db,
  { offer, buyer, asked, hash, waits }: { offer: OfferRow; buyer: Buyer; asked: Asked; hash: string; waits: boolean },
): Promise<MemberRow> {
  if (asked.invite !== undefined && offer.kind === 'member') {
    // Whoever is signing for it at this moment has it. The next line looks only once they are done.
    await tx`SELECT 1 FROM members WHERE offer_id = ${offer.id} AND invite = ${asked.invite} FOR UPDATE`;
    const [theirs] = await tx<MemberRow[]>`
      UPDATE members SET given = ${asked.id}, buyer = ${buyer.of}, user_id = ${buyer.userId}, wallet = ${asked.wallet}, request_hash = ${hash},
        door = ${newCode()}, account = NULL, seat = 'none', seat_at = NULL, chat_asked_at = NULL, seen_in_at = NULL, stop_asked_at = NULL, proven_at = NULL
      WHERE offer_id = ${offer.id} AND invite = ${asked.invite} AND NOT EXISTS (
        SELECT 1 FROM payments p WHERE p.member_id = members.id AND (p.signature IS NOT NULL OR p.seen IS NOT NULL OR p.outcome = 'paid'))
      RETURNING *`;
    if (!theirs) throw notFound();
    // Opened before and never signed, perhaps by somebody else who had the link. Those numbers were made out to that wallet.
    await tx`DELETE FROM payments WHERE member_id = ${theirs.id}`;
    return theirs;
  }
  const [made] = await tx<MemberRow[]>`
    INSERT INTO members (id, given, offer_id, buyer, user_id, wallet, name, door, by_address, funded_at, request_hash)
    VALUES (${ownId(buyer.of, asked.id)}, ${asked.id}, ${offer.id}, ${buyer.of}, ${buyer.userId}, ${asked.wallet}, ${asked.name}, ${newCode()}, ${asked.later === true},
      ${asked.later === true && !waits ? new Date() : null}, ${hash}) RETURNING *`;
  if (!made) throw new Error('a purchase that was made is gone');
  return made;
}
export async function shutNow(app: App, db: Db, offer: OfferRow) {
  const [group] =
    offer.group_id === null
      ? []
      : await db<{ chat_id: string | null; trouble: string | null }[]>`SELECT chat_id, trouble FROM groups WHERE id = ${offer.group_id}`;
  const taken = await takenBy(db, offer);
  return shutOf(app, offer, { group: group ?? null, paid: taken === 'declined' ? 'busy' : taken, paused: await isPaused(db, offer.owner) });
}

export async function words(app: App, buyer: Buyer, id: string): Promise<{ purchase: Purchase; toSign: ToSign[] }> {
  let now = await whole(app, buyer, id);
  if (toSignOf(now).length === 0 && app.head !== null && isNearEnd(now, seenNow(app).time)) {
    const { member, offer, payments } = now;
    const last = payments.at(-1);
    if (last?.covers_until != null && member.wallet !== null) {
      const { covers_until: start, n } = last;
      const wallet = member.wallet;
      await transact(app.sql, async (tx) => {
        await oneAtATime(tx, `wallet:${wallet}`);
        await insert(tx, months(offer, { id: member.id, wallet }, { start, from: n + 1, first: false }));
      });
      now = await whole(app, buyer, id);
    }
  }
  const rows = member(now) && !isTooLate(now, nowOf(app) ?? 0n) ? toSignOf(now) : [];
  if (rows.length > 0) await notShut(app.sql, now);
  const { wallet } = now.member;
  if (rows.length > 0 && wallet !== null) {
    await proves(app, buyer, { code: now.offer.code, wallet });
    await app.gate.take(rows.map(paysOf), app.gate.isReal ? { wallet, has: await hasNow(app, wallet) } : undefined);
  }
  // Somebody who has stopped, or been put out, gets nothing more to sign for this one.
  return { purchase: await purchaseOf(app, now), toSign: rows.map((p) => ({ id: p.id, typedData: app.network.payData(termsOf(p)) })) };
}
/**
 * What it has in the block up to which we know what was paid, so nothing that has just left it counts as open as well. Or in the newest one, where that is
 * more: money that came a moment ago.
 */
async function hasNow({ network, head }: App, wallet: Address): Promise<bigint> {
  if (head === null) throw unseen();
  const [known, newest] = await Promise.all([network.balanceAt(wallet, head.hash), network.balance(wallet)]).catch(() => {
    throw unseen();
  });
  return newest > known ? newest : known;
}
/** What is signed from now on would go to a wallet that the seller has left, or they take nothing for now. */
export async function notShut(db: Db, { offer }: Whole): Promise<void> {
  if (offer.moved_at !== null) throw over(SHUT.moved);
  if (await isPaused(db, offer.owner)) throw over(SHUT.paused);
}
const member = ({ member: m, offer }: Whole): boolean => m.stop_asked_at === null && offer.state !== 'ended';

/** Finds the one signature that belongs to each of these. */
export async function fitting(
  rows: readonly PaymentRow[],
  signatures: readonly Signed[],
  data: (p: PaymentRow) => Parameters<typeof signedBy>[1],
): Promise<Map<string, Hex>> {
  const good = new Map<string, Hex>();
  await Promise.all(
    rows.map(async (row) => {
      const given = signatures.find((s) => s.id === row.id);
      if (!given) throw new Refusal('get_paid.signatures_missing', 'Something isn’t signed yet. Nothing was sent.');
      const signature = hexOf(given.signature);
      if (!(await signedBy(termsOf(row).from, data(row), signature))) throw wrongSignature();
      good.set(row.id, signature);
    }),
  );
  return good;
}
/**
 * Whoever doesn't want to sign a whole year signs the first months of it, without a gap: a month in between that nobody signed would put them out. When
 * the last signed one is near, they are asked for the next ones.
 */
function fromTheFirst(rows: readonly PaymentRow[], signatures: readonly Signed[]): readonly PaymentRow[] {
  const given = new Set(signatures.map((s) => s.id));
  const count = rows.findIndex((r) => !given.has(r.id));
  const [wanted, rest] = count === -1 ? [rows, []] : [rows.slice(0, count), rows.slice(count)];
  if (wanted.length === 0 || rest.some((r) => given.has(r.id)))
    throw new Refusal('get_paid.signatures_missing', 'Something isn’t signed yet. Nothing was sent.');
  return wanted;
}
type Yes = { id: string; signatures: readonly Signed[]; payNow?: boolean | undefined };
/** Written down first and sent afterwards, so an answer that got lost changes nothing. */
export async function sign(app: App, buyer: Buyer, asked: Yes): Promise<Purchase> {
  try {
    return await signOnce(app, buyer, asked);
  } catch (err) {
    // The same press on another device can have been faster. Then nobody hears that nothing was sent.
    if (!(err instanceof Refusal) || !err.code.endsWith('_unseen')) throw err;
    const now = await whole(app, buyer, asked.id);
    // An older signature for a higher price isn't the one they have just given.
    const open = toSignOf(now);
    if (!asked.signatures.every((s) => now.payments.some((p) => p.id === s.id && isSaid(p)) && !open.some((p) => p.id === s.id))) throw err;
    return purchaseOf(app, now);
  }
}
async function signOnce(app: App, buyer: Buyer, { id, signatures, payNow = false }: Yes): Promise<Purchase> {
  const before = await whole(app, buyer, id);
  const rows = toSignOf(before);
  // Signed already: the same press again, whatever it costs by now. The later months that nobody has signed yet have nothing to do with it.
  const has = (s: Signed) =>
    before.payments.some(
      (p) =>
        p.id === s.id &&
        p.signature !== null &&
        !isSkipped(p) &&
        (p.signature.toLowerCase() === s.signature.toLowerCase() || !rows.some((r) => r.id === s.id)),
    );
  if (rows.length === 0 || (signatures.length > 0 && signatures.every(has))) return purchaseOf(app, before);
  await app.gate.take(rows.map(paysOf));
  await keepUp(app);
  const { time } = seenNow(app);
  if (!member(before)) throw over('This one is over. Nothing was signed away.');
  const [first] = rows;
  const wallet = before.member.wallet;
  if (!first || wallet === null) throw notFound();
  if (isTooLate(before, time)) throw tooLate();
  // The words are the same as before the freeze, so the same signature fits. That they want it now has to be said beside it.
  const wants = (all: readonly PaymentRow[]) => {
    if (!payNow && all.some((p) => isSkipped(p) && signatures.some((s) => s.id === p.id))) throw heldBack();
  };
  wants(rows);
  const good = await fitting(fromTheFirst(rows, signatures), signatures, (p) => app.network.payData(termsOf(p)));
  // Kept also where it gets a no below, so that the next purchase is made with what they know by then.
  if (buyer.userId === null)
    await app.sql`UPDATE members SET proven_at = now() WHERE id = ${before.member.id} AND buyer = ${buyer.of} AND wallet = ${wallet}`;
  // Asked only once the signature has shown whose wallet it is: whether an account is frozen is nobody else's to learn.
  const isReal = app.gate.isReal;
  const owners = isReal ? await paysItself(app, wallet) : buyer.userId === null ? await ownersOf(app, wallet) : [buyer.userId];
  await notFrozen(app, owners);
  // What leaves the wallet of an account stands in that account, where its owner sees it and can stop it. So it is paid from there and nowhere else.
  if (!isReal && buyer.userId === null && owners.length > 0) {
    await inTheirAccount(app, wallet, owners);
    if (before.member.by_address) throw new Refusal('get_paid.no_exchange', 'This is the wallet of your account. Pay from it there.');
    throw new Refusal(
      'get_paid.account_wallet',
      'This is the wallet of your INTAFACED account. Sign in there and pay from it. Nothing was sent.',
    );
  }
  const payer = buyer.userId;
  const { promises } = app;
  if (payer !== null && promises && !(await promises.hears())) throw unseen();
  const questions = new Set<bigint>();
  const said = (p: PaymentRow | undefined) => p && JSON.stringify(app.network.payData(termsOf(p)));
  await withMoney(app, wallet, async (tx, enough) => {
    await oneAtATime(tx, `offer:${before.offer.id}`);
    await tx`SELECT 1 FROM members WHERE id = ${before.member.id} FOR UPDATE`;
    // A seller who changes their wallet or pauses their links at this moment waits until this is written, or this one reads that they have.
    await isPaused(tx, before.offer.owner, { hold: true });
    await tx`SELECT 1 FROM offers WHERE id = ${before.offer.id} FOR SHARE`;
    const [now] = await wholes(tx, tx`m.id = ${before.member.id}`, 1);
    if (!now || now.member.wallet !== wallet || now.member.buyer !== before.member.buyer || now.member.given !== before.member.given)
      throw notFound();
    if (!member(now)) throw over('This one is over. Nothing was signed away.');
    await notShut(tx, now);
    // The price changed while they were signing: what they read isn't what it costs now, so they read it again.
    if (priceOf(now) !== priceOf(before)) throw over('The price has just changed. Look at it again.');
    const left = toSignOf(now).filter((p) => good.has(p.id));
    // The same number can stand for other days by now. Only what they read is ever written down as signed.
    if (left.some((p) => said(p) !== said(rows.find((r) => r.id === p.id))))
      throw over('It changed at this very moment. Look at it again.');
    if (left.length === 0) return;
    wants(left);
    const isNew = !now.payments.some((p) => p.signature !== null || p.seen !== null);
    const { covers_from: from, valid_before } = first;
    /** They pay at once, also where another service of ours made the words and is some seconds ahead of this one. */
    const goesNow = isNew && !(from !== null && isForLater(now.offer.every ?? 'month', { covers_from: from, valid_before }));
    // Time went on since they were asked, and so did the network.
    if (isTooLate(now, seenNow(app).time)) throw tooLate();
    if (isNew) {
      const shut = await shutNow(app, tx, now.offer);
      if (shut !== null && !(shut === 'closed' && now.member.brought)) throw new Refusal('get_paid.over', SHUT[shut]);
      await notTwice(app, tx, { offer: now.offer, wallet, but: now.member.id });
      await notKeptAgain(app, tx, now);
      if (isTrial(now) && !(await takeFree(tx, now.offer, { who: buyersOf(now.member), member: now.member.id }))) throw hadThem();
    }
    await enough(
      sumOf(
        left
          .filter(
            (p) =>
              !p.waits &&
              (p.valid_after < time || (goesNow && p.id === first.id)) &&
              now.payments.some((q) => q.id === p.id && q.signature === null),
          )
          .map((p) => BigInt(p.units)),
      ),
    );
    /** The open question of either kind, and how many are in it. */
    const nexts = new Map<boolean, { no: bigint; count: number }>();
    for (const p of left) {
      const was = now.payments.find((q) => q.id === p.id);
      let no: bigint | null = null;
      let asked: string | null = null;
      if (promises !== null && payer !== null) {
        // An open question goes on as it was asked, at the price of then: nobody knows whether it was heard. What it costs now is asked after it.
        if (was?.asks && was.take_no !== null) [no, asked] = [was.take_no, was.asked_units];
        else {
          // What had its yes before is asked for less by itself: whatever becomes of that, the others don't hang on it.
          const isLess = was?.promise_no != null;
          const last = nexts.get(isLess);
          const next = last && last.count < MOST_AT_ONCE ? last : { no: await promises.next(tx), count: 0 };
          nexts.set(isLess, { ...next, count: next.count + 1 });
          [no, asked] = [next.no, p.units];
        }
        questions.add(no);
      }
      const [done] = await tx`
        UPDATE payments SET was_units = CASE WHEN signature IS NOT NULL AND units <> ${p.units} THEN was_units || units ELSE was_units END, units = ${p.units},
          signature = ${good.get(p.id) ?? null}, signed_at = now(), sent_at = CASE WHEN problem IS NULL THEN sent_at END,
          was_sent = was_sent OR own_send,
          by_user = ${payer}, asks = ${no !== null}, take_no = ${no}, asked_units = ${asked}, no_code = NULL, skipped_at = NULL
        WHERE id = ${p.id} AND outcome IS NULL AND seen IS NULL AND stop_asked_at IS NULL AND dead_at IS NULL RETURNING id`;
      if (!done) throw over('It changed at this very moment. Look at it again.');
    }
    // The free days begin when it is signed, and not when somebody looked at it. Whoever was brought and comes after the day they had paid for has them too.
    if (isNew && !goesNow && from !== null && from > now.member.free_until)
      await tx`UPDATE members SET free_until = ${from} WHERE id = ${now.member.id}`;
  });
  for (const no of questions) await promises?.ask(no, true);
  const after = await whole(app, buyer, id);
  // The answer was a no, here or in a round that was faster.
  const no = after.payments.find((p) => good.has(p.id) && p.signature === null && p.no_code !== null);
  const refusal = questions.size > 0 && no ? saidNo(no.no_code) : null;
  if (refusal !== null) throw refusal;
  return purchaseOf(app, after);
}

/** Everything of it that somebody could still take. What is there already stays: it paid for the time they had. */
const stoppable = (payments: readonly PaymentRow[]): PaymentRow[] =>
  // Nobody pays a fee to take back what we have never been able to send.
  payments.filter((p) => p.outcome === null && p.signature !== null && p.seen === null && !p.waits);
export async function stop(app: App, buyer: Buyer, id: string): Promise<{ toSign: ToSign[] }> {
  const { member: m, payments: all } = await whole(app, buyer, id);
  if (!canStopHere({ payments: all })) throw over('A card payment can’t be stopped here. Check its receipt before asking for a refund.');
  await transact(app.sql, async (tx) => {
    if (m.wallet !== null) await oneAtATime(tx, `wallet:${m.wallet}`);
    await tx`UPDATE members SET stop_asked_at = coalesce(stop_asked_at, now()) WHERE id = ${m.id}`;
    // From here on none of it is sent. One that is out already may still arrive, and then it stands in the list.
    await tx`UPDATE payments SET stop_asked_at = coalesce(stop_asked_at, now()) WHERE member_id = ${m.id} AND kind = 'pay' AND outcome IS NULL AND seen IS NULL`;
  });
  const { payments } = await whole(app, buyer, id);
  return {
    toSign: stoppable(payments)
      .filter((p) => p.stop_signature === null)
      .map((p) => ({ id: p.id, typedData: app.network.stopData(termsOf(p)) })),
  };
}
export async function stopSigned(
  app: App,
  buyer: Buyer,
  { id, signatures }: { id: string; signatures: readonly Signed[] },
): Promise<Purchase> {
  const { member: m, payments } = await whole(app, buyer, id);
  if (m.stop_asked_at === null) throw over('Say stop first.');
  const rows = stoppable(payments).filter((p) => signatures.some((s) => s.id === p.id));
  const good = await fitting(rows, signatures, (p) => app.network.stopData(termsOf(p)));
  for (const { id: one } of rows)
    // The network can have taken it back in the very moment they said stop, when it still stood there as arrived and nothing was asked of it. Signed is asked.
    await app.sql`UPDATE payments SET stop_signature = coalesce(stop_signature, ${good.get(one) ?? null}), stop_asked_at = coalesce(stop_asked_at, now()),
      sent_at = NULL WHERE id = ${one} AND outcome IS NULL`;
  return answer(app, buyer, id);
}
/** They come with another account than the one that opened their door before. Only whoever has the purchase can say so, and only while nobody is in with it. */
export async function newDoor(app: App, buyer: Buyer, id: string): Promise<Purchase> {
  const { member: m } = await whole(app, buyer, id);
  if (m.stop_asked_at !== null) throw over('You have stopped this one. Open the link again to come back.');
  const [done] = await app.sql`
    UPDATE members SET account = NULL, door = ${newCode()}, seat = 'none', seat_at = NULL, chat_asked_at = NULL, seen_in_at = NULL
    WHERE id = ${m.id} AND seat IN ('none', 'asked', 'out', 'left') RETURNING id`;
  if (!done)
    throw over(
      m.seat === 'refused'
        ? 'Its leader has put you out.'
        : 'Somebody is in with this place. Leave the group first, then come with the other account.',
    );
  return answer(app, buyer, id);
}
export async function stay(app: App, buyer: Buyer, id: string): Promise<Purchase> {
  const { member: m } = await whole(app, buyer, id);
  if (m.stop_asked_at !== null) throw over('You have stopped this one. Open the link again to come back.');
  await app.sql`UPDATE members SET seat = 'out', seat_at = NULL WHERE id = ${m.id} AND seat = 'left'`;
  return answer(app, buyer, id);
}

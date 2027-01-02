import type { Chat, Every, How, Offer } from '@intafaced/get-paid-contract';
import type { Address, Hex } from 'viem';
import type { App } from './app.js';
import { nowOf, staleSeconds } from './app.js';
import type { Db } from './db.js';
import { judge, type Case, type Paying, type SeatIs, type Verdict } from './judge.js';
import { addressWaits, DAY, isForLater, LASTS } from './months.js';
import type { Terms } from './network.js';

export interface GroupRow {
  readonly id: string;
  readonly given: string;
  readonly owner: string;
  readonly chat: Chat;
  readonly code: string;
  readonly leader_account: string | null;
  readonly chat_id: string | null;
  readonly role_id: string | null;
  readonly title: string | null;
  readonly trouble: string | null;
  readonly checked_at: Date | null;
  readonly link: string | null;
  readonly created_at: Date;
}
export interface OfferRow {
  readonly id: string;
  readonly given: string;
  readonly owner: string;
  readonly code: string;
  readonly kind: Offer['kind'];
  readonly title: string;
  readonly units: string;
  readonly every: Every | null;
  readonly free_days: number;
  readonly group_id: string | null;
  readonly to_wallet: Address;
  readonly number: string | null;
  readonly bill_to: string | null;
  readonly lines: NonNullable<Offer['invoice']>['lines'] | null;
  readonly due_at: Date | null;
  readonly shop: string | null;
  /** An order of a web shop. Only where it is read with its payments (`wholes`). */
  readonly web?: boolean;
  readonly signed: Hex | null;
  /** Since when its seller is paid into another wallet than `to_wallet`. */
  readonly moved_at: Date | null;
  readonly state: Offer['state'];
  readonly request_hash: string;
  readonly created_at: Date;
}
export interface MemberRow {
  readonly id: string;
  readonly given: string;
  readonly offer_id: string;
  readonly buyer: string | null;
  readonly user_id: string | null;
  readonly wallet: Address | null;
  readonly name: string;
  readonly free_until: bigint;
  readonly brought: boolean;
  readonly invite: string | null;
  readonly door: string;
  readonly account: string | null;
  readonly seat: SeatIs;
  readonly seat_at: bigint | null;
  readonly chat_asked_at: Date | null;
  readonly seen_in_at: Date | null;
  readonly stop_asked_at: Date | null;
  /** Since when this browser has shown, by a signature, that the wallet is theirs. */
  readonly proven_at: Date | null;
  /** It is paid from an exchange, to a wallet that their page made for it. */
  readonly by_address: boolean;
  /** When there was enough for the first payment. Whatever is never funded was never a purchase. */
  readonly funded_at: Date | null;
  readonly request_hash: string;
  readonly created_at: Date;
}
export interface PaymentRow {
  readonly id: string;
  readonly given: string | null;
  readonly kind: 'pay' | 'back' | 'rest';
  readonly member_id: string;
  readonly offer_id: string;
  readonly owner: string;
  readonly back_of: string | null;
  readonly n: number;
  readonly how: How;
  readonly wallet_card?: boolean;
  /** Which one of the cards beside the everyday one. Null: that one, or none. */
  readonly card: Hex | null;
  /**
   * Whose dollars it was, where whoever signed only holds the card. What goes back goes there. Once it is paid the network says it, and not
   * what was reserved: any card of theirs fits the same number. Null: to `from_wallet`.
   */
  readonly back_to: Address | null;
  /** The network it is on, as the database wrote it down. */
  readonly chain_id: number | null;
  /** The transfer that the seller took it from, where whoever paid sent it by themselves (`by-hand.ts`). */
  readonly hand_tx: Hex | null;
  /** Which one of that transaction's payments to this wallet. */
  readonly hand_log: number | null;
  /** Of a card: the payments service said that it won't be made. It keeps the sale until its time is over, and nobody is told that they are paying. */
  readonly declined_at: Date | null;
  /** Of a card: the number that whoever keeps the cards gave it. */
  readonly ref: string | null;
  /** Null: it was paid by card. */
  readonly from_wallet: Address | null;
  readonly to_wallet: Address | null;
  readonly units: string;
  readonly was_units: readonly string[];
  readonly covers_from: bigint | null;
  readonly covers_until: bigint | null;
  readonly valid_after: bigint;
  readonly valid_before: bigint;
  readonly nonce: Hex;
  readonly request_hash: string;
  readonly signature: Hex | null;
  /** Whoever pays sends it from their own wallet. It is never ours to send. */
  readonly own_send: boolean;
  /** They said yes to it in another part of the app, so no signature of it lies here. */
  readonly agreed: boolean;
  readonly signed_at: Date | null;
  /** It fell due in a freeze. What was signed is good at the token all the same, but nothing of it is sent before they have said yes to it again. */
  readonly skipped_at: Date | null;
  readonly stop_signature: Hex | null;
  readonly stop_asked_at: Date | null;
  readonly dead_at: Date | null;
  /** The money hasn't come to its address yet, so nothing of it is sent and nobody else has to wait for it. */
  readonly waits: boolean;
  readonly short_since: bigint | null;
  readonly seen: 'paid' | 'stopped' | null;
  readonly seen_units: string | null;
  readonly seen_at: bigint | null;
  readonly seen_tx: Hex | null;
  readonly seen_block: bigint | null;
  readonly seen_block_hash: Hex | null;
  readonly outcome: 'paid' | 'stopped' | 'missed' | null;
  /** When the network took it back, after it had been in a block. Null: never, or it is in one again. */
  readonly undone_at: Date | null;
  /** The network's time when it last said that nobody had used this one. Null: it wasn't read yet. */
  readonly unused_at: bigint | null;
  readonly sent_at: Date | null;
  /** The transaction that our sender made of it last. Null: it made none. */
  readonly sent_tx: Hex | null;
  readonly was_sent: boolean;
  readonly excused_at: Date | null;
  readonly left_units: string | null;
  readonly problem: string | null;
  /** Whose wallet it is that pays. Null: nobody's here, or nobody has signed. */
  readonly by_user: string | null;
  /** Signed, and svc-money hasn't said yes to it yet (`promises.ts`). Nothing of it is sent until then. */
  readonly asks: boolean;
  /** The question to svc-money that is open, and the one that had its yes. */
  readonly take_no: bigint | null;
  readonly promise_no: bigint | null;
  /** The amount that the open question names. The price can have fallen since, and then it is asked for less once this one has its answer. */
  readonly asked_units: string | null;
  readonly no_code: string | null;
  readonly created_at: Date;
}

export function groupBy<T>(all: readonly T[], key: (one: T) => string): Map<string, T[]> {
  const by = new Map<string, T[]>();
  for (const one of all) {
    const same = by.get(key(one));
    if (same) same.push(one);
    else by.set(key(one), [one]);
  }
  return by;
}
/** What a wallet signs. A card has none of it, so whoever asks for one has the wrong payment. */
export function termsOf(p: PaymentRow): Terms {
  if (p.from_wallet === null || p.to_wallet === null) throw new Error('a payment by card has nothing to sign');
  return {
    from: p.from_wallet,
    to: p.to_wallet,
    units: BigInt(p.units),
    was: p.was_units.map(BigInt),
    validAfter: p.valid_after,
    validBefore: p.valid_before,
    nonce: p.nonce,
    ...(p.wallet_card ? { walletCard: true } : {}),
  };
}
/** Whoever pays has said yes: with their wallet, at the till with their card, or in another part of the app. */
export const isSaid = (p: Pick<PaymentRow, 'signature' | 'how' | 'agreed'>): boolean =>
  p.signature !== null || p.how === 'card' || p.agreed;
/** The same, asked of the database. */
export const said = (db: Db) => db`(p.signature IS NOT NULL OR p.how = 'card' OR p.agreed)`;
/** Signed, and their own wallet can still send it. */
export const isToSend = (p: PaymentRow): boolean => p.own_send && p.signature !== null && isIdle(p);
/** Signed, and ours is still to send it. */
export const isOurs = (p: PaymentRow): boolean => !p.own_send && p.signature !== null && isIdle(p);
export const isByCard = ({ payments }: Pick<Whole, 'payments'>): boolean => payments.some((p) => p.how === 'card');
/** Only a payment submitted here can be stopped here. A wallet card is submitted by
 * the payment service, even while the till has no receipt or local signature. */
export const canStopHere = (w: Pick<Whole, 'payments'>): boolean => !isByCard(w) && !w.payments.some((p) => p.wallet_card);

/** Why a refund never went: its seller took it back before anybody was handed it. */
export const CANCELLED = 'back.cancelled';
/** Paid by one, and then by nobody else. */
export const isOnlyOnce = ({ kind }: Pick<OfferRow, 'kind'>): boolean => kind === 'invoice' || kind === 'sale';
/** The name of a buyer who said none. */
export const NOBODY = 'Somebody';
/** What really came, where it came, and otherwise what was asked for. */
export const cameUnits = (p: Pick<PaymentRow, 'seen_units' | 'units'>): bigint => BigInt(p.seen_units ?? p.units);
export const isIn = (p: Pick<PaymentRow, 'outcome' | 'seen'>): boolean => p.outcome === 'paid' || (p.outcome === null && p.seen === 'paid');
/** It came, and nobody had said yes to it here. It is the seller's to give back, and it is no sale. */
export const isStray = (p: PaymentRow): boolean => p.kind === 'pay' && isIn(p) && !isSaid(p);
/** It came, and it bought something. */
export const isSold = (p: PaymentRow): boolean => isIn(p) && isSaid(p);
/** It had come, and the network took it back: whoever was told that it is paid has to hear that it isn't. */
export const isUndone = (p: PaymentRow): boolean => p.undone_at !== null && !isIn(p) && isSaid(p);
/** Why something isn't sent, where that is ours or the network's. Whatever else stands there is up to whoever pays. */
const OURS: ReadonlySet<string | null> = new Set([null, 'network', 'unasked']);
/** It is certain that this money never moves. */
export const isGone = (p: Pick<PaymentRow, 'outcome'>): boolean => p.outcome === 'stopped' || p.outcome === 'missed';

/**
 * From when on it is taken, a second before its first day. Where the money for the first month came late, the later ones move with it, while what was signed
 * for them names the days of before: that one can be taken earlier, and never is.
 */
export const dueAfter = ({ covers_from, valid_after }: Pick<PaymentRow, 'covers_from' | 'valid_after'>): bigint =>
  covers_from !== null && covers_from - 1n > valid_after ? covers_from - 1n : valid_after;

export function payingOf(p: PaymentRow, backs: readonly PaymentRow[] = []): Paying {
  const back = backs.filter((b) => b.back_of === p.id && isIn(b)).reduce((sum, b) => sum + cameUnits(b), 0n);
  return {
    id: p.id,
    n: p.n,
    units: BigInt(p.units),
    // All of it went back, so it buys no time any more.
    covers:
      p.covers_from === null || p.covers_until === null || (isIn(p) && back >= cameUnits(p))
        ? null
        : { from: p.covers_from, until: p.covers_until },
    validAfter: dueAfter(p),
    validBefore: p.valid_before,
    signed: isSaid(p),
    stopAsked: p.stop_asked_at !== null,
    dead: p.dead_at !== null,
    shortSince: p.short_since,
    // Whoever had their yes before, for more than it costs now, keeps what they have while it is asked for less.
    asks: p.asks && p.promise_no === null,
    paused: (p.asks && p.problem === null) || p.problem === 'paused' || p.problem === 'unasked',
    willing: OURS.has(p.problem),
    wasSent: p.was_sent,
    excused: p.excused_at !== null,
    skipped: p.skipped_at !== null,
    unsent: p.own_send && p.sent_at === null,
    ownSend: p.own_send,
    seen: p.seen,
    outcome: p.outcome,
  };
}

/** Everything about one purchase. */
export interface Whole {
  readonly member: MemberRow;
  readonly offer: OfferRow;
  readonly group: GroupRow | null;
  /** In order. */
  readonly payments: readonly PaymentRow[];
  readonly backs: readonly PaymentRow[];
  /** What went on from the address that their page made. */
  readonly rests: readonly PaymentRow[];
}
/** Somebody has signed for an address, or only opened one, and nothing has come to it. Anybody can do that for nothing, so a seller never sees it. */
export const isUnfunded = ({ member }: Pick<Whole, 'member'>): boolean => member.by_address && member.funded_at === null;
/** The wallet has shown that it is theirs: every signature that is written down was checked against it. Before that they only named it. */
export const isProven = ({ payments }: Pick<Whole, 'payments'>): boolean => payments.some((p) => p.signature !== null);
/**
 * Of purchases `m`: somebody said yes to it, something of it came, or its leader brought them. Anybody can open a link without paying, as often as they
 * like, so whatever reads only so many purchases reads these. Otherwise the opened ones would crowd out what was paid.
 */
export const notOnlyOpened = (db: Db) => db`(m.brought OR EXISTS (
  SELECT 1 FROM payments p WHERE p.member_id = m.id AND p.kind = 'pay' AND (${said(db)} OR p.seen IS NOT NULL OR p.outcome = 'paid' OR p.undone_at IS NOT NULL)))`;
export const unfunded = (db: Db) => db`(m.by_address AND m.funded_at IS NULL)`;
/** What it costs this buyer. A lower price reaches everybody. A higher one holds for whoever comes from then on, and not for those who have signed a lower one. */
export const priceOf = ({ offer, payments }: Pick<Whole, 'offer' | 'payments'>): bigint =>
  payments
    .filter(isSaid)
    .map((p) => BigInt(p.units))
    .reduce((a, b) => (b < a ? b : a), BigInt(offer.units));
/**
 * As far as the network was read. A payment that we haven't read since its time was over may have come in that time, and so may one that looked short: its
 * money was gone because it had been taken. Until it is read, the purchase is judged as it stood right before.
 */
function readUntil(payments: readonly Paying[], { rows, trust, now }: { rows: readonly PaymentRow[]; trust: bigint; now: bigint }): bigint {
  const ends = payments.flatMap((p, i) => {
    const row = rows[i];
    if (row === undefined || row.how !== 'wallet' || !isSaid(row) || row.waits) return [];
    if (p.stopAsked || p.dead || p.seen !== null || p.outcome !== null) return [];
    const unusedAt = row.unused_at ?? 0n;
    return [p.validBefore, ...(p.shortSince === null ? [] : [p.shortSince + trust])].filter((end) => end <= now && unusedAt < end);
  });
  return ends.reduce((a, end) => (end - 1n < a ? end - 1n : a), now);
}
/** `heardIn`: so many seconds what the chat said about somebody still counts. */
export function caseOf(whole: Whole, now: bigint | null, heardIn = Infinity): Case {
  const { member, offer, group, payments, backs } = whole;
  const { grace, trust } = LASTS[offer.every ?? 'month'];
  const all = payments.map((p) => {
    const paying = payingOf(p, backs);
    // A later month is taken as long after its first day as any other, however long what was signed for it lasts.
    const last = offer.kind === 'member' && p.n > 1 && p.covers_from !== null ? p.covers_from + grace : paying.validBefore;
    return last < paying.validBefore ? { ...paying, validBefore: last } : paying;
  });
  return {
    kind: offer.kind,
    units: priceOf(whole),
    offer: offer.state,
    door: group === null ? null : group.chat_id !== null && group.trouble === null,
    seat: member.seat,
    seatSeen: heardIn === Infinity || (member.chat_asked_at !== null && Date.now() - member.chat_asked_at.getTime() < heardIn * 1000),
    seatAt: member.seat_at,
    freeUntil: member.free_until,
    isTrial: isTrial(whole),
    stopAsked: member.stop_asked_at !== null,
    payments: all,
    waitsUntil: isUnfunded(whole) && payments[0] ? payments[0].valid_before - addressWaits(offer.every).more : null,
    grace,
    trust,
    now: now === null ? null : readUntil(all, { rows: payments, trust, now }),
  };
}
/** Somebody looked at what to sign and signed nothing of it, so they have bought nothing. */
export const isUnsigned = ({ payments }: Pick<Whole, 'payments'>): boolean =>
  payments.every((p) => !isSaid(p) && p.seen === null && p.outcome !== 'paid');
/** Its first payment was made out for after free days. Its own dates say so. Whoever was brought had theirs with their leader. */
export const isTrial = ({ member, offer, payments: [first] }: Pick<Whole, 'member' | 'offer' | 'payments'>): boolean =>
  first !== undefined && offer.kind === 'member' && !member.brought && beginsLater(offer, first);
/** By what was signed, because the days themselves move with money that comes late. */
const beginsLater = (offer: OfferRow, { valid_after, valid_before }: PaymentRow): boolean =>
  isForLater(offer.every ?? 'month', { covers_from: valid_after + 1n, valid_before });
/** Nothing has become of it yet, and nobody has stopped it. */
const isIdle = (p: PaymentRow): boolean => p.stop_asked_at === null && p.dead_at === null && p.outcome === null && p.seen === null;
/**
 * What they read isn't there to be signed any more. Nobody signed anything of it, and its first payment can't be made now: whoever signs the later ones
 * would begin with one that is weeks away. Or it ran out before they signed the next months, and those would never let them in again. Either way they open
 * the link again and begin today. The same where its days have begun to run: free days begin with a yes, and a payment for a day to come is agreed to
 * before that day.
 */
export const isTooLate = (whole: Whole, now: bigint): boolean => {
  if (!isUnsigned(whole)) return judge(caseOf(whole, now)).state === 'over';
  const [first] = whole.payments;
  if (first === undefined) return false;
  if (!isIdle(first) || first.valid_before <= now) return true;
  if (first.covers_from === null || !beginsLater(whole.offer, first)) return false;
  return now >= first.covers_from - (isTrial(whole) ? BigInt(whole.offer.free_days) * DAY : 0n);
};
/** Signed for more than it costs now. Also when it was tried already: it has one number, so whichever of the two the network takes, it takes no other. */
export const isDearer = (p: PaymentRow, price: bigint): boolean => isIdle(p) && p.signature !== null && BigInt(p.units) > price;
/** It fell due in a freeze, and they can still say that they want it. */
export const isSkipped = (p: PaymentRow): boolean => isIdle(p) && p.skipped_at !== null;
/** The last signed month is the next one, or has come. */
export const isNearEnd = ({ offer, payments, member }: Whole, now: bigint): boolean =>
  offer.kind === 'member' &&
  offer.state !== 'ended' &&
  member.stop_asked_at === null &&
  payments.some(isSold) &&
  payments.filter((p) => isIdle(p) && p.signature !== null && dueAfter(p) >= now).length <= 1;
/** What there is to sign, each at what it costs now. Under the same number as before, so of a lower and a higher price only one can ever be taken. */
export const toSignOf = (whole: Whole): PaymentRow[] => {
  const price = priceOf(whole);
  return whole.payments
    .filter((p) => (isIdle(p) && !isSaid(p)) || isSkipped(p) || isDearer(p, price))
    .map((p) => ({ ...p, units: price.toString() }));
};

/** The till knows what became of a card without the network, and a seller who ends their sale meanwhile doesn't undo it. */
export const verdictOn = (app: App, whole: Whole): Verdict =>
  isByCard(whole)
    ? judge({ ...caseOf(whole, BigInt(Math.floor(Date.now() / 1000))), offer: 'open' })
    : judge(caseOf(whole, nowOf(app), 2 * staleSeconds(app)));

/** Reads purchases whole, in four questions however many there are. */
export async function wholes(db: Db, where: ReturnType<Db>, most = 500): Promise<Whole[]> {
  const members = await db<MemberRow[]>`
    SELECT m.* FROM members m JOIN offers o ON o.id = m.offer_id WHERE ${where} ORDER BY m.created_at DESC, m.id LIMIT ${most}`;
  if (members.length === 0) return [];
  const [offers, all] = await Promise.all([
    db<OfferRow[]>`
      SELECT o.*, EXISTS (SELECT 1 FROM shop_orders s WHERE s.offer_id = o.id) AS web FROM offers o
      WHERE o.id IN ${db([...new Set(members.map((m) => m.offer_id))])}`,
    db<PaymentRow[]>`SELECT * FROM payments WHERE member_id IN ${db(members.map((m) => m.id))} ORDER BY n, created_at`,
  ]);
  const ids = [...new Set(offers.flatMap((o) => o.group_id ?? []))];
  const groups = ids.length === 0 ? [] : await db<GroupRow[]>`SELECT * FROM groups WHERE id IN ${db(ids)}`;
  const [offerOf, groupOf] = [new Map(offers.map((o) => [o.id, o])), new Map(groups.map((g) => [g.id, g]))];
  const by = groupBy(all, (p) => p.member_id);
  return members.map((member) => {
    const offer = offerOf.get(member.offer_id);
    if (!offer) throw new Error('a purchase without its offer');
    const mine = by.get(member.id) ?? [];
    return {
      member,
      offer,
      group: offer.group_id === null ? null : (groupOf.get(offer.group_id) ?? null),
      payments: mine.filter((p) => p.kind === 'pay'),
      backs: mine.filter((p) => p.kind === 'back'),
      rests: mine.filter((p) => p.kind === 'rest'),
    };
  });
}

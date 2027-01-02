import { isDeepStrictEqual } from 'node:util';
import type { TakeNo } from '@intafaced/money-contract';
import type { Address, Hex } from 'viem';
import type { Db } from './db.js';
import type { Terms } from './network.js';

/** As a `problem`: it waits on the network, because the fee rose after it went out, its own or that of one in front of it. */
export const FEE = 'fee';
export type HeldFor = 'wallet' | null;
type Outcome = 'paid' | 'stopped' | 'missed' | 'declined' | 'withdrawn';
export interface PaymentRow {
  readonly id: string;
  /** The id its creator chose. Null: it follows from a bill or a repeat. */
  readonly given: string | null;
  readonly kind: 'send' | 'ask' | 'share' | 'repeat';
  readonly creator: string;
  readonly from_user: string;
  /** Null: it goes to an address, and `to_handle` is empty. */
  readonly to_user: string | null;
  readonly from_wallet: Address;
  readonly to_wallet: Address;
  readonly from_handle: string;
  readonly to_handle: string;
  readonly units: string;
  readonly note: string;
  /** A shop paid a supplier with it. */
  readonly supplier: boolean;
  readonly bill_id: string | null;
  readonly repeat_id: string | null;
  readonly place: number | null;
  readonly valid_after: bigint;
  readonly valid_before: bigint;
  readonly nonce: Hex;
  readonly request_hash: string;
  readonly signature: Hex | null;
  readonly signed_at: Date | null;
  readonly stop_signature: Hex | null;
  readonly stop_asked_at: Date | null;
  readonly reminders: number;
  readonly reminded_at: Date | null;
  readonly seen: 'paid' | 'stopped' | null;
  readonly seen_tx: Hex | null;
  readonly seen_block_hash: Hex | null;
  /** When the block it arrived in was made. Null: it hasn't, or nobody wrote it down. */
  readonly arrived_at: Date | null;
  readonly outcome: Outcome | null;
  /** The last time we handed it to the network. Null: we never did. */
  readonly sent_tx: Hex | null;
  /** The one whose place on the network `sent_tx` was to take, with a higher fee. */
  readonly before_tx: Hex | null;
  readonly sent_at: Date | null;
  /** When whoever pays asked for a higher fee, until it is done. */
  readonly hurried_at: Date | null;
  readonly problem: string | null;
  /** What whoever pays had seen of a changed name when they got its words. */
  readonly saw_change: string | null;
  /** Signed, and svc-money hasn't said yes to it yet. It is never sent from here: its yes makes it `signature`. */
  readonly asked_signature: Hex | null;
  /** The question that svc-money was asked about it. */
  readonly take_no: bigint | null;
  /** Why the last signature got no yes and was thrown away. */
  readonly said_no: TakeNo | null;
  /** By whoever pays, with a yes or without one yet. */
  readonly is_signed: boolean;
  /** When it was kept back because its owner had frozen their account. Its signature was dropped then. */
  readonly held_at: Date | null;
  /** Why, where it wasn't a freeze: not that wallet, or not that connection, any more. Then no new yes sends it either. */
  readonly kept_back_why: HeldFor;
  /** It leaves a wallet that they brought, and not the one the app made for them. */
  readonly brought: boolean;
  /** Under which connection they got its words. Under another one it never goes. Null: not known, or the wallet isn't a brought one. */
  readonly brought_since: Date | null;
  /** Somebody signed it at some time, whatever became of that. From then on it stays with that wallet. */
  readonly signed_once: boolean;
  /** The question that svc-money had said yes to before it was kept back. It still keeps the money free under it, so a new yes is asked for by the same. */
  readonly kept_no: bigint | null;
  readonly created_at: Date;
}
export interface PaymentView extends PaymentRow {
  /** What both are called now. */
  readonly from_now: string | null;
  readonly to_now: string | null;
  readonly bill_title: string | null;
  readonly bill_given: string | null;
  readonly repeat_given: string | null;
  /** Whom else the one who pays knows under a name that is to be paid here: the name and the person. */
  readonly others: readonly (readonly [string, string])[];
}
export interface LinkRow {
  readonly id: string;
  readonly given: string;
  readonly code: string;
  readonly owner: string;
  readonly owner_handle: string;
  readonly from_wallet: Address;
  readonly claim_key: Address;
  readonly units: string;
  readonly note: string;
  readonly link_id: Hex;
  readonly expires: bigint;
  readonly put_in_before: bigint;
  readonly request_hash: string;
  readonly signature: Hex | null;
  /** As in a payment. */
  readonly asked_signature: Hex | null;
  readonly take_no: bigint | null;
  readonly said_no: TakeNo | null;
  readonly is_signed: boolean;
  readonly signed_at: Date | null;
  readonly collect_to: Address | null;
  readonly collect_signature: Hex | null;
  readonly collect_at: Date | null;
  readonly back_signature: Hex | null;
  /** Takes the number away that the money went in with. */
  readonly cancel_signature: Hex | null;
  readonly seen: 'open' | 'collected' | 'returned' | null;
  readonly seen_to: Address | null;
  readonly seen_tx: Hex | null;
  readonly seen_block_hash: Hex | null;
  readonly outcome: 'collected' | 'returned' | 'missed' | null;
  /** The last time we handed its next step to the network: putting it in, or, from the moment somebody signs for it, collecting it. Null: we never did. */
  readonly sent_tx: Hex | null;
  readonly before_tx: Hex | null;
  readonly sent_at: Date | null;
  readonly problem: string | null;
  readonly collected_at: Date | null;
  /** As for a payment. A link that was kept back never goes in. */
  readonly held_at: Date | null;
  readonly created_at: Date;
}
export interface LinkView extends LinkRow {
  readonly owner_now: string | null;
  /** Whose wallet it went to. Only for telling them that it was them: what others may hear of it is `collector_handle`. */
  readonly collector: string | null;
  /** Null as well where it didn't go through us (`collectedHere`). */
  readonly collector_handle: string | null;
}

export const termsOf = (p: PaymentRow): Terms => ({
  from: p.from_wallet,
  to: p.to_wallet,
  units: BigInt(p.units),
  validAfter: p.valid_after,
  validBefore: p.valid_before,
  nonce: p.nonce,
});
export const linkTermsOf = (l: LinkRow) => ({
  sender: l.from_wallet,
  claimKey: l.claim_key,
  amount: BigInt(l.units),
  expiresAt: l.expires,
});

/**
 * Whether it is still what somebody signed for. Its id says nothing about that: what nobody confirmed is dropped, and something else can be made under the
 * same one while a signature is looked at.
 */
export const isStill = <T extends PaymentRow | LinkRow>(now: T | undefined, then: T, termsFor: (one: T) => unknown): now is T =>
  now !== undefined && now.request_hash === then.request_hash && isDeepStrictEqual(termsFor(now), termsFor(then));

/** Kept back, in a freeze or because of its wallet, and nobody has said a new yes to it since. */
export const isHeld = (row: Pick<PaymentRow | LinkRow, 'held_at' | 'is_signed' | 'seen'>): boolean =>
  row.held_at !== null && !row.is_signed && row.seen === null;

/** Another connection than the one they got its words under. */
export const isAnew = (row: Pick<PaymentRow, 'brought_since'>, since: Date | null): boolean =>
  row.brought_since !== null && row.brought_since.getTime() !== since?.getTime();

/** What this person calls it: their own id where they made it, and ours otherwise. */
export const paymentId = (p: Pick<PaymentRow, 'id' | 'given' | 'creator'>, me: string): string =>
  p.creator === me ? (p.given ?? p.id) : p.id;
export const linkRowId = (l: Pick<LinkRow, 'id' | 'given' | 'owner'>, me: string): string => (l.owner === me ? l.given : l.id);

export const paymentsWhere = (db: Db, where: ReturnType<Db>, most = 200) => db<PaymentView[]>`
  SELECT p.*, f.handle AS from_now, t.handle AS to_now, b.title AS bill_title, b.given AS bill_given, r.given AS repeat_given,
    (SELECT coalesce(json_agg(json_build_array(k.name, k.person) ORDER BY k.name), '[]') FROM known_names k
      WHERE k.payer = p.from_user AND k.name IN (lower(p.to_handle), lower(t.handle)) AND k.person <> p.to_user) AS others
  FROM payments p LEFT JOIN people f ON f.user_id = p.from_user LEFT JOIN people t ON t.user_id = p.to_user LEFT JOIN bills b ON b.id = p.bill_id
    LEFT JOIN repeats r ON r.id = p.repeat_id
  WHERE ${where} ORDER BY p.created_at DESC, p.place, p.id LIMIT ${most}`;
/** Collected here, by somebody who was signed in: `collect` wrote down that wallet, and the network says the same. Only then a name belongs to it. */
export const collectedHere = (db: Db) => db`(l.collect_to IS NOT NULL AND coalesce(l.seen_to, l.collect_to) = l.collect_to)`;
export const linksWhere = (db: Db, where: ReturnType<Db>) => db<LinkView[]>`
  SELECT l.*, o.handle AS owner_now, c.user_id AS collector, CASE WHEN ${collectedHere(db)} THEN c.handle END AS collector_handle
  FROM links l LEFT JOIN people o ON o.user_id = l.owner
    LEFT JOIN LATERAL (SELECT user_id, handle FROM people WHERE wallet = coalesce(l.seen_to, l.collect_to) ORDER BY seen_at DESC LIMIT 1) c ON true
  WHERE ${where} ORDER BY l.created_at DESC LIMIT 200`;

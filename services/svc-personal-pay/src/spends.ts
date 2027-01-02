import { fieldOf, hexOf, lowerHex, Refusal } from '@intafaced/feature-kit';
import { isWay, WAYS, type WayId } from '@intafaced/money-contract/ways';
import {
  fromSavingsTypedData,
  NO_GUARD,
  approveCardTypedData,
  heldCardConfirmationTypedData,
  heldCardPaymentTypedData,
  isGiven,
  heldCardProof,
  readCardProof,
  notPaidTypedData,
  paidTypedData,
  purposeOf,
  refundId,
  refundTypedData,
  sharesTypedData,
  spendId,
  spendTypedData,
  straightId,
  straightTypedData,
  togetherCall,
  type SpendRefund,
  type SpendTerms,
  type StraightPlace,
} from '@intafaced/personal-pay-vault';
import type {
  Offered,
  SPEND_OFFER,
  SPEND_REFUND,
  SPEND_RETURNS,
  SPEND_SAID,
  SPEND_SIGN,
  SPEND_TOLD,
  SPEND_WORDS,
  Spend,
  ToSign,
  SPENDS_LIST,
} from '@intafaced/personal-pay-contract';
import type { TakeNo } from '@intafaced/money-contract';
import type { Address, Hex } from 'viem';
import type { z } from 'zod';
import type { App } from './app.js';
import { sees } from './app.js';
import { transact, type Db } from './db.js';
import { awake, isOverdue, pauseNow, walletGone } from './freeze.js';
import type { CardRow } from './held-cards.js';
import { cardOver, isShared, mayPayWith, paysItself, spentLately } from './held-cards.js';
import { hashOf } from './ids.js';
import { toAmount, toUnits } from './money.js';
import { signedBy, type Terms } from './network.js';
import { wrongSignature } from './payments.js';
import { payerOf, type From, type Who } from './people.js';
import { saidNo, unseen } from './promises.js';
import { onePersonAtATime, seenNow, withMoney } from './purse.js';
import { isAnew, type HeldFor } from './rows.js';
import { partsChanged, type Part } from './savings.js';

/** How long the partner's signature for a refund is good. Nobody waits for a person here. */
const REFUND_SECONDS = 3_600n;

export interface SpendRow {
  readonly id: string;
  readonly owner: string;
  readonly way: string;
  readonly payee: string;
  readonly title: string;
  readonly partner: Address;
  readonly guard: Address;
  /** One of `held_cards`. Null: none, or the everyday one. */
  readonly card: Hex | null;
  /** Whose dollars pay, where whoever signs only holds the card. Null: whoever signs. */
  readonly card_owner: string | null;
  readonly card_wallet: Address | null;
  /** More than the card pays by itself, signed by its holder and waiting for its owner. */
  readonly ask_signature: Hex | null;
  readonly ask_at: Date | null;
  readonly approved: boolean;
  readonly units: string;
  readonly ours: string;
  readonly agreed: string;
  readonly sign_within: number;
  readonly open_for: number;
  readonly request_hash: string;
  readonly only_wallet: Address | null;
  readonly last_moment: bigint | null;
  readonly from_wallet: Address | null;
  readonly spend_id: Hex | null;
  readonly put_in_before: bigint | null;
  /** 0: nothing waits, whoever is paid has it at once. */
  readonly until: bigint | null;
  readonly proof: Hex;
  /** So much of it comes out of their savings in the same step. Null: the wallet pays all of it. */
  readonly from_savings: string | null;
  readonly savings_pool: Address | null;
  readonly savings_pool_name: string | null;
  readonly savings_pool_version: string | null;
  readonly savings_most: string | null;
  /** Null: our contract may take shares of theirs already. */
  readonly shares_nonce: string | null;
  readonly savings_signature: Hex | null;
  readonly shares_signature: Hex | null;
  readonly signature: Hex | null;
  readonly asked_signature: Hex | null;
  readonly take_no: bigint | null;
  readonly is_signed: boolean;
  readonly said_no: TakeNo | null;
  readonly signed_at: Date | null;
  readonly held_at: Date | null;
  /** As in a payment. */
  readonly kept_back_why: HeldFor;
  readonly brought: boolean;
  readonly brought_since: Date | null;
  readonly said: 'made' | 'not_made' | null;
  readonly said_signature: Hex | null;
  readonly seen: 'held' | 'paid' | 'returned' | null;
  readonly seen_tx: Hex | null;
  /** In which its dollars left the wallet. */
  readonly left_tx: Hex | null;
  readonly seen_block: bigint | null;
  readonly seen_block_hash: Hex | null;
  readonly outcome: 'paid' | 'returned' | 'missed' | 'kept' | null;
  /** The partner's signature under `partner`, where that is an address for this payment alone and no contract of ours keeps the dollars. Null: one does. */
  readonly straight_signature: Hex | null;
  readonly straight_until: bigint | null;
  /** What the partner said of dollars that lie there. */
  readonly told: 'paid' | 'returning' | 'returned' | 'kept' | null;
  readonly back_by: bigint | null;
  /** By which transaction they came back, as the partner says. */
  readonly came_tx: Hex | null;
  readonly sent_tx: Hex | null;
  readonly before_tx: Hex | null;
  readonly sent_at: Date | null;
  readonly problem: string | null;
  readonly created_at: Date;
}
/** One that its person has looked at, so that its number is fixed. */
export type Fixed = SpendRow & {
  readonly from_wallet: Address;
  readonly spend_id: Hex;
  readonly put_in_before: bigint;
  readonly until: bigint;
};
/** Whose dollars it is, by person and by wallet. */
export const payerOfSpend = (s: Fixed): { readonly id: string; readonly wallet: Address } => ({
  id: s.card_owner ?? s.owner,
  wallet: s.card_wallet ?? s.from_wallet,
});
export const isFixed = (row: SpendRow): row is Fixed => row.spend_id !== null;
export interface RefundRow {
  readonly id: string;
  readonly spend: string;
  readonly reason: string | null;
  readonly before: string;
  readonly units: string;
  readonly refund_id: Hex;
  readonly valid_before: bigint;
  /** The transaction in which a partner sent it back itself. Null: it comes out of our contract. */
  readonly came_tx: Hex | null;
  readonly signature: Hex | null;
  readonly signed_at: Date | null;
  readonly seen: 'arrived' | null;
  readonly seen_tx: Hex | null;
  readonly seen_block: bigint | null;
  readonly seen_block_hash: Hex | null;
  readonly outcome: 'arrived' | 'missed' | null;
  readonly sent_tx: Hex | null;
  readonly before_tx: Hex | null;
  readonly sent_at: Date | null;
  readonly problem: string | null;
}

export const spendTermsOf = (s: Omit<Fixed, 'spend_id' | 'put_in_before'>): SpendTerms => ({
  // With a shared card its contract pays, so whatever comes back of it goes there, and from there to the card's owner.
  payer: s.card_owner === null ? s.from_wallet : s.guard,
  partner: s.partner,
  guard: s.guard,
  amount: BigInt(s.units),
  ours: BigInt(s.ours),
  purpose: purposeOf(s.id, s.agreed),
  until: s.until,
});
export const isStraight = (s: Pick<SpendRow, 'straight_signature'>): boolean => s.straight_signature !== null;
/** Where it goes, where no contract of ours keeps it. */
const straightOf = (app: App, s: SpendRow, from: Address): StraightPlace => {
  if (s.straight_until === null) throw new Error('this payment has no address of its own');
  const { chainId, token } = app.network.at;
  return { chainId, token, payment: s.id, from, to: s.partner, amount: BigInt(s.units), until: s.straight_until };
};
/** The one transfer that its person signs for it, as the token takes it. */
export const transferOf = (s: Fixed): Terms => ({
  ...{ from: s.from_wallet, to: s.partner, units: BigInt(s.units) },
  ...{ validAfter: 0n, validBefore: s.put_in_before, nonce: s.spend_id },
});
/** What of it the wallet itself pays. */
export const fromWallet = (s: Pick<SpendRow, 'units' | 'from_savings'>): bigint => BigInt(s.units) - BigInt(s.from_savings ?? 0);
/** Its part out of savings, as they sign it. */
function partOf(s: SpendRow) {
  const { from_savings: units, savings_pool: pool, savings_pool_name: name, savings_pool_version: version, savings_most: most } = s;
  if (units === null || pool === null || name === null || version === null || most === null) return null;
  return { from: { pool, amount: BigInt(units), mostShares: BigInt(most) }, named: { name, version } };
}
/** Puts both parts in. Null: it has no part out of savings, or nobody has signed it. */
export function togetherStep(s: Fixed): Hex | null {
  const part = partOf(s);
  if (part === null || s.signature === null || s.savings_signature === null) return null;
  return togetherCall(spendTermsOf(s), {
    validBefore: s.put_in_before,
    signature: s.signature,
    from: part.from,
    fromSignature: s.savings_signature,
    shares: s.shares_signature === null ? null : { deadline: s.put_in_before, signature: s.shares_signature },
  });
}
export const spendRefundOf = (s: Fixed, r: Pick<RefundRow, 'before' | 'units'>): SpendRefund => ({
  id: s.spend_id,
  partner: s.partner,
  amount: BigInt(s.units),
  ours: BigInt(s.ours),
  before: BigInt(r.before),
  back: BigInt(r.units),
});
const place = (app: App) => ({ chainId: app.network.at.chainId, pay: app.network.pay });
const notFound = () => new Refusal('personal_pay.not_found', 'There is nothing of yours here.');
const wrongAmount = (why: string) => new Refusal('personal_pay.amount_wrong', why);
const tooLate = () => new Refusal('personal_pay.over', 'It is too late for this one. Nothing was sent.');
/** What stands against it at the owner of a card is theirs alone. Whoever holds the card hears only that it can't pay. */
const cardCant = () => new Refusal('personal_pay.card_cant', 'This card can’t pay this right now. Nothing was sent. Ask its owner.');
const OWNERS = ['not_enough', 'frozen', 'freeze_unknown', 'wallet_off', 'over_day', 'not_your_wallet', 'other_account'].map(
  (code) => `personal_pay.${code}`,
);
const forHolder = (s: SpendRow, err: unknown): unknown =>
  s.card_owner !== null && err instanceof Refusal && OWNERS.includes(err.code) ? cardCant() : err;
const iso = (seconds: bigint): string => new Date(Number(seconds) * 1000).toISOString();

export async function spendById(db: Db, id: string): Promise<SpendRow> {
  const [row] = await db<SpendRow[]>`SELECT * FROM spends WHERE id::text = ${id}`;
  if (!row) throw notFound();
  return row;
}
async function ownSpend(app: App, who: Who, id: string): Promise<SpendRow> {
  const row = await spendById(app.sql, id);
  if (row.owner !== who.id) throw notFound();
  return row;
}
const refundsOf = (db: Db, id: string) => db<RefundRow[]>`SELECT * FROM spend_refunds WHERE spend = ${id} ORDER BY created_at, id`;

type State = Spend['state'];
/**
 * Only the network says that it is held, paid or back. `held` is what a partner acts on, so it is said only with so many blocks on top as the settings want. One
 * that a freeze kept back, or that svc-money refused, never goes.
 */
export function stateOfSpend(app: App, s: SpendRow): State {
  // What the partner keeps in their name was never paid, and their dollars are there for good.
  if (s.outcome !== null) return s.outcome === 'kept' ? 'held' : s.outcome;
  if (s.held_at !== null && !s.is_signed && s.seen === null) return 'missed';
  if (!s.is_signed && s.seen === null) return 'to_sign';
  if (!sees(app) || app.head === null) return 'unclear';
  if (s.seen === null) return 'sending';
  const { PERSONAL_PAY_BLOCKS_ON_TOP: wanted, PERSONAL_PAY_PRACTICE: practice } = app.settings;
  // Another copy of this service can have seen a block that this one hasn't looked at yet. Then nothing lies on top of it, and never less than nothing.
  const block = s.seen_block ?? app.head.block;
  const onTop = app.head.block > block ? app.head.block - block : 0n;
  if (onTop >= (wanted ?? (practice === 'on' ? 0 : 2))) return s.seen;
  // Its last step is too new to say. Until then it is where it was: waiting, unless nothing ever waited.
  return s.seen === 'held' || s.until === 0n ? 'sending' : 'held';
}
function wayOf(name: string): WayId {
  if (!isWay(name)) throw new Error(`a way to pay that nobody has described: ${name}`);
  return name;
}
const refundState = (r: RefundRow): Spend['refunds'][number]['state'] =>
  r.outcome ?? r.seen ?? (r.signature === null && r.came_tx === null ? 'to_sign' : 'sending');
const refundSeen = (r: RefundRow): Spend['refunds'][number] => ({
  id: r.id,
  amount: toAmount(BigInt(r.units)),
  state: refundState(r),
  final: r.outcome !== null,
});
function linkTo(app: App, tx: Hex | null): Spend['transaction'] {
  const { explorer } = app.network.at;
  return tx === null ? null : { hash: tx, url: explorer === null ? null : `${explorer.replace(/\/$/, '')}/tx/${tx}` };
}
/** That they came back is the network's word alone. Until it shows that, they are on their way. */
const dollarsOf = ({ told }: SpendRow) => (told === 'kept' ? 'kept' : told === 'returning' || told === 'returned' ? 'returning' : 'there');
function spendOf(app: App, s: SpendRow & { readonly shared_by?: string | null }, refunds: readonly RefundRow[]): Spend {
  const no = s.said_no === null || s.is_signed || s.seen !== null ? null : forHolder(s, saidNo(s.said_no));
  const back = refunds.filter((r) => refundState(r) === 'arrived').reduce((sum, r) => sum + BigInt(r.units), 0n);
  return {
    id: s.id,
    way: wayOf(s.way),
    state: stateOfSpend(app, s),
    // Dollars that went straight to a partner can come back after it was paid too.
    final: s.outcome !== null && !(isStraight(s) && s.outcome === 'paid'),
    amount: toAmount(BigInt(s.units)),
    ...(s.from_savings !== null && { fromSavings: toAmount(BigInt(s.from_savings)) }),
    payee: s.payee,
    title: s.title,
    agreed: s.agreed,
    no:
      no instanceof Refusal
        ? { code: no.code, words: no.message }
        : s.kept_back_why !== null && s.seen === null
          ? { code: 'personal_pay.held_back', words: walletGone }
          : null,
    signBefore: s.put_in_before === null ? null : iso(s.put_in_before),
    until: !s.until ? null : iso(s.until),
    refunded: toAmount(back),
    refunds: refunds.map(refundSeen),
    transaction: linkTo(app, s.seen_tx),
    moved: [
      ...(s.left_tx === null ? [] : [{ hash: s.left_tx, way: 'out' as const }]),
      ...(s.left_tx !== null && s.seen === 'returned' && s.seen_tx !== null ? [{ hash: s.seen_tx, way: 'back' as const }] : []),
      ...refunds.flatMap((r) => (refundState(r) === 'arrived' && r.seen_tx !== null ? [{ hash: r.seen_tx, way: 'back' as const }] : [])),
    ],
    ...(s.shared_by != null && { sharedBy: s.shared_by, ...(s.ask_at !== null && { asked: true as const }) }),
    ...(isStraight(s) && { straight: { dollars: dollarsOf(s), backBy: s.back_by === null ? null : iso(s.back_by) } }),
    createdAt: s.created_at.toISOString(),
  };
}
/** So long a partner may begin to pay. At least a third of all its time is kept for its word to get there, also where that is short. */
const beginsIn = (s: Pick<SpendRow, 'way' | 'open_for'>): number => Math.min(WAYS[wayOf(s.way)].begins, Math.floor((s.open_for * 2) / 3));
const offeredOf = (app: App, s: SpendRow, refunds: readonly RefundRow[]): Offered => ({
  spend: spendOf(app, s, refunds),
  payment: s.spend_id,
  contract: app.network.pay,
  chainId: app.network.at.chainId,
  payer: s.from_wallet,
  partner: s.partner,
  ours: toAmount(BigInt(s.ours)),
  askBefore: !s.until || isStraight(s) ? null : iso(s.until - BigInt(s.open_for - beginsIn(s))),
  said: s.said,
});
async function seenBy(app: App, id: string): Promise<Offered> {
  const row = await spendById(app.sql, id);
  return offeredOf(app, row, await refundsOf(app.sql, row.id));
}

/* What our own services ask. */

export async function offer(app: App, input: z.output<(typeof SPEND_OFFER)['input']>): Promise<Offered> {
  const way = WAYS[input.way];
  const [units, ours] = [toUnits(input.amount), toUnits(input.ours)];
  if (units <= 0n || ours >= units) throw wrongAmount('It has to be more than nothing, and more than our part of it.');
  if (units > toUnits(way.most)) throw wrongAmount(`At most $${way.most} at a time this way.`);
  const openFor = input.openFor ?? way.waits;
  if (openFor > way.waits) throw wrongAmount('It can’t wait for so long this way.');
  const payer = input.payer === undefined ? null : lowerHex(input.payer);
  const straight =
    input.straight === undefined ? null : { until: BigInt(input.straight.until), signature: hexOf(input.straight.signature) };
  if (straight !== null)
    await isTheirs(app, { payment: input.id, from: payer, to: lowerHex(input.partner), amount: units, ours, ...straight });
  const last = input.signBefore === undefined ? null : BigInt(Math.floor(Date.parse(input.signBefore) / 1000));
  const hash = hashOf(['spend', { ...input, openFor }]);
  let lent: CardRow | null = null;
  if (input.card !== undefined) {
    if (lowerHex(input.guard ?? NO_GUARD) !== lowerHex(app.network.moreCards)) throw cardOver();
    // One that is offered already goes on as it is: this can be the second try of an answer that got lost.
    const [there] = await app.sql`SELECT 1 FROM spends WHERE id = ${input.id}`;
    if (!there) {
      const card = await mayPayWith(app.sql, { card: input.card, holder: input.userId, units });
      // Nothing may wait in the contract with somebody else's dollars.
      if (isShared(card)) {
        if (openFor !== 0 || payer !== card.holder_wallet) throw cardOver();
        lent = card;
      }
    }
  }
  await app.sql`
    INSERT INTO spends (id, owner, way, payee, title, partner, guard, units, ours, agreed, sign_within, open_for, only_wallet, last_moment, card, card_owner, card_wallet, request_hash, straight_signature, straight_until)
    VALUES (${input.id}, ${input.userId}, ${input.way}, ${input.payee}, ${input.title}, ${lowerHex(input.partner)}, ${lowerHex(input.guard ?? NO_GUARD)},
      ${units.toString()}, ${ours.toString()}, ${input.agreed}, ${input.signWithin ?? 600}, ${straight === null ? openFor : 0}, ${payer}, ${last}, ${input.card ?? null}, ${lent?.owner ?? null}, ${lent?.owner_wallet ?? null}, ${hash},
      ${straight?.signature ?? null}, ${straight?.until ?? null}) ON CONFLICT (id) DO NOTHING`;
  const row = await spendById(app.sql, input.id);
  if (row.request_hash !== hash) throw new Refusal('personal_pay.id_used', 'This id stands for something else already.');
  if (payer !== null && row.from_wallet === null) await fix(app, row, { wallet: payer, brought: false, since: null, part: null });
  return seenBy(app, row.id);
}

/** Nothing calls dollars back from there. So it has to be a partner's that we know, signed for this payment, or nobody can pay there. */
async function isTheirs(
  app: App,
  {
    ours,
    from,
    signature,
    ...to
  }: Omit<StraightPlace, 'chainId' | 'token' | 'from'> & { ours: bigint; from: Address | null; signature: Hex },
): Promise<void> {
  const { chainId, token } = app.network.at;
  if (ours !== 0n) throw wrongAmount('Nothing of it can be ours where it goes straight to a partner.');
  if (from === null || !(await isGiven({ ...to, from, chainId, token }, signature)))
    throw new Refusal('personal_pay.address_unknown', 'Nobody we know gave this address for this payment. Nothing was sent.');
}

const WAITS_MS = 10_000;
/** With `not` the answer comes as soon as there is another one, so that nobody at a counter waits for the next question. */
export async function seen(app: App, { id, not }: { id: string; not?: State | undefined }): Promise<Offered> {
  const end = Date.now() + WAITS_MS;
  for (;;) {
    const now = await seenBy(app, id);
    if (not === undefined || now.spend.state !== not || Date.now() >= end) return now;
    await app.nextRound(end - Date.now());
  }
}

/** Whoever should have signed it said no, or it took too long. Signing it, which writes the same row, then finds it over. */
export async function callOff(app: App, id: string): Promise<Offered> {
  await app.sql`UPDATE spends SET held_at = now() WHERE id = ${id} AND NOT is_signed AND seen IS NULL AND outcome IS NULL AND held_at IS NULL`;
  return seenBy(app, id);
}

/**
 * The partner's word is believed by their signature alone, whoever brings it, and the contract believes nobody else either. The first word counts. One that
 * comes after the dollars went back is refused here and there.
 */
export async function said(app: App, input: z.output<(typeof SPEND_SAID)['input']>): Promise<Offered> {
  const row = await spendById(app.sql, input.id);
  if (row.said !== input.said) {
    const waiting = new Refusal('personal_pay.not_waiting', 'It doesn’t wait for its partner.');
    if (!isFixed(row) || isStraight(row) || row.said !== null || row.seen !== 'held' || row.outcome !== null) throw waiting;
    const data = (input.said === 'made' ? paidTypedData : notPaidTypedData)(place(app), row.spend_id);
    const signature = hexOf(input.signature);
    if (!(await signedBy(row.partner, data, signature))) throw wrongSignature();
    const { time } = seenNow(app);
    if (time >= row.until) throw waiting;
    const [done] = await app.sql`
      UPDATE spends SET said = ${input.said}, said_signature = ${signature}, sent_at = NULL, sent_tx = NULL, before_tx = NULL, problem = NULL
      WHERE id = ${row.id} AND said IS NULL AND seen = 'held' AND outcome IS NULL RETURNING id`;
    if (!done && (await spendById(app.sql, row.id)).said !== input.said) throw waiting;
    app.wake();
  }
  return seenBy(app, row.id);
}

type Told = NonNullable<SpendRow['told']>;
/** What can follow on what. Nothing follows once they are back, or lie there in their name. */
const AFTER: Readonly<Record<Told | 'nothing', readonly Told[]>> = {
  nothing: ['paid', 'returning', 'returned', 'kept'],
  paid: ['returning', 'returned'],
  returning: ['returned'],
  returned: [],
  kept: [],
};
/** What the partner says of dollars that lie at its address. */
export async function told(app: App, input: z.output<(typeof SPEND_TOLD)['input']>): Promise<Offered> {
  const backBy = input.told === 'returning' && input.backBy !== undefined ? BigInt(Math.ceil(Date.parse(input.backBy) / 1000)) : null;
  const came = input.told === 'returned' ? hexOf(input.transaction) : null;
  await app.sql
    .begin(async (tx) => {
      const [row] = await tx<SpendRow[]>`SELECT * FROM spends WHERE id = ${input.id} FOR UPDATE`;
      if (!row) throw notFound();
      if (row.told === input.told && row.came_tx === came) {
        if (backBy !== null) await tx`UPDATE spends SET back_by = ${backBy} WHERE id = ${row.id}`;
        return;
      }
      const isThere = isStraight(row) && (row.seen === 'held' || row.seen === 'paid') && (row.outcome === null || row.outcome === 'paid');
      if (!isThere || !AFTER[row.told ?? 'nothing'].includes(input.told))
        throw new Refusal('personal_pay.not_waiting', 'Its dollars aren’t there, or something else was said of them.');
      if (came !== null) await bringsOnly(tx, came, row);
      // One that was paid is looked at again.
      await tx`UPDATE spends SET told = ${input.told}, back_by = coalesce(${backBy}, back_by), came_tx = ${came}, outcome = NULL WHERE id = ${row.id}`;
    })
    .catch((err: unknown) => {
      if (fieldOf(err, 'constraint_name') === 'spends_came_back_by') throw broughtOther();
      throw err;
    });
  app.wake();
  return seenBy(app, input.id);
}

/** What the partner still has of one that went straight to it. Parts that the shop gave back came by themselves, so a return of it brings only this. */
export async function restOf(sql: Db, { id, units }: Pick<SpendRow, 'id' | 'units'>): Promise<bigint> {
  const all = await refundsOf(sql, id);
  return all.filter((r) => refundState(r) === 'arrived').reduce((rest, r) => rest - BigInt(r.units), BigInt(units));
}
/**
 * Whether what came to this wallet is the partner giving back of a payment out of it: from the address of that payment, or in the transaction that the
 * partner named. Only what went straight there comes back like this. Anything else comes out of our contract.
 */
export async function returns(app: App, input: z.output<(typeof SPEND_RETURNS)['input']>): Promise<{ theirs: boolean }> {
  const [wallet, from, came] = [lowerHex(input.wallet), lowerHex(input.from), hexOf(input.transaction)];
  const [one] = await app.sql<{ theirs: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM spends WHERE partner = ${from} AND straight_signature IS NOT NULL AND only_wallet = ${wallet})
      OR EXISTS (SELECT 1 FROM spends WHERE came_tx = ${came} AND only_wallet = ${wallet})
      OR EXISTS (SELECT 1 FROM spend_refunds r JOIN spends s ON s.id = r.spend WHERE r.came_tx = ${came} AND s.only_wallet = ${wallet}) AS theirs`;
  return { theirs: one?.theirs === true };
}
const broughtOther = () => new Refusal('personal_pay.id_used', 'That transaction brought another payment back.');
/** One transaction brings a wallet the dollars of one payment back, or of one refund. `refund`: the one that it is said of now. */
async function bringsOnly(tx: Db, came: Hex, s: Pick<SpendRow, 'id' | 'from_wallet'>, refund: string | null = null): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`personal-pay:came:${came}`}, 0))`;
  const [other] = await tx`
    SELECT 1 FROM spends WHERE came_tx = ${came} AND from_wallet = ${s.from_wallet} AND (id <> ${s.id} OR ${refund}::uuid IS NOT NULL)
    UNION ALL SELECT 1 FROM spend_refunds r JOIN spends s ON s.id = r.spend
      WHERE r.came_tx = ${came} AND s.from_wallet = ${s.from_wallet} AND r.id IS DISTINCT FROM ${refund}::uuid`;
  if (other) throw broughtOther();
}
/** It can still arrive, and no block has it. */
const isUnseen = (r: RefundRow): boolean => r.outcome === null && r.seen === null;
/** One at a time moves the mark up to where the refunds of our contract were read. */
export const refundsReadLock = (tx: Db) => tx`SELECT pg_advisory_xact_lock(hashtextextended('personal-pay:refunds-read', 0))`;
/**
 * What our contract says has come back of a payment, asked before anything is locked. Somebody can have handed it a refund without us. The watch writes that
 * down; where it has looked through all those blocks and doesn't have it, the network had shown it too little, and it looks through them again.
 */
async function cameBack(app: App, { id, refund: number }: { id: string; refund: string }): Promise<bigint> {
  const row = await spendById(app.sql, id);
  const all = await refundsOf(app.sql, id);
  if (!isFixed(row) || isStraight(row) || all.some((r) => r.id === number || isUnseen(r))) return 0n;
  const { finalBlock } = seenNow(app);
  // Before the payment was there, nothing of it can have come back.
  const isOld = row.seen_block !== null && row.seen_block <= finalBlock;
  const [now, final] = await Promise.all([
    app.network.refundedOf(row.spend_id),
    isOld ? app.network.refundedOf(row.spend_id, finalBlock) : 0n,
  ]).catch(() => {
    throw unseen();
  });
  // Ours up to that same block: a later one of ours would hide that an earlier one is missing.
  const sum = all.filter((r) => r.outcome !== 'missed' && (r.seen_block ?? 0n) <= finalBlock).reduce((of, r) => of + BigInt(r.units), 0n);
  if (isOld && final > sum) {
    const before = row.seen_block - 1n;
    await app.sql.begin(async (tx) => {
      // Never between the two halves of a page that the watch writes down, which would undo it.
      await refundsReadLock(tx);
      await tx`UPDATE refunds_read SET block = ${before} WHERE block >= ${finalBlock}`;
    });
  }
  return now;
}
/**
 * Made once under its id, and once for its reason. Another one of the same payment waits until this one is seen in a block, or its time ran out: each number
 * follows from what came back before it, so the contract never takes the next one without this one. What went straight to a partner only the partner gives
 * back: it names the transaction, and may name another one until the network shows it.
 */
export async function refund(app: App, input: z.output<(typeof SPEND_REFUND)['input']>) {
  const units = toUnits(input.amount);
  const { reason = null } = input;
  const came = input.transaction === undefined ? null : hexOf(input.transaction);
  const there = await cameBack(app, input);
  const made = await transact(app.sql, async (tx) => {
    const [row] = await tx<SpendRow[]>`SELECT * FROM spends WHERE id = ${input.id} FOR UPDATE`;
    if (!row) throw notFound();
    const [known] = await tx<RefundRow[]>`SELECT * FROM spend_refunds WHERE id = ${input.refund}`;
    if (known !== undefined) {
      if (known.spend !== row.id || BigInt(known.units) !== units)
        throw new Refusal('personal_pay.id_used', 'This id stands for something else already.');
      if (came === known.came_tx || known.seen !== null || known.outcome !== null) return { row, its: known };
      if (came === null || known.came_tx === null) throw new Refusal('personal_pay.id_used', 'This id stands for something else already.');
      await bringsOnly(tx, came, row, known.id);
      const [its = known] = await tx<RefundRow[]>`UPDATE spend_refunds SET came_tx = ${came} WHERE id = ${known.id} RETURNING *`;
      return { row, its };
    }
    const all = await refundsOf(tx, row.id);
    const cannot = (why: string) => new Refusal('personal_pay.not_refundable', why);
    if (isStraight(row) !== (came !== null))
      throw cannot(
        came === null
          ? 'Its dollars went straight to the partner, and only the partner gives them back.'
          : 'Its dollars went into our contract, and come back out of it.',
      );
    // The partner can have taken the sale back before anybody heard of a part that the shop had given back. That part came all the same.
    const isLate = came !== null && row.told === 'returned' && row.seen === 'held';
    if (!isFixed(row) || (row.seen !== 'paid' && row.outcome !== 'paid' && !isLate))
      throw cannot('It isn’t paid, so nothing of it can come back.');
    // With a shared card its contract is the payer, and sends on all that comes back, our part too, to the card's owner (`dueBack`). Before 2 January 2027 its
    // holder was, and the contract would give it to them.
    if (row.card_owner !== null && spendId(place(app), spendTermsOf(row)) !== row.spend_id)
      throw cannot('This was paid with a shared card. It goes back to the card’s owner from the shop’s wallet.');
    if (reason !== null && all.some((r) => r.reason === reason && r.outcome !== 'missed')) throw cannot('It came back for this already.');
    // Those that a partner sends don't wait for each other.
    if (came === null && all.some(isUnseen)) throw cannot('Another refund of it is on its way.');
    // One that arrived in a block that isn't final counts already. Should the network take that block back, its number comes back with it, and so does ours.
    // Whoever gives no reason can mean the same dollars by another id, so there both have to be settled.
    if (came === null && all.some((r) => r.outcome === null && (reason === null || r.reason === null)))
      throw cannot('The refund before this one isn’t settled yet.');
    const before = all.filter((r) => r.outcome !== 'missed').reduce((sum, r) => sum + BigInt(r.units), 0n);
    if (came === null && before !== there) throw cannot('Something else of it came back a moment ago, and that isn’t settled yet.');
    if (units <= 0n || before + units > BigInt(row.units)) throw wrongAmount('Nothing, or more than is left of it.');
    if (came !== null) await bringsOnly(tx, came, row, input.refund);
    const number = refundId({ id: row.spend_id, before, back: units });
    const [its] = await tx<RefundRow[]>`
      INSERT INTO spend_refunds (id, spend, reason, before, units, refund_id, valid_before, came_tx)
      VALUES (${input.refund}, ${row.id}, ${reason}, ${before.toString()}, ${units.toString()}, ${number}, ${seenNow(app).time + REFUND_SECONDS}, ${came}) RETURNING *`;
    if (its === undefined) throw new Error('a refund that was made is gone');
    return { row, its };
  });
  const { row, its } = made;
  if (came !== null) app.wake();
  const toSign: ToSign | null =
    isFixed(row) && its.signature === null && its.outcome === null && its.came_tx === null
      ? { id: its.id, typedData: refundWords(app, row, its) }
      : null;
  return { offered: await seenBy(app, row.id), refund: refundSeen(its), toSign };
}
const refundWords = (app: App, s: Fixed, r: RefundRow) =>
  refundTypedData(app.network.domain, app.network.pay, spendRefundOf(s, r), r.valid_before);
export async function refundSigned(app: App, { refund: id, signature }: { refund: string; signature: string }) {
  const one = async () => {
    const [row] = await app.sql<RefundRow[]>`SELECT * FROM spend_refunds WHERE id = ${id}`;
    if (!row) throw notFound();
    return row;
  };
  const row = await one();
  if (row.signature === null) {
    const spend = await spendById(app.sql, row.spend);
    if (!isFixed(spend) || row.outcome !== null || row.came_tx !== null) throw tooLate();
    const given = hexOf(signature);
    if (!(await signedBy(spend.partner, refundWords(app, spend, row), given))) throw wrongSignature();
    await app.sql`UPDATE spend_refunds SET signature = ${given}, signed_at = now() WHERE id = ${id} AND signature IS NULL AND outcome IS NULL`;
    app.wake();
  }
  return refundSeen(await one());
}

/* What its person does. */

export async function mySpends(app: App, who: Who): Promise<z.output<(typeof SPENDS_LIST)['output']>> {
  const { sql } = app;
  const rows = await sql<SpendRow[]>`
    SELECT s.*, (SELECT c.owner_handle FROM held_cards c WHERE c.id = s.card AND s.card_owner IS NOT NULL) AS shared_by FROM spends s
    WHERE owner = ${who.id} AND (is_signed OR seen IS NOT NULL OR said_no IS NOT NULL OR (held_at IS NOT NULL AND promised_at IS NOT NULL))
    ORDER BY created_at DESC LIMIT 200`;
  const refunds =
    rows.length === 0
      ? []
      : await sql<RefundRow[]>`
    SELECT * FROM spend_refunds WHERE spend IN ${sql(rows.map((r) => r.id))} ORDER BY created_at, id`;
  const lent = await sql<{ hash: string; payee: string; title: string; by: string }[]>`
    SELECT s.left_tx AS hash, s.payee, s.title, coalesce(c.holder_handle, '') AS by FROM spends s JOIN held_cards c ON c.id = s.card
    WHERE s.card_owner = ${who.id} AND c.owner = ${who.id} AND s.left_tx IS NOT NULL ORDER BY s.created_at DESC LIMIT 200`;
  return {
    ...(lent.length > 0 && { lent: lent.map(({ hash, payee, title, by }) => ({ hash, payee, title, by })) }),
    spends: rows.map((row) =>
      spendOf(
        app,
        row,
        refunds.filter((r) => r.spend === row.id),
      ),
    ),
  };
}
export async function readSpend(app: App, who: Who, id: string): Promise<Spend> {
  const row = await ownSpend(app, who, id);
  const [card] =
    row.card_owner === null
      ? []
      : await app.sql<{ owner_handle: string | null }[]>`SELECT owner_handle FROM held_cards WHERE id = ${row.card}`;
  return spendOf(app, { ...row, shared_by: card?.owner_handle ?? null }, await refundsOf(app.sql, row.id));
}

/** Whoever pays with a shared card signs for the card alone. The dollars aren't theirs, so they never sign for any. */
const words = (app: App, s: Fixed) => ({
  id: s.id,
  typedData: isStraight(s)
    ? straightTypedData(app.network.domain, straightOf(app, s, s.from_wallet), s.agreed, s.put_in_before)
    : s.card === null || s.card_owner === null
      ? spendTypedData(app.network.domain, app.network.pay, { terms: spendTermsOf(s), validBefore: s.put_in_before })
      : heldCardPaymentTypedData(cardPlace(app), {
          ...{ cardId: s.card, paymentId: s.spend_id, to: s.partner, amount: BigInt(s.units) },
          deadline: s.put_in_before,
        }),
});
/** What they sign beside it, so that a part comes out of their savings: that part for this payment, and where our contract may not yet, that it may take shares. */
function savingsWords(app: App, s: Fixed) {
  const its = partOf(s);
  if (its === null) return null;
  const at = { chainId: app.network.at.chainId, together: app.network.together };
  const pool = { ...its.named, chainId: at.chainId, verifyingContract: its.from.pool };
  return {
    part: fromSavingsTypedData(at, { payment: s.spend_id, person: s.from_wallet, from: its.from }),
    shares:
      s.shares_nonce === null
        ? null
        : sharesTypedData(pool, {
            ...{ person: s.from_wallet, together: at.together },
            ...{ nonce: BigInt(s.shares_nonce), deadline: s.put_in_before },
          }),
  };
}
/** A part out of savings, and the pool's next number for a permit where our contract needs one. */
type Given = Part & { readonly units: bigint; readonly nonce: bigint | null };
/** From here on it has its number and its end. Fixed anew for the same wallet, because its parts are others, it keeps its end. */
async function fix(app: App, row: SpendRow, { wallet, brought, since, part }: From & { part: Given | null }): Promise<void> {
  if (!app.spends && !isStraight(row)) throw new Refusal('personal_pay.spends_unset', 'This can’t be paid from your wallet right now.');
  if (wallet === row.partner) throw new Refusal('personal_pay.yourself', 'This is your own wallet.');
  const { time } = seenNow(app);
  const stands = row.from_wallet === wallet && isFixed(row) ? row : null;
  const until = stands?.until ?? row.straight_until ?? (row.open_for === 0 ? 0n : time + BigInt(row.open_for));
  const ends = [until === 0n ? null : until, row.last_moment];
  const before =
    stands?.put_in_before ??
    ends.reduce<bigint>((first, end) => (end !== null && end < first ? end : first), time + BigInt(row.sign_within));
  if (before <= time) throw tooLate();
  // Its guard is the contract that brings the part, so nobody can put it in without that.
  const guard = part !== null ? app.network.together : row.from_savings !== null ? NO_GUARD : row.guard;
  const number = isStraight(row)
    ? straightId(straightOf(app, row, wallet), row.agreed)
    : spendId(place(app), spendTermsOf({ ...row, from_wallet: wallet, guard, until }));
  await app.sql`
    UPDATE spends SET from_wallet = ${wallet}, brought = ${brought}, brought_since = ${since}, spend_id = ${number}, put_in_before = ${before}, until = ${until}, guard = ${guard},
      from_savings = ${part?.units.toString() ?? null}, savings_pool = ${part?.pool ?? null}, savings_pool_name = ${part?.name ?? null},
      savings_pool_version = ${part?.version ?? null}, savings_most = ${part?.mostShares.toString() ?? null}, shares_nonce = ${part?.nonce?.toString() ?? null}
    WHERE id = ${row.id} AND from_wallet IS NOT DISTINCT FROM ${row.from_wallet} AND spend_id IS NOT DISTINCT FROM ${row.spend_id}
      AND NOT is_signed AND seen IS NULL AND outcome IS NULL`;
}
/** The part as their savings say it now. The wallet pays the rest, so that has to be free in it. */
async function askPart(app: App, who: Who, { row, wallet, units }: { row: SpendRow; wallet: Address; units: bigint }): Promise<Given> {
  const { savings, promises, network } = app;
  // A till or a card has its number already, and one guard is all that a payment has.
  const isFree = row.only_wallet === null && (row.guard === NO_GUARD || row.from_savings !== null);
  if (savings === null || promises === null || !app.together || !isFree)
    throw new Refusal('personal_pay.spends_unset', 'Savings can’t pay a part of this.');
  if (units <= 0n || units > BigInt(row.units)) throw partsChanged();
  if ((await promises.free({ id: who.id, wallet })) < BigInt(row.units) - units) throw partsChanged();
  // Another try of it that nobody can sign any more keeps nothing.
  const before = row.from_savings === null || row.spend_id === null ? {} : { over: row.spend_id };
  const part = await savings.beside(who, { amount: toAmount(units), ...before });
  return { ...part, units, nonce: await network.sharesNonce(part.pool, wallet) };
}
/**
 * Its number is fixed the first time they look at it, by the network's clock and with the wallet they have then. Nobody has signed anything before that, so
 * where they have another wallet open by now, or only looked and came back too late, it is fixed anew. `from`: the wallet they brought. `fromSavings`: the part they read that comes out of their
 * savings. With another one, or none, it is another number.
 */
export async function spendWords(
  app: App,
  who: Who,
  { id, from, fromSavings }: { id: string; from?: string | undefined; fromSavings?: string | undefined },
): Promise<z.output<(typeof SPEND_WORDS)['output']>> {
  const row = await ownSpend(app, who, id);
  if (row.is_signed || row.seen !== null || row.outcome !== null || row.held_at !== null)
    return { spend: await readSpend(app, who, id), toSign: [], terms: null };
  const payer = await payerOf(app, who, from);
  const { wallet, brought, since } = payer;
  // Made for the wallet they had then. It runs out by itself, and the service offers another.
  if (row.only_wallet !== null && row.only_wallet !== wallet) throw tooLate();
  // Their own savings never pay what the owner of a card pays.
  if (fromSavings !== undefined && row.card_owner !== null) throw partsChanged();
  // And what is saved here comes back to the wallet the app made, so no other one pays with it. A card is of that wallet too.
  if (brought && fromSavings !== undefined) throw new Refusal('personal_pay.spends_unset', 'Savings can’t pay a part of this.');
  if (brought && (row.card !== null || (row.only_wallet !== null && !isStraight(row)))) throw tooLate();
  const part = fromSavings === undefined ? null : await askPart(app, who, { row, wallet, units: toUnits(fromSavings) });
  const isSame = row.from_wallet === wallet && row.brought === brought && row.brought_since?.getTime() === since?.getTime();
  if (!isSame || !isSamePart(row, part)) await fix(app, row, { wallet, brought, since, part });
  const now = await ownSpend(app, who, id);
  const open = isFixed(now) && !now.is_signed && now.outcome === null && now.put_in_before > seenNow(app).time;
  const spend = await readSpend(app, who, id);
  if (!open || !isFixed(now)) return { spend, toSign: [], terms: null };
  const { chainId, token } = app.network.at;
  const { partner, guard, ours, until } = spendTermsOf(now);
  const savings = savingsWords(app, now);
  return {
    spend,
    toSign: [words(app, now)],
    terms: {
      ...{ chainId, token, partner, guard, ours: toAmount(ours), until: String(until) },
      ...(now.straight_signature !== null && { straight: now.straight_signature }),
    },
    ...(savings !== null && { savings }),
  };
}
const isSamePart = (row: SpendRow, part: Given | null): boolean =>
  part === null
    ? row.from_savings === null
    : row.from_savings === part.units.toString() &&
      row.savings_pool === part.pool &&
      row.savings_most === part.mostShares.toString() &&
      row.shares_nonce === (part.nonce?.toString() ?? null);

/** The question that svc-money hasn't answered yet. */
const waitsAs = (s: SpendRow): bigint | null => (s.asked_signature === null ? null : s.take_no);
type Press = Omit<z.output<(typeof SPEND_SIGN)['input']>, 'proof'> & { readonly id: string; readonly proof?: string | undefined };
/** As with every payment here: written down first, promised by svc-money, and then sent by the watch. */
export async function signSpend(app: App, who: Who, { id, signature, proof, savings, ask }: Press): Promise<Spend> {
  const row = await ownSpend(app, who, id);
  const given = { given: hexOf(signature), proof: hexOf(proof ?? '0x') };
  if (ask && !row.is_signed) await askOwner(app, row, given);
  else
    try {
      const no = row.is_signed
        ? waitsAs(row)
        : await once(app, row, () => writeDown(app, { row, ...given, from: { who, savings }, approved: false }));
      if (no !== null)
        await app.promises?.take(no).catch((err: unknown) => {
          throw forHolder(row, err);
        });
    } catch (err) {
      // A no throws every signature of it away, so what was kept of their savings for it is free for the next try.
      const now = row.from_savings === null ? null : await ownSpend(app, who, id);
      if (now !== null && now.spend_id !== null && !now.is_signed)
        await app.savings?.over(who, { amount: toAmount(BigInt(now.units)), over: now.spend_id });
      throw err;
    }
  app.wake();
  return readSpend(app, who, id);
}
/** The press before this one can have written it down in the meantime. Then it goes on, whatever this one met. */
async function once(app: App, { id }: SpendRow, write: () => Promise<bigint | null>): Promise<bigint | null> {
  return write().catch(async (err: unknown) => {
    if (!(err instanceof Refusal)) throw err;
    const now = await spendById(app.sql, id);
    if (now.is_signed) return waitsAs(now);
    // Their own freeze they hear of, and nobody else's.
    if (now.card_owner !== null) await awake(app, now.owner);
    throw forHolder(now, err);
  });
}
/** What they signed for the part out of savings is theirs, and savings keep it for this payment from now until its last second. */
async function keepPart(app: App, who: Who, row: Fixed, given: Press['savings']): Promise<{ part: Hex; shares: Hex | null } | null> {
  const [its, asked] = [partOf(row), savingsWords(app, row)];
  if (its === null || asked === null) {
    if (given !== undefined) throw partsChanged();
    return null;
  }
  if (given === undefined) throw partsChanged();
  const [part, shares] = [hexOf(given.part), given.shares === undefined ? null : hexOf(given.shares)];
  if (!(await signedBy(row.from_wallet, asked.part, part))) throw wrongSignature();
  if (asked.shares !== null && (shares === null || !(await signedBy(row.from_wallet, asked.shares, shares)))) throw wrongSignature();
  if (app.savings === null) throw partsChanged();
  const keep = { pays: row.spend_id, diesAt: iso(row.put_in_before) };
  const now = await app.savings.beside(who, { amount: toAmount(its.from.amount), keep });
  // The pool lost something since: the network would refuse what they signed.
  if (now.pool !== its.from.pool || now.mostShares > its.from.mostShares) throw partsChanged();
  return { part, shares: asked.shares === null ? null : shares };
}
const cardPlace = (app: App) => ({ chainId: app.network.at.chainId, guard: app.network.moreCards });
/** What the card's holder signed for this payment, held against the card that it was offered for. */
async function provenBy(app: App, row: Fixed, proof: Hex) {
  const its = readCardProof(proof);
  if (row.card === null || its === null || its.cardId !== row.card || its.deadline <= seenNow(app).time) throw wrongSignature();
  // Of a shared one nothing else ends the payment, so a later end could pay what is over by then.
  if (row.card_owner !== null && its.deadline !== row.put_in_before) throw wrongSignature();
  const pays = { cardId: its.cardId, paymentId: row.spend_id, to: row.partner, amount: BigInt(row.units), deadline: its.deadline };
  if (!(await signedBy(row.from_wallet, heldCardPaymentTypedData(cardPlace(app), pays), its.signature))) throw wrongSignature();
  const { confirmation } = its;
  const second = () => signedBy(row.from_wallet, heldCardConfirmationTypedData(cardPlace(app), pays), confirmation);
  if (confirmation !== '0x' && !(await second())) throw wrongSignature();
  return { pays, signature: its.signature, approval: its.approval, isConfirmed: confirmation !== '0x' };
}
/** Called off because its card ended: whoever holds the card hears that, and not that they were too slow. */
async function notEnded(app: App, { card, held_at }: SpendRow): Promise<void> {
  if (held_at === null || card === null) return;
  const [ended] = await app.sql`SELECT 1 FROM held_cards WHERE id = ${card} AND end_asked_at IS NOT NULL`;
  if (ended) throw cardOver();
}
async function writeDown(
  app: App,
  {
    row,
    given,
    proof,
    from,
    approved,
  }: { row: SpendRow; given: Hex; proof: Hex; from?: { who: Who; savings: Press['savings'] }; approved: boolean },
): Promise<bigint | null> {
  if (!approved) await notEnded(app, row);
  if (!isFixed(row) || row.outcome !== null || row.held_at !== null || row.put_in_before <= seenNow(app).time) throw tooLate();
  if (!(await signedBy(row.from_wallet, words(app, row).typedData, given))) throw wrongSignature();
  if (approved) {
    // Its holder signed when they asked. Frozen since then, also if it is open again, it doesn't go: whoever got in may have asked. What they did to their
    // own account is theirs, so its owner isn't told.
    const pause = await pauseNow(app, row.owner);
    if (pause === null || row.ask_at === null || isOverdue(pause, row.ask_at)) throw tooLate();
  } else await awake(app, row.owner);
  const payer = payerOfSpend(row);
  if (payer.id !== row.owner) await awake(app, payer.id);
  // Disconnected since they read it, or connected anew. Nobody else ever signs for a wallet that somebody brought.
  if (row.brought) {
    if (from === undefined) throw tooLate();
    if (isAnew(row, (await payerOf(app, from.who, row.from_wallet)).since)) throw tooLate();
  }
  const its = row.card === null ? null : await provenBy(app, row, proof);
  if (its !== null && (its.approval !== '0x') !== approved) throw wrongSignature();
  const spent = row.card === null || row.card_owner === null || approved ? null : await spentLately(app, row.card);
  const part = from === undefined ? null : await keepPart(app, from.who, row, from.savings);
  const { promises } = app;
  return withMoney(app, payer, async (tx, enough) => {
    const now = await spendById(tx, row.id);
    // Fixed anew while the signature was looked at.
    if (
      isAnew(now, row.brought_since) ||
      now.spend_id !== row.spend_id ||
      now.savings_most !== row.savings_most ||
      now.shares_nonce !== row.shares_nonce
    )
      throw tooLate();
    if (now.is_signed) return waitsAs(now);
    const units = BigInt(row.units);
    if (row.card !== null) {
      const card = await mayPayWith(tx, { card: row.card, holder: row.owner, units }, row.id);
      if (isShared(card) && spent !== null)
        await paysItself(tx, card, { units, spent, spend: row.id, isConfirmed: its?.isConfirmed === true });
    }
    await enough(fromWallet(row));
    const ours = promises === null ? null : await promises.next(tx);
    const [done] = await tx`
      UPDATE spends SET ${ours === null ? tx`signature = ${given}` : tx`asked_signature = ${given}, take_no = ${ours}`}, proof = ${proof},
        savings_signature = ${part?.part ?? null}, shares_signature = ${part?.shares ?? null}, signed_at = now(), said_no = NULL, approved = ${approved}
      WHERE id = ${row.id} AND spend_id = ${row.spend_id} AND NOT is_signed AND outcome IS NULL AND held_at IS NULL RETURNING id`;
    if (!done) throw tooLate();
    return ours;
  });
}

/** So many payments can wait for one owner's answer with one card. */
const MOST_ASKS = 5;
/** Signed by whoever holds the card, and kept. Without its owner's signature the contract takes nothing of it, and after its time it never does. */
async function askOwner(app: App, row: SpendRow, { given, proof }: { given: Hex; proof: Hex }): Promise<void> {
  if (row.ask_at !== null) return;
  await notEnded(app, row);
  if (!isFixed(row) || row.card_owner === null || row.card === null || row.outcome !== null || row.held_at !== null) throw tooLate();
  if (row.put_in_before <= seenNow(app).time) throw tooLate();
  if (!(await signedBy(row.from_wallet, words(app, row).typedData, given))) throw wrongSignature();
  if ((await provenBy(app, row, proof)).approval !== '0x') throw wrongSignature();
  await awake(app, row.owner);
  const card = row.card;
  await transact(app.sql, async (tx) => {
    await onePersonAtATime(tx, payerOfSpend(row).id);
    await mayPayWith(tx, { card, holder: row.owner, units: BigInt(row.units) }, row.id);
    const [open] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM spends WHERE card = ${card} AND ask_at IS NOT NULL AND NOT is_signed AND held_at IS NULL AND outcome IS NULL
        AND put_in_before > ${seenNow(app).time}`;
    if ((open?.n ?? 0) >= MOST_ASKS) throw cardCant();
    await tx`
      UPDATE spends SET ask_signature = ${given}, proof = ${proof}, ask_at = now()
      WHERE id = ${row.id} AND spend_id = ${row.spend_id} AND NOT is_signed AND outcome IS NULL AND held_at IS NULL AND ask_at IS NULL`;
  });
}
/** The owner's yes to this one payment. From here on it goes like any other, once. */
export async function sayYes(app: App, row: SpendRow, signature: Hex): Promise<void> {
  let no = row.is_signed ? waitsAs(row) : null;
  if (!row.is_signed) {
    if (!isFixed(row) || row.ask_signature === null) throw tooLate();
    const { ask_signature: given } = row;
    if (row.held_at !== null || row.outcome !== null || row.put_in_before <= seenNow(app).time) throw tooLate();
    const { pays, signature: theirs } = await provenBy(app, row, row.proof);
    if (!(await signedBy(payerOfSpend(row).wallet, approveCardTypedData(cardPlace(app), pays), signature))) throw wrongSignature();
    const proof = heldCardProof(pays, theirs, { approval: signature });
    no = await writeDown(app, { row, given, proof, approved: true }).catch(async (err: unknown) => {
      if (!(err instanceof Refusal)) throw err;
      const now = await spendById(app.sql, row.id);
      if (!now.is_signed) throw err;
      return waitsAs(now);
    });
  }
  if (no !== null) await app.promises?.take(no);
  app.wake();
}

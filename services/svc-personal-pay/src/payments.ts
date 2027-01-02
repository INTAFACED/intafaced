import { hexOf, Refusal } from '@intafaced/feature-kit';
import { splitBill, type Bill, type Payment, type Signed, type ToSign } from '@intafaced/personal-pay-contract';
import { isAddress, zeroAddress, type Address } from 'viem';
import type { App } from './app.js';
import { sees } from './app.js';
import { transact, type Db } from './db.js';
import { awake, FROZEN, heldBack, paysSomebody } from './freeze.js';
import { hashOf, idFrom, nonceOf, ownId } from './ids.js';
import { sumOf, toUnits } from './money.js';
import { signedBy } from './network.js';
import { askee, nameChanged, otherPerson, payee, payerOf, remember, walletOf, type From, type Row, type Who } from './people.js';
import { onePersonAtATime, seenNow, withMoney } from './purse.js';
import { FEE, isAnew, isHeld, isStill, paymentId, paymentsWhere, termsOf, type PaymentRow, type PaymentView } from './rows.js';
import { billOf, DAY_MS, MOST_REMINDERS, nextReminder, paymentOf, readBy, type BillRow } from './views.js';

export type Wallet = Row & { readonly wallet: Address };
/** A wallet that is paid by its address. Whose it is nobody here says. */
const NOBODYS = { user_id: null, handle: '' } as const;
type Payee = Wallet | (typeof NOBODYS & { readonly wallet: Address });
/** A payment that is made now is over after an hour: nobody is surprised by one from yesterday. */
const SEND_SECONDS = 3_600n;
/** Out to an address it holds its place in the day for as long as it can go, so that is shorter. */
const OUT_SECONDS = 600n;
const DAY = 86_400n;
const MOST_OPEN = 60;
/** How often one person can ask the same other one within a day. */
const ASKS_A_DAY = 5;

const notFound = () => new Refusal('personal_pay.not_found', 'There is nothing of yours here.');
const over = (why = 'It is too late for this one.') => new Refusal('personal_pay.over', why);
const takenBack = () => over('This one was taken back. Nothing was sent.');
export const wrongSignature = () => new Refusal('personal_pay.signature_wrong', 'The signature doesn’t fit. Nothing was sent.');

export function positive(amount: string): bigint {
  const units = toUnits(amount);
  if (units <= 0n) throw new Refusal('personal_pay.amount_zero', 'How much?');
  return units;
}
/** They made this before under the same id: `true`. With something else in it: a refusal. */
export function madeBefore(row: { readonly request_hash: string } | undefined, hash: string): boolean {
  if (!row) return false;
  if (row.request_hash !== hash) throw new Refusal('personal_pay.id_used', 'This id stands for something else already.');
  return true;
}
export async function room(tx: Db, me: string): Promise<void> {
  const [row] = await tx<{ n: number }[]>`
    SELECT ((SELECT count(*) FROM payments WHERE creator = ${me} AND outcome IS NULL AND (kind <> 'repeat' OR place = 1))
      + (SELECT count(*) FROM links WHERE owner = ${me} AND outcome IS NULL))::int AS n`;
  if ((row?.n ?? 0) >= MOST_OPEN)
    throw new Refusal('personal_pay.too_many_open', 'You have a lot open already. Finish or take back some of it first.');
}

interface Making {
  readonly id: string;
  /** The id its creator chose, where they chose one. */
  readonly given?: string;
  readonly kind: PaymentRow['kind'];
  readonly from: Wallet & Partial<From>;
  readonly to: Payee;
  readonly creator: string;
  readonly units: bigint;
  readonly note: string;
  readonly supplier?: boolean;
  readonly validAfter: bigint;
  readonly validBefore: bigint;
  readonly hash: string;
  /** In a bill or a repeat: the first is 1. */
  readonly place?: number;
  readonly bill?: string;
  readonly repeat?: string;
}
export async function addPayment(tx: Db, m: Making): Promise<void> {
  // Two accounts with one wallet would pay themselves.
  if (m.from.wallet === m.to.wallet) throw yourself();
  await tx`
    INSERT INTO payments (id, given, kind, creator, from_user, to_user, from_wallet, brought, brought_since, to_wallet, from_handle, to_handle, units, note, supplier, bill_id, repeat_id, place,
      valid_after, valid_before, nonce, request_hash)
    VALUES (${m.id}, ${m.given ?? null}, ${m.kind}, ${m.creator}, ${m.from.user_id}, ${m.to.user_id}, ${m.from.wallet}, ${m.from.brought ?? false}, ${m.from.since ?? null}, ${m.to.wallet}, ${m.from.handle}, ${m.to.handle},
      ${m.units.toString()}, ${m.note}, ${m.supplier ?? false}, ${m.bill ?? null}, ${m.repeat ?? null}, ${m.place ?? null}, ${m.validAfter}, ${m.validBefore},
      ${nonceOf(m.id)}, ${m.hash})`;
}

/**
 * Whose it is decides who sees it: the one who pays and the one who is paid. For anybody else it isn't there, and neither is a payment for whoever is to
 * get it before it has come: until then it is a plan of the one who makes it.
 */
export async function mineOf(app: App, who: Who, id: string): Promise<PaymentView | undefined> {
  const { sql } = app;
  const all = await paymentsWhere(sql, sql`(p.id::text = ${id} OR p.given::text = ${id}) AND ${who.id} IN (p.from_user, p.to_user)`);
  const seen = all.filter(
    (p) => p.from_user === who.id || p.kind === 'ask' || p.kind === 'share' || p.seen === 'paid' || p.outcome === 'paid',
  );
  // What they made under this id comes first, whatever somebody else calls theirs.
  return seen.find((p) => p.creator === who.id && p.given === id) ?? seen.find((p) => p.id === id) ?? seen[0];
}
export async function mine(app: App, who: Who, id: string): Promise<PaymentView> {
  const row = await mineOf(app, who, id);
  if (!row) throw notFound();
  return row;
}
const otherWallet = () =>
  new Refusal('personal_pay.other_wallet', 'This is paid from a different wallet. Open that one, then review it again. Nothing was sent.');
const readAgain = () => over('The wallet was connected again since you read this. Nothing was sent. Look at it again.');
const yourself = () => new Refusal('personal_pay.yourself', 'This is your own wallet.');
/**
 * The words are for the wallet that is open: `from`, or the one the app made for them, which can be another one than when they were asked. The token takes a
 * number once from each wallet, so the same payment signed by two of them could be taken twice. So a request goes to another wallet only while nobody ever
 * signed it, and in the same turn in which a signature is taken. Everything else stays with its wallet.
 */
async function fromTheirWallet(app: App, who: Who, row: PaymentView, from: string | undefined): Promise<PaymentView> {
  if (row.is_signed || row.seen !== null || row.outcome !== null) return row;
  if (isHeld(row) && row.kept_back_why !== null) throw heldBack(row.kept_back_why);
  const { wallet, brought, since } = await payerOf(app, who, from);
  if (wallet === row.to_wallet) throw yourself();
  if (wallet !== row.from_wallet || brought !== row.brought || since?.getTime() !== row.brought_since?.getTime())
    await transact(app.sql, async (tx) => {
      await onePersonAtATime(tx, who.id);
      await tx`
        UPDATE payments SET from_wallet = ${wallet}, brought = ${brought}, brought_since = ${since}
        WHERE id = ${row.id} AND NOT is_signed AND seen IS NULL AND outcome IS NULL AND kept_back_why IS NULL
          AND (from_wallet = ${wallet} OR (kind IN ('ask', 'share') AND NOT signed_once))`;
    });
  const now = await iPay(app, who, paymentId(row, who.id));
  if (now.from_wallet !== wallet && !now.is_signed) throw otherWallet();
  return now;
}
/** One time of a repeat isn't theirs to pay alone, until a freeze kept it back. */
async function iPay(app: App, who: Who, id: string): Promise<PaymentView> {
  const row = await mine(app, who, id);
  if (row.from_user !== who.id || (row.repeat_id !== null && row.held_at === null)) throw notFound();
  return row;
}
const seen = (app: App, who: Who, row: PaymentView): Promise<Payment> =>
  readBy(app, who.id, {
    row,
    again: () => mine(app, who, paymentId(row, who.id)),
    see: (one, reader) => paymentOf(app, one, reader),
  });
export const answer = async (app: App, who: Who, id: string): Promise<Payment> => seen(app, who, await mine(app, who, id));

/** Where money would be lost for good it isn't sent: the coin's own contract, ours that keeps links, and the address of nobody. Capital letters check the rest. */
function addressee({ network, settings }: App, typed: string): Payee | null {
  if (!/^0x[0-9a-f]{40}$/i.test(typed)) return null;
  if (settings.PERSONAL_PAY_ADDRESSES !== 'on')
    throw new Refusal('personal_pay.addresses_off', 'Only people can be paid here. Nothing was sent.');
  const wallet = hexOf(typed.toLowerCase());
  if (!isAddress(typed) || [zeroAddress, network.at.token, network.vault].some((one) => one.toLowerCase() === wallet))
    throw new Refusal('personal_pay.address_wrong', 'This isn’t the address of a wallet. Nothing was sent.');
  return { ...NOBODYS, wallet };
}
type Words = { payment: Payment; paidTo: Address; toSign: ToSign[] };
export async function createSend(
  app: App,
  who: Who,
  input: {
    id: string;
    from?: string | undefined;
    to: string;
    amount: string;
    note: string;
    supplier?: true | undefined;
    sawChange?: string | undefined;
    savingsFirst?: boolean | undefined;
  },
): Promise<Words> {
  const [units, hash] = [
    positive(input.amount),
    hashOf([
      'send',
      input.to,
      input.amount,
      input.note,
      ...(input.supplier ? ['supplier'] : []),
      ...(input.from === undefined ? [] : ['from', input.from.toLowerCase()]),
    ]),
  ];
  const known = async (db: Db) => {
    const [row] = await db<PaymentRow[]>`SELECT * FROM payments WHERE given = ${input.id} AND creator = ${who.id}`;
    return madeBefore(row, hash);
  };
  if (!(await known(app.sql))) {
    // Only for a new one: what was made before is told whatever became of that wallet since.
    const me = await payerOf(app, who, input.from);
    const { time } = seenNow(app);
    const address = addressee(app, input.to);
    await awake(app, who.id, { pays: address === null });
    const to = address ?? (await payee(app, who, { typed: input.to, saw: input.sawChange }));
    await withMoney(app, { id: who.id, wallet: me.wallet }, async (tx, enough) => {
      if (await known(tx)) return;
      await room(tx, who.id);
      if (!input.savingsFirst) await enough(units);
      const when = { validAfter: 0n, validBefore: time + (to.user_id === null ? OUT_SECONDS : SEND_SECONDS) };
      await addPayment(tx, {
        ...when,
        id: ownId(who.id, input.id),
        given: input.id,
        kind: 'send',
        creator: who.id,
        from: me,
        to,
        units,
        note: input.note,
        supplier: input.supplier ?? false,
        hash,
      });
    });
  }
  return wordsFor(app, who, { id: input.id, from: input.from, again: true, saw: input.sawChange, savingsFirst: input.savingsFirst });
}

/** What to sign. Nothing when it is signed already. `savingsFirst`: the wallet has it only when they sign, and then it is looked at in any case. */
export async function wordsFor(
  app: App,
  who: Who,
  {
    id,
    from,
    again = false,
    saw,
    savingsFirst,
  }: { id: string; from?: string | undefined; again?: boolean; saw?: string | undefined; savingsFirst?: boolean | undefined },
): Promise<Words> {
  const row = await fromTheirWallet(app, who, await iPay(app, who, id), from);
  const [payment, paidTo] = [await seen(app, who, row), row.to_wallet];
  // Made before, and signed or over by now: the answer to the same call again is what became of it.
  if (row.is_signed || (again && row.outcome !== null)) return { payment, paidTo, toSign: [] };
  open(app, row);
  await awake(app, who.id, { pays: paysSomebody(row) });
  await lookedAt(app, [row], saw);
  if (!savingsFirst)
    await withMoney(app, { id: who.id, wallet: row.from_wallet }, (_, enough) => enough(BigInt(row.units), keptFor([row])));
  return { payment, paidTo, toSign: [{ id: payment.id, typedData: app.network.payData(termsOf(row)) }] };
}
/** Nobody gets the words for paying somebody else than they think: who has the name now is shown first, whoever typed or asked. */
export async function lookedAt(app: App, rows: readonly PaymentView[], saw: string | undefined): Promise<void> {
  for (const row of rows) {
    const change = otherPerson(row.to_user, row.others);
    if (change === null) continue;
    if (change.sawChange !== saw) throw nameChanged(change, row.to_now);
    await app.sql`UPDATE payments SET saw_change = ${saw} WHERE id = ${row.id} AND NOT is_signed`;
  }
}
function open(app: App, row: PaymentRow): void {
  if (row.outcome !== null || row.seen !== null) throw over('This one is over already.');
  if (row.valid_before <= seenNow(app).time) throw over();
}

/** What svc-money still keeps free for these: it had said yes to them before a freeze kept them back. */
const keptFor = (rows: readonly PaymentRow[]): bigint => sumOf(rows.filter((p) => p.kept_no !== null).map((p) => BigInt(p.units)));

/** Finds the one signature that belongs to each of these. */
export async function fitting(
  who: Who,
  rows: readonly PaymentRow[],
  { signatures, data }: { signatures: readonly Signed[]; data: (p: PaymentRow) => Parameters<typeof signedBy>[1] },
): Promise<Map<string, `0x${string}`>> {
  const good = new Map<string, `0x${string}`>();
  for (const row of rows) {
    const given = signatures.find((s) => s.id === paymentId(row, who.id));
    if (!given) throw new Refusal('personal_pay.signatures_missing', 'Something isn’t signed yet. Nothing was sent.');
    const signature = hexOf(given.signature);
    if (!(await signedBy(row.from_wallet, data(row), signature))) throw wrongSignature();
    good.set(row.id, signature);
  }
  return good;
}

/**
 * Written down first and sent afterwards by the watch, so an answer that got lost changes nothing. Where svc-money is asked, that comes after everything
 * else was looked at and written down. Without its answer it stays on its way, and the watch asks again.
 */
export async function takeSignatures(
  app: App,
  who: Who,
  { rows, signatures, payNow = false }: { rows: readonly PaymentRow[]; signatures: readonly Signed[]; payNow?: boolean | undefined },
): Promise<void> {
  const [first, ...others] = rows.filter((p) => !p.is_signed);
  const no =
    first === undefined
      ? waitsAs(rows)
      : await writeDown(app, who, { fresh: [first, ...others], signatures, payNow }).catch(async (err: unknown) => {
          // The press before this one can have written all of it down in the meantime. Then it goes on, whatever this one met.
          if (!(err instanceof Refusal)) throw err;
          const now = await paymentsWhere(app.sql, app.sql`p.id IN ${app.sql(rows.map((p) => p.id))}`);
          if (now.length < rows.length || !now.every((p) => p.is_signed)) throw err;
          return waitsAs(now);
        });
  if (no !== null) await app.promises?.take(no);
}
/** The question that svc-money hasn't answered yet. */
const waitsAs = (rows: readonly PaymentRow[]): bigint | null => rows.find((p) => p.asked_signature !== null)?.take_no ?? null;
async function writeDown(
  app: App,
  who: Who,
  { fresh, signatures, payNow }: { fresh: readonly [PaymentRow, ...PaymentRow[]]; signatures: readonly Signed[]; payNow: boolean },
): Promise<bigint | null> {
  const [first] = fresh;
  const { promises } = app;
  // The words are the same as before the freeze, so the same signature fits. That they want it now has to be said beside it.
  // And of a wallet that isn't connected as it was then, it doesn't go at all: an old page can still have that first signature.
  const held = (p: PaymentRow): boolean => isHeld(p) && (!payNow || p.kept_back_why !== null);
  const kept = fresh.find(held);
  if (kept) throw heldBack(kept.kept_back_why);
  for (const row of fresh) open(app, row);
  const good = await fitting(who, fresh, { signatures, data: (p) => app.network.payData(termsOf(p)) });
  await awake(app, who.id, { pays: fresh.some(paysSomebody) });
  // Disconnected since they read it, or connected anew.
  for (const row of fresh) if (row.brought && isAnew(row, (await payerOf(app, who, row.from_wallet)).since)) throw readAgain();
  return withMoney(app, { id: who.id, wallet: first.from_wallet }, async (tx, enough) => {
    // All of it is looked at again in here: whoever was a moment faster may have signed the very same, or something else, or taken this back.
    const now = new Map((await paymentsWhere(tx, tx`p.id IN ${tx(fresh.map((p) => p.id))}`)).map((p) => [p.id, p]));
    if (!fresh.every((p) => isStill(now.get(p.id), p, termsOf)))
      throw over('It has changed since you confirmed it. Nothing was sent. Look at it again.');
    const left = [...now.values()].filter((p) => !p.is_signed);
    if (left.length === 0) return waitsAs([...now.values()]);
    for (const row of left) {
      if (row.outcome !== null || row.stop_asked_at !== null) throw takenBack();
      if (held(row)) throw heldBack(row.kept_back_why);
      open(app, row);
      if (row.from_wallet !== first.from_wallet) throw wrongSignature();
      // Another page of theirs got its words under another connection meanwhile.
      if (isAnew(row, fresh.find((p) => p.id === row.id)?.brought_since ?? null)) throw readAgain();
      const change = otherPerson(row.to_user, row.others);
      if (change !== null && change.sawChange !== row.saw_change) throw nameChanged(change, row.to_now);
    }
    const { time } = seenNow(app);
    const due = left.filter((p) => p.valid_after < time);
    await enough(sumOf(due.map((p) => BigInt(p.units))), keptFor(due));
    const no = promises === null ? null : await promises.next(tx);
    for (const row of left) {
      const signature = good.get(row.id) ?? null;
      const [done] = await tx`
        UPDATE payments SET ${no === null ? tx`signature = ${signature}` : tx`asked_signature = ${signature}, take_no = ${no}`}, signed_at = now(), signed_once = true, said_no = NULL
        WHERE id = ${row.id} AND from_wallet = ${row.from_wallet} AND NOT is_signed AND outcome IS NULL AND stop_asked_at IS NULL RETURNING id`;
      if (!done) throw takenBack();
      // Only now, when it is the person they know or they saw that it is another one.
      if (row.to_user !== null)
        for (const name of [row.to_handle, row.to_now]) if (name !== null) await remember(tx, who.id, { name, person: row.to_user });
    }
    return no;
  });
}
export async function signPayment(
  app: App,
  who: Who,
  { id, ...yes }: { id: string; signatures: readonly Signed[]; payNow?: boolean | undefined },
): Promise<Payment> {
  await takeSignatures(app, who, { rows: [await iPay(app, who, id)], ...yes });
  return answer(app, who, id);
}

/**
 * Everything of these that somebody could still take, or could take again if the network takes back its newest blocks. Also what a freeze kept back: we
 * dropped its signature, and whoever saw it before may have it still.
 */
export function stoppable(rows: readonly PaymentRow[]): PaymentRow[] {
  const left = rows.filter((p) => p.outcome === null && (p.is_signed || p.seen !== null || isHeld(p)));
  if (left.length === 0) throw new Refusal('personal_pay.nothing_to_stop', 'There is nothing left to stop.');
  return left;
}
/** Also while we can't see the network: once it is signed we send none of these any more, and the rest follows when we see it again. */
export const stopWords = (app: App, who: Who, rows: readonly PaymentRow[]): ToSign[] =>
  stoppable(rows).map((p) => ({ id: paymentId(p, who.id), typedData: app.network.stopData(termsOf(p)) }));
/** Of one payment. Of a repeat it is one time that a freeze kept back, which whoever pays it pays or stops by itself. */
export const stopWordsOf = async (app: App, who: Who, id: string): Promise<ToSign[]> => {
  const row = await mine(app, who, id);
  return stopWords(app, who, row.from_user === who.id && (row.repeat_id === null || row.held_at !== null) ? [row] : []);
};
/** From the moment this is stored we send none of it. The token then makes sure that nobody else can either, and only the network says when. */
export async function takeStops(tx: Db, rows: readonly PaymentRow[], good: ReadonlyMap<string, string>): Promise<void> {
  for (const { id } of rows)
    await tx`
      UPDATE payments SET stop_signature = coalesce(stop_signature, ${good.get(id) ?? null}), stop_asked_at = coalesce(stop_asked_at, now()), sent_at = NULL,
        hurried_at = NULL, problem = nullif(problem, ${FROZEN})
      WHERE id = ${id} AND outcome IS NULL`;
}
/** It only says that they asked. Whoever sends (`watch.ts`) does it, in the place of the one that waits. Pressed twice, it is asked once. */
export async function hurry(app: App, who: Who, id: string): Promise<Payment> {
  const { id: row } = await mine(app, who, id);
  await app.sql`
    UPDATE payments SET hurried_at = now() WHERE id = ${row} AND from_user = ${who.id} AND hurried_at IS NULL AND problem = ${FEE}
      AND sent_tx IS NOT NULL AND stop_asked_at IS NULL AND seen IS NULL AND outcome IS NULL`;
  return answer(app, who, id);
}
export async function stopPayment(app: App, who: Who, { id, signatures }: { id: string; signatures: readonly Signed[] }): Promise<Payment> {
  const rows = stoppable([await iPay(app, who, id)]);
  const good = await fitting(who, rows, { signatures, data: (p) => app.network.stopData(termsOf(p)) });
  await transact(app.sql, (tx) => takeStops(tx, rows, good));
  return answer(app, who, id);
}

/** Somebody who may be asked for money by this person, or the reason why not. */
async function mayAsk(tx: Db, me: string, them: string): Promise<void> {
  const [row] = await tx<{ no: boolean; n: number }[]>`
    SELECT EXISTS (SELECT 1 FROM not_wanted WHERE person = ${them} AND asker = ${me}) AS no,
      (SELECT count(*) FROM payments WHERE creator = ${me} AND from_user = ${them} AND kind IN ('ask', 'share')
        AND created_at > now() - interval '1 day')::int AS n`;
  if (row?.no) throw new Refusal('personal_pay.not_wanted', 'They don’t want to be asked by you.');
  if ((row?.n ?? 0) >= ASKS_A_DAY) throw new Refusal('personal_pay.asked_often', 'You asked them often today. Try again tomorrow.');
}
/** A request goes by the network's clock when we see it, because the token does. */
const payBefore = (app: App, days: number): bigint => {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const time = sees(app) ? (app.head?.time ?? now) : now;
  return time + BigInt(days) * DAY;
};

export async function createAsk(
  app: App,
  who: Who,
  input: { id: string; of: string; amount: string; note: string; payWithinDays: number; sawChange?: string | undefined },
): Promise<Payment> {
  const me = await walletOf(app, who);
  const [units, hash] = [positive(input.amount), hashOf(['ask', input.of, input.amount, input.note, input.payWithinDays])];
  const known = async (db: Db) => {
    const [row] = await db<PaymentRow[]>`SELECT * FROM payments WHERE given = ${input.id} AND creator = ${who.id}`;
    return madeBefore(row, hash);
  };
  if (!(await known(app.sql))) {
    const from = await askee(app, who, { typed: input.of, saw: input.sawChange });
    await transact(app.sql, async (tx) => {
      await onePersonAtATime(tx, who.id);
      if (await known(tx)) return;
      await room(tx, who.id);
      await mayAsk(tx, who.id, from.user_id);
      const when = { validAfter: 0n, validBefore: payBefore(app, input.payWithinDays) };
      await addPayment(tx, {
        ...when,
        id: ownId(who.id, input.id),
        given: input.id,
        kind: 'ask',
        creator: who.id,
        from,
        to: me,
        units,
        note: input.note,
        hash,
      });
    });
  }
  return answer(app, who, input.id);
}

export async function readBill(app: App, who: Who, id: string): Promise<Bill> {
  const { sql } = app;
  const [bill] = await sql<BillRow[]>`SELECT * FROM bills WHERE given::text = ${id} AND owner = ${who.id}`;
  if (!bill) throw notFound();
  return billOf(app, bill, await paymentsWhere(sql, sql`p.bill_id = ${bill.id}`));
}
export async function createBill(
  app: App,
  who: Who,
  input: {
    id: string;
    title: string;
    total: string;
    includeMe: boolean;
    shares: readonly { of: string; amount?: string | undefined; sawChange?: string | undefined }[];
    payWithinDays: number;
  },
): Promise<Bill> {
  const me = await walletOf(app, who);
  const total = positive(input.total);
  // What they saw of a name is no part of what they asked for.
  const shares = input.shares.map(({ of, amount }) => (amount === undefined ? { of } : { of, amount }));
  const hash = hashOf(['bill', input.title, input.total, input.includeMe, shares, input.payWithinDays]);
  const bill = ownId(who.id, input.id);
  const known = async (db: Db) => {
    const [row] = await db<BillRow[]>`SELECT * FROM bills WHERE given = ${input.id} AND owner = ${who.id}`;
    return madeBefore(row, hash);
  };
  if (await known(app.sql)) return readBill(app, who, input.id);
  const split = splitBill(
    total,
    input.shares.map((s) => (s.amount === undefined ? null : positive(s.amount))),
    input.includeMe,
  );
  if ('no' in split) throw new Refusal('personal_pay.shares_do_not_add_up', split.no);
  const people: Wallet[] = [];
  for (const { of, sawChange } of input.shares) {
    const row = await askee(app, who, { typed: of, saw: sawChange });
    if (people.some((p) => p.user_id === row.user_id)) throw new Refusal('personal_pay.person_twice', `${row.handle} stands in it twice.`);
    people.push(row);
  }
  await transact(app.sql, async (tx) => {
    await onePersonAtATime(tx, who.id);
    if (await known(tx)) return;
    await room(tx, who.id);
    await tx`
      INSERT INTO bills (id, given, owner, title, total, own, request_hash)
      VALUES (${bill}, ${input.id}, ${who.id}, ${input.title}, ${total.toString()}, ${split.own.toString()}, ${hash})`;
    const when = { validAfter: 0n, validBefore: payBefore(app, input.payWithinDays) };
    for (const [i, from] of people.entries()) {
      await mayAsk(tx, who.id, from.user_id);
      const units = split.shares[i];
      if (units === undefined) throw new Error('a share without an amount');
      const id = idFrom(bill, from.user_id);
      await addPayment(tx, {
        ...when,
        id,
        kind: 'share',
        creator: who.id,
        from,
        to: me,
        units,
        note: '',
        hash,
        bill,
        place: i + 1,
      });
    }
  });
  return readBill(app, who, input.id);
}

const signedAlready = () => new Refusal('personal_pay.signed_already', 'It is signed already, so it is on its way.');
/** Ends a request that nobody signed, in one step: a signature that comes at the same moment finds it over, or this finds the signature. */
async function endRequest(app: App, row: PaymentRow, how: 'declined' | 'withdrawn'): Promise<void> {
  if (row.kind !== 'ask' && row.kind !== 'share') throw notFound();
  const [ended] = await app.sql`
    UPDATE payments SET outcome = ${how} WHERE id = ${row.id} AND NOT is_signed AND seen IS NULL AND outcome IS NULL RETURNING id`;
  if (ended) return;
  // Looked at anew, because it may have changed at this very moment. What it says is what happened, not what is likely.
  const [now] = await app.sql<PaymentRow[]>`SELECT * FROM payments WHERE id = ${row.id}`;
  if (now?.outcome === how) return;
  if (!now || now.is_signed || now.seen !== null) throw signedAlready();
  throw over(
    now.outcome === 'withdrawn' ? 'It was taken back already.' : now.outcome === 'declined' ? 'It was declined already.' : undefined,
  );
}
export async function decline(app: App, who: Who, { id, forGood }: { id: string; forGood: boolean }): Promise<Payment> {
  const row = await iPay(app, who, id);
  await endRequest(app, row, 'declined');
  if (forGood) await app.sql`INSERT INTO not_wanted (person, asker) VALUES (${who.id}, ${row.creator}) ON CONFLICT DO NOTHING`;
  return answer(app, who, id);
}
export async function withdraw(app: App, who: Who, id: string): Promise<Payment> {
  const row = await mine(app, who, id);
  if (row.creator !== who.id) throw notFound();
  await endRequest(app, row, 'withdrawn');
  return answer(app, who, id);
}
export async function remind(app: App, who: Who, id: string): Promise<Payment> {
  const row = await mine(app, who, id);
  if (row.creator !== who.id || (row.kind !== 'ask' && row.kind !== 'share')) throw notFound();
  // Whether a day is over is asked of the clock that wrote down when it began.
  const [done] =
    nextReminder(row) === null
      ? []
      : await app.sql`
          UPDATE payments SET reminders = reminders + 1, reminded_at = now() WHERE id = ${row.id} AND reminders = ${row.reminders} AND reminders < ${MOST_REMINDERS}
            AND outcome IS NULL AND NOT is_signed AND coalesce(reminded_at, created_at) <= now() - ${DAY_MS} * interval '1 millisecond' RETURNING id`;
  if (!done) throw new Refusal('personal_pay.cannot_remind', 'Not now: at most three times, a day apart, and never after an answer.');
  return answer(app, who, id);
}

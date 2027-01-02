import { lowerHex, Refusal } from '@intafaced/feature-kit';
import type { CARD_ASK_ANSWER, CardAsk, HeldCards, HeldCardView, HELD_CARD_MAKE, HELD_CARD_SHARE } from '@intafaced/personal-pay-contract';
import {
  LEAVE_ABI,
  MORE_CARDS_ABI,
  CARD_CONFIRM_COUNT,
  CARD_CONFIRM_TOTAL,
  SHARED_LEAVE,
  endCardCall,
  endCardTypedData,
  heldCardTypedData,
  leaveCall,
  leaveTypedData,
  readCardProof,
  sendBackCall,
  setCardCall,
  walletCardId,
  type HeldCard,
} from '@intafaced/personal-pay-vault';
import { getAddress, maxUint256, type Address, type Hex } from 'viem';
import type { z } from 'zod';
import type { App } from './app.js';
import { sees } from './app.js';
import { transact, type Db } from './db.js';
import { awake, isOverdue, pauseNow } from './freeze.js';
import { hashOf } from './ids.js';
import { toAmount, toUnits } from './money.js';
import { signedBy, type Head } from './network.js';
import { wrongSignature } from './payments.js';
import { payee, walletOf, type Who } from './people.js';
import { onePersonAtATime } from './purse.js';
import { callOff, sayYes, spendById, stateOfSpend, type SpendRow } from './spends.js';

export interface CardRow {
  readonly id: Hex;
  readonly guard: Address;
  readonly owner: string;
  readonly owner_wallet: Address;
  readonly holder: string;
  readonly holder_wallet: Address;
  /** Of a shared one: what the two are called to each other, and the owner's word that ends it. */
  readonly owner_handle: string | null;
  readonly holder_handle: string | null;
  readonly end_ready: Hex | null;
  readonly slot: Hex;
  readonly name: string;
  readonly units: string;
  readonly deadline: bigint;
  readonly request_hash: string;
  readonly make_call: Hex;
  readonly end_asked_at: Date | null;
  readonly end_call: Hex | null;
  readonly created_at: Date;
  readonly settled: boolean;
  readonly missed: boolean;
  readonly sent_at: Date | null;
  readonly sent_tx: Hex | null;
  readonly before_tx: Hex | null;
}
export const isShared = (card: CardRow): boolean => card.holder !== card.owner;
/** Cards that could still pay, of one person. */
const MOST_OPEN = 20;
/** How long a signed card may take to the network, in seconds. */
const LONGEST = 300n;

const unseen = () => new Refusal('personal_pay.network_unseen', 'We can’t read your cards right now. Check again in a moment.');
export const cardOver = () => new Refusal('personal_pay.card_over', 'This card is over. It pays nothing any more.');

/** Where these cards are, and the newest block. Only practice networks have them. */
function here(app: App) {
  const { head, network, settings } = app;
  if (settings.PERSONAL_PAY_PRACTICE !== 'on' || !head || !app.moreCards || !app.spends || !sees(app) || app.sends === null) throw unseen();
  return { head, guard: network.moreCards, at: { chainId: network.at.chainId, guard: network.moreCards } };
}
export const cardAt = (app: App, id: Hex, blockHash: Hex) =>
  app.network.client.readContract({ address: app.network.moreCards, abi: MORE_CARDS_ABI, functionName: 'read', args: [id], blockHash });
type OnChain = Awaited<ReturnType<typeof cardAt>>;
/** What the owner's own dollars say about the contract of these cards: how much it may take, and which number their next word about it has. */
async function leaveAt(app: App, wallet: Address, blockHash: Hex): Promise<{ allowed: bigint; number: bigint }> {
  const { client, at, moreCards } = app.network;
  const token = { address: at.token, abi: LEAVE_ABI, blockHash } as const;
  const [allowed, number] = await Promise.all([
    client.readContract({ ...token, functionName: 'allowance', args: [wallet, moreCards] }),
    client.readContract({ ...token, functionName: 'nonces', args: [wallet] }),
  ]);
  return { allowed, number };
}
const openShared = (db: Db, { owner, wallet, guard }: { owner: string; wallet: Address; guard: Address }) => db`
  SELECT 1 FROM held_cards WHERE owner = ${owner} AND holder <> owner AND owner_wallet = ${wallet} AND guard = ${lowerHex(guard)} AND end_asked_at IS NULL AND NOT missed LIMIT 1`;
/** Whether the network still lets a shared card pay that its owner has ended. Every one is asked about, also one too old for the list. */
async function stillEnding(
  app: App,
  { owner, wallet, guard }: { owner: string; wallet: Address; guard: Address },
  blockHash: Hex,
): Promise<boolean> {
  const ending = await app.sql<{ id: Hex }[]>`
    SELECT id FROM held_cards WHERE owner = ${owner} AND holder <> owner AND owner_wallet = ${wallet} AND guard = ${lowerHex(guard)}
      AND end_asked_at IS NOT NULL AND NOT settled`;
  const all = await Promise.all(ending.map(({ id }) => cardAt(app, id, blockHash))).catch(() => {
    throw unseen();
  });
  return all.some(({ over }) => !over);
}
/**
 * The word that takes the leave back, as it lies here, and whether it can go now that the wallet's next word has this number. One that was signed for a
 * later number waits for the word before it, and where no shared card is left nobody brings that one any more.
 */
const offCalls = (db: Db, { wallet, guard }: { wallet: Address; guard: Address }) =>
  db<
    { off_number: string }[]
  >`SELECT off_number::text AS off_number FROM card_leaves WHERE wallet = ${wallet} AND guard = ${lowerHex(guard)} AND NOT settled`;
const canGo = (kept: readonly { off_number: string }[], number: bigint): boolean => kept.some((one) => BigInt(one.off_number) === number);
/**
 * What its holder has signed with a shared card and isn't in what the network said of it at `block` yet, also one that came into a block right after that. What is
 * there already the contract counts itself. Two that are signed at the same moment can't both pass here, and the contract would undo the second one.
 */
type Going = readonly Pick<SpendRow, 'units' | 'proof'>[];
const goingWith = (db: Db, card: string, block: bigint, spend: string) => db<Pick<SpendRow, 'units' | 'proof'>[]>`
    SELECT units::text AS units, proof FROM spends
    WHERE card = ${card} AND id IS DISTINCT FROM ${spend}::uuid AND is_signed AND NOT approved
      AND ((outcome IS NULL AND seen IS NULL) OR seen_block > ${block})`;
const sumOf = (going: Going): bigint => going.reduce((sum, { units }) => sum + BigInt(units), 0n);
/** The most that its next payment may cost without its holder confirming it. What is on its way counts, and none of that frees anything before it is there. */
function quickWith({ withoutPin, sinceConfirmation }: Pick<OnChain, 'withoutPin' | 'sinceConfirmation'>, going: Going): bigint {
  const quick = going.filter(({ proof }) => readCardProof(proof)?.confirmation === '0x');
  return withoutPin + quick.length >= CARD_CONFIRM_COUNT ? 0n : atLeastNothing(CARD_CONFIRM_TOTAL - sinceConfirmation - sumOf(quick));
}
const atLeastNothing = (units: bigint): bigint => (units > 0n ? units : 0n);

function stateOf(row: CardRow, card: OnChain, bought: boolean): HeldCardView['state'] {
  if (card.over) return bought ? 'used' : 'ended';
  if (row.end_asked_at !== null) return row.settled ? 'ended' : 'ending';
  if (card.version > 0n) return 'ready';
  return row.missed ? 'missed' : 'making';
}

export async function listCards(app: App, who: Who): Promise<HeldCards> {
  const { head, guard } = here(app);
  const { wallet } = await walletOf(app, who);
  const { sql, network } = app;
  const at = lowerHex(guard);
  // One that never came to the network was never theirs to pay with.
  const rows = await sql<CardRow[]>`
    (SELECT * FROM held_cards WHERE owner = ${who.id} AND owner_wallet = ${wallet} AND guard = ${at} ORDER BY created_at DESC, id LIMIT 100)
    UNION ALL (SELECT * FROM held_cards WHERE holder = ${who.id} AND owner <> holder AND holder_wallet = ${wallet} AND guard = ${at} AND NOT missed
      ORDER BY created_at DESC, id LIMIT 100)`;
  const [chain, leave, isOpen, isEnding, goesBack, asked, spends] = await Promise.all([
    Promise.all(rows.map(({ id }) => cardAt(app, id, head.hash))).catch(() => {
      throw unseen();
    }),
    leaveAt(app, wallet, head.hash).catch(() => {
      throw unseen();
    }),
    openShared(sql, { owner: who.id, wallet, guard }),
    stillEnding(app, { owner: who.id, wallet, guard }, head.hash),
    offCalls(sql, { wallet, guard }),
    sql<
      SpendRow[]
    >`SELECT * FROM spends WHERE card_owner = ${who.id} AND card_wallet = ${wallet} AND ask_at IS NOT NULL AND NOT is_signed AND held_at IS NULL
      AND seen IS NULL AND outcome IS NULL AND put_in_before > ${head.time} ORDER BY ask_at DESC LIMIT 50`,
    rows.length === 0
      ? []
      : sql<SpendRow[]>`SELECT * FROM spends WHERE card IN ${sql(rows.map(({ id }) => id))} AND (is_signed OR seen IS NOT NULL)
          ORDER BY created_at DESC LIMIT 500`,
  ]);
  const views = rows.flatMap((row, i) => {
    const card = chain[i];
    if (!card) return [];
    const its = spends.filter((s) => s.card === row.id);
    const limit = card.version > 0n ? card.limit : BigInt(row.units);
    const going = its.filter(
      (s) =>
        s.is_signed &&
        !s.approved &&
        ((s.outcome === null && s.seen === null) || (s.seen_block !== null && BigInt(s.seen_block) > head.block)),
    );
    const view = {
      id: row.id,
      name: row.name,
      state: stateOf(row, card, !isShared(row) && its.some((s) => s.seen === 'paid' || s.outcome === 'paid')),
      limit: toAmount(limit),
      left: isShared(row) ? toAmount(atLeastNothing(limit - card.spent - sumOf(going))) : null,
      ...(isShared(row) && { quick: toAmount(quickWith(card, going)) }),
      ...(card.frees > 0n && { frees: new Date(Number(card.frees) * 1000).toISOString() }),
      purchases: its.map((s) => ({
        id: s.id,
        payee: s.payee,
        title: s.title,
        amount: toAmount(BigInt(s.units)),
        state: stateOfSpend(app, s),
        at: (s.signed_at ?? s.created_at).toISOString(),
        approved: s.approved,
      })),
      createdAt: row.created_at.toISOString(),
    };
    return [{ row, view }];
  });
  const next = { name: network.domain.name, version: network.domain.version, number: String(leave.number) };
  return {
    owner: wallet,
    chainId: network.at.chainId,
    token: network.at.token,
    guard,
    time: String(head.time),
    cards: views.flatMap(({ row, view }) =>
      row.owner === who.id ? [{ ...view, slot: row.slot, sharedWith: isShared(row) ? row.holder_handle : null }] : [],
    ),
    lent: views.flatMap(({ row, view }) => (row.owner === who.id ? [] : [{ ...view, of: row.owner_handle ?? '' }])),
    asks: asked.flatMap((s) => askOf(s, rows) ?? []),
    leave: isOpen.length > 0 && leave.allowed >= SHARED_LEAVE / 2n ? null : next,
    // Said once the network shows that the last one is over: until then it can still pay.
    ...(isOpen.length === 0 && !isEnding && leave.allowed > 0n && !canGo(goesBack, leave.number) && { stays: next }),
  };
}
function askOf(s: SpendRow, rows: readonly CardRow[]): CardAsk | null {
  const card = rows.find((row) => row.id === s.card);
  const proof = readCardProof(s.proof);
  if (!card || !proof || s.spend_id === null || s.put_in_before === null || s.ask_at === null) return null;
  return {
    id: s.id,
    card: card.id,
    name: card.name,
    who: card.holder_handle ?? '',
    payee: s.payee,
    title: s.title,
    amount: toAmount(BigInt(s.units)),
    payment: s.spend_id,
    to: s.partner,
    deadline: String(proof.deadline),
    until: new Date(Number(s.put_in_before < proof.deadline ? s.put_in_before : proof.deadline) * 1000).toISOString(),
    askedAt: s.ask_at.toISOString(),
  };
}

type Made = z.output<(typeof HELD_CARD_MAKE)['input']>;
/** The other one of a shared card, and what its owner signed beside it. */
interface Lent {
  readonly holder: string;
  readonly wallet: Address;
  readonly names: { readonly owner: string; readonly holder: string };
  readonly end: Hex;
  readonly leave: z.output<(typeof HELD_CARD_SHARE)['input']>['leave'];
}

export async function makeCard(app: App, who: Who, input: Made): Promise<HeldCards> {
  const { wallet } = await walletOf(app, who);
  return make(app, who, { input, wallet, hash: hashOf(['card', wallet, { ...input, signature: undefined }]), lent: async () => null });
}
/** The same press again, also after a lost answer, is the card that is there, whoever its name means by now. */
export async function shareCard(app: App, who: Who, input: z.output<(typeof HELD_CARD_SHARE)['input']>): Promise<HeldCards> {
  const { wallet, handle } = await walletOf(app, who);
  const { slot, name, limit, deadline, signature, leave, sawChange: saw } = input;
  const to = lowerHex(input.wallet);
  return make(app, who, {
    input: { slot, name, limit, deadline, signature },
    wallet,
    hash: hashOf(['shared card', wallet, { slot, name, limit, deadline, with: input.with, wallet: to }]),
    lent: async () => {
      const them = await payee(app, who, { typed: input.with, saw });
      if (them.wallet !== to || to === wallet)
        throw new Refusal('personal_pay.name_changed', 'They have another wallet now. Look at the name again. No card was made.');
      return { holder: them.user_id, wallet: to, names: { owner: handle, holder: them.handle }, end: lowerHex(input.end), leave };
    },
  });
}

async function make(
  app: App,
  who: Who,
  { input, wallet, hash, lent: ask }: { input: Made; wallet: Address; hash: string; lent: () => Promise<Lent | null> },
): Promise<HeldCards> {
  const { head, guard, at } = here(app);
  const slot = lowerHex(input.slot);
  const id = walletCardId(getAddress(wallet), slot);
  const known = async (db: Db) => {
    const [row] = await db<CardRow[]>`SELECT * FROM held_cards WHERE id = ${id}`;
    if (row && (row.owner !== who.id || row.request_hash !== hash))
      throw new Refusal('personal_pay.id_used', 'This card was made with other terms already.');
    return row !== undefined;
  };
  if (await known(app.sql)) return listCards(app, who);
  const lent = await ask();
  const terms: HeldCard = {
    owner: getAddress(wallet),
    slot,
    holder: getAddress(lent?.wallet ?? wallet),
    limit: toUnits(input.limit),
    version: 0n,
    deadline: BigInt(input.deadline),
  };
  if (terms.limit === 0n || BigInt(slot) === 0n) throw new Refusal('personal_pay.input_invalid', 'Choose the most it may cost.');
  const signature = lowerHex(input.signature);
  await awake(app, who.id, { pays: false });
  if (!(await signedBy(terms.owner, heldCardTypedData(at, terms), signature))) throw wrongSignature();
  if (lent && !(await signedBy(terms.owner, endCardTypedData(at, id), lent.end))) throw wrongSignature();
  if (terms.deadline <= head.time || terms.deadline > head.time + LONGEST)
    throw new Refusal('personal_pay.over', 'This took too long. No card was made. Try again.');
  const leave = lent && (await leaveAt(app, wallet, head.hash).catch(() => Promise.reject(unseen())));
  const given = lent?.leave && leave ? await leaveSigned(app, terms.owner, { ...lent.leave, number: leave.number }) : null;
  await transact(app.sql, async (tx) => {
    await onePersonAtATime(tx, who.id);
    if (await known(tx)) return;
    const [open] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM held_cards c WHERE owner = ${who.id} AND end_asked_at IS NULL AND NOT missed
        AND (holder <> owner OR NOT EXISTS (SELECT 1 FROM spends s WHERE s.card = c.id AND (s.seen = 'paid' OR s.outcome = 'paid')))`;
    if ((open?.n ?? 0) >= MOST_OPEN) throw new Refusal('personal_pay.too_many_open', 'You have 20 cards open. End one first.');
    if (leave !== null && given === null) {
      // Once the last one is over, what it stood on is taken back, and that can be on its way right now.
      const others = await openShared(tx, { owner: who.id, wallet, guard });
      if (others.length === 0 || leave.allowed < SHARED_LEAVE / 2n)
        throw new Refusal('personal_pay.leave_needed', 'Your wallet has to allow shared cards first. Nothing was made. Try again.');
    }
    if (given !== null) {
      // The word that takes the last leave back is on its way and uses up the number that these two were signed for. It is over in a moment.
      const [going] = await tx`
        SELECT 1 FROM card_leaves WHERE wallet = ${wallet} AND guard = ${lowerHex(guard)} AND sent_off AND NOT settled AND off_number >= ${(given.number - 1n).toString()}
        FOR UPDATE`;
      if (going) throw unseen();
      await tx`
        INSERT INTO card_leaves (wallet, guard, on_call, off_call, off_number) VALUES (${wallet}, ${lowerHex(guard)}, ${given.on}, ${given.off}, ${given.number.toString()})
        ON CONFLICT (wallet, guard) DO UPDATE SET on_call = excluded.on_call, off_call = excluded.off_call, off_number = excluded.off_number, settled = false,
          sent_at = NULL, sent_off = false, sent_tx = NULL, before_tx = NULL`;
    }
    await tx`
      INSERT INTO held_cards (id, guard, owner, owner_wallet, holder, holder_wallet, slot, name, units, deadline, request_hash, make_call, owner_handle, holder_handle, end_ready)
      VALUES (${id}, ${lowerHex(guard)}, ${who.id}, ${wallet}, ${lent?.holder ?? who.id}, ${lent?.wallet ?? wallet}, ${slot}, ${input.name}, ${terms.limit.toString()},
        ${terms.deadline}, ${hash}, ${setCardCall(terms, signature)},
        ${lent?.names.owner ?? null}, ${lent?.names.holder ?? null}, ${lent ? endCardCall(wallet, slot, lent.end) : null})`;
  });
  app.wake();
  return listCards(app, who);
}
/** Both words of the owner about these dollars: that the cards may take them, and the one right after it that they may not any more. */
async function leaveSigned(app: App, owner: Address, asked: { signature: string; off: string; deadline: string; number: bigint }) {
  const { network } = app;
  const word = (value: bigint, nonce: bigint, deadline: bigint) =>
    leaveTypedData(network.domain, { owner, guard: network.moreCards, value, nonce, deadline });
  const [signature, off, until] = [lowerHex(asked.signature), lowerHex(asked.off), BigInt(asked.deadline)];
  const both = await Promise.all([
    signedBy(owner, word(SHARED_LEAVE, asked.number, until), signature),
    signedBy(owner, word(0n, asked.number + 1n, maxUint256), off),
  ]);
  if (both.includes(false)) throw wrongSignature();
  const at = { owner, guard: network.moreCards };
  return {
    on: leaveCall({ ...at, value: SHARED_LEAVE, deadline: until }, signature),
    off: leaveCall({ ...at, value: 0n, deadline: maxUint256 }, off),
    number: asked.number + 1n,
  };
}

/** A stop waits for nobody: neither for a frozen account, nor for a payment that is on its way. */
export async function endCard(app: App, who: Who, id: string, given: string | undefined): Promise<HeldCards> {
  const [row] = await app.sql<CardRow[]>`SELECT * FROM held_cards WHERE id = ${id} AND owner = ${who.id}`;
  if (!row) throw new Refusal('personal_pay.not_found', 'There is nothing of yours here.');
  if (row.end_ready === null) {
    const { at } = here(app);
    if (given === undefined) throw wrongSignature();
    const signature = lowerHex(given);
    if (!(await signedBy(row.owner_wallet, endCardTypedData(at, row.id), signature))) throw wrongSignature();
    await app.sql`UPDATE held_cards SET end_ready = ${endCardCall(row.owner_wallet, row.slot, signature)} WHERE id = ${row.id} AND end_ready IS NULL`;
  }
  await end(app, app.sql`id = ${row.id}`);
  return listCards(app, who);
}
/**
 * From here on it pays nothing any more, whatever the network still says. What nobody signed for good by now never goes, asked for or not, so it has its no:
 * whoever holds the card isn't left waiting for it. What is signed goes on.
 */
async function end(app: App, which: ReturnType<Db>): Promise<number> {
  const ended = await app.sql<{ id: Hex }[]>`
    UPDATE held_cards SET end_asked_at = now(), end_call = end_ready, settled = false, sent_at = NULL, sent_tx = NULL, before_tx = NULL
    WHERE ${which} AND end_asked_at IS NULL AND end_ready IS NOT NULL RETURNING id`;
  const cards = ended.map(({ id }) => id);
  if (cards.length > 0)
    await app.sql`UPDATE spends SET held_at = now() WHERE card IN ${app.sql(cards)} AND NOT is_signed AND seen IS NULL AND outcome IS NULL AND held_at IS NULL`;
  app.wake();
  return ended.length;
}
/** Nothing is asked of the network and nobody signs, so that it works whenever somebody has to stop everything. */
export const endShared = async (app: App, who: Who): Promise<{ ended: number }> => ({
  ended: await end(app, app.sql`owner = ${who.id} AND holder <> owner AND NOT missed`),
});
/**
 * Their word once more that no shared card takes their dollars, where the one that was kept since the first card can't go any more. It can only take away, so it
 * waits for no freeze. It goes out as the kept one would have, and while a shared card is open nothing changes.
 */
export async function endLeave(app: App, who: Who, given: string): Promise<HeldCards> {
  const { head, guard } = here(app);
  const { network } = app;
  const { wallet } = await walletOf(app, who);
  const { allowed, number } = await leaveAt(app, wallet, head.hash).catch(() => Promise.reject(unseen()));
  const signature = lowerHex(given);
  const terms = { owner: getAddress(wallet), guard, value: 0n, deadline: maxUint256 };
  const isDone = async (db: Db) =>
    allowed === 0n ||
    (await openShared(db, { owner: who.id, wallet, guard })).length > 0 ||
    canGo(await offCalls(db, { wallet, guard }), number);
  if (await isDone(app.sql)) return listCards(app, who);
  if (!(await signedBy(terms.owner, leaveTypedData(network.domain, { ...terms, nonce: number }), signature))) throw wrongSignature();
  const off = leaveCall(terms, signature);
  await transact(app.sql, async (tx) => {
    await onePersonAtATime(tx, who.id);
    if (await isDone(tx)) return;
    // Nothing is allowed by it, so there is no first word.
    await tx`
      INSERT INTO card_leaves (wallet, guard, on_call, off_call, off_number) VALUES (${wallet}, ${lowerHex(guard)}, ${off}, ${off}, ${number.toString()})
      ON CONFLICT (wallet, guard) DO UPDATE SET on_call = excluded.on_call, off_call = excluded.off_call, off_number = excluded.off_number, settled = false,
        sent_at = NULL, sent_off = false, sent_tx = NULL, before_tx = NULL`;
  });
  app.wake();
  return listCards(app, who);
}
const canPay = ({ sql }: Pick<App, 'sql'>) => sql`holder <> owner AND end_asked_at IS NULL AND NOT missed`;
/** Everybody who has shared a card that still pays. */
export const whoShares = async (app: App): Promise<string[]> =>
  (await app.sql<{ owner: string }[]>`SELECT DISTINCT owner FROM held_cards WHERE ${canPay(app)}`).map(({ owner }) => owner);
/**
 * Whoever holds a shared card can go to the network without us, and its contract knows no freeze. So every card that somebody shared before their account was
 * frozen ends, however it was frozen and also when it is open again by now: whoever had got in may have shared it. Without an answer nothing ends.
 */
export async function endIfFrozen(app: App, owner: string): Promise<void> {
  const pause = await pauseNow(app, owner);
  if (pause === null || (!pause.now && pause.changedAt === null)) return;
  await end(app, app.sql`owner = ${owner} AND ${canPay(app)} AND (${pause.now} OR created_at <= ${pause.changedAt})`);
}
export async function answerAsk(app: App, who: Who, id: string, input: z.output<(typeof CARD_ASK_ANSWER)['input']>): Promise<HeldCards> {
  const row = await spendById(app.sql, id);
  if (row.card_owner !== who.id || row.ask_at === null) throw new Refusal('personal_pay.not_found', 'There is nothing of yours here.');
  if (input.yes) await sayYes(app, row, lowerHex(input.signature));
  else await callOff(app, row.id);
  return listCards(app, who);
}

/** Whether this payment may be made with this card. The contract has the last word; this keeps out what it would undo. */
export async function mayPayWith(db: Db, { card: id, holder, units }: { card: string; holder: string; units: bigint }, spend?: string) {
  const [card] = await db<CardRow[]>`SELECT * FROM held_cards WHERE id = ${id} AND holder = ${holder}`;
  if (!card) throw new Refusal('personal_pay.not_found', 'There is nothing of yours here.');
  if (card.end_asked_at !== null) throw cardOver();
  if (isShared(card)) return card;
  if (units > BigInt(card.units)) throw cardOver();
  const [other] = await db`
    SELECT 1 FROM spends WHERE card = ${id} AND id IS DISTINCT FROM ${spend ?? null}::uuid AND (seen = 'paid' OR outcome = 'paid' OR (is_signed AND outcome IS NULL))`;
  if (other) throw cardOver();
  return card;
}
export interface Spent {
  readonly card: OnChain;
  readonly block: bigint;
}
/**
 * What a shared card has paid by itself in the last 24 hours, and since its holder confirmed. Read before anything is locked, because the network can be slow.
 * A card that this block doesn't show isn't over by that: it can be on its way, or the node answers with a state from before it. Only our own row says it never came.
 */
export async function spentLately(app: App, card: Hex): Promise<Spent> {
  const { head } = here(app);
  const now = await cardAt(app, card, head.hash).catch(() => {
    throw unseen();
  });
  if (now.over) throw cardOver();
  if (now.version === 0n) {
    const [gone] = await app.sql`SELECT 1 FROM held_cards WHERE id = ${card} AND (missed OR end_asked_at IS NOT NULL)`;
    throw gone ? cardOver() : unseen();
  }
  return { card: now, block: head.block };
}
/** Asked under its owner's lock. */
export async function paysItself(
  db: Db,
  card: CardRow,
  { units, spent, spend, isConfirmed }: { units: bigint; spent: Spent; spend: string; isConfirmed: boolean },
) {
  const going = await goingWith(db, card.id, spent.block, spend);
  if (units + spent.card.spent + sumOf(going) > BigInt(card.units))
    throw new Refusal('personal_pay.card_asks', 'This is more than the card pays now without asking. Ask its owner.');
  // The contract would undo it. It asks whoever has the phone, as the everyday card does.
  if (!isConfirmed && units > quickWith(spent.card, going))
    throw new Refusal('personal_pay.card_confirm', 'This card needs your confirmation again. Nothing was sent.');
}

/** What of these cards has to go to the network, for the one that sends. As with the everyday card, a second hand-in can't change anything twice. */
export async function heldCardChanges(app: App, head: Head) {
  const { sql, network } = app;
  const rows = await sql<CardRow[]>`SELECT * FROM held_cards WHERE guard = ${lowerHex(network.moreCards)} AND NOT settled
    AND (sent_at IS NULL OR sent_at < now() - ${app.settings.PERSONAL_PAY_RETRY_SECONDS} * interval '1 second')
    ORDER BY end_asked_at IS NULL, sent_at NULLS FIRST, created_at LIMIT 25`;
  // An old block without the contract proves nothing about a card.
  const deployed = rows.length ? await network.client.getCode({ address: network.moreCards, blockNumber: head.finalBlock }) : undefined;
  const ready = [];
  for (const row of rows) {
    const ends = row.end_call !== null;
    const same = sql`id = ${row.id} AND (end_call IS NOT NULL) = ${ends}`;
    const later = () => sql`UPDATE held_cards SET sent_at = now() WHERE ${same}`;
    const final = deployed && deployed !== '0x' ? await cardAt(app, row.id, head.finalHash) : null;
    const isLate = row.deadline <= head.finalTime;
    if (final && (final.over || (ends ? final.version === 0n && isLate : final.version > 0n || isLate))) {
      await sql`UPDATE held_cards SET settled = true, missed = ${!final.over && final.version === 0n} WHERE ${same}`;
      continue;
    }
    const now = await cardAt(app, row.id, head.hash);
    if (now.over || (!ends && (now.version > 0n || row.deadline <= head.time))) {
      await later();
      continue;
    }
    // Before its owner's dollars may be taken it could pay nothing. That word goes first, and the next round looks again.
    if (!ends && isShared(row) && (await leaveAt(app, row.owner_wallet, head.hash)).allowed < BigInt(row.units)) continue;
    const may = async () => {
      if (ends) return true;
      const pause = await pauseNow(app, row.owner);
      if (pause && !isOverdue(pause, row.created_at)) return true;
      await later();
      return false;
    };
    ready.push({
      row,
      call: { to: network.moreCards, data: row.end_call ?? row.make_call },
      steps: {
        may,
        goes: may,
        waits: later,
        sent: later,
        write: async (tx: Hex, before: Hex | null) =>
          (await sql`UPDATE held_cards SET sent_tx = ${tx}, before_tx = ${before}, sent_at = now() WHERE ${same} RETURNING id`).length ===
          1,
        unwrite: (tx: Hex) =>
          sql`UPDATE held_cards SET sent_tx = ${row.sent_tx}, before_tx = ${row.before_tx} WHERE ${same} AND sent_tx = ${tx}`,
        fail: async () => {
          await later();
        },
      },
    });
  }
  return [...(await leavesDue(app, head)), ...ready];
}
/**
 * What came back of payments with a shared card, on its way from the contract of these cards to the card's owner. However often it is handed in, each cent
 * goes once. A freeze doesn't hold it: it comes to them.
 */
export async function dueBack(app: App, head: Head) {
  const { sql, network } = app;
  const rows = await sql<{ id: string; payment: Hex; sent_tx: Hex | null; before_tx: Hex | null }[]>`
    SELECT DISTINCT ON (s.id) r.id, s.spend_id AS payment, r.sent_tx, r.before_tx FROM spend_refunds r JOIN spends s ON s.id = r.spend
    WHERE r.due_back AND (r.sent_at IS NULL OR r.sent_at < now() - ${app.settings.PERSONAL_PAY_RETRY_SECONDS} * interval '1 second')
    ORDER BY s.id, r.created_at LIMIT 25`;
  const comes = async (payment: Hex, blockHash: Hex) =>
    (
      await network.client.readContract({
        ...{ address: network.moreCards, abi: MORE_CARDS_ABI, functionName: 'comesBack', args: [payment], blockHash },
      })
    )[1];
  const ready = [];
  for (const row of rows) {
    const same = sql`id = ${row.id} AND due_back`;
    const later = () => sql`UPDATE spend_refunds SET sent_at = now() WHERE ${same}`;
    if ((await comes(row.payment, head.hash)) === 0n) {
      if ((await comes(row.payment, head.finalHash)) === 0n) await sql`UPDATE spend_refunds SET due_back = false WHERE ${same}`;
      else await later();
      continue;
    }
    ready.push({
      row,
      call: { to: network.moreCards, data: sendBackCall(row.payment) },
      steps: {
        may: async () => true,
        goes: async () => true,
        waits: later,
        sent: later,
        write: async (tx: Hex, before: Hex | null) =>
          (await sql`UPDATE spend_refunds SET sent_tx = ${tx}, before_tx = ${before}, sent_at = now() WHERE ${same} RETURNING id`)
            .length === 1,
        unwrite: async () => undefined,
        fail: async () => void (await later()),
      },
    });
  }
  return ready;
}
interface LeaveRow {
  readonly wallet: Address;
  readonly owner: string | null;
  readonly on_call: Hex;
  readonly off_call: Hex;
  readonly off_number: string;
  readonly sent_off: boolean;
  readonly sent_tx: Hex | null;
  readonly before_tx: Hex | null;
}
/**
 * The owner's word in the dollars that shared cards may take them, before the first one is made. And the one that takes it back, as soon as nobody pays with
 * a shared card of theirs any more: it lies here since they gave the first.
 */
async function leavesDue(app: App, head: Head) {
  const { sql, network } = app;
  // Whoever has nothing to do now goes to the end, so nobody waits behind them.
  const rows = await sql<LeaveRow[]>`
    SELECT * FROM (SELECT *, (SELECT c.owner FROM held_cards c WHERE c.owner_wallet = l.wallet AND c.guard = l.guard AND c.holder <> c.owner
        AND (NOT c.settled OR (c.end_asked_at IS NULL AND NOT c.missed)) LIMIT 1) AS owner
      FROM card_leaves l WHERE guard = ${lowerHex(network.moreCards)} AND NOT settled) l
    WHERE sent_at IS NULL OR sent_at < now() - ${app.settings.PERSONAL_PAY_RETRY_SECONDS} * interval '1 second' OR (NOT sent_off AND owner IS NULL)
    ORDER BY sent_at NULLS FIRST LIMIT 100`;
  const ready = [];
  for (const row of rows) {
    const { owner } = row;
    const same = sql`wallet = ${row.wallet} AND guard = ${lowerHex(network.moreCards)} AND off_number = ${row.off_number}`;
    const later = () => sql`UPDATE card_leaves SET sent_at = now() WHERE ${same}`;
    const off = BigInt(row.off_number);
    const now = await leaveAt(app, row.wallet, head.hash);
    // While one of their cards is open, all that is due is the first word, until it stands.
    if (owner !== null && now.number !== off - 1n) {
      await later();
      continue;
    }
    if (owner === null) {
      // Taken back for good, or their wallet has used that number for another word. Then this one can't go any more, and `listCards` asks them for a new one.
      const final = await leaveAt(app, row.wallet, head.finalHash);
      if (final.number > off || (final.number >= off - 1n && final.allowed === 0n && now.allowed === 0n)) {
        await sql`UPDATE card_leaves SET settled = true WHERE ${same}`;
        continue;
      }
      if (now.number !== off) {
        await later();
        continue;
      }
    }
    const isOff = owner === null;
    const may = async () => {
      // Taking it back can only take away, so a frozen account doesn't hold that up.
      if (owner === null) return true;
      const pause = await pauseNow(app, owner);
      if (pause && !pause.now) return true;
      await later();
      return false;
    };
    const before = row.sent_off === isOff ? row : { sent_tx: null, before_tx: null };
    ready.push({
      row: { sent_tx: before.sent_tx, before_tx: before.before_tx },
      call: { to: network.at.token, data: isOff ? row.off_call : row.on_call },
      steps: {
        may,
        goes: may,
        waits: later,
        sent: later,
        write: async (tx: Hex, prior: Hex | null) =>
          (
            await sql`UPDATE card_leaves SET sent_tx = ${tx}, before_tx = ${prior}, sent_off = ${isOff}, sent_at = now() WHERE ${same} RETURNING wallet`
          ).length === 1,
        unwrite: (tx: Hex) =>
          sql`UPDATE card_leaves SET sent_tx = ${before.sent_tx}, before_tx = ${before.before_tx} WHERE ${same} AND sent_tx = ${tx}`,
        fail: async () => {
          await later();
        },
      },
    });
  }
  return ready;
}

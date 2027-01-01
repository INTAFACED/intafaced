import { lowerHex, Refusal } from '@intafaced/feature-kit';
import type { HeldCards, HeldCardView, HELD_CARD_MAKE } from '@intafaced/personal-pay-contract';
import {
  MORE_CARDS_ABI,
  endCardCall,
  endCardTypedData,
  heldCardTypedData,
  setCardCall,
  walletCardId,
  type HeldCard,
} from '@intafaced/personal-pay-vault';
import { getAddress, type Address, type Hex } from 'viem';
import type { z } from 'zod';
import type { App } from './app.js';
import { sees } from './app.js';
import { transact, type Db } from './db.js';
import { awake, isOverdue, pauseNow } from './freeze.js';
import { hashOf } from './ids.js';
import { toAmount, toUnits } from './money.js';
import { signedBy, type Head } from './network.js';
import { wrongSignature } from './payments.js';
import { walletOf, type Who } from './people.js';
import { onePersonAtATime } from './purse.js';
import { stateOfSpend, type SpendRow } from './spends.js';

export interface CardRow {
  readonly id: Hex;
  readonly guard: Address;
  readonly owner: string;
  readonly owner_wallet: Address;
  readonly holder: string;
  readonly holder_wallet: Address;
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
  const rows = await sql<CardRow[]>`
    SELECT * FROM held_cards WHERE owner = ${who.id} AND owner_wallet = ${wallet} AND guard = ${lowerHex(guard)} ORDER BY created_at DESC, id LIMIT 100`;
  const [chain, spends] = await Promise.all([
    Promise.all(rows.map(({ id }) => cardAt(app, id, head.hash))).catch(() => {
      throw unseen();
    }),
    rows.length === 0
      ? []
      : sql<SpendRow[]>`SELECT * FROM spends WHERE card IN ${sql(rows.map(({ id }) => id))} AND (is_signed OR seen IS NOT NULL)
          ORDER BY created_at DESC LIMIT 500`,
  ]);
  return {
    owner: wallet,
    chainId: network.at.chainId,
    token: network.at.token,
    guard,
    time: String(head.time),
    cards: rows.flatMap((row, i) => {
      const card = chain[i];
      if (!card) return [];
      const its = spends.filter((s) => s.card === row.id);
      return [
        {
          id: row.id,
          slot: row.slot,
          name: row.name,
          state: stateOf(
            row,
            card,
            its.some((s) => s.seen === 'paid' || s.outcome === 'paid'),
          ),
          limit: toAmount(card.version > 0n ? card.limit : BigInt(row.units)),
          purchases: its.map((s) => ({
            id: s.id,
            payee: s.payee,
            title: s.title,
            amount: toAmount(BigInt(s.units)),
            state: stateOfSpend(app, s),
            at: (s.signed_at ?? s.created_at).toISOString(),
          })),
          createdAt: row.created_at.toISOString(),
        },
      ];
    }),
  };
}

export async function makeCard(app: App, who: Who, input: z.output<(typeof HELD_CARD_MAKE)['input']>): Promise<HeldCards> {
  const { head, guard, at } = here(app);
  const { wallet } = await walletOf(app, who);
  const slot = lowerHex(input.slot);
  const terms: HeldCard = {
    owner: getAddress(wallet),
    slot,
    holder: getAddress(wallet),
    limit: toUnits(input.limit),
    version: 0n,
    deadline: BigInt(input.deadline),
  };
  if (terms.limit === 0n || BigInt(slot) === 0n) throw new Refusal('personal_pay.input_invalid', 'Choose the most it may cost.');
  const id = walletCardId(terms.owner, slot);
  const hash = hashOf(['card', wallet, { ...input, signature: undefined }]);
  const signature = lowerHex(input.signature);
  const known = async (db: Db) => {
    const [row] = await db<CardRow[]>`SELECT * FROM held_cards WHERE id = ${id}`;
    if (row && (row.owner !== who.id || row.request_hash !== hash))
      throw new Refusal('personal_pay.id_used', 'This card was made with other terms already.');
    return row !== undefined;
  };
  // The same press again, also after a lost answer.
  if (await known(app.sql)) return listCards(app, who);
  await awake(app, who.id, { pays: false });
  if (!(await signedBy(terms.owner, heldCardTypedData(at, terms), signature))) throw wrongSignature();
  if (terms.deadline <= head.time || terms.deadline > head.time + LONGEST)
    throw new Refusal('personal_pay.over', 'This took too long. No card was made. Try again.');
  await transact(app.sql, async (tx) => {
    await onePersonAtATime(tx, who.id);
    if (await known(tx)) return;
    const [open] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM held_cards c WHERE owner = ${who.id} AND end_asked_at IS NULL AND NOT missed
        AND NOT EXISTS (SELECT 1 FROM spends s WHERE s.card = c.id AND (s.seen = 'paid' OR s.outcome = 'paid'))`;
    if ((open?.n ?? 0) >= MOST_OPEN) throw new Refusal('personal_pay.too_many_open', 'You have 20 cards open. End one first.');
    await tx`
      INSERT INTO held_cards (id, guard, owner, owner_wallet, holder, holder_wallet, slot, name, units, deadline, request_hash, make_call)
      VALUES (${id}, ${lowerHex(guard)}, ${who.id}, ${wallet}, ${who.id}, ${wallet}, ${slot}, ${input.name}, ${terms.limit.toString()},
        ${terms.deadline}, ${hash}, ${setCardCall(terms, signature)})`;
  });
  app.wake();
  return listCards(app, who);
}

/** A stop waits for nobody: neither for a frozen account, nor for a payment that is on its way. */
export async function endCard(app: App, who: Who, id: string, given: string): Promise<HeldCards> {
  const { at } = here(app);
  const [row] = await app.sql<CardRow[]>`SELECT * FROM held_cards WHERE id = ${id} AND owner = ${who.id}`;
  if (!row) throw new Refusal('personal_pay.not_found', 'There is nothing of yours here.');
  const signature = lowerHex(given);
  if (!(await signedBy(row.owner_wallet, endCardTypedData(at, row.id), signature))) throw wrongSignature();
  await app.sql`
    UPDATE held_cards SET end_asked_at = now(), end_call = ${endCardCall(row.owner_wallet, row.slot, signature)}, settled = false,
      sent_at = NULL, sent_tx = NULL, before_tx = NULL
    WHERE id = ${row.id} AND end_asked_at IS NULL`;
  app.wake();
  return listCards(app, who);
}

/** Whether this payment may be made with this card. The contract has the last word; this keeps out what it would undo. */
export async function mayPayWith(db: Db, { card: id, holder, units }: { card: string; holder: string; units: bigint }, spend?: string) {
  const [card] = await db<CardRow[]>`SELECT * FROM held_cards WHERE id = ${id} AND holder = ${holder}`;
  if (!card) throw new Refusal('personal_pay.not_found', 'There is nothing of yours here.');
  if (card.end_asked_at !== null || units > BigInt(card.units)) throw cardOver();
  const [other] = await db`
    SELECT 1 FROM spends WHERE card = ${id} AND id IS DISTINCT FROM ${spend ?? null}::uuid AND (seen = 'paid' OR outcome = 'paid' OR (is_signed AND outcome IS NULL))`;
  if (other) throw cardOver();
  return card;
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
  return ready;
}

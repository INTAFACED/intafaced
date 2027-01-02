import { lowerHex, Refusal } from '@intafaced/feature-kit';
import type { WalletCardChange, WalletCardView } from '@intafaced/personal-pay-contract';
import {
  WALLET_CARD_ABI,
  WALLET_CARD_SLOT,
  cardTermsTypedData,
  configureCardCall,
  walletCardId,
  type CardTerms,
} from '@intafaced/personal-pay-vault';
import { verifyTypedData, type Address, type Hex } from 'viem';
import { sees, type App } from './app.js';
import { awake, isOverdue, pauseNow } from './freeze.js';
import { toAmount, toUnits } from './money.js';
import type { Head } from './network.js';
import type { Who } from './people.js';

const unseen = () => new Refusal('personal_pay.network_unseen', 'We can’t read the card right now. Check again in a moment.');
const changed = () => new Refusal('personal_pay.card_changed', 'The card changed or the request expired. Open Card again.');
const here = (app: App) => app.network.card;
const state = (app: App, owner: Address, blockHash: Hex) =>
  app.network.client.readContract({
    address: here(app),
    abi: WALLET_CARD_ABI,
    functionName: 'read',
    args: [walletCardId(owner, WALLET_CARD_SLOT)],
    blockHash,
  });

/** Use the current directory entry, never an address supplied by the browser. Read the newest
 * version, like a payment does. A stop must not wait for the previous block to be final. */
async function mine(app: App, who: Who) {
  const { head, sql, network } = app;
  if (app.settings.PERSONAL_PAY_PRACTICE !== 'on' || !head || !app.cards || !app.spends || !sees(app) || app.sends === null) throw unseen();
  const { wallet: owner } = await app.directory.me(who);
  if (!owner) throw new Refusal('personal_pay.no_wallet', 'Make your wallet first.');
  const guard = here(app);
  const cardId = walletCardId(owner, WALLET_CARD_SLOT);
  const { chainId, token } = network.at;
  const card = await state(app, owner, head.hash).catch(() => {
    throw unseen();
  });
  const [waiting] = await sql<{ instruction: Hex; frozen: boolean; sent_tx: Hex | null }[]>`
    SELECT instruction, frozen, sent_tx FROM card_changes WHERE guard = ${guard} AND owner = ${owner} AND user_id = ${who.id}
    AND version >= ${card.version} AND deadline > ${head.finalTime}`;
  const view: WalletCardView = {
    owner,
    chainId,
    token,
    guard,
    cardId,
    time: String(head.time),
    pending: !!waiting,
    current:
      card.version === 0n
        ? null
        : {
            version: String(card.version),
            frozen: card.frozen,
            perPayment: toAmount(card.perPayment),
            perDay: toAmount(card.perDay),
            spent: toAmount(card.spent),
            ...(card.frees > 0n && { frees: new Date(Number(card.frees) * 1000).toISOString() }),
            sinceConfirmation: toAmount(card.sinceConfirmation),
            withoutPin: card.withoutPin,
          },
  };
  return { owner, guard, chainId, card, view, waiting, head };
}

export async function readCard(app: App, who: Who): Promise<WalletCardView> {
  return (await mine(app, who)).view;
}

export async function changeCard(app: App, who: Who, input: WalletCardChange): Promise<WalletCardView> {
  const { owner, guard, chainId, card, view, waiting, head } = await mine(app, who);
  const { frozen } = input;
  const terms: CardTerms = {
    owner,
    signer: owner,
    slot: WALLET_CARD_SLOT,
    version: BigInt(input.version),
    deadline: BigInt(input.deadline),
    perPayment: toUnits(input.perPayment),
    perDay: toUnits(input.perDay),
    frozen,
  };
  if (terms.perPayment === 0n || terms.perPayment > terms.perDay)
    throw new Refusal('personal_pay.input_invalid', 'Choose a purchase limit above zero and a daily limit at least as high.');
  const signature = lowerHex(input.signature);
  const instruction = configureCardCall(terms, signature);
  if (waiting?.instruction === instruction) return view;
  const stop = frozen && card.version > 0n && terms.perPayment === card.perPayment && terms.perDay === card.perDay;
  if (
    (waiting && (!stop || waiting.frozen || waiting.sent_tx !== null)) ||
    card.version !== terms.version ||
    terms.deadline <= head.time ||
    terms.deadline > head.time + 300n
  )
    throw changed();
  // Even a paused account may tighten the stop on an existing card, and only that.
  if (!stop) await awake(app, who.id, { pays: false });
  const data = cardTermsTypedData({ chainId, guard }, terms);
  if (
    !(await verifyTypedData({
      ...data,
      domain: { ...data.domain, chainId: BigInt(chainId) },
      address: owner,
      message: { ...terms },
      signature,
    }).catch(() => false))
  )
    throw new Refusal('personal_pay.signature_wrong', 'The signature doesn’t fit this card.');
  const accepted = await app.sql`
    INSERT INTO card_changes (guard, owner, user_id, version, deadline, frozen, instruction)
    VALUES (${guard}, ${owner}, ${who.id}, ${terms.version}, ${terms.deadline}, ${frozen}, ${instruction})
    ON CONFLICT (guard, owner) DO UPDATE SET version = excluded.version, deadline = excluded.deadline,
      frozen = excluded.frozen, instruction = excluded.instruction, created_at = now(), sent_at = NULL, sent_tx = NULL, before_tx = NULL
    WHERE card_changes.user_id = excluded.user_id AND
      (card_changes.version < excluded.version OR card_changes.deadline <= ${head.finalTime}
        OR (${stop} AND NOT card_changes.frozen AND card_changes.sent_tx IS NULL AND card_changes.version = excluded.version))
    RETURNING owner`;
  if (accepted.length === 0) {
    const now = await mine(app, who);
    if (now.waiting?.instruction !== instruction) throw changed();
    return now.view;
  }
  app.wake();
  return { ...view, pending: true };
}

interface Change {
  owner: Address;
  user_id: string;
  version: bigint;
  deadline: bigint;
  frozen: boolean;
  instruction: Hex;
  created_at: Date;
  sent_at: Date | null;
  sent_tx: Hex | null;
  before_tx: Hex | null;
}

/** No arbitrary transaction destination or data can be enqueued. A second hand-in of the
 * same signed instruction after a lost answer cannot apply twice, even across workers. */
export async function cardChanges(app: App, head: Head) {
  const { sql } = app;
  const guard = here(app);
  const rows = await sql<Change[]>`SELECT * FROM card_changes WHERE guard = ${guard}
    AND (sent_at IS NULL OR sent_at < now() - ${app.settings.PERSONAL_PAY_RETRY_SECONDS} * interval '1 second')
    ORDER BY frozen DESC, sent_at NULLS FIRST, created_at LIMIT 25`;
  // A fresh chain can be many minutes away from a final block containing the contract.
  // An older block without code cannot prove an instruction included. Keep it until later.
  const deployed = rows.length ? await app.network.client.getCode({ address: guard, blockNumber: head.finalBlock }) : undefined;
  const ready = [];
  for (const row of rows) {
    const which = sql`guard = ${guard} AND owner = ${row.owner} AND instruction = ${row.instruction}`;
    if (
      row.deadline <= head.finalTime ||
      (deployed && deployed !== '0x' && (await state(app, row.owner, head.finalHash)).version > row.version)
    ) {
      await sql`DELETE FROM card_changes WHERE ${which}`;
      continue;
    }
    const later = () => sql`UPDATE card_changes SET sent_at = now() WHERE ${which}`;
    if (row.deadline <= head.time || (await state(app, row.owner, head.hash)).version !== row.version) {
      await later();
      continue;
    }
    const may = async () => {
      if (row.frozen) return true;
      const pause = await pauseNow(app, row.user_id);
      if (pause && !isOverdue(pause, row.created_at)) return true;
      await later();
      return false;
    };
    ready.push({
      row,
      call: { to: guard, data: row.instruction },
      steps: {
        may,
        goes: may,
        waits: later,
        sent: later,
        write: async (tx: Hex, before: Hex | null) =>
          (
            await sql`
          UPDATE card_changes SET sent_tx = ${tx}, before_tx = ${before}, sent_at = now() WHERE ${which} RETURNING owner`
          ).length === 1,
        unwrite: (tx: Hex) =>
          sql`UPDATE card_changes SET sent_tx = ${row.sent_tx}, before_tx = ${row.before_tx} WHERE ${which} AND sent_tx = ${tx}`,
        fail: async () => {
          await later();
        },
      },
    });
  }
  return ready;
}

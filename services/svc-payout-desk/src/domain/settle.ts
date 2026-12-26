import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { NoteCode, WebhookEventType } from '@intafaced/payout-desk-contract';
import type { Address, Hex } from 'viem';
import type { App } from '../app.js';
import type { Landing, Ours } from '../chain/chain.js';
import { readCursor } from '../chain/cursor.js';
import { CHAIN } from '../chain/network.js';
import { fromTokenUnits, toTokenUnits } from '../money.js';
import { payoutData } from '../store/views.js';
import type { Db } from '../store/db.js';
import { emit } from '../webhooks/events.js';
import { decide, type PayoutState } from './decide.js';
import { sure } from '@intafaced/feature-kit';

/**
 * Gathers the facts, has `decide` work out what they mean, writes that down and tells the firm what changed. Nothing else writes a
 * state. It is called after every fact: a request, a signature, a withdrawal, a refusal, a transaction, a block, or a block that is gone.
 */

interface Row {
  id: string;
  firm_id: string;
  version: number;
  state: PayoutState;
  waiting_for: NoteCode | null;
  final: boolean;
  reopened: number;
  told_block: Hex | null;
  clear_until: bigint | null;
  withdrawn: boolean;
  missing: 'looking' | 'nowhere' | null;
  valid_before: bigint | null;
  last_end: bigint | null;
  landed: boolean;
  landed_version: number | null;
  block_number: bigint;
  block_hash: Hex;
  vouched_number: bigint | null;
  disputed: boolean;
  job_id: string | null;
  void: boolean;
  refusal: NoteCode | null;
  wanted: boolean;
  out: boolean;
  own_references: boolean;
  first_is_final: boolean | null;
}

/**
 * Gives the payouts whose state changed. Their rows stay locked until the caller's transaction ends.
 *
 * Between two steps of a long round our picture of the chain is not whole: a payment can have left one block and stand in another that we have
 * not come to yet. Then nothing is worked out and nobody is told anything. These payouts are remembered, and the step that makes the picture
 * whole does it. Only a withdrawal does not wait (`atOnce`): it is not about the chain.
 */
export async function settle(
  app: App,
  tx: Db,
  { ids, atOnce = false }: { ids: readonly string[]; atOnce?: boolean },
): Promise<Array<{ id: string; state: PayoutState; final: boolean }>> {
  if (ids.length === 0) return [];
  // Locked in one order. Whoever adds a fact about a payout holds its lock too, so nothing is decided on half a picture.
  await tx`SELECT 1 FROM payouts WHERE id = ANY(${[...ids]}::uuid[]) ORDER BY id FOR UPDATE`;
  const cursor = await readCursor(tx);
  if (cursor === null) return [];
  if (!cursor.whole && !atOnce) {
    await tx`UPDATE payouts SET unsettled = true WHERE id = ANY(${[...ids]}::uuid[])`;
    return [];
  }
  await tx`UPDATE payouts SET unsettled = false WHERE id = ANY(${[...ids]}::uuid[]) AND unsettled AND ${cursor.whole}`;
  const clock = { now: cursor.head.time, counted: cursor.counted, final: cursor.final.number };
  const rows = await tx<Row[]>`
    SELECT p.*, p.withdrawn_at IS NOT NULL AS withdrawn, 
      CASE WHEN p.search_from IS NOT NULL THEN CASE WHEN p.not_found_at IS NULL THEN 'looking' ELSE 'nowhere' END END AS missing, v.valid_before,
      (SELECT max(w.valid_before) FROM payout_versions w WHERE w.payout_id = p.id) AS last_end,
      g.payout_id IS NOT NULL AS landed, g.version AS landed_version, g.block_number, g.block_hash,
      g.vouched_number, coalesce(g.disputed, false) AS disputed,
      j.id AS job_id, coalesce(j.void, false) AS void, j.refusal, coalesce(j.wanted, false) AS wanted,
      EXISTS (SELECT 1 FROM relay_status t WHERE t.job_id = j.id AND NOT t.empty AND t.status IN ('open', 'mined')) AS out,
      g.payout_id IS NOT NULL OR v.requested_at IS NULL OR NOT EXISTS (
        SELECT 1 FROM payout_lines l WHERE l.payout_id = p.id AND l.version = p.version AND l.reference IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM reference_claims c WHERE c.firm_id = p.firm_id AND c.reference = l.reference AND c.payout_id = p.id)
      ) AS own_references,
      (SELECT f.final AND f.state = 'paid' FROM payouts f WHERE f.id = p.retry_of) AS first_is_final
    FROM payouts p JOIN payout_versions v ON v.payout_id = p.id AND v.version = p.version
    LEFT JOIN landings g ON g.payout_id = p.id
    LEFT JOIN relay_jobs j ON j.payout_id = p.id AND j.version = p.version
    WHERE p.id = ANY(${[...ids]}::uuid[]) ORDER BY p.id`;

  const changed: Array<{ id: string; state: PayoutState; final: boolean }> = [];
  // Written first and told afterwards, so that every message shows the whole new picture.
  const news: Array<{ row: Row; type: WebhookEventType; key: string }> = [];
  for (const p of rows) {
    const d = decide(
      {
        withdrawn: p.withdrawn,
        validBefore: p.valid_before,
        lastEnd: p.last_end,
        clearUntil: p.clear_until,
        missing: p.missing,
        landing: p.landed
          ? {
              version: p.landed_version,
              block: p.block_number,
              vouched: p.vouched_number,
              disputed: p.disputed,
              told: p.state === 'paid' && p.told_block === p.block_hash,
            }
          : null,
        job: p.job_id === null ? null : { refusal: p.refusal, out: p.out, void: p.void },
        ownReferences: p.own_references,
        firstIsFinal: p.first_is_final,
      },
      clock,
    );
    if (p.job_id !== null && p.wanted !== d.wanted) await tx`UPDATE relay_jobs SET wanted = ${d.wanted} WHERE id = ${p.job_id}`;
    // Told that it was paid in one block, and now it is not paid, or it stands in another one and may have reached other people.
    const moved = p.state === 'paid' && (d.state !== 'paid' || p.told_block !== p.block_hash);
    if (p.state === d.state && p.waiting_for === d.waitingFor && p.final === d.final && !moved) continue;
    const reopened = p.reopened + (moved ? 1 : 0);
    await tx`UPDATE payouts SET state = ${d.state}, waiting_for = ${d.waitingFor}, final = ${d.final}, reopened = ${reopened},
        told_block = ${d.state === 'paid' ? p.block_hash : null} WHERE id = ${p.id}`;
    changed.push({ id: p.id, state: d.state, final: d.final });
    const tell = (type: WebhookEventType, key: string) => news.push({ row: p, type, key: `${p.id}:${key}` });
    if (reopened > p.reopened) tell('payout.reopened', String(reopened));
    if (d.state === 'paid' && (p.state !== 'paid' || moved)) tell('payout.paid', `${p.block_hash}:${reopened}`);
    if (d.state === 'paid' && d.final && !p.final) tell('payout.final', p.block_hash);
    if (d.state === 'expired' && p.state !== 'expired') tell('payout.expired', String(p.version));
    if (d.state === 'closed' && p.state !== 'closed') tell('payout.closed', 'closed');
  }
  await freeReferences(tx, ids);
  for (const { row, type, key } of news) await emit(app, tx, { firmId: row.firm_id, type, key, data: () => payoutData(app, tx, row.id) });
  return changed;
}

/**
 * Takes away the references that these payouts cannot pay any more. That is the only place where one becomes free, and it needs a final
 * block every time: of the payment, or of the contract's answer that a signature ended unused.
 */
async function freeReferences(tx: Db, ids: readonly string[]): Promise<void> {
  await tx`
    DELETE FROM reference_claims c USING payouts p LEFT JOIN landings g ON g.payout_id = p.id
    WHERE p.id = ANY(${[...ids]}::uuid[]) AND c.payout_id = p.id AND NOT EXISTS (
      SELECT 1 FROM payout_lines l JOIN payout_versions v ON v.payout_id = l.payout_id AND v.version = l.version
      LEFT JOIN landing_lines o ON o.payout_id = l.payout_id AND o.idx = l.idx AND l.version = g.version
      WHERE l.payout_id = p.id AND l.reference = c.reference AND CASE
        WHEN p.final THEN o.outcome = 'paid'
        ELSE l.version = g.version OR v.valid_before > coalesce(p.clear_until, 0) END
    )`;
}

/** Which payouts on the chain belong to a firm of this desk. The id alone is not enough: any wallet can use any id for itself. */
export const oursIn =
  (db: Db): Ours =>
  async (list) => {
    if (list.length === 0) return [];
    const rows = await db<{ wallet: Address; chain_payout_id: Hex }[]>`
      SELECT f.wallet, p.chain_payout_id FROM payouts p JOIN firms f ON f.id = p.firm_id
      WHERE p.chain_payout_id = ANY(${list.map((l) => l.chainPayoutId)})`;
    const known = new Set(rows.map((r) => `${r.wallet}:${r.chain_payout_id}`));
    return list.map((l) => known.has(`${l.firm}:${l.chainPayoutId}`));
  };

/** Copies what the chain shows of one payout. Gives the payout's id, or null when it is none of ours. The caller settles it after. */
export async function storeLanding(app: App, tx: Db, l: Landing): Promise<string | null> {
  const [payout] = await tx<{ id: string; version: number | null }[]>`
    SELECT p.id, v.version FROM payouts p JOIN firms f ON f.id = p.firm_id
    LEFT JOIN payout_versions v ON v.payout_id = p.id AND v.authorization_nonce = ${l.nonce}
    WHERE p.chain_payout_id = ${l.chainPayoutId} AND f.wallet = ${l.firm} FOR UPDATE OF p`;
  if (!payout) return null;
  if (payout.version === null)
    app.log.warn({ payout: payout.id, tx: l.txHash }, "a payout's number was used for a list this desk never made; it will be closed");
  else {
    const lines = await tx<{ address: Address; amount: string }[]>`
      SELECT address, amount FROM payout_lines WHERE payout_id = ${payout.id} AND version = ${payout.version} ORDER BY idx`;
    // The nonce is a hash of the list, so this cannot differ. If it does, we have read something wrong and must not write it down.
    const same =
      lines.length === l.lines.length &&
      lines.every(
        (line, i) => line.address === sure(l.lines[i]).address && toTokenUnits(parseAmount(line.amount)) === sure(l.lines[i]).units,
      );
    if (!same) throw new Error(`the chain and our list of payout ${payout.id} differ`);
  }
  const usdc = (units: bigint) => formatAmount(fromTokenUnits(units));
  await tx`DELETE FROM landings WHERE payout_id = ${payout.id}`;
  await tx`
    INSERT INTO landings (payout_id, version, tx_hash, block_number, block_hash, block_time, log_index, submitted_by, taken, paid, returned,
      returned_people, gas, cost)
    VALUES (${payout.id}, ${payout.version}, ${l.txHash}, ${l.blockNumber}, ${l.blockHash}, ${l.blockTime}, ${l.logIndex}, ${l.submittedBy},
      ${usdc(l.taken)}, ${usdc(l.paid)}, ${usdc(l.returned)}, ${l.lines.filter((x) => x.outcome === 'returned').length}, ${l.gasUsed},
      ${l.cost.toString()})`;
  if (payout.version !== null)
    await tx`
      INSERT INTO landing_lines ${tx(l.lines.map((x, idx) => ({ payout_id: payout.id, idx, outcome: x.outcome, log_index: x.logIndex })))}`;
  await tx`UPDATE payouts SET search_from = NULL, not_found_at = NULL WHERE id = ${payout.id}`;
  return payout.id;
}

export interface Unsure {
  readonly id: string;
  readonly firm: Address;
  readonly chainPayoutId: Hex;
}
/**
 * Payouts that the logs show nothing of and that the contract has to be asked about: those with a signature that ends by `time`, before one
 * is called dead; one that the contract refuses to pay a second time while we know of no first; and after a pause all that could have been
 * sent in it. Every firm's first comes before anybody's second, so that one with thousands of them holds up nobody.
 */
export async function ending(db: Db, time: bigint): Promise<Unsure[]> {
  return [
    ...(await db<Unsure[]>`
      SELECT id, firm, "chainPayoutId" FROM (
        SELECT p.id, f.wallet AS firm, p.chain_payout_id AS "chainPayoutId", row_number() OVER (PARTITION BY p.firm_id ORDER BY random()) AS place
        FROM payouts p JOIN firms f ON f.id = p.firm_id
        WHERE NOT p.final AND p.search_from IS NULL AND NOT EXISTS (SELECT 1 FROM landings g WHERE g.payout_id = p.id)
        AND (EXISTS (SELECT 1 FROM payout_versions v WHERE v.payout_id = p.id AND v.valid_before <= ${time}
          AND v.valid_before > coalesce(p.clear_until, 0))
          OR (coalesce(p.clear_until, 0) < (SELECT read_once FROM scan_cursor WHERE chain_id = ${CHAIN.id})
            AND EXISTS (SELECT 1 FROM payout_versions v WHERE v.payout_id = p.id AND v.requested_at IS NOT NULL))
          OR EXISTS (SELECT 1 FROM relay_jobs j WHERE j.payout_id = p.id AND j.wanted AND j.refusal = 'already_paid_out'))
      ) q ORDER BY place, random() LIMIT 50`),
  ];
}

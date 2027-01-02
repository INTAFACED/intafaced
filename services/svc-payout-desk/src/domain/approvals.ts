import { parseAmount } from '@intafaced/money-math';
import type { TypedData } from '@intafaced/payout-desk-contract';
import type { Address, Hex } from 'viem';
import type { App } from '../app.js';
import { digestOf, onChain, ownSignature } from '../chain/chain.js';
import { ownHead } from '../chain/cursor.js';
import { firmTypedData, joinOwnerSignatures, payCall, safeTypedData, secondTypedData, type PayLine } from '../chain/desk.js';
import { Refusal } from '../errors.js';
import { newId } from '../ids.js';
import { toTokenUnits } from '../money.js';
import { stopPoint } from '../stop-point.js';
import { payoutData } from '../store/views.js';
import { transact, type Db } from '../store/db.js';
import { emit } from '../webhooks/events.js';
import { firmById, type FirmRow } from './firms.js';
import { settle } from './settle.js';
import { secondNeeded } from './list.js';
import { aloneWith, linesOf, notNow, termsOf, versionOf, type PayoutRow, type VersionRow } from './payouts.js';
import { sure } from '@intafaced/feature-kit';

export type Role = 'firm' | 'second' | 'owner';
export interface Approver {
  readonly address: Address;
  readonly role: Role;
}
export interface ApprovalRow {
  approver: Address;
  role: Role;
  signature: Hex;
  created_at: Date;
}

/** Who has to say yes, and how many of them. For a Safe the chain says so; null when the network did not answer. `fresh`: see Chain.safe. */
export async function approversOf(
  app: App,
  { firm, version, fresh = false }: { firm: FirmRow; version: VersionRow; fresh?: boolean | undefined },
): Promise<{ list: Approver[]; needed: number } | null> {
  if (firm.wallet_kind === 'safe') {
    const safe = await app.chain.safe(firm.wallet, fresh).catch(() => null);
    return safe && { list: safe.owners.map((address) => ({ address, role: 'owner' as const })), needed: safe.threshold };
  }
  const list: Approver[] = [{ address: firm.wallet, role: 'firm' }];
  if (version.second_approver !== null) list.push({ address: version.second_approver, role: 'second' });
  return { list, needed: list.length };
}

export function toSign(
  app: App,
  { firm, payout, version, role }: { firm: FirmRow; payout: PayoutRow; version: VersionRow; role: Role },
): TypedData {
  const terms = termsOf(app, { firm, payout, version });
  const total = toTokenUnits(parseAmount(sure(version.total)));
  if (role === 'second') return secondTypedData(terms, { nonce: sure(version.authorization_nonce), total, people: version.people });
  const money = firmTypedData(terms, sure(version.authorization_nonce), total);
  return role === 'firm' ? money : safeTypedData(firm.wallet, digestOf(money));
}

export async function payLines(db: Db, payoutId: string, version: number): Promise<PayLine[]> {
  return (await linesOf(db, payoutId, version)).map((l) => ({
    address: sure(l.address),
    units: toTokenUnits(parseAmount(sure(l.amount))),
  }));
}

/** Someone who signed and is no longer an owner of the Safe does not count. */
const counted = (given: readonly ApprovalRow[], list: readonly Approver[]): ApprovalRow[] =>
  given.filter((g) => list.some((a) => a.address === g.approver && a.role === g.role));

/**
 * The contract refused the firm's signature. When that is because the Safe asks for more signatures than were given, or for others,
 * nobody has approved this payout in the sense of today: everybody starts again. True when that is so.
 */
export async function askAgain(app: App, payoutId: string, version: number): Promise<boolean> {
  const [seen] = await app.sql<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${payoutId}`;
  if (!seen || seen.version !== version) return false;
  const firm = await firmById(app.sql, seen.firm_id);
  if (firm.wallet_kind !== 'safe') return false;
  const who = await approversOf(app, { firm, version: await versionOf(app.sql, seen.id, version), fresh: true });
  if (who === null) return false;
  return transact(app.sql, async (tx) => {
    const [payout] = await tx<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${payoutId} FOR UPDATE`;
    if (payout?.version !== version || payout.state !== 'approved') return false;
    const given = await tx<ApprovalRow[]>`SELECT * FROM approvals WHERE payout_id = ${payoutId} AND version = ${version}`;
    if (counted(given, who.list).length >= who.needed) return false;
    await tx`DELETE FROM approvals WHERE payout_id = ${payoutId} AND version = ${version}`;
    await tx`UPDATE relay_jobs SET void = true, refusal = NULL WHERE payout_id = ${payoutId} AND version = ${version}`;
    await settle(app, tx, { ids: [payoutId] });
    return true;
  });
}

const past = (payout: PayoutRow): Refusal => {
  if (payout.state === 'draft')
    return new Refusal('payout_desk.list_changed', 'The list was changed. The firm has to ask for approval again.');
  if (payout.state === 'expired') return notNow('The time to approve this payout is over. The firm can ask again.');
  if (payout.state === 'withdrawn' || payout.state === 'closed') return notNow('The firm has withdrawn this payout.');
  return notNow('Everybody who had to approve this payout has done so.');
};

/** What a signature that was found good is for. */
export interface Checked {
  readonly payout: PayoutRow;
  readonly version: VersionRow;
  readonly firm: FirmRow;
  readonly role: Role;
}
/**
 * Takes one approval. The one that completes them also stores the job, in the same transaction, so nobody has to press anything after.
 * `input.may`: asked once the signature is found good and before it is kept. What it throws is the answer, and nothing is kept.
 */
export async function approve(
  app: App,
  code: string,
  input: { version: number; wallet: Address; signature: Hex; may?: (checked: Checked) => Promise<void> },
): Promise<PayoutRow> {
  const none = () => new Refusal('payout_desk.approval_not_found', 'There is nothing to approve behind this link.');
  const [seen] = await app.sql<PayoutRow[]>`SELECT * FROM payouts WHERE approval_code = ${code}`;
  if (!seen) throw none();
  const already = async (db: Db): Promise<boolean> => {
    const [row] = await db`
      SELECT 1 FROM approvals WHERE payout_id = ${seen.id} AND version = ${input.version} AND approver = ${input.wallet}`;
    return row !== undefined;
  };
  // Signed before and still waiting: it is counted again, because a Safe may ask for fewer signatures by now.
  if (seen.version === input.version && seen.state !== 'awaiting_approval' && (await already(app.sql))) return seen;
  if (seen.version !== input.version)
    throw new Refusal('payout_desk.list_changed', 'The list was changed after this page was opened. Reload it and look again.');
  if (seen.state !== 'awaiting_approval') throw past(seen);

  const firm = await firmById(app.sql, seen.firm_id);
  const version = await versionOf(app.sql, seen.id, seen.version);
  const who = await approversOf(app, { firm, version, fresh: true });
  if (who === null) throw new Refusal('payout_desk.chain_unavailable', 'The network did not answer. Nothing was sent; try again.');
  const approver = who.list.find((a) => a.address === input.wallet);
  if (!approver) throw new Refusal('payout_desk.not_an_approver', 'This wallet is not one that approves this payout.');
  const digest = digestOf(toSign(app, { firm, payout: seen, version, role: approver.role }));
  const signature = await (approver.role === 'owner' || (approver.role === 'firm' && firm.signs_itself)
    ? ownSignature(input.wallet, digest, input.signature)
    : onChain(app.chain.acceptSignature(input.wallet, digest, input.signature)));
  if (signature === null)
    throw new Refusal(
      'payout_desk.signature_invalid',
      'This signature is not for this payout, or not from this wallet. Reload the page and sign again.',
    );
  const head = await ownHead(app.sql);
  if (head.time >= sure(version.valid_before)) throw notNow('The time to approve this payout is over. The firm can ask again.');
  await input.may?.({ payout: seen, version, firm, role: approver.role });

  const done = await transact(app.sql, async (tx) => {
    await ownHead(tx);
    // Two approvers at the same moment go through here one after the other. The second one sees the first one's signature.
    const [payout] = await tx<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${seen.id} FOR UPDATE`;
    if (!payout) throw none();
    if (payout.version === input.version && payout.state !== 'awaiting_approval' && (await already(tx))) return payout;
    if (payout.version !== input.version || payout.state !== 'awaiting_approval')
      throw past({ ...payout, state: payout.version !== input.version ? 'draft' : payout.state });
    // When it was asked for, two had to approve or did not need to. A Safe can ask for fewer signatures since then, and the owner of this
    // service can have set the limit.
    const alone = await aloneWith(app, { db: tx, firm, payoutId: payout.id, approvers: who.needed });
    const why = alone && secondNeeded(alone, parseAmount(sure(version.total)));
    if (why !== null) throw notNow(`${why} Then put the list in again and ask for approval.`);
    await tx`
      INSERT INTO approvals (payout_id, version, approver, role, signature)
      VALUES (${payout.id}, ${payout.version}, ${approver.address}, ${approver.role}, ${signature})
      ON CONFLICT (payout_id, version, approver) DO UPDATE SET signature = excluded.signature`;
    const given = await tx<ApprovalRow[]>`SELECT * FROM approvals WHERE payout_id = ${payout.id} AND version = ${payout.version}`;
    const good = counted(given, who.list);
    if (good.length < who.needed) return payout;

    const firmSignature =
      firm.wallet_kind === 'safe' ? joinOwnerSignatures(good.slice(0, who.needed)) : sure(good.find((g) => g.role === 'firm')).signature;
    const secondSignature = good.find((g) => g.role === 'second')?.signature ?? '0x';
    const data = payCall(termsOf(app, { firm, payout, version }), {
      lines: await payLines(tx, payout.id, payout.version),
      firmSignature,
      secondSignature,
    });
    await tx`
      INSERT INTO relay_jobs (id, payout_id, version, firm_id, data)
      VALUES (${newId()}, ${payout.id}, ${payout.version}, ${firm.id}, ${data})
      ON CONFLICT (payout_id, version) DO UPDATE SET data = excluded.data, void = false, refusal = NULL, tries = 0, next_try_at = now()`;
    await settle(app, tx, { ids: [payout.id] });
    const [now] = await tx<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${payout.id}`;
    await emit(app, tx, {
      firmId: firm.id,
      type: 'payout.approved',
      // Once for every time it was completed: a Safe can ask for more signatures and for fewer again.
      key: newId(),
      data: () => payoutData(app, tx, payout.id),
    });
    return sure(now);
  });
  if (done.state === 'approved') stopPoint('approval.stored');
  return done;
}

import type { DeskRoom, PaidByDesk, ReceivedFromDesk, RoomPayout, RoomSummary } from '@intafaced/payout-desk-contract';
import { roomLineSchema } from '@intafaced/payout-desk-contract';
import { formatAmount } from '@intafaced/money-math';
import type { Address, Hex } from 'viem';
import type { App } from '../app.js';
import { CHAIN } from '../chain/network.js';
import { readCursor } from '../chain/cursor.js';
import { toSign } from '../domain/approvals.js';
import { firmById } from '../domain/firms.js';
import { alsoInNewer, notFound, versionOf, type PayoutRow } from '../domain/payouts.js';
import { wire } from '../money.js';
import { iso, type Db } from '../store/db.js';
import { payoutView, summaries } from '../store/views.js';
import { deskOf, deskView } from './desks.js';
import { keptFor } from './stops.js';

/** What somebody sees of payouts that are theirs, or that they sign as the second person. Nothing in here changes anything. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Role = RoomSummary['role'];
type Seen = PayoutRow & { readonly role: Role; readonly firm: string; readonly signed: boolean; readonly counted: boolean };

/**
 * Every payout this account has a part in, and no other: what its own desk made, and what was asked for with it as the second person. A list that isn't
 * asked for yet is its owner's alone. `signed`: this account has approved the version that counts now.
 */
const theirs = (db: Db, account: string) => db`
  SELECT p.*, f.name AS firm, CASE WHEN d.account_id = ${account} THEN 'owner' ELSE 'approver' END AS role,
    EXISTS (SELECT 1 FROM approvals s WHERE s.payout_id = p.id AND s.version = p.version
      AND s.role = CASE WHEN d.account_id = ${account} THEN 'firm' ELSE 'second' END) AS signed,
    d.account_id = ${account} AND EXISTS (SELECT 1 FROM room_promises r WHERE r.payout_id = p.id AND r.version = p.version
      AND (r.said IS NULL OR r.said = 'yes')) AS counted
  FROM payouts p JOIN firms f ON f.id = p.firm_id JOIN room_desks d ON d.firm_id = p.firm_id
  LEFT JOIN room_approvers a ON a.firm_id = p.firm_id LEFT JOIN landings g ON g.payout_id = p.id
  JOIN payout_versions v ON v.payout_id = p.id AND v.version = coalesce(g.version, p.version)
  WHERE d.account_id = ${account} OR (a.account_id = ${account} AND v.requested_at IS NOT NULL AND v.second_approver = a.wallet)`;

/** One they have a part in. Somebody else's answers like one that isn't there. */
export async function seenBy(app: App, account: string, id: string | undefined): Promise<Seen> {
  const [row] =
    id === undefined || !UUID.test(id) ? [] : await app.sql<Seen[]>`SELECT * FROM (${theirs(app.sql, account)}) t WHERE id = ${id}`;
  if (!row) throw notFound();
  return row;
}

/**
 * Why it doesn't go out. That an account is frozen is said to the one whose account it is, and to nobody else. The second person gets one word for every
 * payout that was taken back, also where the owner did it: a word that only a freeze brings would tell them.
 */
function stoppedFor(p: Seen): RoomPayout['stoppedBy'] {
  if (p.withdrawn_at === null || (p.state !== 'withdrawn' && p.state !== 'closed')) return null;
  if (p.stopped_by === (p.role === 'owner' ? 'firm' : 'second')) return 'frozen';
  return p.role === 'approver' || p.stopped_by !== null ? 'stopped' : null;
}

const waitsFor = (p: Seen): boolean => p.state === 'awaiting_approval' && !p.signed;

function summaryOf(p: Seen, s: Awaited<ReturnType<typeof summaries>>[number]): RoomSummary {
  const { id, title, state, final, version, createdAt, people, total, errors, warnings, noteCode, result } = s;
  const shown = { id, title, state, final, version, createdAt, people, total, errors, warnings, noteCode, result };
  return { ...shown, firm: p.firm, role: p.role, waitsForMe: waitsFor(p), counted: p.counted };
}

export async function roomView(app: App, account: string): Promise<DeskRoom> {
  const { sql, settings } = app;
  const [desk, rows, approvesFor] = await Promise.all([
    deskOf(sql, account),
    sql<Seen[]>`SELECT * FROM (${theirs(sql, account)}) t ORDER BY created_at DESC, id LIMIT 100`,
    sql<{ firm: string; by: string }[]>`
      SELECT f.name AS firm, d.handle AS by FROM room_approvers a JOIN firms f ON f.id = a.firm_id JOIN room_desks d ON d.firm_id = a.firm_id
      WHERE a.account_id = ${account} ORDER BY a.joined_at`,
  ]);
  const { people, perPerson, perPayout, twoApproversFrom } = settings.limits;
  const all = await summaries(app, sql, rows);
  return {
    limits: {
      people,
      perPerson: formatAmount(perPerson),
      perPayout: formatAmount(perPayout),
      twoApproversFrom: twoApproversFrom === null ? null : formatAmount(twoApproversFrom),
    },
    desk: desk && (await deskView(sql, desk.firmId)),
    approvesFor: [...approvesFor],
    payouts: rows.flatMap((row, i) => {
      const s = all[i];
      return s === undefined ? [] : [summaryOf(row, s)];
    }),
  };
}

export async function roomPayout(app: App, account: string, id: string | undefined): Promise<RoomPayout> {
  const row = await seenBy(app, account, id);
  // Before the state. It can be paid between the two, and then this says more than is kept for a moment, and never less.
  const held = row.role === 'owner' ? await keptFor(app.sql, app.chain.dollar, row.id) : [];
  const view = await payoutView(app, row);
  const [firm, version, cursor] = await Promise.all([
    firmById(app.sql, row.firm_id),
    versionOf(app.sql, row.id, view.version),
    readCursor(app.sql),
  ]);
  const isOpen = waitsFor(row) && view.state === 'awaiting_approval' && view.version === row.version;
  const inTime = version.valid_before !== null && cursor !== null && cursor.head.time < version.valid_before;
  return {
    ...summaryOf(row, view),
    waitsForMe: isOpen,
    problems: view.problems,
    lines: view.lines.map((line) => roomLineSchema.parse(line)),
    paysAgainFor: view.paysAgainFor,
    approval: view.approval && {
      expiresAt: view.approval.expiresAt,
      approvers: view.approval.approvers.map(({ role, approvedAt }) => ({ role, approvedAt })),
    },
    toSign: isOpen && inTime ? toSign(app, { firm, payout: row, version, role: row.role === 'owner' ? 'firm' : 'second' }) : null,
    terms: isOpen && inTime ? { payout: row.chain_payout_id, firm: firm.wallet, second: version.second_approver } : null,
    newer: isOpen ? await alsoInNewer(app.sql, row, version) : [],
    stoppedBy: stoppedFor(row),
    held: view.state === 'seen' || view.state === 'paid' ? held.filter((one) => one.version !== view.version) : held,
    transaction: view.transaction?.hash ?? null,
  };
}

/** What the network shows that desks paid into this wallet. Only their own part: no total, no title of another payout, and nobody else on the list. */
export async function receivedBy(db: Db, wallet: Address): Promise<ReceivedFromDesk[]> {
  const rows = await db<{ tx: Hex; log: number; firm: string; title: string; amount: string; at: bigint }[]>`
    SELECT g.tx_hash AS tx, o.log_index AS log, f.name AS firm, p.title, l.amount, g.block_time AS at
    FROM payout_lines l JOIN landings g ON g.payout_id = l.payout_id AND g.version = l.version
    JOIN landing_lines o ON o.payout_id = l.payout_id AND o.idx = l.idx AND o.outcome = 'paid'
    JOIN payouts p ON p.id = l.payout_id JOIN firms f ON f.id = p.firm_id
    WHERE l.address = ${wallet} ORDER BY g.block_time DESC, o.log_index LIMIT 200`;
  return rows.map(({ tx, log, firm, title, amount, at }) => ({
    id: `${CHAIN.id}:${tx}:${log}`,
    firm,
    title,
    amount: wire(amount),
    at: iso(at),
  }));
}

/** What this account's own desk paid, whichever list of it that was. */
export async function paidBy(db: Db, account: string): Promise<PaidByDesk[]> {
  const rows = await db<(Omit<PaidByDesk, 'back'> & { back: string | null })[]>`
    SELECT p.id, g.tx_hash AS transaction, p.title, v.people, f.name AS firm,
      (SELECT sum(l.amount)::text FROM payout_lines l JOIN landing_lines o ON o.payout_id = l.payout_id AND o.idx = l.idx
        WHERE l.payout_id = p.id AND l.version = g.version AND o.outcome = 'returned') AS back
    FROM room_desks d JOIN firms f ON f.id = d.firm_id JOIN payouts p ON p.firm_id = d.firm_id JOIN landings g ON g.payout_id = p.id
    JOIN payout_versions v ON v.payout_id = p.id AND v.version = g.version
    WHERE d.account_id = ${account} ORDER BY g.block_time DESC, p.id LIMIT 200`;
  return rows.map((one) => ({ ...one, back: one.back === null ? null : wire(one.back) }));
}

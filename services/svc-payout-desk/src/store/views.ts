import { formatAmount, parseAmount } from '@intafaced/money-math';
import type {
  Approval,
  Delivery,
  DeliveryErrorCode,
  Line,
  LineState,
  NoteCode,
  Outcome,
  Payout,
  PayoutSummary,
  Receipt,
  Retry,
  Statement,
  WebhookPayout,
} from '@intafaced/payout-desk-contract';
import { getAddress, type Address, type Hex } from 'viem';
import type { App } from '../app.js';
import type { Landing } from '../chain/chain.js';
import { readCursor } from '../chain/cursor.js';
import { CHAIN } from '../chain/network.js';
import { approversOf, toSign, type ApprovalRow } from '../domain/approvals.js';
import { firmById, type FirmRow } from '../domain/firms.js';
import { alsoInNewer, latelySince, linesOf, versionOf, type LineRow, type PayoutRow, type VersionRow } from '../domain/payouts.js';
import { chainUnavailable, Refusal } from '../errors.js';
import { fromTokenUnits, wire } from '../money.js';
import { sealOf } from '../practice.js';
import { atOneMoment, iso, one, type Db } from './db.js';
import { sure } from '@intafaced/feature-kit';

/** What people get to see. Nothing in here changes anything. */

interface LandingRow {
  payout_id: string;
  version: number;
  tx_hash: Hex;
  block_number: bigint;
  block_hash: Hex;
  block_time: bigint;
  log_index: number;
  submitted_by: Address;
  taken: string;
  paid: string;
  returned: string;
  returned_people: number;
  gas: bigint;
  cost: string;
  /** Null: the contract itself has not said yet that it has paid this. */
  vouched_number: bigint | null;
}
type LandingLine = { idx: number; outcome: 'paid' | 'returned'; log_index: number };

/** ETH has as many decimals as our exact amounts, so wei is already the scaled number. */
const eth = (wei: bigint): string => formatAmount(wei);
/** Our own network shows a whole transaction only to whoever got this link from the desk, so its number alone opens nothing. */
const transaction = ({ settings }: App, hash: Hex, block: bigint | null) => ({
  hash,
  url: `${settings.place.explorerUrl}/tx/${hash}${settings.place.practice ? `?seen=${sealOf(settings.secret, hash)}` : ''}`,
  block: block === null ? null : block.toString(),
});

const outcomeOf = (p: Pick<PayoutRow, 'state' | 'final'>): Outcome => (!p.final ? 'open' : p.state === 'paid' ? 'paid' : 'never');

/** One sentence for each code of the contract package, and none for anything else: the compiler sees to that. */
export const NOTES: Record<NoteCode, string> = {
  list_has_errors: 'Something in the list has to be fixed.',
  list_has_warnings: 'Read the warnings, then ask for approval.',
  ready_to_ask: 'Ready to ask for approval.',
  waiting_for_approval: 'Waiting for approval.',
  insufficient_balance:
    "The firm's wallet does not hold enough USDC. Nothing was moved. It is sent as soon as there is enough, until the approval ends.",
  blocked_by_token: "USDC refuses transfers from the firm's wallet right now.",
  signature_no_longer_valid: "The firm's wallet no longer accepts this approval. Change the list or withdraw, and ask again.",
  second_approval_no_longer_valid: 'The second approval is no longer accepted. Change the list or withdraw, and ask again.',
  approval_cancelled: "The firm's wallet has cancelled this approval on the chain. Change the list or withdraw, and ask again.",
  authorization_expired: 'The time of this approval is over.',
  already_paid_out: 'The network already has this payout. We are looking it up.',
  paid_and_not_found:
    "The contract says that this payout is paid, and the network's records that we are given do not show the payment. Do not pay these people again. A block explorer shows what has left the firm's wallet. We keep looking, and whoever runs this desk has been told.",
  relay_too_much_gas: 'This payout needs more network fee than we pay for one transaction. The firm can send it from its own wallet.',
  relay_firm_limit: 'We have paid as much in network fees for this firm today as we do in a day. The firm can send it from its own wallet.',
  relay_day_limit: 'We have paid as much in network fees today as we do in a day. The firm can send it from its own wallet.',
  relay_out_of_gas: 'We cannot pay the network fee of this payout right now. The firm can send it from its own wallet, or wait.',
  first_payout_not_final: 'The network can still change the first payout. This one waits for about 15 minutes after it was paid.',
  reference_taken: 'Another payout has one of its references. Withdraw this one.',
  other_list_not_final:
    "The firm's wallet had the contract pay another list under this payout's number. In about 15 minutes that is final, and this list can never be paid.",
  time_is_over: 'The time to approve and pay is over. In about 15 minutes it is certain that nobody used it, and you can ask again.',
  earlier_approval_open:
    'The time of this approval is over, but an earlier approval of this payout still works and could still be used. When that one has ended as well, you can ask again. Until then you can change the list or withdraw.',
  contract_says_not_paid:
    'The network shows this payout, and the contract says that it has not paid it. That cannot both be true, so nothing is certain yet. Do not pay these people again. We keep asking.',
  approvals_start_again: 'The Safe asks for more signatures than were given, or for other owners. Everybody has to approve again.',
  relay_busy: 'It waits for other payouts to finish.',
  relay_failed_too_often:
    'This payout failed on the chain several times, so we do not send it any more. The firm can send it from its own wallet.',
  payments_wait: 'Payments are paused, or we can’t check right now whether this one may go. Nothing was sent. It is tried again.',
  transaction_failed: 'The transaction failed on the chain and moved nothing. It is tried again.',
  network_did_not_answer: 'The network did not answer. It is tried again.',
  refused: 'The network refuses this payout right now. It is tried again.',
  firm_sends_it: 'Approved. The firm sends it from its own wallet.',
  sent_in_a_moment: 'Approved. It is sent in a moment.',
  nothing_sent_now: 'We cannot send anything right now. The firm can send it from its own wallet, or wait.',
  no_network_fees_now: 'We cannot pay network fees right now. The firm can send it from its own wallet, or wait.',
  approval_ended: 'The approval ended before it was paid. Nothing was moved. Ask again.',
  withdrawn_still_open:
    "We won't send it. Until the approval ends, somebody who saved it could still send it. About 15 minutes after that you can use these references again.",
  paid_not_final:
    "Paid, and not final yet: for about 15 minutes the network can still change it. Please don't pay these people again until then.",
  used_for_another_list:
    "The firm's wallet had the contract pay another list under this payout's number. This list was not paid and cannot be any more.",
};

/** Our own network makes a block final within a minute. */
const noteOf = ({ settings }: App, code: NoteCode): string =>
  settings.place.practice ? NOTES[code].replace(/about 15 minutes/i, (said) => `${said.slice(0, 5)} a minute`) : NOTES[code];

function noteCodeOf(app: App, p: PayoutRow, v: VersionRow): NoteCode | null {
  switch (p.state) {
    case 'draft':
      return p.waiting_for ?? (v.errors > 0 ? 'list_has_errors' : v.warnings > 0 ? 'list_has_warnings' : 'ready_to_ask');
    case 'awaiting_approval':
      return p.waiting_for ?? 'waiting_for_approval';
    case 'approved':
      if (p.waiting_for !== null) return p.waiting_for;
      if (app.relayer === 'off') return 'firm_sends_it';
      if (app.relayer === 'on') return 'sent_in_a_moment';
      return app.relayer === 'account_shared' ? 'nothing_sent_now' : 'no_network_fees_now';
    case 'expired':
      return 'approval_ended';
    case 'withdrawn':
      return p.waiting_for ?? 'withdrawn_still_open';
    case 'paid':
      return p.final ? null : 'paid_not_final';
    default:
      return p.waiting_for;
  }
}

async function loaded(db: Db, payouts: readonly PayoutRow[]) {
  const ids = payouts.map((p) => p.id);
  const versions = await db<VersionRow[]>`
    SELECT v.* FROM payout_versions v JOIN payouts p ON p.id = v.payout_id LEFT JOIN landings g ON g.payout_id = p.id
    WHERE p.id = ANY(${ids}::uuid[]) AND v.version = coalesce(g.version, p.version)`;
  const landings = await db<LandingRow[]>`SELECT * FROM landings WHERE payout_id = ANY(${ids}::uuid[]) AND version IS NOT NULL`;
  const sent = await db<{ payout_id: string; tx_hash: Hex }[]>`
    SELECT DISTINCT ON (j.payout_id) j.payout_id, t.tx_hash FROM relay_status t JOIN relay_jobs j ON j.id = t.job_id
    JOIN payouts p ON p.id = j.payout_id AND p.version = j.version
    WHERE j.payout_id = ANY(${ids}::uuid[]) AND NOT t.empty AND t.status IN ('open', 'mined') ORDER BY j.payout_id, t.created_at DESC`;
  return {
    version: (id: string) =>
      one(
        versions.filter((v) => v.payout_id === id),
        `version of ${id}`,
      ),
    landing: (id: string) => landings.find((g) => g.payout_id === id) ?? null,
    sent: (id: string) => sent.find((t) => t.payout_id === id)?.tx_hash ?? null,
  };
}

function summary(app: App, { p, v, g, sent }: { p: PayoutRow; v: VersionRow; g: LandingRow | null; sent: Hex | null }): PayoutSummary {
  const noteCode = noteCodeOf(app, p, v);
  return {
    id: p.id,
    title: p.title,
    retryOf: p.retry_of,
    state: p.state,
    outcome: outcomeOf(p),
    final: p.final,
    version: v.version,
    createdAt: p.created_at.toISOString(),
    people: v.people,
    total: v.total === null ? null : wire(v.total),
    listHash: v.list_hash,
    errors: v.errors,
    warnings: v.warnings,
    noteCode,
    note: noteCode && noteOf(app, noteCode),
    approveUrl: v.requested_at === null ? null : `${app.settings.publicUrl}/approve/${p.approval_code}`,
    transaction: g ? transaction(app, g.tx_hash, g.block_number) : sent ? transaction(app, sent, null) : null,
    result: g && {
      version: g.version,
      paidPeople: v.people - g.returned_people,
      paid: wire(g.paid),
      returnedPeople: g.returned_people,
      returned: wire(g.returned),
    },
  };
}

export async function summaries(app: App, db: Db, payouts: readonly PayoutRow[]): Promise<PayoutSummary[]> {
  const all = await loaded(db, payouts);
  return payouts.map((p) => summary(app, { p, v: all.version(p.id), g: all.landing(p.id), sent: all.sent(p.id) }));
}

/**
 * What a webhook carries. Read in the transaction that makes the change it reports. Without the link to the approval page: that one opens the
 * whole list without a key, and a webhook can still belong to somebody whose keys have ended.
 */
export async function payoutData(app: App, tx: Db, id: string): Promise<{ payout: WebhookPayout }> {
  const rows = await tx<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${id}`;
  const { approveUrl: _, retryOf: _r, ...payout } = one(await summaries(app, tx, rows), `payout ${id}`);
  // On our own network the link opens a page of ours with everybody in it.
  const sent = payout.transaction && { ...payout.transaction, url: payout.transaction.url.replace(/\?.*$/, '') };
  return { payout: { ...payout, transaction: sent } };
}

function lineState(
  { state, final, search_from: missing }: Pick<PayoutRow, 'state' | 'final' | 'search_from'>,
  outcome: LandingLine['outcome'] | undefined,
): LineState {
  if (outcome === 'returned') return final ? 'returned' : 'refused';
  // The contract has paid this payout. What became of this line is not known before the payment itself is found.
  if (missing !== null) return 'seen';
  switch (state) {
    case 'draft':
      return 'listed';
    case 'awaiting_approval':
    case 'approved':
    // Somebody may still hold a signature that is alive, and use it. "Not paid" is said when the contract has told us that nobody did.
    case 'withdrawn':
      return 'waiting';
    case 'sending':
    case 'seen':
    case 'paid':
      return state;
    default:
      return 'not_paid';
  }
}

async function outcomes(db: Db, payoutId: string): Promise<Map<number, LandingLine>> {
  const rows = await db<LandingLine[]>`SELECT idx, outcome, log_index FROM landing_lines WHERE payout_id = ${payoutId}`;
  return new Map(rows.map((r) => [r.idx, r]));
}

const lineView = (
  app: App,
  {
    p,
    v,
    l,
    known,
    paidBefore,
    lately,
  }: {
    p: PayoutRow;
    v: VersionRow;
    l: LineRow;
    known: Map<number, LandingLine>;
    paidBefore: Set<string>;
    lately: Map<string | null, NonNullable<Line['lately']>>;
  },
): Line => ({
  line: l.line,
  name: l.name,
  reference: l.reference,
  address: l.address === null ? l.address_text : getAddress(l.address),
  amount: l.amount === null ? l.amount_text : wire(l.amount),
  newAddress: l.address !== null && !paidBefore.has(l.address),
  lately: lately.get(l.address) ?? null,
  state: lineState(p, known.get(l.idx)?.outcome),
  receiptUrl: v.requested_at === null ? null : `${app.settings.publicUrl}/r/${l.code}`,
});

/** What the firm paid each of these addresses in the last days, by the chain's own time. Nothing once this payout is paid itself: then it is history. */
async function paidLately(tx: Db, p: PayoutRow, version: number): Promise<Map<string | null, NonNullable<Line['lately']>>> {
  if (p.state === 'paid' || p.state === 'closed') return new Map();
  const rows = await tx<{ address: string; amount: string; payouts: number; title: string; at: bigint }[]>`
    SELECT l.address, sum(l.amount) AS amount, count(DISTINCT q.id)::int AS payouts, max(g.block_time) AS at,
      (array_agg(q.title ORDER BY g.block_time DESC, q.created_at DESC))[1] AS title
    FROM payouts q JOIN landings g ON g.payout_id = q.id JOIN landing_lines o ON o.payout_id = q.id AND o.outcome = 'paid'
    JOIN payout_lines l ON l.payout_id = q.id AND l.version = g.version AND l.idx = o.idx
    WHERE q.firm_id = ${p.firm_id} AND q.id <> ${p.id} AND g.block_time > ${await latelySince(tx)}
      AND l.address IN (SELECT address FROM payout_lines WHERE payout_id = ${p.id} AND version = ${version})
    GROUP BY l.address`;
  return new Map(
    rows.map(({ address, amount, payouts, title, at }) => [address, { amount: wire(amount), payouts, title, paidAt: iso(at) }]),
  );
}

/** Everything about one payout: the list that was paid, or else the newest one. */
export async function payoutView(app: App, { id }: Pick<PayoutRow, 'id'>): Promise<Payout> {
  const { v, g, firm, given, rest } = await atOneMoment(app.sql, async (tx) => {
    const p = one(await tx<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${id}`, `payout ${id}`);
    const all = await loaded(tx, [p]);
    const v = all.version(id);
    const g = all.landing(id);
    const [firm, lines, known, given, retry, before, lately] = await Promise.all([
      firmById(tx, p.firm_id),
      linesOf(tx, id, v.version),
      outcomes(tx, id),
      tx<ApprovalRow[]>`SELECT * FROM approvals WHERE payout_id = ${id} AND version = ${v.version}`,
      tx<{ id: string }[]>`SELECT id FROM payouts WHERE retry_of = ${id} AND state <> 'closed'`,
      tx<{ address: string }[]>`
        SELECT DISTINCT l.address FROM payouts q JOIN landings g ON g.payout_id = q.id
        JOIN landing_lines o ON o.payout_id = q.id AND o.outcome = 'paid'
        JOIN payout_lines l ON l.payout_id = q.id AND l.version = g.version AND l.idx = o.idx
        WHERE q.firm_id = ${p.firm_id} AND q.id <> ${id}
          AND l.address IN (SELECT address FROM payout_lines WHERE payout_id = ${id} AND version = ${v.version})`,
      paidLately(tx, p, v.version),
    ]);
    const paidBefore = new Set(before.map((b) => b.address));
    const rest = {
      ...summary(app, { p, v, g, sent: all.sent(id) }),
      problems: v.problems,
      paysAgainFor: v.pays_again_for,
      retriedBy: retry[0]?.id ?? null,
      lines: lines.map((l) => lineView(app, { p, v, l, known, paidBefore, lately })),
    };
    return { v, g, firm, given, rest };
  });
  // These two ask the network, and say nothing about whether anybody was paid.
  const [approval, cost] = await Promise.all([
    v.requested_at === null ? null : approvalPart(app, { firm, v, given }),
    networkCost(app, v, g),
  ]);
  return { ...rest, approval, networkCost: cost };
}

/** Every payout made again from this one, however often, oldest first. Read at one moment, so a state and its lines belong together. */
export async function retriesView(app: App, id: string): Promise<Retry[]> {
  return atOneMoment(app.sql, async (tx) => {
    const rows = await tx<PayoutRow[]>`
      WITH RECURSIVE again AS (
        SELECT id FROM payouts WHERE retry_of = ${id} UNION SELECT r.id FROM payouts r JOIN again ON r.retry_of = again.id
      ) SELECT * FROM payouts WHERE id IN (SELECT id FROM again) ORDER BY created_at, id`;
    if (rows.length === 0) return [];
    const all = await loaded(tx, rows);
    const lines = await tx<(LineRow & { payout_id: string; outcome: LandingLine['outcome'] | null })[]>`
      SELECT l.*, o.outcome FROM payouts p LEFT JOIN landings g ON g.payout_id = p.id
      JOIN payout_lines l ON l.payout_id = p.id AND l.version = coalesce(g.version, p.version)
      LEFT JOIN landing_lines o ON o.payout_id = p.id AND o.idx = l.idx
      WHERE p.id = ANY(${rows.map((r) => r.id)}::uuid[]) ORDER BY l.idx`;
    return rows.map((p) => {
      const { approveUrl: _, ...rest } = summary(app, { p, v: all.version(p.id), g: all.landing(p.id), sent: all.sent(p.id) });
      const own = lines.filter((l) => l.payout_id === p.id);
      return {
        ...rest,
        retryOf: sure(p.retry_of),
        lines: own.map((l) => ({
          line: l.line,
          name: l.name,
          reference: l.reference,
          address: l.address === null ? l.address_text : getAddress(l.address),
          amount: l.amount === null ? l.amount_text : wire(l.amount),
          state: lineState(p, l.outcome ?? undefined),
        })),
      };
    });
  });
}

async function approvalPart(
  app: App,
  { firm, v, given }: { firm: FirmRow; v: VersionRow; given: readonly ApprovalRow[] },
): Promise<NonNullable<Payout['approval']>> {
  const who = await approversOf(app, { firm, version: v });
  // When the network does not answer we still know who has signed.
  const list = who?.list ?? given.map((a) => ({ address: a.approver, role: a.role }));
  return {
    expiresAt: iso(sure(v.valid_before)),
    authorization: sure(v.authorization_nonce),
    needed: who?.needed ?? Math.max(1, given.length),
    approvers: list.map((a) => ({
      address: getAddress(a.address),
      role: a.role,
      approvedAt: given.find((g) => g.approver === a.address)?.created_at.toISOString() ?? null,
    })),
  };
}

async function networkCost(app: App, v: VersionRow, g: LandingRow | null): Promise<Payout['networkCost']> {
  if (g) return { eth: eth(BigInt(g.cost)), gas: g.gas.toString(), estimated: false };
  if (v.total === null) return null;
  const guess = await app.chain.estimateCost(v.people).catch(() => null);
  return guess && { eth: eth(guess.wei), gas: guess.gas.toString(), estimated: true };
}

/** Null when the network does not answer soon: nobody waits for it, and what we don't know is never shown as zero. */
export async function walletHolds(app: App, { wallet }: Pick<FirmRow, 'wallet'>): Promise<string | null> {
  const asked = app.chain.balance(wallet).then(
    (units) => formatAmount(fromTokenUnits(units)),
    () => null,
  );
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), SOON_MS)));
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}
const SOON_MS = 3_000;

export async function approvalView(app: App, code: string): Promise<Approval> {
  const [p] = await app.sql<PayoutRow[]>`SELECT * FROM payouts WHERE approval_code = ${code}`;
  const asked = p && (await app.sql`SELECT 1 FROM payout_versions WHERE payout_id = ${p.id} AND requested_at IS NOT NULL LIMIT 1`);
  if (!p || !asked?.length) throw new Refusal('payout_desk.approval_not_found', 'There is nothing to approve behind this link.');
  const firm = await firmById(app.sql, p.firm_id);
  const [view, holds] = await Promise.all([payoutView(app, p), walletHolds(app, firm)]);
  const { approveUrl: _a, retryOf: _r, retriedBy: _b, ...payout } = view;
  let sign: Approval['toSign'] = [];
  let newer: Approval['newer'] = [];
  const [v, cursor] = await Promise.all([versionOf(app.sql, p.id, view.version), readCursor(app.sql)]);
  // The list may have been changed since we read the payout, or the time to approve may be over. Then there is nothing to sign.
  if (view.state === 'awaiting_approval' && v.valid_before !== null && cursor !== null && cursor.head.time < v.valid_before) {
    const who = await approversOf(app, { firm, version: v });
    newer = await alsoInNewer(app.sql, p, v);
    sign = (who?.list ?? []).map((a) => ({
      address: getAddress(a.address),
      typedData: toSign(app, { firm, payout: p, version: v, role: a.role }),
    }));
  }
  return {
    payout: { ...payout, lines: payout.lines.map((l) => ({ ...l, receiptUrl: null })) },
    firm: { name: firm.name, wallet: getAddress(firm.wallet), walletKind: firm.wallet_kind },
    network: {
      chainId: CHAIN.id,
      ...app.settings.place,
      token: getAddress(app.chain.dollar.address),
      contract: getAddress(app.chain.contract),
    },
    terms:
      v.valid_before === null
        ? null
        : {
            payout: p.chain_payout_id,
            secondApprover: v.second_approver === null ? null : getAddress(v.second_approver),
            validBefore: v.valid_before.toString(),
          },
    walletHolds: holds,
    newer,
    toSign: sign,
  };
}

/**
 * Where this one payment can be looked up without us, and nobody else's. On a public network that is what USDC did with this address; the page
 * says that the whole transaction is public there. Our own network shows it itself.
 */
const proofUrl = ({ settings, chain }: App, { code, address }: { code: string; address: Address | null }): string =>
  settings.place.practice
    ? `${settings.publicUrl}/practice/payment/${code}`
    : `${settings.place.explorerUrl}/token/${chain.dollar.address}?a=${address}`;

/** Where the network has the payment behind a personal link. Null as long as there is none. */
export async function paymentOf(app: App, code: string): Promise<{ hash: Hex; logIndex: number } | null> {
  const [found] = await app.sql<{ hash: Hex; log_index: number }[]>`
    SELECT g.tx_hash AS hash, o.log_index FROM payout_lines l JOIN landings g ON g.payout_id = l.payout_id AND g.version = l.version
    JOIN landing_lines o ON o.payout_id = l.payout_id AND o.idx = l.idx AND o.outcome = 'paid' WHERE l.code = ${code}`;
  return found ? { hash: found.hash, logIndex: found.log_index } : null;
}

/** One person's own line and nothing else: not the total, not the others. */
export async function receiptView(app: App, code: string): Promise<Receipt> {
  return atOneMoment(app.sql, async (tx) => {
    const [l] = await tx<(LineRow & { payout_id: string; version: number })[]>`
      SELECT l.* FROM payout_lines l JOIN payout_versions v ON v.payout_id = l.payout_id AND v.version = l.version
      WHERE l.code = ${code} AND v.requested_at IS NOT NULL`;
    if (!l || l.address === null || l.amount === null)
      throw new Refusal('payout_desk.receipt_not_found', 'There is no payout behind this link.');
    const p = one(await tx<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${l.payout_id}`, `payout ${l.payout_id}`);
    const firm = await firmById(tx, p.firm_id);
    const g = (await loaded(tx, [p])).landing(p.id);
    const current = (g?.version ?? p.version) === l.version;
    const line = lineState(p, (await outcomes(tx, p.id)).get(l.idx)?.outcome);
    const state = !current ? 'replaced' : p.state === 'withdrawn' && line === 'waiting' ? 'withdrawn' : line;
    const paid = state === 'paid' || state === 'seen';
    return {
      firm: firm.name,
      title: p.title,
      name: l.name,
      reference: l.reference,
      address: getAddress(l.address),
      amount: wire(l.amount),
      state,
      final: p.final,
      proofUrl: g && paid ? proofUrl(app, l) : null,
      paidAt: g && state === 'paid' ? iso(g.block_time) : null,
      network: app.settings.place.name,
      practice: app.settings.place.practice,
    };
  });
}

/** Longer than this without a finished round, and we stand still. A round takes a second or two. */
const STANDS_STILL_MS = 30_000;

const onOurLine = async (app: App, number: bigint): Promise<Hex | null> => (await app.lines.now?.at(number).catch(() => null)) ?? null;

/** Compares every line with the token's own transfers, read from the chain for this answer. */
export async function statement(app: App, { id }: Pick<PayoutRow, 'id'>): Promise<Statement> {
  const { p, g, firm, lines, known, cursor } = await atOneMoment(app.sql, async (tx) => {
    const p = one(await tx<PayoutRow[]>`SELECT * FROM payouts WHERE id = ${id}`, `payout ${id}`);
    const g = (await loaded(tx, [p])).landing(id);
    if (!g) throw new Refusal('payout_desk.not_paid_yet', 'The chain does not have this payout yet.');
    const [firm, lines, known, cursor] = await Promise.all([
      firmById(tx, p.firm_id),
      linesOf(tx, id, g.version),
      outcomes(tx, id),
      readCursor(tx),
    ]);
    return { p, g, firm, lines, known, cursor };
  });

  const differences: string[] = [];
  // One node can show a receipt of a dead branch and that branch's block to go with it. So the block has to be on our own line. A final one
  // was, when it became final, and stays there. While we stand still, or the contract has not said that it paid, we can prove nothing.
  const stopped = cursor === null || cursor.stopped !== null || app.stopped !== null || Date.now() - app.syncedAt >= STANDS_STILL_MS;
  const onLine = stopped || g.vouched_number === null ? null : p.final ? g.block_hash : await onOurLine(app, g.block_number);
  if (onLine !== null && onLine !== g.block_hash) differences.push('The chain has replaced this block. Wait a moment and read this again.');
  let found: Landing | undefined;
  try {
    const receipt = await app.chain.receipt(g.tx_hash);
    if (receipt) found = (await app.chain.landingsIn(receipt)).find((l) => l.firm === firm.wallet && l.chainPayoutId === p.chain_payout_id);
  } catch {
    throw chainUnavailable();
  }
  if (!found) differences.push('The transaction is not on the chain any more. Wait a moment and read this again.');
  else {
    if (found.blockHash !== g.block_hash) differences.push('The transaction moved to another block. Wait a moment and read this again.');
    if (found.lines.length !== lines.length) differences.push(`The chain has ${found.lines.length} lines, the list has ${lines.length}.`);
    lines.forEach((l, i) => {
      const c = sure(found).lines[i];
      const same =
        c &&
        c.address === l.address &&
        fromTokenUnits(c.units) === parseAmount(sure(l.amount)) &&
        c.outcome === known.get(i)?.outcome &&
        c.logIndex === known.get(i)?.log_index;
      if (!same) differences.push(`Line ${l.line} is not the same on the chain.`);
    });
    const sums = [found.taken, found.paid, found.returned].map((units) => formatAmount(fromTokenUnits(units)));
    if (sums.join() !== [g.taken, g.paid, g.returned].map(wire).join()) differences.push('The totals are not the same on the chain.');
  }
  return {
    payoutId: p.id,
    title: p.title,
    firm: { name: firm.name, wallet: getAddress(firm.wallet) },
    version: g.version,
    state: p.state === 'paid' ? 'paid' : 'seen',
    final: p.final,
    transaction: transaction(app, g.tx_hash, g.block_number),
    paidAt: iso(g.block_time),
    taken: wire(g.taken),
    paid: wire(g.paid),
    returned: wire(g.returned),
    networkCost: { eth: eth(BigInt(g.cost)), gas: g.gas.toString(), estimated: false },
    networkCostPaidBy: getAddress(g.submitted_by),
    lines: lines.map((l) => ({
      line: l.line,
      name: l.name,
      reference: l.reference,
      address: getAddress(sure(l.address)),
      amount: wire(sure(l.amount)),
      state: lineState({ state: p.state === 'paid' ? 'paid' : 'seen', final: p.final, search_from: null }, known.get(l.idx)?.outcome),
      logIndex: sure(known.get(l.idx)).log_index,
    })),
    check: {
      matches: onLine === null ? null : differences.length === 0,
      differences,
      transfersRead: found ? found.lines.filter((l) => l.outcome === 'paid').length : 0,
    },
  };
}

/** A cell that a spreadsheet will not run as a formula. */
const cell = (value: string | number | null): string => {
  const text = String(value ?? '');
  const safe = /^[=+\-@\t]/.test(text) ? `'${text}` : text;
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/**
 * For people and their spreadsheets. It begins with the mark without which Excel breaks accents. Every row is a person, so there is none for
 * the totals: `paid_usdc` adds up to exactly what was paid, because somebody who was refused has 0 there. Only somebody who was paid has a time.
 */
export function statementCsv(s: Statement): string {
  const rows: Array<Array<string | number | null>> = [
    [
      'line',
      'name',
      'reference',
      'address',
      'amount_usdc',
      'paid_usdc',
      'state',
      'paid_at',
      'transaction',
      'log_index',
      'matches_chain',
      'final',
    ],
    ...s.lines.map((l) => [
      l.line,
      l.name,
      l.reference,
      l.address,
      l.amount,
      l.state === 'paid' || l.state === 'seen' ? l.amount : '0',
      l.state,
      l.state === 'paid' ? s.paidAt : '',
      s.transaction.hash,
      l.logIndex,
      s.check.matches === null ? 'unknown' : s.check.matches ? 'yes' : 'NO',
      s.final ? 'yes' : 'not yet',
    ]),
  ];
  return `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

export async function deliveries(db: Db, where: { firmId: string; id?: string }): Promise<Delivery[]> {
  const rows = await db<
    {
      id: string;
      event_id: string;
      type: Delivery['type'];
      url: string;
      made_by: Address;
      state: Delivery['state'];
      tries: number;
      status: number | null;
      error_code: DeliveryErrorCode | null;
      error: string | null;
      created_at: Date;
    }[]
  >`
    SELECT o.id, o.event_id, e.type, w.url, w.made_by, o.created_at,
      CASE WHEN w.removed_at IS NOT NULL AND o.state <> 'delivered' THEN 'dropped' ELSE o.state END AS state, d.status, d.error_code, d.error, coalesce(d.attempt, 0) AS tries
    FROM webhook_outbox o JOIN webhook_events e ON e.event_id = o.event_id JOIN webhook_endpoints w ON w.id = o.endpoint_id
    LEFT JOIN LATERAL (
      SELECT attempt, status, error_code, error FROM webhook_deliveries WHERE event_id = o.event_id AND endpoint_id = o.endpoint_id
      ORDER BY attempt DESC LIMIT 1
    ) d ON true
    WHERE e.firm_id = ${where.firmId} ${where.id === undefined ? db`` : db`AND o.id = ${where.id}`}
    ORDER BY o.created_at DESC, o.id LIMIT 100`;
  return rows.map((r) => ({
    id: r.id,
    eventId: r.event_id,
    type: r.type,
    url: r.url,
    madeBy: getAddress(r.made_by),
    state: r.state,
    tries: r.tries,
    lastStatus: r.status,
    lastErrorCode: r.error_code,
    lastError: r.error,
    createdAt: r.created_at.toISOString(),
  }));
}

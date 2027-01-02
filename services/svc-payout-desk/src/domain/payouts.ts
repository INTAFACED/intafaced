import { formatAmount, parseAmount, type Amount } from '@intafaced/money-math';
import type { Approval, NoteCode, Problem } from '@intafaced/payout-desk-contract';
import type { Address, Hex } from 'viem';
import type { App } from '../app.js';
import { onChain, type Block } from '../chain/chain.js';
import { notStopped, ownHead, readCursor } from '../chain/cursor.js';
import { authorizationNonce, type PayoutTerms } from '../chain/desk.js';
import { contractSays } from '../chain/proof.js';
import { chainUnavailable, Refusal } from '../errors.js';
import { chainPayoutId, newCode, newId, sha256 } from '../ids.js';
import { stopPoint } from '../stop-point.js';
import { iso, jsonOf, one, transact, type Db } from '../store/db.js';
import { firmById, type FirmRow, type Holder, type KeyHolder, stillHolds } from './firms.js';
import { sameRequest, type Keyed } from './idempotency.js';
import {
  checkList,
  clean,
  named,
  personKey,
  readList,
  sameThing,
  spoken,
  withReferences,
  type Alone,
  type CheckedList,
  type ReadLine,
} from './list.js';
import type { PayoutState } from './decide.js';
import { settle } from './settle.js';
import { sure } from '@intafaced/feature-kit';

/** Making, changing, asking for approval of and withdrawing a payout. Whatever changes one locks its row in `payouts` first. */

export type { PayoutState };
export interface PayoutRow {
  id: string;
  firm_id: string;
  made_with: string | null;
  title: string;
  chain_payout_id: Hex;
  version: number;
  state: PayoutState;
  waiting_for: NoteCode | null;
  /** The contract has paid it, and the payment is looked for from this block on. */
  search_from: bigint | null;
  /** Nothing can change it any more. */
  final: boolean;
  approval_code: string;
  retry_of: string | null;
  request_hash: string;
  created_at: Date;
  withdrawn_at: Date | null;
  /** In the app: whose account was frozen after they had signed it, so that it was withdrawn. The other person never hears it. */
  stopped_by: 'firm' | 'second' | null;
}
export interface VersionRow {
  payout_id: string;
  version: number;
  people: number;
  total: string | null;
  list_hash: Hex | null;
  problems: Problem[];
  errors: number;
  warnings: number;
  requested_at: Date | null;
  second_approver: Address | null;
  valid_before: bigint | null;
  authorization_nonce: Hex | null;
  requested_block: bigint | null;
  /** What people are paid for who already got the same amount before. */
  pays_again_for: string | null;
}
export interface LineRow {
  idx: number;
  /** Its number in the file it came from. */
  line: number;
  name: string | null;
  reference: string | null;
  address_text: string;
  amount_text: string;
  address: Address | null;
  amount: string | null;
  from_file: boolean;
  code: string;
}

export const notFound = () => new Refusal('payout_desk.payout_not_found', 'There is no such payout.');
export const notNow = (why: string) => new Refusal('payout_desk.not_possible_now', why);
const changed = () => new Refusal('payout_desk.list_changed', 'The list was changed in the meantime. Look at the new one first.');

export const versionOf = async (db: Db, id: string, version: number): Promise<VersionRow> =>
  one(
    await db<VersionRow[]>`SELECT * FROM payout_versions WHERE payout_id = ${id} AND version = ${version}`,
    `version ${version} of ${id}`,
  );
export const linesOf = async (db: Db, id: string, version: number): Promise<LineRow[]> => [
  ...(await db<LineRow[]>`SELECT * FROM payout_lines WHERE payout_id = ${id} AND version = ${version} ORDER BY idx`),
];

/**
 * What a key that only prepares may read: the payouts it made, and those that pay people again who came back from one of these, however
 * often. Whoever made the first list has to be able to see that somebody was paid in the end.
 */
export const preparedBy = (db: Db, keyId: string | null) => db`id IN (
  WITH RECURSIVE mine AS (
    SELECT id FROM payouts WHERE made_with = ${keyId} UNION SELECT r.id FROM payouts r JOIN mine ON r.retry_of = mine.id
  ) SELECT id FROM mine)`;

/** A payout this key may see. */
export async function own(
  db: Db,
  { holder, id, lock = false }: { holder: Holder; id: string; lock?: boolean | undefined },
): Promise<PayoutRow> {
  const [row] = await db<PayoutRow[]>`
    SELECT * FROM payouts WHERE id = ${id} AND firm_id = ${holder.firmId} ${holder.onlyPrepare ? db`AND ${preparedBy(db, holder.keyId)}` : db``}
    ${lock ? db`FOR UPDATE` : db``}`;
  if (!row) throw notFound();
  return row;
}

export function termsOf(
  app: App,
  { firm, payout, version }: { firm: Pick<FirmRow, 'wallet'>; payout: Pick<PayoutRow, 'chain_payout_id'>; version: VersionRow },
): PayoutTerms {
  if (version.valid_before === null) throw new Error('approval was never asked for this version');
  return {
    contract: app.chain.contract,
    firm: firm.wallet,
    chainPayoutId: payout.chain_payout_id,
    secondApprover: version.second_approver,
    validBefore: version.valid_before,
    dollar: app.chain.dollar,
  };
}

/** `signatures`: how many a Safe asks for. Null for a plain wallet. */
type OnChain = Awaited<ReturnType<App['chain']['checkAddresses']>> & { readonly signatures: number | null };
/** What the chain says about these addresses and this firm. A list that is too long is refused anyway, so it is not asked about. */
async function askChain(app: App, firm: FirmRow, lines: readonly ReadLine[]): Promise<OnChain> {
  const addresses = [...new Set(lines.flatMap((l) => (l.address === null ? [] : [l.address])))];
  const { people, twoApproversFrom } = app.settings.limits;
  const asked = twoApproversFrom !== null && firm.wallet_kind === 'safe';
  const [known, safe] = await onChain(
    Promise.all([app.chain.checkAddresses(lines.length > people ? [] : addresses), asked ? app.chain.safe(firm.wallet, true) : null]),
  );
  // It opened as a Safe and stays one, so this is an odd answer and says nothing.
  if (asked && safe === null) throw chainUnavailable();
  return { ...known, signatures: safe?.threshold ?? null };
}

/**
 * What one approver was enough for and what counts together with the next one: everything that can still be paid, however long ago it was
 * asked for, and what was paid in the last hour. So neither two lists in a row nor a list that is made smaller afterwards is a way round. Of
 * several versions of a payout only one can be paid, so the highest counts. What came back to the firm for good does not.
 */
async function aloneInAnHour(
  app: App,
  { db, firmId, payoutId }: { db: Db; firmId: string; payoutId: string | null },
): Promise<Alone['others']> {
  const now = (await readCursor(db))?.head.time ?? 0n;
  const rows = await db<{ title: string; amount: string }[]>`
    SELECT p.title, max(CASE WHEN g.payout_id IS NULL THEN v.total WHEN p.final THEN g.paid ELSE g.taken END) AS amount
    FROM payouts p LEFT JOIN landings g ON g.payout_id = p.id JOIN payout_versions v ON v.payout_id = p.id
    WHERE p.firm_id = ${firmId} AND p.id IS DISTINCT FROM ${payoutId}::uuid
      AND CASE WHEN g.payout_id IS NULL THEN NOT p.final AND v.valid_before > coalesce(p.clear_until, 0)
        ELSE g.block_time > ${now - 3600n} AND v.version = coalesce(g.version, p.version) END
      AND v.second_approver IS NULL
      AND (SELECT count(*) FROM approvals a WHERE a.payout_id = v.payout_id AND a.version = v.version) < 2
    GROUP BY p.id, p.title, p.created_at ORDER BY p.created_at`;
  return rows.map(({ title, amount }) => ({ title, amount: parseAmount(amount) })).filter(({ amount }) => amount > 0n);
}
/** Null when two approve anyway or when nobody asks for it. `approvers`: how many this payout has. */
export async function aloneWith(
  app: App,
  { db, firm, payoutId, approvers }: { db: Db; firm: FirmRow; payoutId: string; approvers: number },
): Promise<Alone | null> {
  const from = app.settings.limits.twoApproversFrom;
  if (from === null || approvers > 1) return null;
  return { from, isSafe: firm.wallet_kind === 'safe', others: await aloneInAnHour(app, { db, firmId: firm.id, payoutId }) };
}

/** The token has taken the number of this version for nothing, because its owner's wallet said so (`room/stops.ts`). */
const takenForNothing = (tx: Db) => tx`
  EXISTS (SELECT 1 FROM room_stops s WHERE s.payout_id = v.payout_id AND s.version = v.version AND s.seen)`;
/**
 * A payout of a desk in the app that was withdrawn before its owner's signature was ever kept or was on its way to be: nobody has anything that could pay it.
 * `p` and `v` are the payout and its version. At a desk of its own a firm can send what it signed itself, so there nobody can say this.
 */
const neverSigned = (tx: Db) => tx`
  p.withdrawn_at IS NOT NULL AND EXISTS (SELECT 1 FROM room_desks d WHERE d.firm_id = p.firm_id)
  AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.payout_id = v.payout_id AND a.version = v.version AND a.role = 'firm')
  AND NOT EXISTS (SELECT 1 FROM room_promises r WHERE r.payout_id = v.payout_id AND r.version = v.version AND (r.said IS NULL OR r.said = 'yes'))`;

/**
 * What was paid, and what a signature may still pay, whichever version of the payout it is for. Until a payment is final it may also still go to
 * somebody it came back from. `payoutId`: the one that asks, which is left out.
 */
const alive = (tx: Db, firmId: string, payoutId: string) => tx`
  SELECT v.payout_id, v.version, v.list_hash, v.pays_again_for, p.title, p.created_at, p.final, p.withdrawn_at IS NOT NULL AS withdrawn,
    g.block_time, g.payout_id IS NOT NULL AS landed
  FROM payouts p LEFT JOIN landings g ON g.payout_id = p.id JOIN payout_versions v ON v.payout_id = p.id
  WHERE p.firm_id = ${firmId} AND p.id <> ${payoutId} AND (v.version = g.version OR (NOT p.final AND v.valid_before > coalesce(p.clear_until, 0) AND NOT (${neverSigned(tx)}) AND NOT (${takenForNothing(tx)})))`;

/** What one approver was enough for so far, all of it. */
export const aloneUsed = async (app: App, firmId: string): Promise<Amount> =>
  (await aloneInAnHour(app, { db: app.sql, firmId, payoutId: null })).reduce((sum, o) => sum + o.amount, 0n);

/** What was paid after this moment was paid just now: seven days, by the chain's own time. */
export const latelySince = async (db: Db): Promise<bigint> => ((await readCursor(db))?.head.time ?? 0n) - 7n * 86_400n;

/** Checks a list against the firm's other payouts. The caller holds the firm's row when the answer must stay true. */
async function check(
  app: App,
  { tx, firm, payoutId, lines, chain }: { tx: Db; firm: FirmRow; payoutId: string; lines: readonly ReadLine[]; chain: OnChain },
): Promise<CheckedList> {
  const { limits } = app.settings;
  const least = (all: bigint, own: string | null) => (own !== null && parseAmount(own) < all ? parseAmount(own) : all);
  const references = [...new Set(lines.flatMap((l) => (l.reference === null ? [] : [l.reference])))];
  const addresses = [...new Set(lines.flatMap((l) => (l.address === null ? [] : [l.address])))];
  const taken = await tx<{ reference: string; title: string }[]>`
    SELECT c.reference, p.title FROM reference_claims c JOIN payouts p ON p.id = c.payout_id
    WHERE c.firm_id = ${firm.id} AND c.payout_id <> ${payoutId} AND c.reference = ANY(${references})`;
  const others = alive(tx, firm.id, payoutId);
  const paid = tx`
    SELECT l.address, l.amount, l.name, a.payout_id, a.title, a.block_time, a.created_at
    FROM (${others}) a JOIN payout_lines l ON l.payout_id = a.payout_id AND l.version = a.version
    LEFT JOIN landing_lines o ON o.payout_id = a.payout_id AND o.idx = l.idx
    WHERE a.landed AND l.address = ANY(${addresses}) AND l.amount IS NOT NULL AND (NOT a.final OR o.outcome = 'paid')`;
  // Each line, and what a payout gave a person with all of their lines.
  const earlier = await tx<{ address: Address; amount: string; title: string; block_time: bigint }[]>`
    WITH paid AS (${paid}) SELECT DISTINCT ON (address, amount) address, amount, title, block_time FROM (
      SELECT address, amount, title, block_time, created_at FROM paid
      UNION ALL SELECT address, sum(amount), title, block_time, created_at FROM paid GROUP BY address, payout_id, title, block_time, created_at
    ) all_of ORDER BY address, amount, created_at DESC`;
  // What is for the same thing as this one, by its title and by what it was said to be for.
  const [mine] = await tx<{ title: string }[]>`SELECT title FROM payouts WHERE id = ${payoutId}`;
  const theirs = await tx<{ payout_id: string; title: string; pays_again_for: string | null }[]>`
    SELECT DISTINCT a.payout_id, a.title, a.pays_again_for FROM (${others}) a
    JOIN payout_lines l ON l.payout_id = a.payout_id AND l.version = a.version WHERE l.address = ANY(${addresses})`;
  const alike = theirs.filter((t) => [t.title, t.pays_again_for ?? ''].some((words) => sameThing(sure(mine).title, words)));
  const sameIds = [...new Set(alike.map((t) => t.payout_id))];
  const since = await latelySince(tx);
  const got = await tx<{ payout_id: string; address: Address; amount: string; name: string | null; title: string; block_time: bigint }[]>`
    WITH paid AS (${paid}) SELECT payout_id, address, sum(amount) AS amount, max(name) AS name, title, block_time FROM paid
    WHERE payout_id = ANY(${sameIds}::uuid[]) OR block_time > ${since} GROUP BY address, payout_id, title, block_time, created_at ORDER BY created_at DESC`;
  type Got = { title: string; name: string | null; amount: Amount; paid: true; paidAt: string };
  const [paidForThis, lately] = [new Map<string, Got[]>(), new Map<string, Got[]>()];
  for (const { payout_id, address, title, name, amount, block_time } of got) {
    const it: Got = { title, name, amount: parseAmount(amount), paid: true, paidAt: iso(block_time) };
    if (sameIds.includes(payout_id)) paidForThis.set(address, [...(paidForThis.get(address) ?? []), it]);
    if (block_time > since) lately.set(address, [...(lately.get(address) ?? []), it]);
  }
  // Of several versions of a payout only one can be paid, so the one that gives this address most counts.
  const waiting = await tx<{ payout_id: string; address: Address; title: string; name: string | null; amount: string }[]>`
    SELECT payout_id, address, title, name, amount FROM (
      SELECT DISTINCT ON (l.address, a.payout_id) a.payout_id, l.address, a.title, max(l.name) AS name, sum(l.amount) AS amount, a.created_at
      FROM (${others}) a JOIN payout_lines l ON l.payout_id = a.payout_id AND l.version = a.version
      WHERE NOT a.landed AND l.address = ANY(${addresses}) AND l.amount IS NOT NULL
      GROUP BY l.address, a.payout_id, a.version, a.title, a.created_at ORDER BY l.address, a.payout_id, sum(l.amount) DESC
    ) most ORDER BY created_at`;
  const open = new Map<string, Array<{ title: string; name: string | null; amount: Amount; sameThing: boolean }>>();
  for (const { payout_id, address, title, name, amount } of waiting)
    open.set(address, [...(open.get(address) ?? []), { title, name, amount: parseAmount(amount), sameThing: sameIds.includes(payout_id) }]);
  const same = await tx<{ list_hash: Hex; title: string }[]>`
    SELECT list_hash, title FROM (${others}) a WHERE list_hash IS NOT NULL ORDER BY created_at DESC LIMIT 1000`;
  return checkList(lines, {
    firmWallet: firm.wallet,
    token: app.chain.dollar.address,
    contract: app.chain.contract,
    maxPeople: limits.people,
    maxPerPerson: least(limits.perPerson, firm.max_per_person),
    maxPerPayout: least(limits.perPayout, firm.max_per_payout),
    blocked: chain.blocked,
    contracts: chain.contracts,
    takenReferences: new Map(taken.map((t) => [t.reference, t.title])),
    earlier: new Map(
      earlier.map(({ address, title, amount, block_time }) => {
        const it = parseAmount(amount);
        return [personKey(address, it), { title, amount: formatAmount(it), paidAt: iso(block_time) }];
      }),
    ),
    paidForThis,
    lately,
    open,
    alone: await aloneWith(app, { db: tx, firm, payoutId, approvers: chain.signatures ?? (firm.second_approver === null ? 1 : 2) }),
    sameListAs: (hash) => same.find((s) => s.list_hash === hash)?.title ?? null,
  });
}

/**
 * Who of this version is also in a payout that was asked for later, and is paid or still can be. Whoever asked for that one was told, but the
 * approver of this one read their warnings before it was there.
 */
export async function alsoInNewer(db: Db, payout: Pick<PayoutRow, 'id' | 'firm_id'>, version: VersionRow): Promise<Approval['newer']> {
  const rows = await db<{ line: number; own: string; title: string; name: string | null; amount: string; paid: boolean }[]>`
    WITH mine AS (
      SELECT address, min(line) AS line, sum(amount) AS amount FROM payout_lines
      WHERE payout_id = ${payout.id} AND version = ${version.version} GROUP BY address
    ), others AS (
      -- Of several versions of a payout only one can be paid, so the one that gives this address most counts.
      SELECT DISTINCT ON (l.address, p.id) l.address, p.title, p.created_at, g.payout_id IS NOT NULL AS paid,
        max(l.name) AS name, sum(l.amount) AS amount
      FROM payouts p LEFT JOIN landings g ON g.payout_id = p.id JOIN payout_versions v ON v.payout_id = p.id
      JOIN payout_lines l ON l.payout_id = p.id AND l.version = v.version
      LEFT JOIN landing_lines o ON o.payout_id = g.payout_id AND o.idx = l.idx
      WHERE p.firm_id = ${payout.firm_id} AND p.id <> ${payout.id} AND v.requested_at > ${version.requested_at}
        AND l.address IN (SELECT address FROM mine) AND o.outcome IS DISTINCT FROM 'returned'
        AND CASE WHEN g.payout_id IS NULL THEN NOT p.final AND v.valid_before > coalesce(p.clear_until, 0) AND NOT (${neverSigned(db)}) AND NOT (${takenForNothing(db)})
          ELSE v.version = g.version END
      GROUP BY l.address, p.id, v.version, g.payout_id ORDER BY l.address, p.id, sum(l.amount) DESC
    )
    SELECT m.line, m.amount AS own, o.title, o.name, o.amount, o.paid FROM mine m JOIN others o USING (address) ORDER BY m.line, o.created_at`;
  return [...new Set(rows.map((r) => r.line))].map((line) => {
    const others = rows.filter((r) => r.line === line).map((r) => ({ ...r, amount: parseAmount(r.amount) }));
    const all = others.reduce((sum, o) => sum + o.amount, parseAmount(sure(others[0]).own));
    return { line, message: `This address is also in ${named(others)}. With this list it gets ${formatAmount(all)} USDC in all.` };
  });
}

async function storeVersion(
  tx: Db,
  { payoutId, version, lines, checked }: { payoutId: string; version: number; lines: readonly ReadLine[]; checked: CheckedList },
): Promise<void> {
  await tx`
    INSERT INTO payout_versions (payout_id, version, people, total, list_hash, problems, errors, warnings)
    VALUES (${payoutId}, ${version}, ${lines.length}, ${checked.total === null ? null : formatAmount(checked.total)}, ${checked.hash},
      ${jsonOf(tx, checked.problems)}, ${checked.errors}, ${checked.warnings})`;
  const rows = lines.map((l, idx) => ({
    payout_id: payoutId,
    version,
    idx,
    line: l.line,
    name: l.name,
    reference: l.reference,
    address_text: l.addressText,
    amount_text: l.amountText,
    address: l.address,
    amount: l.amount === null ? null : formatAmount(l.amount),
    from_file: l.fromFile,
    code: newCode(),
  }));
  for (let i = 0; i < rows.length; i += 1_000) await tx`INSERT INTO payout_lines ${tx(rows.slice(i, i + 1_000))}`;
}

/** The one line of the refusal when somebody is about to be paid a second time for the same thing, or the same amount. */
const again = (why: string) => new Refusal('payout_desk.pays_again', why);
/**
 * Whoever was paid for the same thing before, or got the same amount, is paid again only for something new, and the firm says what. `lines`: those people. What it says is held
 * against every payout that gives one of them anything: its title, and what that one was for.
 */
async function newReason(
  tx: Db,
  { firmId, payoutId, lines, said }: { firmId: string; payoutId: string; lines: readonly ReadLine[]; said: string | undefined },
): Promise<string> {
  const people = `${lines.length} ${lines.length === 1 ? 'person of this list was paid before' : 'people of this list were paid before'}`;
  const paidFor = clean(said ?? '');
  const words = spoken(paidFor);
  if (words === '')
    throw again(`${people}, or can still be paid by an earlier payout. To pay them again, say what the new payment is for.`);
  if (words.length < 3) throw again('Say what the new payment is for, so that everybody knows it later. For example "January 2027".');
  const before = await tx<{ title: string; pays_again_for: string | null; withdrawn: boolean; landed: boolean }[]>`
    SELECT DISTINCT a.title, a.pays_again_for, a.withdrawn, a.landed, a.created_at FROM (${alive(tx, firmId, payoutId)}) a
    JOIN payout_lines l ON l.payout_id = a.payout_id AND l.version = a.version
    LEFT JOIN landing_lines o ON o.payout_id = a.payout_id AND o.idx = l.idx
    WHERE l.address = ANY(${lines.map((l) => sure(l.address))}) AND (NOT a.landed OR NOT a.final OR o.outcome = 'paid') ORDER BY a.created_at DESC`;
  const alike = before.filter((b) => [b.title, b.pays_again_for ?? ''].some((t) => ` ${spoken(t)} `.includes(` ${words} `)));
  // One that was withdrawn is only the reason when there is no other.
  const same = alike.find((b) => b.landed || !b.withdrawn) ?? alike[0];
  if (same?.withdrawn && !same.landed)
    throw again(
      `"${same.title}" was withdrawn, and until its approval has ended somebody who saved it could still pay it. Go on with that payout, or say what this new payment is for.`,
    );
  if (same)
    throw again(`"${same.title}" was already for "${paidFor}". Nobody is paid twice for the same thing: say what this new payment is for.`);
  return paidFor;
}

const asRead = (l: LineRow): ReadLine => ({
  line: l.line,
  name: l.name,
  reference: l.reference,
  addressText: l.address_text,
  amountText: l.amount_text,
  address: l.address,
  amount: l.amount === null ? null : parseAmount(l.amount),
  fromFile: l.from_file,
});

interface NewPayout {
  readonly title: string;
  readonly lines: readonly ReadLine[];
  readonly keyed: Keyed;
  readonly retryOf: string | null;
}
async function store(app: App, holder: Holder, input: NewPayout): Promise<string> {
  const find = async (db: Db): Promise<string | null> => {
    const [known] = await db<{ id: string; request_hash: string }[]>`
      SELECT id, request_hash FROM payouts WHERE firm_id = ${holder.firmId} AND idempotency_key = ${input.keyed.key}`;
    if (!known) return null;
    sameRequest(known.request_hash, input.keyed);
    return known.id;
  };
  const known = await find(app.sql);
  if (known !== null) return known;
  await notStopped(app.sql);
  const firm = await firmById(app.sql, holder.firmId);
  const chain = await askChain(app, firm, input.lines);
  return transact(app.sql, async (tx) => {
    await stillHolds(tx, holder);
    const id = newId();
    const [made] = await tx`
      INSERT INTO payouts (id, firm_id, made_with, title, chain_payout_id, approval_code, retry_of, idempotency_key, request_hash)
      VALUES (${id}, ${firm.id}, ${holder.keyId}, ${clean(input.title) || 'No title'}, ${chainPayoutId(id)}, ${newCode()}, ${input.retryOf},
        ${input.keyed.key}, ${input.keyed.hash})
      ON CONFLICT DO NOTHING RETURNING id`;
    // The same request came in twice at once, or two retries of one payout did. The other one is stored by now, or this would still be
    // waiting for it.
    if (!made) {
      const [retry] = await tx<{ id: string }[]>`SELECT id FROM payouts WHERE retry_of = ${input.retryOf} AND state <> 'closed'`;
      return one(
        [(await find(tx)) ?? retry?.id].filter((x) => x !== undefined),
        'the other payout',
      );
    }
    await storeVersion(tx, {
      payoutId: id,
      version: 1,
      lines: input.lines,
      checked: await check(app, { tx, firm, payoutId: id, lines: input.lines, chain }),
    });
    return id;
  });
}

export async function createPayout(
  app: App,
  { holder, keyed, input }: { holder: Holder; keyed: Keyed; input: { title: string; list: Parameters<typeof readList>[0] } },
): Promise<string> {
  const what = `${holder.firmId} ${keyed.key}`;
  making.set(what, (making.get(what) ?? 0) + 1);
  try {
    const id = await store(app, holder, { title: input.title, lines: readList(input.list), keyed, retryOf: null });
    if (holder.onlyPrepare) await takeOver(app, holder, id);
    stopPoint('list.stored');
    return id;
  } finally {
    const left = sure(making.get(what)) - 1;
    if (left > 0) making.set(what, left);
    else making.delete(what);
  }
}
/**
 * The firm replaced its program's key: whoever sends the same request again, word for word, goes on with its payout. Only when the key that
 * made it is over, and never when a person or a full key did: the approval link goes with it.
 */
async function takeOver(app: App, holder: Holder, id: string): Promise<void> {
  await app.sql`
    UPDATE payouts p SET made_with = ${holder.keyId} FROM firm_keys k
    WHERE p.id = ${id} AND k.id = p.made_with AND k.scope = 'prepare' AND (k.revoked_at IS NOT NULL OR k.expires_at <= now())`;
  const [made] = await app.sql<{ scope: KeyHolder['scope'] }[]>`
    SELECT k.scope FROM payouts p JOIN firm_keys k ON k.id = p.made_with WHERE p.id = ${id}`;
  if (made?.scope !== 'prepare') throw madeByAFullKey();
}
const madeByAFullKey = () =>
  new Refusal('payout_desk.made_by_a_full_key', 'This payout was not made with a key that may only add lists, so this key cannot read it.');
/** Requests for a new payout that this server is working on, by firm and Idempotency-Key. */
const making = new Map<string, number>();

/**
 * The payout that was made with this Idempotency-Key, or null when there is none. Whoever knows the key need not be the one who made it:
 * it can be a word like `december`. So a key that may only prepare does not get to see what a person or a full key put in.
 */
export async function findPayout(app: App, holder: KeyHolder, key: string): Promise<PayoutRow | null> {
  // Before the database is asked: one that is stored in between is found there.
  const onItsWay = making.has(`${holder.firmId} ${key}`);
  const [found] = await app.sql<(PayoutRow & { scope: KeyHolder['scope'] | null })[]>`
    SELECT p.*, k.scope FROM payouts p LEFT JOIN firm_keys k ON k.id = p.made_with
    WHERE p.firm_id = ${holder.firmId} AND p.idempotency_key = ${key}`;
  if (!found) {
    if (onItsWay) throw notKnown();
    return null;
  }
  if (holder.onlyPrepare && found.scope !== 'prepare') throw madeByAFullKey();
  return found;
}
export const notKnown = () =>
  new Refusal('payout_desk.not_known', 'We cannot say now whether there is such a payout. Ask again in a moment.');

/** Every version stays, and what is asked about a payout reads them all. */
const MOST_VERSIONS = 100;

export async function changeList(
  app: App,
  { holder, id, input }: { holder: Holder; id: string; input: { version: number; list: Parameters<typeof readList>[0] } },
): Promise<void> {
  const lines = readList(input.list);
  const seen = await own(app.sql, { holder, id });
  await notStopped(app.sql);
  await notPaidMeanwhile(app, seen);
  const firm = await firmById(app.sql, holder.firmId);
  const chain = await askChain(app, firm, lines);
  await transact(app.sql, async (tx) => {
    const payout = await own(tx, { holder, id, lock: true });
    if (payout.version !== input.version) throw changed();
    if (!['draft', 'awaiting_approval', 'approved', 'expired'].includes(payout.state))
      throw new Refusal(
        'payout_desk.list_locked',
        payout.state === 'withdrawn' || payout.state === 'closed'
          ? 'This payout was withdrawn. Make a new one.'
          : 'This payout is already on its way or paid. Its list can no longer be changed.',
      );
    if (payout.version >= MOST_VERSIONS)
      throw new Refusal('payout_desk.list_locked', `This list was changed ${MOST_VERSIONS} times. Withdraw it and make a new payout.`);
    await storeVersion(tx, {
      payoutId: id,
      version: payout.version + 1,
      lines,
      checked: await check(app, { tx, firm, payoutId: id, lines, chain }),
    });
    // The approvals and the job of the old version stay with it. Its references stay taken until nobody can use its signature.
    await tx`UPDATE payouts SET version = version + 1 WHERE id = ${id}`;
    await settle(app, tx, { ids: [id] });
  });
}

const TOO_LATE: Partial<Record<PayoutState, string>> = {
  approved: 'Everybody has already approved this payout.',
  paid: 'This payout is already paid.',
  withdrawn: 'This payout was withdrawn. Make a new one.',
  closed: 'This payout is over. Make a new one.',
};
/** Fixes the list, the total and the end time, takes the references, and lets the approvers sign. */
export async function requestApproval(
  app: App,
  {
    holder,
    id,
    input,
  }: { holder: Holder; id: string; input: { version: number; acceptWarnings: number; payAgainFor?: string | undefined } },
) {
  const seen = await own(app.sql, { holder, id });
  await notPaidMeanwhile(app, seen);
  const lines = (await linesOf(app.sql, id, seen.version)).map(asRead);
  const payer = await firmById(app.sql, holder.firmId);
  const [chain, head] = await Promise.all([askChain(app, payer, lines), ownHead(app.sql)]);
  const refused = await transact(app.sql, async (tx): Promise<Refusal | null> => {
    await ownHead(tx);
    // One request of a firm at a time, so two payouts cannot take the same reference.
    const [firm] = await tx<FirmRow[]>`SELECT * FROM firms WHERE id = ${holder.firmId} FOR NO KEY UPDATE`;
    const payout = await own(tx, { holder, id, lock: true });
    if (payout.version !== input.version || payout.version !== seen.version) throw changed();
    if (payout.state === 'awaiting_approval') return null;
    if (payout.state !== 'draft' && payout.state !== 'expired')
      throw notNow(TOO_LATE[payout.state] ?? 'This payout is already on its way.');

    const checked = await check(app, { tx, firm: sure(firm), payoutId: id, lines, chain });
    let version = payout.version;
    if (payout.state === 'expired') {
      // What was signed before never changes, so asking again is a new version of the same list.
      if (version >= MOST_VERSIONS) throw notNow(`This payout was asked for ${MOST_VERSIONS} times. Withdraw it and make a new one.`);
      version += 1;
      await storeVersion(tx, { payoutId: id, version, lines, checked });
      await tx`UPDATE payouts SET version = ${version} WHERE id = ${id}`;
    } else
      await tx`
        UPDATE payout_versions SET problems = ${jsonOf(tx, checked.problems)}, errors = ${checked.errors}, warnings = ${checked.warnings},
          total = ${checked.total === null ? null : formatAmount(checked.total)}, list_hash = ${checked.hash}
        WHERE payout_id = ${id} AND version = ${version}`;
    // Kept although the request is refused: the person has to see what is new.
    if (version !== payout.version) await settle(app, tx, { ids: [id] });
    if (checked.errors === 1 && sure(checked.problems[0]).code === 'second_approver_needed')
      return new Refusal('payout_desk.list_has_errors', sure(checked.problems[0]).message);
    if (checked.errors > 0 || checked.hash === null || checked.total === null)
      return new Refusal('payout_desk.list_has_errors', `${checked.errors} thing(s) in this list have to be fixed first.`);
    if (checked.warnings !== input.acceptWarnings)
      return new Refusal('payout_desk.warnings_not_accepted', `Read and accept the ${checked.warnings} warning(s) first.`);

    const twice = new Set(checked.problems.flatMap((p) => (p.earlier && p.line !== null ? [p.line] : [])));
    let paidFor: string | null = null;
    let asked = lines;
    if (twice.size > 0) {
      const them = lines.filter((l) => twice.has(l.line));
      try {
        paidFor = await newReason(tx, { firmId: sure(firm).id, payoutId: id, lines: them, said: input.payAgainFor });
      } catch (err) {
        if (err instanceof Refusal) return err;
        throw err;
      }
      asked = withReferences(lines, paidFor);
      const fresh = asked.flatMap((l, i) => (l.reference === null || lines[i]?.reference !== null ? [] : [l.reference]));
      const [taken] = await tx<{ title: string }[]>`
        SELECT p.title FROM reference_claims c JOIN payouts p ON p.id = c.payout_id
        WHERE c.firm_id = ${sure(firm).id} AND c.payout_id <> ${id} AND c.reference = ANY(${fresh}) LIMIT 1`;
      if (taken) return again(`"${taken.title}" already pays somebody of this list for "${paidFor}". Say what this new payment is for.`);
      for (const [idx, l] of asked.entries())
        if (l !== lines[idx])
          await tx`UPDATE payout_lines SET reference = ${l.reference} WHERE payout_id = ${id} AND version = ${version} AND idx = ${idx}`;
    }

    // Never the end of an earlier version, so that a list that is changed and changed back in one block is not the same thing to sign again.
    const used = await tx<{ end: bigint }[]>`
      SELECT valid_before AS end FROM payout_versions WHERE payout_id = ${id} AND version <> ${version} AND valid_before IS NOT NULL`;
    let validBefore = head.time + BigInt(app.settings.approvalSeconds);
    while (used.some((u) => u.end === validBefore)) validBefore++;
    const second = sure(firm).wallet_kind === 'key' ? sure(firm).second_approver : null;
    const nonce = authorizationNonce(
      { contract: app.chain.contract, firm: sure(firm).wallet, chainPayoutId: payout.chain_payout_id, secondApprover: second, validBefore },
      checked.hash,
    );
    // By the clock and not by when this began: the firm's row is ours by now, so of two requests at once the later one has the later time.
    await tx`
      UPDATE payout_versions SET requested_at = clock_timestamp(), requested_with = ${holder.keyId}, second_approver = ${second},
        valid_before = ${validBefore}, authorization_nonce = ${nonce}, requested_block = ${head.number}, pays_again_for = ${paidFor}
      WHERE payout_id = ${id} AND version = ${version}`;
    const references = asked.flatMap((l) =>
      l.reference === null ? [] : [{ firm_id: sure(firm).id, reference: l.reference, payout_id: id }],
    );
    if (references.length > 0) {
      const claimed = await tx`
        INSERT INTO reference_claims ${tx(references)}
        ON CONFLICT (firm_id, reference) DO UPDATE SET payout_id = excluded.payout_id WHERE reference_claims.payout_id = ${id} RETURNING reference`;
      if (claimed.length !== references.length) throw new Error('a reference was taken although the firm was locked');
    }
    await settle(app, tx, { ids: [id] });
    return null;
  });
  if (refused !== null) throw refused;
  stopPoint('request.stored');
}

export async function withdraw(app: App, holder: Holder, id: string): Promise<void> {
  const seen = await own(app.sql, { holder, id });
  // Somebody else may have sent it, and the logs have not shown it. The contract knows. When it does not answer, stopping goes first.
  const paid = (await paidMeanwhile(app, seen, async () => (await readCursor(app.sql))?.head)) === true;
  const stopped = await transact(app.sql, async (tx) => {
    const payout = await own(tx, { holder, id, lock: true });
    if (payout.state === 'withdrawn' || payout.state === 'closed') return true;
    if (paid) {
      await lookFor(app, tx, id);
      return false;
    }
    if (!['draft', 'awaiting_approval', 'approved', 'expired'].includes(payout.state))
      throw notNow('This payout is already on its way or paid. It can no longer be stopped.');
    // Over at once when nothing was ever offered for signing. Otherwise once a final block shows that every signature has ended unused.
    await tx`UPDATE payouts SET withdrawn_at = now() WHERE id = ${id}`;
    await settle(app, tx, { ids: [id], atOnce: true });
    return true;
  });
  if (!stopped) throw alreadySent('It can no longer be stopped.');
}
/**
 * Goes on with a payout that was withdrawn, or whose approval ran out: the same list as a new version, which nobody has approved. What was signed for it before may still be used, and
 * the contract pays a payout once, whichever of its lists comes. So it needs no wait, where a new payout for the same thing does.
 */
export async function takeUp(app: App, holder: Holder, id: string): Promise<void> {
  const seen = await own(app.sql, { holder, id });
  await notStopped(app.sql);
  await notPaidMeanwhile(app, seen, ['withdrawn', 'expired']);
  const lines = (await linesOf(app.sql, id, seen.version)).map(asRead);
  const firm = await firmById(app.sql, holder.firmId);
  const chain = await askChain(app, firm, lines);
  await transact(app.sql, async (tx) => {
    await stillHolds(tx, holder);
    const payout = await own(tx, { holder, id, lock: true });
    // Pressed twice, or in two tabs.
    if (payout.state === 'draft' && payout.version > 1) return;
    if (payout.state === 'closed') throw notNow('This payout is over for good. Make a new one.');
    if ((payout.state !== 'withdrawn' && payout.state !== 'expired') || payout.version !== seen.version)
      throw notNow('This payout is still going on, or paid.');
    if (payout.version >= MOST_VERSIONS) throw notNow(`This list was changed ${MOST_VERSIONS} times. Make a new payout.`);
    const version = payout.version + 1;
    await storeVersion(tx, { payoutId: id, version, lines, checked: await check(app, { tx, firm, payoutId: id, lines, chain }) });
    await tx`UPDATE payouts SET version = ${version}, withdrawn_at = NULL, stopped_by = NULL WHERE id = ${id}`;
    await settle(app, tx, { ids: [id] });
  });
}
const alreadySent = (so: string) => notNow(`The chain already has this payout: somebody has sent it. ${so}`);
/**
 * Whether the contract has paid this payout by this block of ours. Null when it could not be asked. Only one that somebody could sign is
 * asked about.
 */
async function paidMeanwhile(app: App, payout: PayoutRow, by: () => Promise<Block | undefined>): Promise<boolean | null> {
  const [asked] = await app.sql`SELECT 1 FROM payout_versions WHERE payout_id = ${payout.id} AND requested_at IS NOT NULL LIMIT 1`;
  if (!asked || payout.final) return false;
  const [block, firm] = await Promise.all([by(), firmById(app.sql, payout.firm_id)]);
  return block === undefined ? null : contractSays(app, { firm: firm.wallet, chainPayoutId: payout.chain_payout_id }, block);
}
/**
 * Before a list is changed or approval is asked for again. Every approval that was ever given for this payout could have been used, and the
 * logs need not have shown it. So the contract has to say that none was, at a block that is not old.
 */
async function notPaidMeanwhile(
  app: App,
  payout: PayoutRow,
  states: readonly PayoutState[] = ['draft', 'awaiting_approval', 'approved', 'expired'],
): Promise<void> {
  // Once it is on its way, over or withdrawn, it is refused anyway, and with another reason.
  if (!states.includes(payout.state)) return;
  const paid = await paidMeanwhile(app, payout, () => ownHead(app.sql));
  if (paid === null) throw chainUnavailable();
  if (!paid) return;
  await transact(app.sql, (tx) => lookFor(app, tx, payout.id));
  throw alreadySent('Its list can no longer be changed, and it needs no approval any more.');
}
/** The contract has paid it and we have no record of it: looked for from now on, see `searchMissing`. If the chain drops it again, this ends by itself. */
async function lookFor(app: App, tx: Db, id: string): Promise<void> {
  await tx`SELECT 1 FROM payouts WHERE id = ${id} FOR UPDATE`;
  await tx`
    UPDATE payouts p SET search_from = (SELECT min(requested_block) FROM payout_versions WHERE payout_id = p.id), search_after = now()
    WHERE id = ${id} AND search_from IS NULL AND NOT EXISTS (SELECT 1 FROM landings WHERE payout_id = p.id)`;
  await settle(app, tx, { ids: [id] });
}

/** A new payout with the lines that came back. There is one for each payout, however often it is asked for, until it is withdrawn. */
export async function retryReturned(app: App, holder: Holder, id: string): Promise<string> {
  const payout = await own(app.sql, { holder, id });
  const earlier = await app.sql<{ id: string; state: PayoutState }[]>`SELECT id, state FROM payouts WHERE retry_of = ${id}`;
  const open = earlier.find((e) => e.state !== 'closed');
  if (open) return open.id;
  const back = await app.sql<LineRow[]>`
    SELECT l.* FROM landings g JOIN landing_lines o ON o.payout_id = g.payout_id
    JOIN payout_lines l ON l.payout_id = g.payout_id AND l.version = g.version AND l.idx = o.idx
    WHERE g.payout_id = ${id} AND o.outcome = 'returned' ORDER BY l.idx`;
  if (payout.state === 'paid' && !payout.final && back.length > 0)
    throw notNow(
      `The network can still change this payout, and then these people may be paid after all. Try again about ${app.settings.place.practice ? 'a minute' : '15 minutes'} after it was paid.`,
    );
  if (payout.state !== 'paid' || back.length === 0) throw new Refusal('payout_desk.nothing_came_back', 'Nothing of this payout came back.');
  // With a space, which no Idempotency-Key header can have.
  const key = `retry ${id} ${earlier.length}`;
  return store(app, holder, {
    title: `${payout.title}, again`.slice(0, 200),
    lines: back.map((l, i) => ({ ...asRead(l), line: i + 1 })),
    keyed: { key, hash: sha256(key) },
    retryOf: id,
  });
}

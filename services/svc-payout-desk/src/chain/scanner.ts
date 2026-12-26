import type { Address, Hex, TransactionReceipt } from 'viem';
import type { App } from '../app.js';
import { ending, oursIn, settle, storeLanding, type Unsure } from '../domain/settle.js';
import { stopPoint } from '../stop-point.js';
import { transact, type Db } from '../store/db.js';
import { costOf, type Block, type Header, type Landing } from './chain.js';
import { DAY, isOld, readCursor, writeCursor, type Cursor } from './cursor.js';
import type { Line } from './line.js';
import { accountSent, contractSays, type OnContract } from './proof.js';
import { CHAIN } from './network.js';
import { sure } from '@intafaced/feature-kit';

/**
 * Keeps a copy of what the chain shows and has the states worked out from it. The newest blocks are read again in every round, and
 * every block once more when it becomes final, so a node that was briefly behind cannot hide a payout. A reorganisation is not a case
 * of its own: the copy is replaced from the last block that is still there.
 *
 * Two questions can be answered by two nodes on two branches. So each round has one line of blocks (see `Line`), and a round in which
 * anything came from a block that is not on it is thrown away.
 *
 * What the logs show and what the contract itself says are two things, and a payout needs both: its entry in a block on our line, and the
 * contract's word at such a block that it has paid. The same goes the other way: before anything is called "not paid", the contract says so.
 */
class OtherBranch extends Error {
  constructor(what: string) {
    super(`payout_desk.other_branch: ${what} came from a block that is not before the newest one; this round is thrown away`);
  }
}

/** Read and written at once at most. After a long pause the copy catches up in such steps. */
const CHUNKS = 10;
/** Questions to the node at the same time. */
const AT_ONCE = 10;
/** Ranges of logs read at the same time when we are catching up. */
const RANGES_AT_ONCE = 5;
/** Ranges of logs read for one missing payout before the next one has its turn. */
const SEARCH_STEPS = 20n;
const SEARCH_WAIT_SECONDS = 10;
/** A round that took longer than this ends with an old picture. The next one is quick, and only then is anything sent. */
const LONG_ROUND_MS = 60_000;
/** More blocks than this to read take a while: about an hour of Base. */
const WORTH_SAYING = 20_000n;
/**
 * So many newest blocks in a row that do not come after our final one, over at least this time, and it is not just one node that is wrong.
 * Nothing is sent while we are in doubt, so waiting costs nothing but time; stopping needs a person.
 */
const TOO_OFTEN = 10;
const TOO_LONG_MS = 5 * 60_000;

interface Read {
  readonly end: Block;
  readonly landings: Landing[];
}
/** Blocks `from`..`to`, or as many of them as fit in one step. Null when the node could not give a whole picture. */
async function readBlocks(app: App, { line, from, to }: { line: Line; from: bigint; to: bigint }): Promise<Read | null> {
  const size = BigInt(app.chain.logRange);
  const starts: bigint[] = [];
  for (let next = from; starts.length < CHUNKS && next <= to; next += size) starts.push(next);
  const lastOf = (start: bigint) => (start + size - 1n < to ? start + size - 1n : to);
  // The end before the logs: a node that does not have it yet has not all of the logs either.
  const end = await app.chain.block(lastOf(sure(starts.at(-1))));
  if (end === null) return null;
  const ranges = await each(starts, (start) => app.chain.readRange(start, lastOf(start), { ours: oursIn(app.sql) }), RANGES_AT_ONCE);
  if (ranges.some((r) => r === null)) return null;
  const landings = ranges.flatMap((r) => sure(r));
  await line.look([...landings.map((l) => l.blockNumber), end.number]);
  for (const l of landings) await onLine(line, { number: l.blockNumber, hash: l.blockHash, what: l.txHash });
  await onLine(line, { number: end.number, hash: end.hash, what: `block ${end.number}` });
  return { end, landings };
}
async function onLine(line: Line, { number, hash, what }: { number: bigint; hash: Hex; what: string }): Promise<void> {
  if ((await line.at(number)) !== hash) throw new OtherBranch(what);
}

/** Runs `work` for each, a few at a time: a node that is asked everything at once refuses. */
async function each<T, R>(list: readonly T[], work: (item: T) => Promise<R>, atOnce = AT_ONCE): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < list.length; i += atOnce) out.push(...(await Promise.all(list.slice(i, i + atOnce).map(work))));
  return out;
}

/**
 * The receipts of our transactions that are in no block yet, or in one that is read again now, as of block `end`. Blocks before `from`
 * are still the same ones, so what we have from those stays.
 *
 * "No receipt" can come from a node that is behind. When a number is used up and none of ours was seen in a block, ours are over, and another
 * program seems to have used it. So for a day those are asked for as well, and at least once more when we were off for longer: one that did
 * land gets its block and its fee after all.
 */
async function readReceipts(app: App, { line, from, end }: { line: Line; from: bigint; end: Block }): Promise<Map<Hex, Mined | null>> {
  const open = await app.sql<{ tx_hash: Hex; block_hash: Hex | null; landed_at: bigint | null; settled: boolean }[]>`
    SELECT tx_hash, block_hash, landed_at, settled FROM relay_transactions t
    WHERE NOT settled AND (block_number IS NULL OR block_number >= ${from})
      OR settled AND block_number IS NULL AND ended_at IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM relay_transactions o WHERE o.relayer = t.relayer AND o.relayer_nonce = t.relayer_nonce AND o.block_number IS NOT NULL)`;
  const found = await each(open, async (t) => [t, await app.chain.receipt(t.tx_hash)] as const);
  const known: Array<readonly [Hex, TransactionReceipt | null]> = [];
  for (const [{ tx_hash: hash, settled }, receipt] of found) {
    const r = receipt !== null && receipt.blockNumber <= end.number ? receipt : null;
    // One that is over holds up nobody: when its block cannot be looked up, it is asked for again.
    if (r !== null && settled && (await line.at(r.blockNumber)) !== r.blockHash) continue;
    if (r !== null) await onLine(line, { number: r.blockNumber, hash: r.blockHash, what: hash });
    known.push([hash, r]);
  }
  const times = new Map(open.flatMap((t) => (t.block_hash && t.landed_at !== null ? [[t.block_hash, t.landed_at] as const] : [])));
  const all = new Map<Hex, Mined | null>();
  for (const [hash, receipt] of known) {
    if (receipt !== null && !times.has(receipt.blockHash)) {
      const block = await app.chain.block(receipt.blockHash);
      if (block === null) throw new Error(`the node left out block ${receipt.blockNumber}, which has ${hash}`);
      times.set(receipt.blockHash, block.time);
    }
    all.set(hash, receipt && { receipt, time: sure(times.get(receipt.blockHash)) });
  }
  return all;
}
/** One of our transactions that is in a block, and the time of that block. */
interface Mined {
  readonly receipt: TransactionReceipt;
  readonly time: bigint;
}

const keyOf = (l: { txHash: Hex; logIndex: number; blockHash: Hex }) => `${l.txHash}:${l.logIndex}:${l.blockHash}`;

/**
 * Those of these payouts that we have not written down yet. The other way round: one that we have, in a block that is still on the line, and
 * that the node did not list. Then its own receipt has to show it, or the node contradicts itself, and nothing may be concluded from it.
 */
async function notKnown(
  app: App,
  { line, from, to, landings }: { line: Line; from: bigint; to: bigint; landings: readonly Landing[] },
): Promise<Landing[]> {
  const known = await app.sql<{ tx_hash: Hex; log_index: number; block_number: bigint; block_hash: Hex }[]>`
    SELECT tx_hash, log_index, block_number, block_hash FROM landings WHERE block_number BETWEEN ${from} AND ${to}`;
  const present = new Set(landings.map(keyOf));
  const have = new Set(known.map((k) => keyOf({ txHash: k.tx_hash, logIndex: k.log_index, blockHash: k.block_hash })));
  for (const k of known) {
    if (present.has(keyOf({ txHash: k.tx_hash, logIndex: k.log_index, blockHash: k.block_hash }))) continue;
    const now = await line.at(k.block_number);
    if (now !== null && now !== k.block_hash) continue;
    if (now === null || (await app.chain.receipt(k.tx_hash))?.blockHash !== k.block_hash)
      throw new Error(`the node left out ${k.tx_hash}, which is in block ${k.block_number}`);
  }
  return landings.filter((l) => !have.has(keyOf(l)));
}

interface Account {
  readonly address: Address;
  /** Every number below this one is used up for good. */
  readonly used: bigint | null;
  /** How many it had sent at a block that is on the line, and is not final yet. */
  readonly seen: { readonly count: bigint; readonly at: Block } | null;
}
/**
 * What the accounts have sent whose transactions are still open. For ours their own receipts say what became of them. But another program may
 * have used a number, and then ours never comes into a block and nothing would ever say so.
 */
async function readAccounts(app: App, line: Line, final: Block): Promise<Account[]> {
  const rows = await app.sql<{ address: Address; count: bigint | null; number: bigint | null; hash: Hex | null }[]>`
    SELECT address, seen_count AS count, seen_number AS number, seen_hash AS hash FROM relayer_accounts a
    WHERE EXISTS (SELECT 1 FROM relay_transactions t WHERE t.relayer = a.address AND NOT t.settled AND t.block_number IS NULL)`;
  const accounts: Account[] = [];
  for (const { address, count, number, hash } of rows) {
    const there = number !== null && (await line.at(number)) === hash;
    if (there && number > final.number) continue;
    const now = await accountSent(app, address, line.head);
    accounts.push({ address, used: there ? count : null, seen: now === null ? null : { count: now, at: line.head } });
  }
  return accounts;
}

/** Writes down what became of our transactions. One that is not in a block any more has to be sent again. Gives their payouts. */
async function storeReceipts(tx: Db, receipts: ReadonlyMap<Hex, Mined | null>): Promise<string[]> {
  const touched: string[] = [];
  for (const [hash, mined] of receipts) {
    const r = mined?.receipt ?? null;
    const [changed] = await tx<{ payout_id: string }[]>`
      UPDATE relay_transactions t SET block_number = ${r?.blockNumber ?? null}, block_hash = ${r?.blockHash ?? null}, landed_at = ${mined?.time ?? null}, settled = t.settled AND ${r === null},
        counted = t.counted AND t.block_hash IS NOT DISTINCT FROM ${r?.blockHash ?? null}, succeeded = ${r ? r.status === 'success' : null},
        cost = ${r ? costOf(r).toString() : '0'}, sent_at = CASE WHEN ${r === null} AND t.block_number IS NOT NULL THEN NULL ELSE sent_at END
      FROM relay_jobs j WHERE j.id = t.job_id AND t.tx_hash = ${hash}
        AND (t.block_hash IS DISTINCT FROM ${r?.blockHash ?? null} OR t.succeeded IS DISTINCT FROM ${r ? r.status === 'success' : null} OR t.cost <> ${r ? costOf(r).toString() : '0'})
      RETURNING j.payout_id`;
    if (changed) touched.push(changed.payout_id);
  }
  return touched;
}

interface Answers {
  readonly clear: string[];
  readonly missing: string[];
}
/**
 * Asks the contract about payouts that the logs show nothing of, because logs can be incomplete: those whose signature has ended by this
 * final block, those it refuses to pay a second time, and after a pause every one that somebody could have sent, since the blocks of the
 * pause were read only once. It is asked at the newest block: "not paid" there means not paid in any block before it either, because the
 * contract never forgets a payment, and the final block is one of those. If it says "paid", the payout is searched for, away from this
 * loop: see `searchMissing`.
 */
async function askContract(app: App, line: Line, final: Block): Promise<Answers> {
  const clear: string[] = [];
  const missing: string[] = [];
  await each(await ending(app.sql, final.time), async (p) => {
    const paid = await contractSays(app, p, line.head);
    if (paid !== null) (paid ? missing : clear).push(p.id);
    if (paid) app.log.warn({ payout: p.id }, 'the contract says paid, but nothing was written down; searching the logs');
  });
  return { clear, missing };
}

/** What the contract said about a payout that the logs show, and at which block. */
interface Word extends OnContract {
  readonly paid: boolean | null;
  readonly at: Block;
}
/** The final block when the payout stands in one and the node still knows what the contract was like there. Else the newest one. */
async function wordOn(app: App, { line, final, p, landed }: { line: Line; final: Block; p: OnContract; landed: bigint }): Promise<Word> {
  const { firm, chainPayoutId } = p;
  const then = landed <= final.number ? await contractSays(app, p, final) : null;
  if (then !== null) return { firm, chainPayoutId, paid: then, at: final };
  return { firm, chainPayoutId, paid: await contractSays(app, p, line.head), at: line.head };
}
/** So many payouts at most in one round. The others have their turn in the next one. */
const WORDS = 100;
/**
 * For every payout that is new in the logs, and for those whose word is missing, was given at a block that is not there any more, or at one
 * that is not final yet although the payout's own block is.
 */
async function askForWords(
  app: App,
  { line, final, from, fresh }: { line: Line; final: Block; from: bigint; fresh: readonly Landing[] },
): Promise<Word[]> {
  const known = await app.sql<{ firm: Address; chainPayoutId: Hex; block: bigint; number: bigint | null; hash: Hex | null }[]>`
    SELECT f.wallet AS firm, p.chain_payout_id AS "chainPayoutId", g.block_number AS block, g.vouched_number AS number, g.vouched_hash AS hash
    FROM landings g JOIN payouts p ON p.id = g.payout_id JOIN firms f ON f.id = p.firm_id
    WHERE NOT p.final AND (g.vouched_number IS NULL OR g.vouched_number >= ${from}) ORDER BY random()`;
  await line.look(known.flatMap((k) => (k.number === null ? [] : [k.number])));
  const keyOfOne = (p: OnContract) => `${p.firm}:${p.chainPayoutId}`;
  const again = new Set(fresh.map(keyOfOne));
  const open = [
    ...fresh.map((l) => ({ p: l, block: l.blockNumber, had: false, stands: false })),
    ...known
      .filter((k) => !again.has(keyOfOne(k)))
      .map((k) => ({
        p: k,
        block: k.block,
        had: k.number !== null,
        stands: k.number !== null && line.has({ number: k.number, hash: sure(k.hash) }),
        at: k.number,
      }))
      .filter((k) => !k.stands || (k.block <= final.number && sure(k.at) > final.number)),
  ];
  const words = await each(open.slice(0, WORDS + fresh.length), async ({ p, block, stands }): Promise<Word | null> => {
    if (!stands) return wordOn(app, { line, final, p, landed: block });
    const paid = await contractSays(app, p, final);
    return paid === null ? null : { firm: p.firm, chainPayoutId: p.chainPayoutId, paid, at: final };
  });
  // A word from a block that is gone does not count any more, also when there was no time to ask again.
  const gone = open.slice(WORDS + fresh.length).filter((o) => o.had && !o.stands);
  return [
    ...words.filter((w) => w !== null),
    ...gone.map(({ p }) => ({ firm: p.firm, chainPayoutId: p.chainPayoutId, paid: null, at: final })),
  ];
}
/** Gives the payouts for which it is something new. */
async function storeWords(app: App, tx: Db, words: readonly Word[]): Promise<string[]> {
  const touched: string[] = [];
  for (const { firm, chainPayoutId, paid, at } of words) {
    if (paid === false)
      app.log.warn(
        { payout: chainPayoutId, at: at.number.toString() },
        'the logs show a payout and the contract says that it has not paid it',
      );
    const [changed] = await tx<{ id: string }[]>`
      UPDATE landings g SET vouched_number = ${paid ? at.number : null}, vouched_hash = ${paid ? at.hash : null}, disputed = ${paid === false}
      FROM payouts p JOIN firms f ON f.id = p.firm_id
      WHERE g.payout_id = p.id AND p.chain_payout_id = ${chainPayoutId} AND f.wallet = ${firm}
        AND (g.vouched_hash IS DISTINCT FROM ${paid ? at.hash : null} OR g.disputed <> ${paid === false}) RETURNING p.id`;
    if (changed) touched.push(changed.id);
  }
  return touched;
}

/**
 * One step: these blocks, our transactions and the clock change together with every state that follows from them, or not at all.
 * `new`: blocks our copy did not have, or has to read again because they are young. `final`: blocks it has, once more, now that nothing can
 * replace them. `both`: we were away, and they are final already.
 */
async function step(
  app: App,
  { line, seen, from, read, kind }: { line: Line; seen: Cursor; from: bigint; read: Read; kind: 'new' | 'final' | 'both' },
): Promise<Cursor | null> {
  const { chain, settings } = app;
  const to = read.end.number;
  const final = kind === 'new' ? null : read.end;
  // Young blocks are read again in every round, and that can take several steps. Our picture does not go back for it: as long as our newest
  // block is on the line, everything we have up to it stays.
  const stays = kind === 'new' && to < seen.head.number && (await line.at(seen.head.number)) === seen.head.hash;
  const head = kind === 'final' || stays ? seen.head : read.end;
  const whole = kind === 'final' || stays ? seen.whole : line.endsAt(read.end);
  const certain = final ?? seen.final;
  const counted =
    final || stays ? (seen.counted > certain.number ? seen.counted : certain.number) : await oldEnough(app, { line, final: certain, head });
  const receipts = await readReceipts(app, { line, from, end: head });
  // What our own transactions paid counts as well as what the node listed.
  const hashes = new Set(read.landings.map((l) => l.txHash));
  const inRange = [...receipts.values()]
    .flatMap((m) => (m === null ? [] : [m.receipt]))
    .filter((r) => r.blockNumber >= from && r.blockNumber <= to && !hashes.has(r.transactionHash));
  const own = (await each(inRange, (r) => chain.landingsIn(r))).flat();
  const shown = [...read.landings, ...own];
  const fresh = await notKnown(app, { line, from, to, landings: shown });
  const stored = await app.sql<{ block_number: bigint }[]>`SELECT DISTINCT block_number FROM landings WHERE block_number >= ${from}`;
  await line.look(stored.map((s) => s.block_number));

  const words = await askForWords(app, { line, final: certain, from, fresh });
  // Only when we have read everything up to the newest block. Before that a payment we have not come to yet would look like a missing one.
  const answers = line.endsAt(head) ? await askContract(app, line, certain) : { clear: [], missing: [] };
  const accounts = line.endsAt(head) ? await readAccounts(app, line, certain) : [];

  if (fresh.length > 0) stopPoint('scan.read');
  let became: Awaited<ReturnType<typeof settle>> = [];
  const next = await transact(app.sql, async (tx) => {
    // Only from where we started reading, so two servers never write over each other.
    const now = await readCursor(tx, true);
    if (now === null || now.stopped !== null || now.head.hash !== seen.head.hash || now.final.hash !== seen.final.hash) return null;
    // Before the payouts, as the relayer locks them.
    for (const { address, seen: at } of accounts)
      await tx`
        UPDATE relayer_accounts SET seen_count = ${at?.count ?? null}, seen_number = ${at?.at.number ?? null}, seen_hash = ${at?.at.hash ?? null}
        WHERE address = ${address}`;
    // A payment goes when its block is not on the line any more, and for no other reason.
    const blocks = await tx<{ number: bigint; hash: Hex }[]>`
      SELECT DISTINCT block_number AS number, block_hash AS hash FROM landings WHERE block_number >= ${from}`;
    const unknown = blocks.find((b) => !line.knows(b.number));
    if (unknown) throw new Error(`payout_desk.other_branch: block ${unknown.number} could not be looked up; this round is thrown away`);
    const gone = await tx<{ payout_id: string }[]>`
      DELETE FROM landings WHERE block_hash = ANY(${blocks.filter((b) => !line.has(b)).map((b) => b.hash)}) RETURNING payout_id`;
    const touched = new Set([...gone.map((g) => g.payout_id), ...answers.clear, ...answers.missing]);
    for (const l of fresh) {
      const id = await storeLanding(app, tx, l);
      if (id !== null) touched.add(id);
    }
    for (const id of await storeWords(app, tx, words)) touched.add(id);
    for (const id of await storeReceipts(tx, receipts)) touched.add(id);
    await writeCursor(tx, chain.contract, { head, counted, final: certain, whole });
    if (kind === 'both') await tx`UPDATE scan_cursor SET read_once = ${certain.time} WHERE chain_id = ${CHAIN.id}`;
    if (whole) await tx`UPDATE relay_transactions SET counted = true WHERE NOT settled AND NOT counted AND block_number <= ${counted}`;
    // Over for good: it stands in a final block, or one of ours with the same number or a later one does.
    await tx`
      UPDATE relay_transactions t SET settled = true, ended_at = ${certain.time}, counted = t.block_number IS NOT NULL WHERE NOT t.settled AND (t.block_number <= ${certain.number} OR (t.block_number IS NULL AND EXISTS (
        SELECT 1 FROM relay_transactions o
        WHERE o.relayer = t.relayer AND o.relayer_nonce >= t.relayer_nonce AND o.block_number <= ${certain.number})))`;
    for (const { address, used } of accounts) {
      if (used === null) continue;
      const taken = await tx`
        UPDATE relay_transactions SET settled = true, ended_at = ${certain.time}
        WHERE relayer = ${address} AND NOT settled AND block_number IS NULL AND relayer_nonce < ${used} RETURNING tx_hash`;
      if (taken.length === 0) continue;
      app.numberTaken = true;
      app.log.warn(
        { relayer: address },
        "payout_desk.relayer_account_shared: another program has used a number of the relayer's account. Give this service an account of its own",
      );
    }
    // The day in which they are still asked for is over. That is said once, because from now on nobody here looks for them.
    const done = await tx<{ hash: Hex; number: bigint; known: boolean }[]>`
      UPDATE relay_transactions t SET ended_at = NULL WHERE block_number IS NULL AND ended_at <= ${head.time - DAY}
      RETURNING tx_hash AS hash, relayer_nonce AS number, EXISTS (SELECT 1 FROM relay_transactions o
        WHERE o.relayer = t.relayer AND o.relayer_nonce = t.relayer_nonce AND o.block_number IS NOT NULL) AS known`;
    for (const { hash, number } of done.filter((d) => !d.known))
      app.log.warn(
        { transaction: hash, number: number.toString() },
        'payout_desk.transaction_not_found: the number of this transaction of ours is used up, and for a day the node showed no receipt for it. It is not asked for again. If it did land, its fee is not counted; please look it up',
      );
    // It was no other program: ours was in a block all the time.
    if (app.numberTaken) {
      const [other] = await tx`
        SELECT 1 FROM relay_transactions t WHERE settled AND NOT EXISTS (
          SELECT 1 FROM relay_transactions o WHERE o.relayer = t.relayer AND o.relayer_nonce = t.relayer_nonce AND o.block_number IS NOT NULL)`;
      if (!other) app.numberTaken = false;
    }
    // One that failed on the chain costs us gas every time, so its job waits longer after each failure.
    await tx`
      WITH failed AS (
        UPDATE relay_transactions t SET noted = true FROM relay_status s
        WHERE s.tx_hash = t.tx_hash AND s.status = 'reverted' AND NOT t.noted AND NOT t.empty RETURNING t.job_id
      )
      UPDATE relay_jobs j SET refusal = 'transaction_failed', tries = tries + 1,
        next_try_at = now() + least(${settings.relayRetrySeconds} * power(2, least(tries, 12)), 300) * interval '1 second'
      FROM failed WHERE j.id = failed.job_id`;
    await tx`UPDATE payouts SET clear_until = ${certain.time} WHERE id = ANY(${answers.clear}::uuid[]) AND search_from IS NULL`;
    await tx`
      UPDATE payouts p SET search_from = (SELECT min(requested_block) FROM payout_versions WHERE payout_id = p.id), search_after = now()
      WHERE id = ANY(${answers.missing}::uuid[]) AND NOT EXISTS (SELECT 1 FROM landings WHERE payout_id = p.id)`;
    // For these the clock alone can change something: the block they are in gets deeper, a transaction of ours is counted as failed or
    // replaced, or their time is over. After a reorganisation the clock can stand earlier, and then it is not over any more.
    const waiting = await tx<{ id: string }[]>`
      SELECT p.id FROM payouts p JOIN landings g ON g.payout_id = p.id
      WHERE NOT p.final AND g.block_number <= ${certain.number} OR (p.state = 'seen' AND g.block_number <= ${counted})
      UNION SELECT id FROM payouts WHERE state = 'sending' OR unsettled
      UNION SELECT p.id FROM payouts p JOIN payout_versions v ON v.payout_id = p.id AND v.version = p.version
      WHERE p.state IN ('awaiting_approval', 'approved')
        AND (v.valid_before <= ${head.time}) IS DISTINCT FROM coalesce(p.waiting_for IN ('time_is_over', 'earlier_approval_open'), false)`;
    became = await settle(app, tx, { ids: [...new Set([...touched, ...waiting.map((r) => r.id)])] });
    if (fresh.length > 0) stopPoint('scan.written');
    return { head, counted, final: certain, whole };
  });
  if (next === null) return null;
  if (became.some((b) => b.state === 'seen')) stopPoint('scan.seen');
  if (became.some((b) => b.state === 'paid' && !b.final)) stopPoint('scan.confirmed');
  if (became.some((b) => b.state === 'paid' && b.final)) stopPoint('scan.final');
  return next;
}

/** The newest blocks of our rounds since the final one, the newest first, and looked up on the line all at once. */
async function checkpoints(app: App, line: Line): Promise<Array<{ block_number: bigint; block_hash: Hex; block_time: bigint }>> {
  const rows = await app.sql<{ block_number: bigint; block_hash: Hex; block_time: bigint }[]>`
    SELECT block_number, block_hash, block_time FROM scan_checkpoints WHERE chain_id = ${CHAIN.id} ORDER BY block_number DESC`;
  await line.look(rows.map((r) => r.block_number));
  return [...rows];
}

/**
 * The newest block that is old enough to say "paid", as far as we know one: that of an earlier round, or after a pause one that is looked
 * up. Never one that is too young, and our final one when there is nothing better. Blocks do not all take the same time, so only the
 * blocks' own time counts.
 */
async function oldEnough(app: App, { line, final, head }: { line: Line; final: Block; head: Block }): Promise<bigint> {
  const wait = BigInt(app.settings.paidAfterSeconds);
  const until = head.time - wait;
  let best: { number: bigint; time: bigint } = final;
  for (const r of await checkpoints(app, line))
    if (
      r.block_time <= until &&
      r.block_number <= head.number &&
      r.block_number > best.number &&
      line.has({ number: r.block_number, hash: r.block_hash })
    ) {
      best = { number: r.block_number, time: r.block_time };
      break;
    }
  // Two guesses are enough: a block that is a little too old only means that we say "paid" a little later.
  const seconds = head.time - final.time;
  for (
    let back = seconds > 0n ? ((head.number - final.number) * wait) / seconds + 1n : 0n, tries = 0;
    tries < 2 && until - best.time > wait;
    tries++, back *= 2n
  ) {
    const number = head.number - back;
    if (back <= 0n || number <= best.number) break;
    const block = await app.chain.block(number);
    if (block !== null && block.time <= until && (await line.at(number)) === block.hash) best = block;
  }
  return best.number;
}

/** The newest block we remember that is still there and old enough not to be read again. Null when the node cannot say. */
async function lastCommon(app: App, line: Line, seen: Cursor): Promise<bigint | null> {
  const rows = await checkpoints(app, line);
  const young = line.head.time - BigInt(app.settings.paidAfterSeconds);
  let unknown = false;
  for (const row of rows) {
    const now = await line.at(row.block_number);
    if (now === null) {
      unknown = true;
      continue;
    }
    if (now !== row.block_hash) {
      unknown = false;
      continue;
    }
    // It has all our blocks but the newest: then this node is behind, and there is nothing to learn from it now.
    if (unknown) return null;
    // Every block before one that is still there is still there as well.
    const base = rows.find((r) => r.block_number <= row.block_number && r.block_time < young);
    return base?.block_number ?? seen.final.number;
  }
  return null;
}

/**
 * Makes the line for this round: from our own final block to the newest one, however long we were away. Null when it is not whole, and
 * then nothing may be done.
 */
async function proven(app: App, { seen, head, shown }: { seen: Cursor; head: Header; shown: Block }): Promise<Line | null> {
  if (head.number - seen.final.number > WORTH_SAYING)
    app.log.info(
      { from: seen.final.number.toString(), to: head.number.toString() },
      'a long way to the newest block; nothing is sent until it is proven',
    );
  const line = await app.lines.prove(seen.final, head, [shown.number]);
  if (line === 'unknown') return null;
  if (line !== 'other') {
    app.strayHeads = 0;
    return line;
  }
  if (app.strayHeads++ === 0) app.strayedSince = Date.now();
  app.log.warn({ head: head.hash, final: seen.final.hash, times: app.strayHeads }, 'the newest block does not come after our final one');
  if (app.strayHeads < TOO_OFTEN || Date.now() - app.strayedSince < TOO_LONG_MS) return null;
  // This must not happen, and nothing we could do on our own would be right: references may have been freed because of that block.
  app.stopped = `payout_desk.final_block_replaced: block ${seen.final.number} was final and is gone. Everything stands still until a person has looked.`;
  // For every server, and after a restart as well.
  await app.sql`UPDATE scan_cursor SET stopped = ${app.stopped} WHERE chain_id = ${CHAIN.id}`;
  throw new Error(app.stopped);
}

/**
 * Whether we believe that this block is final: it is on the line, and old enough by the blocks' own time. One node alone says so, and
 * because of it references become free and people can be paid again. Both times are part of what the hashes on the line stand for. Never
 * younger than what we count as paid either.
 */
const isFinal = (app: App, line: Line, shown: Block): boolean =>
  line.has(shown) && line.head.time - shown.time >= BigInt(Math.max(app.settings.finalSeconds, app.settings.paidAfterSeconds));

/** Our copy goes up to this block. When that is the newest one by a real clock as well, we are up to date. */
function upTo(app: App, head: Block): string | null {
  app.synced = !isOld(head);
  if (!app.synced) return `the newest block, ${head.number}, is more than two minutes old`;
  app.syncedAt = Date.now();
  return null;
}
const NOT_WHOLE = 'the node did not give all the blocks and logs, or another server of ours was faster';

/** What was paid through another contract would look unpaid here, and could be paid a second time. */
export function sameContract(stored: { contract: string }, contract: string): void {
  if (stored.contract !== contract)
    throw new Error(`payout_desk.contract_changed: this database belongs to the contract at ${stored.contract}, not ${contract}`);
}

/** Reads the blocks of our copy up to this one once more, now that they are final. Null when it could not be done. */
async function finish(app: App, { line, seen, upTo }: { line: Line; seen: Cursor; upTo: bigint }): Promise<Cursor | null> {
  let now = seen;
  while (now.final.number < upTo && now.final.number < now.head.number) {
    const from = now.final.number + 1n;
    const read = await readBlocks(app, { line, from, to: upTo < now.head.number ? upTo : now.head.number });
    const next = read && (await step(app, { line, seen: now, from, read, kind: 'final' }));
    if (!next) return null;
    now = next;
  }
  return now;
}

/** So that a desk that stands still says why, and one with a node that is often a block behind does not fill its log. */
const SAY_EVERY_MS = 60_000;
/** One round. Afterwards our copy goes up to the newest block, or `synced` says that it does not. */
export async function readChain(app: App): Promise<void> {
  // What the node says in an error can have its address in it, and that can be a secret. The log has it, and `/ready` does not.
  app.why = 'the node did not answer, or not in a way that could be used; the log says more';
  const why = await round(app);
  app.why = why;
  if (why === null || Date.now() - app.saidAt < SAY_EVERY_MS) return;
  app.saidAt = Date.now();
  app.log.info({ why }, 'this round of reading the chain could not be used; it is tried again, and said once a minute at most');
}
/** Null when our copy goes up to the newest block now. Otherwise the reason. */
async function round(app: App): Promise<string | null> {
  const { chain } = app;
  const started = Date.now();
  let seen: Cursor | null;
  const stored = await readCursor(app.sql);
  // Only a person takes this away, and it is the same for every server.
  app.stopped = stored?.stopped ?? null;
  if (app.stopped !== null) {
    app.synced = false;
    return app.stopped;
  }
  const [head, shown] = await Promise.all([chain.latest(), chain.finalized()]);
  if (stored === null) {
    // Before the first payout. Where we begin cannot hide a payment: a payout gets its number on the chain when it is made, at random, so
    // nothing before this block can be ours, on whichever branch. If it is not on the chain after all, no later round gets a line that
    // starts at it, and nothing is ever sent. Both answers must still fit together, so that one odd node does not end us in that way.
    const first = await app.lines.prove(shown, head);
    if (typeof first === 'string' || !isFinal(app, first, shown))
      throw new Error(
        'payout_desk.no_first_block: the newest block does not come after the final one, or that one is too young; the node may be changing branches',
      );
    await transact(app.sql, (tx) => writeCursor(tx, chain.contract, { head: shown, counted: shown.number, final: shown, whole: true }));
    return null;
  }
  sameContract(stored, chain.contract);
  seen = stored;
  // One good answer ends the doubt.
  if (seen.head.hash === head.hash || app.lines.now?.has(head)) app.strayHeads = 0;
  // Not when the last round ended between two steps: then the same blocks are read again until our picture is whole. And not when this
  // server has no line yet: one that has just started finds the block its predecessor had read, and without a line it can send nothing.
  if (seen.whole && app.lines.now !== null && seen.head.hash === head.hash && shown.number <= seen.final.number) {
    return upTo(app, head);
  }
  app.synced = false;
  // Our picture only moves forward. A block that is older than ours, or beside it, is no news: one of the two branches will be longer soon.
  if (seen.head.hash !== head.hash && head.number <= seen.head.number)
    return `the node's newest block is ${head.number}, and we have read up to ${seen.head.number}`;

  const line = await proven(app, { seen, head, shown });
  if (line === null) return `it is not proven that block ${head.number} comes after our final one, ${seen.final.number}`;
  // What a node calls final may be on a branch of its own, be older than ours, or not be final yet. Then nothing becomes final now.
  const final = shown.number > seen.final.number && isFinal(app, line, shown) ? shown : seen.final;
  const base = await lastCommon(app, line, seen);
  if (base === null) return `the node could not say which of our blocks are still there, up to ${seen.head.number}`;

  let from = base + 1n;
  // We were away for longer than a block needs to become final, and what we had is still there. Then what we had becomes final first, and
  // the blocks after it are read once and not twice, up to the final one.
  if (final.number > seen.head.number && base === seen.head.number) {
    seen = await finish(app, { line, seen, upTo: seen.head.number });
    for (; seen !== null && from <= final.number; from = seen.head.number + 1n) {
      const read = await readBlocks(app, { line, from, to: final.number });
      seen = read && (await step(app, { line, seen, from, read, kind: 'both' }));
      if (seen === null) return NOT_WHOLE;
      app.log.info({ upTo: seen.head.number.toString(), of: head.number.toString() }, 'reading what happened while we were away');
    }
    if (seen === null) return NOT_WHOLE;
  }
  while (from <= head.number) {
    const read = await readBlocks(app, { line, from, to: head.number });
    seen = read && (await step(app, { line, seen, from, read, kind: 'new' }));
    if (!read || !seen) return NOT_WHOLE;
    from = read.end.number + 1n;
  }
  seen = await finish(app, { line, seen, upTo: final.number });
  if (seen === null) return NOT_WHOLE;
  app.head = seen.head.number;
  return Date.now() - started < LONG_ROUND_MS ? upTo(app, seen.head) : 'it took longer than a minute, so its end is old already';
}

/**
 * The newest line, when our newest block is on it. The other loop makes a new one in every round, long before it writes down how far it has
 * come, so the line nearly always goes on beyond our newest block. Null when that one is on another branch, or nobody can say.
 */
async function ourLine(app: App, head: Block): Promise<Line | null> {
  const line = app.lines.now;
  return line !== null && (await line.at(head.number)) === head.hash ? line : null;
}

/**
 * Whether what a search has learnt may be written down now. The other loop goes on all the time, and with five blocks a second our newest
 * block is hardly ever the one the search began with. So it need not be the same one: the blocks it is about have to be on the newest line,
 * and that line has to have our newest block as well. Locks the cursor for the rest of `tx`.
 */
async function stillTrue(
  app: App,
  { tx, id, about }: { tx: Db; id: string; about: readonly Pick<Block, 'number' | 'hash'>[] },
): Promise<boolean> {
  const now = await readCursor(tx, true);
  const line = app.lines.now;
  if (now === null || now.stopped !== null || line === null || ![now.head, ...about].every((b) => line.has(b))) return false;
  // The other loop can have found it by now.
  return (await tx`SELECT 1 FROM payouts WHERE id = ${id} AND search_from IS NOT NULL FOR UPDATE`).length > 0;
}

/**
 * Looks for payouts that the contract has paid and that we have no record of, a few ranges of logs at a time. It has a loop of its own,
 * so that it holds up nobody.
 */
export async function searchMissing(app: App): Promise<void> {
  const cursor = await readCursor(app.sql);
  if (cursor === null || app.stopped !== null) return;
  const { head, final } = cursor;
  const [p] = await app.sql<(Unsure & { from: bigint; said: boolean })[]>`
    SELECT p.id, f.wallet AS firm, p.chain_payout_id AS "chainPayoutId", p.search_from AS from,
      coalesce(p.not_found_at > now() - interval '1 day', false) AS said
    FROM payouts p JOIN firms f ON f.id = p.firm_id WHERE p.search_from IS NOT NULL AND p.search_after <= now()
    ORDER BY p.search_after LIMIT 1`;
  if (!p) return;
  // Whatever happens below, the others come first next time.
  await app.sql`UPDATE payouts SET search_after = now() + ${SEARCH_WAIT_SECONDS} * interval '1 second' WHERE id = ${p.id}`;
  const size = BigInt(app.chain.logRange);
  let from = p.from;
  for (let left = SEARCH_STEPS; left > 0n && from <= head.number; left--, from += size) {
    const last = from + size - 1n;
    const range = await app.chain.readRange(from, last < head.number ? last : head.number, {
      ours: async (all) => all.map(() => true),
      only: p,
    });
    if (range === null) return;
    const found = range.find((l) => l.firm === p.firm && l.chainPayoutId === p.chainPayoutId);
    if (!found) continue;
    const line = await ourLine(app, head);
    if (line === null) return;
    await onLine(line, { number: found.blockNumber, hash: found.blockHash, what: found.txHash });
    const word = await wordOn(app, { line, final, p, landed: found.blockNumber });
    app.log.warn({ payout: p.id }, 'a payout was missing from the logs; it was found and read again');
    await transact(app.sql, async (tx) => {
      if (!(await stillTrue(app, { tx, id: p.id, about: [{ number: found.blockNumber, hash: found.blockHash }, word.at] }))) return;
      await storeLanding(app, tx, found);
      await storeWords(app, tx, [word]);
      await settle(app, tx, { ids: [p.id] });
    });
    return;
  }
  // At the newest block there is now: what is not paid there was not paid in any block before it.
  const newest = from > head.number ? (await ourLine(app, head))?.head : undefined;
  const paid = newest ? await contractSays(app, p, newest) : null;
  // No answer is no reason to look anywhere else.
  if (from > head.number && paid === null) return;
  if (newest && paid === false) {
    // It had landed, and the chain has dropped it since. There is nothing to look for any more, and it may be sent again.
    await transact(app.sql, async (tx) => {
      if (!(await stillTrue(app, { tx, id: p.id, about: [newest] }))) return;
      await tx`UPDATE payouts SET search_from = NULL, not_found_at = NULL WHERE id = ${p.id}`;
      await settle(app, tx, { ids: [p.id] });
    });
    return;
  }
  if (from <= head.number) {
    await app.sql`UPDATE payouts SET search_from = ${from} WHERE id = ${p.id} AND search_from IS NOT NULL`;
    return;
  }
  // At the end without a find, and the contract has paid it. This may never end by itself, so a person has to know: at once, and once a day.
  if (!p.said)
    app.log.warn(
      { payout: p.id, firm: p.firm, chainPayoutId: p.chainPayoutId, contract: app.chain.contract },
      'payout_desk.payment_not_found: the contract has paid this payout, and the logs of the node do not show the payment anywhere. Do not pay its people again. Set PAYOUT_DESK_RPC_URL to another node and start again: the search goes on by itself and writes the payment down when a node shows it. Until then /ready says no',
    );
  // Once more from the start, and from further back: the logs were wrong, or it landed before it was asked for. The number is made with the
  // payout, so it cannot be on the chain long before that.
  await transact(app.sql, async (tx) => {
    const [still] = await tx`
      UPDATE payouts p SET not_found_at = CASE WHEN ${p.said} THEN not_found_at ELSE now() END,
        search_from = (SELECT greatest(min(requested_block) - 200000, 0) FROM payout_versions WHERE payout_id = p.id)
      WHERE id = ${p.id} AND search_from IS NOT NULL RETURNING id`;
    if (still) await settle(app, tx, { ids: [p.id] });
  });
}

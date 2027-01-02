import { zeroHash, type Address, type Hex } from 'viem';
import { must } from '../must.js';
import type { App } from '../app.js';
import { digestInUid, onTheWire, orderUid } from '../cow/order.js';
import { endOf, planId, readTerms } from '../cow/plan.js';
import { stopPoint } from '../stop-point.js';
import { transact, type Db } from '../store/db.js';
import type { Block, ChainEvent, Header } from './chain.js';
import { Reports, type Asked, type Read } from './reports.js';
import { CHAIN, FINAL_SECONDS } from './network.js';
import { blockFromAny, firstBlock, wayTo, type Headers, type Way } from './way.js';

/** Blocks read again on every pass, so that a node that has a block but not yet what happened in it cannot hide that. */
const OVERLAP = 10n;
/** Blocks written down together, so that a long way is not lost when it stops halfway. */
const CHUNK = 100;
/** Blocks whose reports are read before the first of them is written down. */
const STRETCH = 1_000;
const CHECKPOINTS_KEPT = 20_000n;
const MAX_BLOCK = 2n ** 63n - 1n;

interface CursorRow {
  block_number: bigint;
  block_hash: Hex;
  block_time: bigint;
}
const asBlock = (r: CursorRow): Block => ({ number: r.block_number, hash: r.block_hash, time: r.block_time });

/** How far our copy of the chain goes. `final`: the newest block of it that the network can no longer replace. */
export interface Cursor extends Block {
  readonly final: bigint;
  /** What time it was at that block. Zero as long as there is none. */
  readonly finalTime: bigint;
}
export async function readCursor(db: Db): Promise<Cursor | null> {
  const [row] = await db<(CursorRow & { final_number: bigint; final_time: bigint })[]>`
    SELECT c.block_number, c.block_hash, c.block_time, c.final_number, COALESCE(f.block_time, 0) AS final_time
    FROM scan_cursor c LEFT JOIN scan_checkpoints f ON f.block_number = c.final_number WHERE c.chain_id = ${CHAIN.id}`;
  return row ? { ...asBlock(row), final: row.final_number, finalTime: row.final_time } : null;
}

/** The hashes of blocks that we have counted. Each was named by the one after it, up to the newest. */
export async function hashesOf(db: Db, numbers: readonly bigint[]): Promise<ReadonlyMap<bigint, Hex>> {
  const rows = await db<{ block_number: bigint; block_hash: Hex }[]>`
    SELECT block_number, block_hash FROM scan_checkpoints WHERE block_number = ANY(${numbers.map(String)}::bigint[])`;
  return new Map(rows.map((r) => [r.block_number, r.block_hash]));
}

/** What was read on a way that is not walked yet. */
const walked = new WeakMap<App, Headers>();
function kept(app: App): Headers {
  const now = walked.get(app) ?? new Map();
  walked.set(app, now);
  return now;
}

/** The way from the newest block we have counted, or from the last one before the chain changed, up to `top`. */
export async function wayUp(app: App, cursor: Block, top: Header): Promise<Way | null> {
  const [oldest] = await app.sql<{ n: bigint | null }[]>`SELECT min(block_number) AS n FROM scan_checkpoints`;
  return wayTo(app.chain, {
    top,
    cursor: cursor.number,
    lowest: oldest?.n ?? cursor.number,
    known: (numbers) => hashesOf(app.sql, numbers),
    kept: kept(app),
  });
}

/** Blocks between our copy and the newest one that are walked for a question of the moment. */
const MOST_AHEAD = 100n;
/** Whether a block comes after the final one of our copy, parent by parent. */
export async function follows(app: App, head: Header): Promise<boolean> {
  const cursor = await readCursor(app.sql);
  if (cursor === null || head.number - cursor.number > MOST_AHEAD) return false;
  const way = await wayUp(app, cursor, head);
  return way !== null && way.base >= cursor.final;
}

/** Runs `work` only while the cursor still stands where we started reading, so two servers never apply the same range twice. */
async function move(
  app: App,
  { from, blocks, work }: { from: Block; blocks: readonly Block[]; work: (tx: Db) => Promise<void> },
): Promise<boolean> {
  const to = must(blocks.at(-1), 'the last block of a stretch');
  return transact(app.sql, async (tx) => {
    const [row] = await tx<CursorRow[]>`SELECT * FROM scan_cursor WHERE chain_id = ${CHAIN.id} FOR UPDATE`;
    if (!row || row.block_number !== from.number || row.block_hash !== from.hash) return false;
    await work(tx);
    await tx`UPDATE scan_cursor SET block_number = ${to.number}, block_hash = ${to.hash}, block_time = ${to.time} WHERE chain_id = ${CHAIN.id}`;
    await tx`
      INSERT INTO scan_checkpoints (block_number, block_hash, block_time)
      SELECT * FROM unnest(${blocks.map((b) => String(b.number))}::bigint[], ${blocks.map((b) => b.hash)}::text[], ${blocks.map((b) => String(b.time))}::bigint[])
      ON CONFLICT (block_number) DO UPDATE SET block_hash = excluded.block_hash, block_time = excluded.block_time`;
    // A block in doubt stays, with the one before it, until somebody has told everything in it.
    await tx`
      DELETE FROM scan_checkpoints WHERE block_number < ${to.number - CHECKPOINTS_KEPT}
        AND block_number < COALESCE((SELECT min(block_number) - 1 FROM doubtful_blocks), ${to.number})`;
    return true;
  });
}

/** Applying the same event again changes nothing: every table has the chain's own number as its key. */
async function apply(app: App, tx: Db, e: ChainEvent): Promise<void> {
  switch (e.kind) {
    case 'created': {
      const terms = readTerms(e.params, app.settings.repeatOrders);
      // Ours pay the wallet that the account belongs to, and nobody else.
      if (terms === null || (await app.chain.accountOf(terms.receiver)) !== e.account) {
        await tx`
          INSERT INTO elsewhere (account, plan, handler, salt, block_number, tx_hash)
          VALUES (${e.account}, ${planId(e.params)}, ${e.params.handler}, ${e.params.salt}, ${e.block}, ${e.tx}) ON CONFLICT DO NOTHING`;
        return;
      }
      await tx`
        INSERT INTO plans (account, plan, handler, salt, static_input, ends_at, block_number, tx_hash)
        VALUES (${e.account}, ${planId(e.params)}, ${e.params.handler}, ${e.params.salt}, ${e.params.staticInput}, ${endOf(terms)}, ${e.block}, ${e.tx})
        ON CONFLICT (account, plan) DO UPDATE SET made_again = excluded.block_number
        WHERE excluded.block_number > GREATEST(plans.block_number, plans.made_again)`;
      return;
    }
    case 'registered':
      await tx`
        INSERT INTO schedules (schedule, epoch, account, wallet, plan, block_number)
        VALUES (${e.schedule}, ${e.epoch.toString()}, ${e.account}, ${e.wallet}, ${e.plan}, ${e.block})
        ON CONFLICT DO NOTHING`;
      return;
    case 'revoked':
      // Only what was registered before it: blocks are read more than once, and the same schedule can start again later.
      await tx`
        UPDATE schedules SET revoked_block = ${e.block}
        WHERE schedule = ${e.schedule} AND revoked_block IS NULL AND block_number <= ${e.block}
          AND epoch = (SELECT min(epoch) FROM schedules WHERE schedule = ${e.schedule} AND revoked_block IS NULL)
          AND NOT EXISTS (SELECT 1 FROM schedules WHERE schedule = ${e.schedule} AND revoked_block = ${e.block})`;
      return;
    case 'pulled':
      await tx`
        INSERT INTO fundings (schedule, digest, units, block_number, block_time, tx_hash)
        SELECT ${e.schedule}, ${e.digest}, ${e.units.toString()}, ${e.block}, ${e.time}, ${e.tx}
        WHERE EXISTS (SELECT 1 FROM schedules s JOIN plans p ON p.account = s.account AND p.plan = s.plan WHERE s.schedule = ${e.schedule})
        ON CONFLICT DO NOTHING`;
      return;
    case 'trade':
      await tx`
        INSERT INTO fills (uid, digest, owner, sell_token, buy_token, sold, bought, block_number, block_time, tx_hash, log_index)
        SELECT ${e.uid}, ${digestInUid(e.uid)}, ${e.owner}, ${e.sellToken}, ${e.buyToken}, ${e.sold.toString()}, ${e.bought.toString()}, ${e.block}, ${e.time}, ${e.tx}, ${e.logIndex}
        WHERE EXISTS (SELECT 1 FROM signed_orders WHERE uid = ${e.uid}) OR EXISTS (SELECT 1 FROM plans WHERE account = ${e.owner})
          OR EXISTS (SELECT 1 FROM elsewhere WHERE account = ${e.owner})
        ON CONFLICT DO NOTHING`;
      return;
    case 'invalidated':
      await tx`
        INSERT INTO invalidated (uid, block_number, block_time)
        SELECT ${e.uid}, ${e.block}, ${e.time} WHERE EXISTS (SELECT 1 FROM signed_orders WHERE uid = ${e.uid})
        ON CONFLICT DO NOTHING`;
  }
}

/** What counts only for an order that we know. Told before its order, it would be lost. */
type Dependent = Extract<ChainEvent, { kind: 'revoked' | 'pulled' | 'trade' }>;
const isDependent = (e: ChainEvent): e is Dependent => e.kind === 'revoked' || e.kind === 'pulled' || e.kind === 'trade';
const WHOLE = new Set(['block', 'time', 'units', 'sold', 'bought']);
const written = (e: Dependent): string => JSON.stringify(e, (_, value: unknown) => (typeof value === 'bigint' ? value.toString() : value));
const readBack = (text: string): Dependent =>
  JSON.parse(text, (key, value: unknown) => (WHOLE.has(key) && typeof value === 'string' ? BigInt(value) : value)) as Dependent;

/**
 * Writes down what happened. What depends on an order is kept beside it as long as an older block is in doubt, because its order may stand in there. So
 * nobody has to be asked for it again, who may not have it any more by then.
 */
async function take(app: App, tx: Db, events: readonly ChainEvent[]): Promise<void> {
  for (const event of events) await apply(app, tx, event);
  const [doubt] = await tx<{ first: bigint | null }[]>`SELECT min(block_number) AS first FROM doubtful_blocks`;
  const first = doubt?.first ?? null;
  for (const e of first === null ? [] : events.filter(isDependent).filter((one) => one.block > first))
    await tx`INSERT INTO later_events (block_number, log_index, event) VALUES (${e.block}, ${e.logIndex}, ${written(e)}) ON CONFLICT DO NOTHING`;
}

/** The chain replaced blocks: forget what they said and go on from the last block that is still there. */
async function goBack(app: App, cursor: Cursor, to: bigint): Promise<void> {
  // What is final cannot be replaced. A node that says so is wrong, and nothing is forgotten for it.
  if (to < cursor.final)
    return app.log.warn({ to: to.toString(), final: cursor.final.toString() }, 'a node shows other blocks than the final ones');
  const [row] = await app.sql<CursorRow[]>`SELECT * FROM scan_checkpoints WHERE block_number = ${to}`;
  if (row === undefined) return;
  const keep = asBlock(row);
  app.log.warn({ from: cursor.number.toString(), backTo: to.toString() }, 'the chain replaced blocks that were already counted');
  await move(app, {
    from: cursor,
    blocks: [keep],
    work: async (tx) => {
      for (const table of [
        'plans',
        'elsewhere',
        'schedules',
        'fundings',
        'fills',
        'invalidated',
        'doubtful_blocks',
        'later_events',
        'scan_checkpoints',
      ])
        await tx`DELETE FROM ${app.sql(table)} WHERE block_number > ${to}`;
      await tx`UPDATE schedules SET revoked_block = NULL WHERE revoked_block > ${to}`;
      // An order that had run out may have time left again.
      await tx`UPDATE signed_orders SET state = 'open', note = NULL, next_try_at = now() WHERE state = 'expired' AND valid_to >= ${keep.time}`;
      await tx`UPDATE signed_orders SET untraded = false, next_try_at = now() WHERE valid_to >= ${keep.time}`;
    },
  });
}

const reports = new WeakMap<App, Reports>();
function reportsOf(app: App): Reports {
  const now = reports.get(app) ?? new Reports(app.chain, app.settings);
  reports.set(app, now);
  return now;
}
/** What happened in these blocks, and whether that is all. Nobody waits for the second question here. */
export const eventsOn = (app: App, blocks: readonly Asked[]): Promise<Read> => reportsOf(app).now(blocks);
/** The same for blocks that were read before. Whatever is new there is welcome. A block that gives no answer now is left as it was read. */
const eventsAgain = async (app: App, blocks: readonly Asked[]): Promise<ChainEvent[]> => {
  const answers = await Promise.all(blocks.map((b) => app.chain.eventsIn(b).catch(() => null)));
  return answers.flatMap((events) => events ?? []);
};

/**
 * Remembers the newest final block of our copy. It counts only when it is as old as a final block must be, and is one of the blocks we
 * have linked up to the newest: a node may be on another branch, or call its newest block final.
 */
async function noteFinal(app: App, cursor: Block): Promise<void> {
  const final = await app.chain.final();
  if (final.number > cursor.number || cursor.time - final.time < FINAL_SECONDS) return;
  await app.sql`
    UPDATE scan_cursor SET final_number = GREATEST(final_number, ${final.number})
    WHERE chain_id = ${CHAIN.id}
      AND EXISTS (SELECT 1 FROM scan_checkpoints WHERE block_number = ${final.number} AND block_hash = ${final.hash})`;
}
/** Seconds of the chain's time between two questions for the final block. */
const FINAL_EVERY = 60n;
const asking = new WeakMap<App, { at: bigint; answer: Promise<void> | null }>();
/** Asked by itself, one question at a time: a node that is slow with it must not hold up the reading. */
function askFinal(app: App, cursor: Block): void {
  const last = asking.get(app) ?? { at: 0n, answer: null };
  if (last.answer !== null || (cursor.time >= last.at && cursor.time - last.at < FINAL_EVERY)) return;
  const now: { at: bigint; answer: Promise<void> | null } = { at: cursor.time, answer: null };
  now.answer = noteFinal(app, cursor)
    // Not known yet. What is not settled stays that way, and is said so.
    .catch(() => undefined)
    .finally(() => (now.answer = null));
  asking.set(app, now);
}
/** For tests: when nothing is being asked any more. */
export const finalAnswered = (app: App): Promise<void> => asking.get(app)?.answer ?? Promise.resolve();

/** The block with this number below the newest one, reached parent by parent. */
async function linked(app: App, head: Header, number: bigint): Promise<Header | null> {
  let hash = head.parent;
  for (let at = head.number - 1n; ; at--) {
    const header = kept(app).get(hash) ?? (await blockFromAny(app.chain, hash));
    if (header === null || header.number !== at) return null;
    kept(app).set(hash, header);
    if (at === number) return header;
    hash = header.parent;
  }
}

/** `startBlock`: where to begin when nothing has been read yet. */
export async function scanOnce(app: App, startBlock: bigint | null): Promise<void> {
  const { chain, settings } = app;
  const cursor = await readCursor(app.sql);
  if (cursor === null && startBlock === null)
    throw new Error(
      'onchain_desk.start_block_unset: set ONCHAIN_DESK_START_BLOCK to a block before the first order, or orders made earlier would be unknown and their approvals overwritten',
    );
  const head = await chain.latest();
  const deepest = head.number - BigInt(settings.confirmations) + 1n;
  if (deepest < 0n) return;

  if (cursor === null) {
    // The base of everything after it, so no node is believed about it either.
    const start = await firstBlock(chain, { wanted: must(startBlock, 'the start block'), old: FINAL_SECONDS, read: kept(app) });
    if (start === null) return;
    // Both or neither: from a cursor whose block isn't written down, no way leads up. And two servers that start at once begin at one block.
    await transact(app.sql, async (tx) => {
      const ours = await tx`
        INSERT INTO scan_cursor (chain_id, block_number, block_hash, block_time) VALUES (${CHAIN.id}, ${start.number}, ${start.hash}, ${start.time})
        ON CONFLICT DO NOTHING RETURNING 1`;
      if (ours.length > 0)
        await tx`
          INSERT INTO scan_checkpoints (block_number, block_hash, block_time) VALUES (${start.number}, ${start.hash}, ${start.time})
          ON CONFLICT (block_number) DO UPDATE SET block_hash = excluded.block_hash, block_time = excluded.block_time`;
    });
    return;
  }
  // A node that is behind says nothing new. Nor does a branch that is still shorter than ours.
  if (deepest <= cursor.number) {
    kept(app).clear();
    return askFinal(app, cursor);
  }
  // After a long absence as well, the whole way is walked from the newest block down. A node may be on a dead branch, and show its own
  // blocks under every number in between.
  const top = deepest === head.number ? head : await linked(app, head, deepest);
  if (top === null) return;
  const way = await wayUp(app, cursor, top);
  if (way === null) return;
  if (way.base < cursor.number) return goBack(app, cursor, way.base);
  kept(app).clear();

  let from: Block = cursor;
  let read: Awaited<ReturnType<Reports['all']>> = { events: [], open: new Set() };
  for (let i = 0; i < way.blocks.length; i += CHUNK) {
    if (i % STRETCH === 0) read = await reportsOf(app).all(way.blocks.slice(i, i + STRETCH));
    const blocks = way.blocks.slice(i, i + CHUNK);
    const again =
      i > 0
        ? []
        : (
            await app.sql<
              CursorRow[]
            >`SELECT * FROM scan_checkpoints WHERE block_number > ${from.number - OVERLAP} AND block_number <= ${from.number}`
          ).map((row) => ({ ...asBlock(row), mayHold: true }));
    const first = must(blocks[0], 'the first block of a stretch');
    const to = must(blocks.at(-1), 'the last block of a stretch');
    const events = [...(await eventsAgain(app, again)), ...read.events.filter((e) => e.block >= first.number && e.block <= to.number)];
    if (events.length > 0) stopPoint('scan.read');
    const moved = await move(app, {
      from,
      blocks,
      work: async (tx) => {
        // First which blocks are in doubt: what comes after them in this stretch is kept as well.
        await doubt(
          app,
          tx,
          blocks.filter((b) => read.open.has(b.number)),
        );
        await take(app, tx, events);
        // An order whose time ran out in these blocks is looked at now, not when its turn comes.
        await tx`
        UPDATE signed_orders SET next_try_at = now()
        WHERE valid_to >= ${from.time} AND valid_to < ${to.time}`;
        if (events.length > 0) stopPoint('scan.written');
      },
    });
    if (!moved) return;
    from = to;
  }
  askFinal(app, from);
}

/**
 * A block in doubt showed nothing of ours, and whoever answered couldn't prove that this is all. It is asked again until somebody can: each time after twice
 * as long as before, up to a minute. A new order waits for it, so it isn't longer.
 */
const LONGEST_SECONDS = 60;
const askAfter = (app: App, asked: number): number =>
  Math.min(LONGEST_SECONDS, (app.settings.logsAgainMs / 1_000) * 2 ** Math.min(asked, 9));
/** The last block before the first one in doubt. Up to there everything is known. Undefined when no block is in doubt. */
export async function beforeDoubt(sql: Db): Promise<Pick<Block, 'number' | 'hash'> | undefined> {
  const [row] = await sql<{ number: bigint | null; hash: Hex | null }[]>`
    SELECT c.block_number AS number, c.block_hash AS hash FROM (SELECT min(block_number) AS first FROM doubtful_blocks) d
    LEFT JOIN LATERAL (SELECT * FROM scan_checkpoints WHERE block_number < d.first ORDER BY block_number DESC LIMIT 1) c ON true
    WHERE d.first IS NOT NULL`;
  return row && { number: row.number ?? 0n, hash: row.hash ?? zeroHash };
}
async function doubt(app: App, tx: Db, blocks: readonly Block[]): Promise<void> {
  if (blocks.length === 0) return;
  await tx`
    INSERT INTO doubtful_blocks (block_number, block_hash, block_time, next_ask_at)
    SELECT n, h, t, now() + make_interval(secs => ${askAfter(app, 0)})
    FROM unnest(${blocks.map((b) => String(b.number))}::bigint[], ${blocks.map((b) => b.hash)}::text[], ${blocks.map((b) => String(b.time))}::bigint[]) AS b(n, h, t)
    ON CONFLICT DO NOTHING`;
}
/**
 * A block in doubt has told everything in it. What came after it and depends on an order is counted now, out of what we kept, in the order it happened.
 * What counted already stays one: `apply` goes by the chain's own numbers.
 */
async function toldLate(app: App, tx: Db, { block, told }: { block: Block; told: readonly ChainEvent[] }): Promise<void> {
  const rows = await tx<
    { event: string }[]
  >`SELECT event FROM later_events WHERE block_number > ${block.number} ORDER BY block_number, log_index`;
  const later = rows.map((row) => readBack(row.event));
  // Which registration an ending belongs to follows from their order, so those that we can tell again are told anew.
  const schedules = new Set(told.flatMap((e) => (e.kind === 'registered' || e.kind === 'revoked' ? [e.schedule] : [])));
  for (const e of later)
    if (e.kind === 'revoked' && schedules.has(e.schedule))
      await tx`UPDATE schedules SET revoked_block = NULL WHERE schedule = ${e.schedule} AND revoked_block = ${e.block}`;
  await take(app, tx, told);
  for (const event of later) await apply(app, tx, event);
}
/** On the network for practice there is one node, and it forgets only blocks in which nothing happened. */
const forgotten = async (app: App, block: Block): Promise<boolean> =>
  app.practice !== null && (await app.chain.block(block.hash).catch(() => undefined)) === null;

/** Asks the blocks in doubt whose turn it is, the oldest first, and writes down what was left out before. */
export async function askDoubtful(app: App): Promise<void> {
  const rows = await app.sql<(CursorRow & { asked: number })[]>`
    SELECT d.* FROM doubtful_blocks d WHERE d.next_ask_at <= now() ORDER BY d.block_number LIMIT 20`;
  for (const row of rows) {
    const block = asBlock(row);
    // No answer is no "nothing": then it is asked again the next time round, and the others have their turn meanwhile.
    const events = await app.chain.eventsIn({ ...block, mayHold: true }).catch(() => null);
    const shown = events !== null && events.length > 0 ? events : await app.chain.everythingIn(block).catch(() => null);
    const all = shown ?? ((await forgotten(app, block)) ? [] : null);
    await transact(app.sql, async (tx) => {
      // Never beside a stretch that is being written down: what it keeps would come too late for this.
      await tx`SELECT 1 FROM scan_cursor WHERE chain_id = ${CHAIN.id} FOR UPDATE`;
      // The chain may have replaced it while we asked.
      const [still] = await tx`
        SELECT 1 FROM doubtful_blocks d JOIN scan_checkpoints c ON c.block_number = d.block_number AND c.block_hash = d.block_hash
        WHERE d.block_number = ${row.block_number} AND d.block_hash = ${row.block_hash} FOR UPDATE OF d`;
      if (still && all === null)
        return void (await tx`
          UPDATE doubtful_blocks SET asked = asked + 1, next_ask_at = now() + make_interval(secs => ${askAfter(app, row.asked + 1)})
          WHERE block_number = ${row.block_number}`);
      await tx`DELETE FROM doubtful_blocks WHERE block_number = ${row.block_number} AND block_hash = ${row.block_hash}`;
      if (still && all !== null && all.length > 0) await toldLate(app, tx, { block, told: all });
      await tx`DELETE FROM later_events WHERE block_number <= COALESCE((SELECT min(block_number) FROM doubtful_blocks), ${MAX_BLOCK})`;
    });
  }
}

/**
 * The contract says that an order traded or was made impossible, and nobody told us: looks for the report of it, and writes it down. A trade
 * goes before a cancellation, because the contract forgets the trade when its owner makes the order impossible afterwards.
 */
export async function findReport(
  app: App,
  { uid, owner, from, to }: { uid: Hex; owner: Address; from: bigint; to: bigint },
): Promise<boolean> {
  let cancelled: ChainEvent | undefined;
  for (let start = from; start <= to; start += BigInt(app.chain.logRange)) {
    const end = start + BigInt(app.chain.logRange) - 1n;
    const events = await app.chain.events(start, end < to ? end : to);
    const ours = (e: ChainEvent) => 'uid' in e && e.uid === uid && (e.kind === 'invalidated' || e.owner === owner);
    for (const block of new Set(events.filter(ours).map((e) => e.block))) {
      // Where it stands is only a hint. It counts when the block that we have linked under this number says so.
      const [row] = await app.sql<CursorRow[]>`SELECT * FROM scan_checkpoints WHERE block_number = ${block}`;
      if (row === undefined) continue;
      const proven = (await app.chain.eventsIn({ ...asBlock(row), mayHold: true })).filter(ours);
      const trade = proven.find((e) => e.kind === 'trade');
      cancelled ??= proven.find((e) => e.kind === 'invalidated');
      if (trade === undefined) continue;
      await transact(app.sql, (tx) => apply(app, tx, trade));
      return true;
    }
  }
  const last = cancelled;
  if (last === undefined) return false;
  await transact(app.sql, (tx) => apply(app, tx, last));
  return true;
}

const TRIES = 5;
/**
 * A trade out of an order account whose order was neither offered nor paid for by anybody we saw. The contract is asked, for each
 * order that fits, which order it gave at that time: only the same hash counts. Two orders can be alike in everything else.
 */
export async function matchTrades(app: App): Promise<void> {
  const rows = await app.sql<
    { uid: Hex; digest: Hex; owner: Address; sold: string; sell_token: string; buy_token: string; block_number: bigint }[]
  >`
    SELECT f.uid, f.digest, f.owner, f.sold::text AS sold, f.sell_token, f.buy_token, f.block_number FROM fills f
    WHERE f.looked_for < ${TRIES} AND EXISTS (SELECT 1 FROM plans p WHERE p.account = f.owner)
      AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.account = f.owner AND o.digest = f.digest)
      AND NOT EXISTS (SELECT 1 FROM fundings g JOIN schedules s ON s.schedule = g.schedule WHERE g.digest = f.digest AND s.account = f.owner)
    ORDER BY f.block_number DESC LIMIT 20`;
  for (const fill of rows) {
    const validTo = Number.parseInt(fill.uid.slice(-8), 16);
    const plans = await app.sql<{ plan: Hex; handler: Address; salt: Hex; static_input: Hex }[]>`
      SELECT plan, handler, salt, static_input FROM plans WHERE account = ${fill.owner} AND ends_at >= ${validTo} ORDER BY block_number DESC LIMIT 100`;
    for (const row of plans) {
      const params = { handler: row.handler, salt: row.salt, staticInput: row.static_input };
      const terms = readTerms(params, app.settings.repeatOrders);
      if (terms === null || terms.sellToken.toLowerCase() !== fill.sell_token || terms.buyToken.toLowerCase() !== fill.buy_token) continue;
      if ((terms.kind === 'stop' ? terms.sellAmount : terms.sellPerPart) !== BigInt(fill.sold)) continue;
      for (const at of [fill.block_number - 1n, fill.block_number]) {
        const asked = await app.chain.ask(fill.owner, params, at).catch(() => null);
        const order = asked?.at === 'order' ? onTheWire(asked.order) : null;
        if (order === null || orderUid(order, fill.owner) !== fill.uid) continue;
        await writeOffer(app, { account: fill.owner, uid: fill.uid, plan: row.plan });
      }
    }
    await app.sql`UPDATE fills SET looked_for = looked_for + 1 WHERE uid = ${fill.uid}`;
  }
}

/**
 * Trades from before we wrote down when they happened, and whose block is no longer among those we keep. The network can't replace a final one, so any node
 * may say what time it was then. No answer is no time: it is asked again the next time round.
 */
export async function timeTrades(app: App): Promise<void> {
  const rows = await app.sql<{ n: bigint }[]>`
    SELECT DISTINCT f.block_number AS n FROM fills f
    WHERE f.block_time IS NULL AND f.block_number <= (SELECT final_number FROM scan_cursor WHERE chain_id = ${CHAIN.id})
    ORDER BY n DESC LIMIT 20`;
  if (rows.length === 0) return;
  for (const block of await app.chain.headers(rows.map((row) => row.n)))
    if (block !== null)
      await app.sql`UPDATE fills SET block_time = ${block.time} WHERE block_number = ${block.number} AND block_time IS NULL`;
}

export async function writeOffer(app: App, { account, uid, plan }: { account: Address; uid: Hex; plan: Hex }): Promise<void> {
  await app.sql`
    INSERT INTO offers (account, digest, plan, valid_to) VALUES (${account}, ${digestInUid(uid)}, ${plan}, ${Number.parseInt(uid.slice(-8), 16)})
    ON CONFLICT DO NOTHING`;
}

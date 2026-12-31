import type { Held } from '@intafaced/feature-kit';
import type { CowOrderWire, OrderState } from '@intafaced/onchain-desk-contract';
import { getAddress, type Address, type Hex } from 'viem';
import type { App } from '../app.js';
import type { Block } from '../chain/chain.js';
import { findReport, readCursor, type Cursor } from '../chain/scanner.js';
import { reasonOf } from '../errors.js';
import { must } from '../must.js';
import { stopPoint } from '../stop-point.js';
import { heldFor } from './freeze.js';

interface Row {
  uid: Hex;
  wallet: Address;
  sell_token: Address;
  buy_token: Address;
  sell_units: string;
  buy_units: string;
  valid_to: bigint;
  app_data: Hex;
  document: string;
  signature: Hex;
  state: OrderState;
  cancel_signature: Hex | null;
  attempts: number;
  not_found: number;
  note: string | null;
}
/** Nothing more is done about it with CoW. Whether it traded is asked all the same, until a final block is past its time. */
const isDone = ({ state }: Row): boolean => state === 'cancelled' || state === 'refused' || state === 'expired';

/** The order book says no for good. Anything else may be different in a minute. */
const FOR_NOW = new Set([
  'InsufficientBalance',
  'InsufficientAllowance',
  'TooManyLimitOrders',
  'QuoteNotFound',
  'InvalidQuote',
  'NoLiquidity',
]);
const AT_ONCE = 5;
const TAKEN = 50;
const LOOK_AGAIN_SECONDS = 120;
/** A full round is followed by the next at once, up to this many. */
const ROUNDS = 20;
/** The order book must say this often that it does not know a cancelled order before we believe it. */
const NOT_FOUND_TIMES = 3;

/**
 * Hands stored orders and cancellations to CoW's order book, and looks after the ones that are over. Every order waits on its own:
 * one that keeps failing never holds up another.
 */
export async function placeOnce(app: App): Promise<void> {
  for (let round = 0; round < ROUNDS && (await placeRound(app)) === TAKEN; round++);
}

/** New orders and cancellations first: orders that only have to be looked after can wait. Returns how many it took. */
async function placeRound(app: App): Promise<number> {
  const rows = await app.sql<Row[]>`
    SELECT o.*, o.sell_units::text AS sell_units, o.buy_units::text AS buy_units, a.document
    FROM signed_orders o JOIN app_data a ON a.hash = o.app_data
    WHERE NOT o.untraded AND o.next_try_at <= now()
      -- What the chain has closed needs nothing more. If it takes that back, the order is here again.
      AND NOT EXISTS (SELECT 1 FROM fills f WHERE f.uid = o.uid) AND NOT EXISTS (SELECT 1 FROM invalidated i WHERE i.uid = o.uid)
    ORDER BY o.state NOT IN ('stored', 'cancelling'), o.next_try_at LIMIT ${TAKEN}`;
  if (rows.length === 0) return 0;
  const cursor = await readCursor(app.sql);
  const waiting = [...rows];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let row = waiting.shift(); row !== undefined; row = waiting.shift()) {
        try {
          await look(app, row, cursor);
        } catch (err) {
          app.log.warn({ uid: row.uid, err: reasonOf(err) }, 'an order could not be looked after');
          await again(app, { row, note: isDone(row) ? row.note : 'We could not reach the network or CoW. Trying again.' });
        }
      }
    }),
  );
  return rows.length;
}

async function again(app: App, { row, note, seconds }: { row: Row; note: string | null; seconds?: number | undefined }): Promise<void> {
  const wait = seconds ?? Math.min(app.settings.retrySeconds * 2 ** Math.min(row.attempts, 6), 300);
  await app.sql`
    UPDATE signed_orders SET attempts = attempts + 1, note = ${note}, next_try_at = now() + make_interval(secs => ${wait})
    WHERE uid = ${row.uid} AND state = ${row.state}`;
}

/** So long a held order waits before its owner's account is asked about again. */
const HELD_SECONDS = 30;
/** It never left us, so this is no try that failed: it counts for nothing in what follows. */
const hold = (app: App, { row, held }: { row: Row; held: Held }) => app.sql`
  UPDATE signed_orders SET next_try_at = now() + make_interval(secs => ${HELD_SECONDS}), note = ${
    held === 'frozen'
      ? 'You froze your account, so this order waits here and is not handed over.'
      : 'We could not check whether your account is frozen, so this order waits here. Trying again.'
  } WHERE uid = ${row.uid} AND state = ${row.state}`;

const settle = (
  app: App,
  {
    row,
    state,
    note,
    nextSeconds = 0,
  }: { row: Row; state: 'open' | 'cancelled' | 'refused' | 'expired'; note: string | null; nextSeconds?: number | undefined },
) => app.sql`
  UPDATE signed_orders SET state = ${state}, note = ${note}, attempts = 0, not_found = 0, next_try_at = now() + make_interval(secs => ${nextSeconds})
  WHERE uid = ${row.uid} AND state = ${row.state}`;

const CANCELLED = 'You cancelled this order on the chain. Counting it.';
const TRADED = 'The chain says this order traded. Looking for the trade.';

/**
 * What the contract itself knows about an order at the newest block we have counted. A report can be lost on its way to us; this can't, so an
 * order is never open here after it closed there. What nobody reported is written down now.
 */
async function askChain(app: App, row: Row, cursor: Block): Promise<'open' | 'closed' | 'traded' | 'cancelled'> {
  const { at } = await app.chain.filled(row.uid, cursor.hash);
  if (at === 'nothing') return 'open';
  const [seen] = await app.sql`
    SELECT 1 FROM fills WHERE uid = ${row.uid} UNION ALL SELECT 1 FROM invalidated WHERE uid = ${row.uid}`;
  if (seen || (await findReport(app, { uid: row.uid, owner: row.wallet, from: await firstBlock(app), to: cursor.number }))) return 'closed';
  if (at === 'traded' || row.not_found + 1 < NOT_FOUND_TIMES) {
    await app.sql`UPDATE signed_orders SET not_found = LEAST(not_found + 1, ${NOT_FOUND_TIMES}) WHERE uid = ${row.uid}`;
    return at;
  }
  // No node has the report any more. That it can never trade again is certain without it.
  await app.sql`INSERT INTO invalidated (uid, block_number, block_time) VALUES (${row.uid}, ${cursor.number}, ${cursor.time}) ON CONFLICT DO NOTHING`;
  return 'closed';
}

async function lookBack(app: App, row: Row, cursor: Cursor | null): Promise<void> {
  const is = cursor === null ? 'open' : await askChain(app, row, cursor);
  if (is === 'closed') return;
  if (is === 'open' && cursor !== null && row.valid_to < cursor.finalTime)
    return void (await app.sql`UPDATE signed_orders SET untraded = true WHERE uid = ${row.uid}`);
  await again(app, { row, note: row.note, seconds: is === 'open' ? LOOK_AGAIN_SECONDS : app.settings.retrySeconds });
}

async function look(app: App, row: Row, cursor: Cursor | null): Promise<void> {
  if (isDone(row)) return lookBack(app, row, cursor);
  if (cursor !== null) {
    // Over only once the chain was read past its last second, and then only if the contract agrees that nothing traded.
    const over = cursor.time > row.valid_to;
    const is = await askChain(app, row, cursor).catch((err: unknown) => {
      if (over) throw err;
      // A node that has forgotten our block, because we are far behind, must not keep an order or its cancellation from CoW.
      return 'open' as const;
    });
    if (over && (is === 'open' || is === 'closed')) return void (await settle(app, { row, state: 'expired', note: null }));
    if (is === 'closed') return;
    if (is !== 'open') return again(app, { row, note: is === 'cancelled' ? CANCELLED : TRADED, seconds: app.settings.retrySeconds });
  }

  if (row.state === 'cancelling') return cancel(app, row);

  if (row.state === 'open') {
    const status = await app.book.status(row.uid);
    // It took the order and forgot it. The same bytes again do no harm.
    if (status.at === 'no' && status.reason === 'NotFound') return void (await settleBack(app, row));
    if (status.at === 'yes' && status.value === 'cancelled') return void (await settle(app, { row, state: 'cancelled', note: null }));
    return again(app, { row, note: null, seconds: LOOK_AGAIN_SECONDS });
  }

  const order: CowOrderWire = {
    sellToken: getAddress(row.sell_token),
    buyToken: getAddress(row.buy_token),
    receiver: getAddress(row.wallet),
    sellAmount: row.sell_units,
    buyAmount: row.buy_units,
    validTo: Number(row.valid_to),
    appData: row.app_data,
    feeAmount: '0',
    kind: 'sell',
    partiallyFillable: false,
    sellTokenBalance: 'erc20',
    buyTokenBalance: 'erc20',
  };
  // Another server may have finished with it while this one was busy.
  const [still] = await app.sql`SELECT 1 FROM signed_orders WHERE uid = ${row.uid} AND state = 'stored'`;
  if (!still) return;
  // The contract is asked each time, just before: a trade or a cancellation may not be counted yet.
  const now = await app.chain.filled(row.uid);
  if (now.at !== 'nothing')
    return again(app, { row, note: now.at === 'cancelled' ? CANCELLED : 'The chain says this order traded. Counting it.' });
  // Last of all, so that nothing goes out after its owner pressed that button. Its cancellation never comes by here.
  const held = await heldFor(app, row.wallet);
  if (held !== null) return void (await hold(app, { row, held }));
  const placed = await app.book.place({
    order,
    from: getAddress(row.wallet),
    signature: row.signature,
    scheme: 'eip712',
    appData: row.document,
  });
  stopPoint('order.sent');
  if (placed.at === 'yes') return void (await settle(app, { row, state: 'open', note: null, nextSeconds: LOOK_AGAIN_SECONDS }));
  if (placed.at === 'unknown') return again(app, { row, note: "CoW's order book did not answer. Trying again." });
  if (FOR_NOW.has(placed.reason)) return again(app, { row, note: `CoW says: ${placed.text}. Trying again.` });
  // It may have the order from an earlier try whose answer never reached us.
  const status = await app.book.status(row.uid);
  if (status.at === 'yes') return void (await settle(app, { row, state: 'open', note: null, nextSeconds: LOOK_AGAIN_SECONDS }));
  if (status.at === 'unknown') return again(app, { row, note: "CoW's order book did not answer. Trying again." });
  // Sent before without a clear answer: one "never heard of it" does not prove that it is not there.
  if (row.attempts > 0 && row.not_found + 1 < NOT_FOUND_TIMES) {
    await app.sql`UPDATE signed_orders SET not_found = not_found + 1 WHERE uid = ${row.uid} AND state = 'stored'`;
    return again(app, { row, note: 'CoW refuses it. Making sure that an earlier try did not arrive.', seconds: app.settings.retrySeconds });
  }
  await settle(app, { row, state: 'refused', note: `CoW refused it: ${placed.text}` });
}

const settleBack = (app: App, row: Row) => app.sql`
  UPDATE signed_orders SET state = 'stored', next_try_at = now() + make_interval(secs => ${app.settings.retrySeconds})
  WHERE uid = ${row.uid} AND state = 'open'`;

async function firstBlock(app: App): Promise<bigint> {
  const [row] = await app.sql<{ block_number: bigint }[]>`SELECT min(block_number) AS block_number FROM scan_checkpoints`;
  return row?.block_number ?? 0n;
}

async function cancel(app: App, row: Row): Promise<void> {
  const cancelled = await app.book.cancel(row.uid, must(row.cancel_signature, 'the signature of a cancellation'));
  stopPoint('cancel.sent');
  if (cancelled.at === 'unknown') return again(app, { row, note: "CoW's order book did not answer the cancellation. Trying again." });
  const status = await app.book.status(row.uid);
  if (status.at === 'yes' && status.value === 'cancelled') return void (await settle(app, { row, state: 'cancelled', note: null }));
  if (status.at === 'yes' && status.value === 'expired') return void (await settle(app, { row, state: 'cancelled', note: null }));
  if (status.at === 'no' && status.reason === 'NotFound') {
    // Perhaps it never arrived. One such answer proves nothing.
    if (row.not_found + 1 >= NOT_FOUND_TIMES) return void (await settle(app, { row, state: 'cancelled', note: null }));
    await app.sql`UPDATE signed_orders SET not_found = not_found + 1 WHERE uid = ${row.uid}`;
    return again(app, { row, note: 'CoW does not know this order. Making sure.', seconds: app.settings.retrySeconds });
  }
  // Traded in the meantime: the chain will say so. Until then nothing more can be promised.
  return again(app, { row, note: 'It may be trading at this moment. Only the chain can tell.', seconds: LOOK_AGAIN_SECONDS });
}

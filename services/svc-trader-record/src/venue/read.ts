import { neverForgotten, type Piece } from '../domain/forgotten.js';
import { parseAmount } from '../money.js';
import { jsonOf, type Db, type Sql } from '../store/db.js';
import { fillKey, fillRow, fundingKey, fundingRow, ledgerRows } from '../store/rows.js';
import { stopPoint } from '../stop-point.js';
import type { Reader } from './client.js';
import { readFills, readFunding, readLedger, readTwapFills, type VenueFill, type VenueFunding, type VenueLedgerUpdate } from './rows.js';
import { sure } from '@intafaced/feature-kit';

const DAY = 86_400_000;
const FOREVER = Number.MAX_SAFE_INTEGER;
/** Read again before the last known row: the venue lists some rows after later ones, and some of its servers are minutes behind. */
export const OVERLAP_MS = 10 * 60_000;
/** How often one reading goes back a page, because the next one does not go on from it. */
const BACK = 3;
/** Rows of one insert. */
const CHUNK = 1_000;

export type Source = 'fills' | 'twaps' | 'funding' | 'ledger';

interface Row {
  readonly time: number;
}
/** Where a page counts: rows of ours from `from` on and before `to` that it does not have, the venue does not list. */
interface Stretch {
  readonly from: number;
  readonly to: number;
  /** The moment where the whole list begins, when this page has its beginning. Of that very moment some can be forgotten as well. */
  readonly begins: number | null;
}

/**
 * Reads one source from a moment until the venue has nothing newer than `until`.
 *
 * A page starts at the time the last one ended on, that moment included, so rows of one millisecond that a page boundary cuts apart
 * all arrive; the table's key keeps the ones that come twice from counting twice. The place reached moves in the same transaction as
 * the rows, so a process killed anywhere carries on without a hole. How many rows a page holds is the venue's business: we go on until
 * a page is empty.
 *
 * So a page has the end of the one before it once more. When it does not, one of the two is wrong, and going on could step over rows that
 * nobody would ever miss: a trade that never happened, later than the real end of its page, does that. Then the page before is read again.
 */
async function readOn<T extends Row>(
  db: Sql,
  {
    address,
    source,
    from,
    until,
    page,
    store,
    forgets = false,
  }: {
    address: string;
    source: Source;
    from: number;
    until: number;
    page: (startTime: number) => Promise<T[]>;
    store: (tx: Db, rows: T[], stretch: Stretch) => Promise<void>;
    forgets?: boolean | undefined;
  },
): Promise<void> {
  let start = from;
  /** Where the page before this one began. */
  let before: number | null = null;
  let back = 0;
  // What is older than the beginning of the list the venue has forgotten, and no answer says anything about it. Also not an empty one.
  const known = forgets ? await beginOf(db, address, source) : null;
  for (;;) {
    const rows = await page(start);
    stopPoint(`${source}.read`);
    const isFirst = start === from;
    const goesOn = before === null || start === before + 1 || rows.some((row) => row.time === start);
    if (rows.length === 0) {
      // Nothing from here on: also not what we may have from a bad answer. It counts as one answer that lacks things, like any other.
      await db.begin((tx) => store(tx, rows, { from: Math.max(start, known === null ? 0 : known + 1), to: FOREVER, begins: null }));
      if (goesOn || back++ === BACK) return;
      [start, before] = [sure(before), null];
      continue;
    }
    const last = rows.reduce((max, row) => Math.max(max, row.time), 0);
    const first = rows.reduce((min, row) => Math.min(min, row.time), Infinity);
    const begins = isFirst && forgets && from === 0 ? first : null;
    // The last millisecond can go on on the next page.
    const stretch: Stretch = {
      from: isFirst && forgets ? Math.max(start, (begins ?? known ?? first) + 1) : start,
      to: last > start ? last : last + 1,
      begins,
    };
    await db.begin(async (tx) => {
      await store(tx, rows, stretch);
      await tx`INSERT INTO read_progress (address, source, read_to_ms, begins_ms) VALUES (${address}, ${source}, ${last}, ${begins})
        ON CONFLICT (address, source) DO UPDATE SET read_to_ms = GREATEST(read_progress.read_to_ms, EXCLUDED.read_to_ms),
          begins_ms = COALESCE(EXCLUDED.begins_ms, read_progress.begins_ms)`;
    });
    stopPoint(`${source}.written`);
    if (!goesOn && back++ < BACK) {
      [start, before] = [sure(before), null];
      continue;
    }
    if (last > until) return;
    // A page that does not get past one millisecond would be read for ever. What moving on may skip, the checks find missing.
    [before, start] = [start, last > start ? last : start + 1];
  }
}

async function progress(db: Sql, address: string, source: Source): Promise<number> {
  const [row] = await db`SELECT read_to_ms FROM read_progress WHERE address = ${address} AND source = ${source}`;
  return row === undefined ? 0 : Number(row.read_to_ms);
}

async function beginOf(db: Sql, address: string, source: Source): Promise<number | null> {
  const [row] = await db`SELECT begins_ms FROM read_progress WHERE address = ${address} AND source = ${source}`;
  return row?.begins_ms == null ? null : Number(row.begins_ms);
}

/** How a source is read. */
export interface Reach {
  /** How far before the last known row to begin. */
  readonly overlap: number;
  /**
   * Whether what the venue lists takes the place of what we hold in that stretch. Then a row we got from a bad answer goes that way. For the
   * second look on, never for the first. What an answer lacks only stops to count when another one, at least this many milliseconds later,
   * lacks it as well, and even then it stays. Null: nothing goes.
   */
  readonly apartMs: number | null;
}
export const ON: Reach = { overlap: OVERLAP_MS, apartMs: null };

const chunks = <T>(rows: readonly T[]): T[][] =>
  [...Array(Math.ceil(rows.length / CHUNK)).keys()].map((i) => rows.slice(i * CHUNK, (i + 1) * CHUNK));
/** The first of those with one key. One answer can have a row twice. */
const once = <T>(rows: readonly T[], keyOf: (row: T) => string): T[] =>
  [...new Map([...rows].reverse().map((row) => [keyOf(row), row])).values()].reverse();

/** Of a coin, a fee can be taken in the coin that was bought. */
interface FillPiece {
  readonly coin: string;
  readonly side: string;
  readonly sz: string;
  readonly start_position: string;
  readonly fee: string;
  readonly fee_token: string;
}
type HeldFill = FillPiece & { readonly tid: string; readonly time_ms: string; readonly twap_id: string | number | bigint | null };
function pieceOf(f: FillPiece): Piece {
  const isCoin = f.coin.startsWith('@') || f.coin.includes('/');
  const [before, size] = [parseAmount(f.start_position), parseAmount(f.sz)];
  const fee = isCoin && f.side === 'B' && f.fee_token !== 'USDC' ? parseAmount(f.fee) : 0n;
  return { coin: f.coin, before, after: f.side === 'B' ? before + size - fee : before - size };
}

type ListOfFills = 'userFillsByTime' | 'userTwapSliceFillsByTime';
const readPage =
  (venue: Reader, address: string, type: ListOfFills) =>
  async (startTime: number): Promise<VenueFill[]> => {
    const answer = await venue.info({ type, user: address, startTime });
    return type === 'userFillsByTime' ? readFills(answer) : readTwapFills(answer);
  };

const storeFills =
  (address: string, type: ListOfFills, apartMs: number | null) =>
  async (tx: Db, rows: VenueFill[], { from, to, begins }: Stretch): Promise<void> => {
    const keys = rows.map(fillKey);
    // The two lists do not have each other's trades.
    if (apartMs !== null && type === 'userTwapSliceFillsByTime') {
      await tx`UPDATE fills SET set_aside = true WHERE address = ${address} AND time_ms >= ${from} AND time_ms < ${to} AND twap_id IS NOT NULL
        AND unlisted_since <= now() - make_interval(secs => ${apartMs / 1_000}) AND (tid::text || ' ' || side || ' ' || time_ms::text || ' ' || coin) <> ALL(${keys})`;
      await tx`UPDATE fills SET unlisted_since = COALESCE(unlisted_since, now()) WHERE address = ${address} AND time_ms >= ${from} AND time_ms < ${to}
        AND twap_id IS NOT NULL AND (tid::text || ' ' || side || ' ' || time_ms::text || ' ' || coin) <> ALL(${keys})`;
    } else if (apartMs !== null) {
      await tx`UPDATE fills SET set_aside = true WHERE address = ${address} AND time_ms >= ${from} AND time_ms < ${to} AND twap_id IS NULL
        AND unlisted_since <= now() - make_interval(secs => ${apartMs / 1_000}) AND (tid::text || ' ' || side || ' ' || time_ms::text || ' ' || coin) <> ALL(${keys})`;
      await tx`UPDATE fills SET unlisted_since = COALESCE(unlisted_since, now()) WHERE address = ${address} AND time_ms >= ${from} AND time_ms < ${to}
        AND twap_id IS NULL AND (tid::text || ' ' || side || ' ' || time_ms::text || ' ' || coin) <> ALL(${keys})`;
    }
    if (apartMs !== null && begins !== null) {
      // Of the moment where the list begins the venue can have forgotten some. What does not lead to the listed ones it has not.
      const held = await tx<
        HeldFill[]
      >`SELECT tid::text, side, time_ms::text, coin, sz::text, start_position::text, fee::text, fee_token, twap_id FROM fills
        WHERE address = ${address} AND time_ms = ${begins}`;
      const listed = new Set(keys);
      const ours = held
        .map((row) => ({
          key: `${row.tid} ${row.side} ${row.time_ms} ${row.coin}`,
          isTwap: row.twap_id !== null,
          ...pieceOf(row),
        }))
        .filter((row) => row.isTwap === (type === 'userTwapSliceFillsByTime') && !listed.has(row.key));
      const first = rows.filter((row) => row.time === begins);
      const wrong = neverForgotten(
        first.map((f) =>
          pieceOf({ coin: f.coin, side: f.side, sz: f.sz, start_position: f.startPosition, fee: f.fee, fee_token: f.feeToken }),
        ),
        ours,
      ).map(({ key }) => key);
      if (wrong.length > 0) {
        await tx`UPDATE fills SET set_aside = true WHERE address = ${address} AND time_ms = ${begins}
          AND unlisted_since <= now() - make_interval(secs => ${apartMs / 1_000}) AND (tid::text || ' ' || side || ' ' || time_ms::text || ' ' || coin) = ANY(${wrong})`;
        await tx`UPDATE fills SET unlisted_since = COALESCE(unlisted_since, now()) WHERE address = ${address} AND time_ms = ${begins}
          AND (tid::text || ' ' || side || ' ' || time_ms::text || ' ' || coin) = ANY(${wrong})`;
      }
    }
    if (rows.length === 0) return;
    const [top] = await tx`SELECT COALESCE(MAX(ord), 0) AS ord FROM fills WHERE address = ${address}`;
    const base = Number(top?.ord ?? 0);
    const all = once(rows, fillKey).map((f, i) => fillRow(address, f, base + i + 1));
    // The latest answer counts. Which app it was is not the venue's to say, so that stays.
    for (const some of chunks(all))
      await tx`INSERT INTO fills ${tx(some)} ON CONFLICT (address, tid, side, time_ms, coin) DO UPDATE SET oid = EXCLUDED.oid, px = EXCLUDED.px,
        sz = EXCLUDED.sz, start_position = EXCLUDED.start_position, dir = EXCLUDED.dir, closed_pnl = EXCLUDED.closed_pnl, fee = EXCLUDED.fee,
        app_fee = EXCLUDED.app_fee, fee_token = EXCLUDED.fee_token, crossed = EXCLUDED.crossed, liquidated = EXCLUDED.liquidated,
        hash = EXCLUDED.hash, twap_id = EXCLUDED.twap_id, unlisted_since = NULL, set_aside = false`;
  };

/** External: the slices of a TWAP order are left out of `userFillsByTime`. They have a list of their own, of the latest 2,000. */
const LISTS = { fills: 'userFillsByTime', twaps: 'userTwapSliceFillsByTime' } as const;

export async function readNewFills(
  db: Sql,
  { venue, address, until, reach: { overlap, apartMs } }: { venue: Reader; address: string; until: number; reach: Reach },
): Promise<void> {
  for (const source of ['fills', 'twaps'] as const) {
    const from = Math.max(0, (await progress(db, address, source)) - overlap);
    const type = LISTS[source];
    await readOn<VenueFill>(db, {
      address,
      source,
      from,
      until,
      page: readPage(venue, address, type),
      store: storeFills(address, type, apartMs),
      forgets: true,
    });
  }
}

export type ListOfTrades = keyof typeof LISTS;
/** Where the lists of trades began in one answer, and which trades it had of that moment. Not there: the answer was empty. */
export type Beginnings = Partial<Record<ListOfTrades, { readonly at: number; readonly keys: ReadonlySet<string> }>>;

/** Where the lists of trades begin now. What we hold from before that, the venue no longer lists, and a file has to say so. */
export async function readBeginnings(db: Sql, venue: Reader, address: string): Promise<Beginnings> {
  const found: Beginnings = {};
  for (const source of ['fills', 'twaps'] as const) {
    // Never read: then all we get to have is what it lists now, and nothing of ours can be older than its beginning.
    if ((await progress(db, address, source)) === 0) {
      found[source] = { at: -Infinity, keys: new Set() };
      continue;
    }
    const rows = await readPage(venue, address, LISTS[source])(0);
    if (rows.length === 0) continue;
    const at = rows.reduce((min, row) => Math.min(min, row.time), Infinity);
    found[source] = { at, keys: new Set(rows.filter((row) => row.time === at).map(fillKey)) };
    await db.begin(async (tx) => {
      await storeFills(address, LISTS[source], null)(tx, rows, { from: 0, to: 0, begins: null });
      await tx`UPDATE read_progress SET begins_ms = ${at} WHERE address = ${address} AND source = ${source}`;
    });
  }
  return found;
}

/**
 * The venue merges the hours of a day into one row after about a week, stamped at the midnight before them. Which of both it lists always
 * takes the place of the other: both together would count twice. Apart from that it is as with trades.
 */
export async function readNewFunding(
  db: Sql,
  { venue, address, until, reach: { overlap, apartMs } }: { venue: Reader; address: string; until: number; reach: Reach },
): Promise<void> {
  const [hourly] = await db`SELECT MIN(time_ms) AS at FROM funding WHERE address = ${address} AND samples IS NULL`;
  const reached = Math.max(0, (await progress(db, address, 'funding')) - overlap);
  const from = Math.min(reached, hourly?.at == null ? reached : Number(hourly.at));
  await readOn<VenueFunding>(db, {
    address,
    source: 'funding',
    from: Math.floor(from / DAY) * DAY,
    until,
    page: async (startTime) => readFunding(await venue.info({ type: 'userFunding', user: address, startTime })),
    store: async (tx, rows, stretch) => {
      // The one row of a day stands for all its hours, also when nothing comes after it.
      const to = rows.reduce((max, f) => (f.delta.nSamples == null ? max : Math.max(max, f.time + DAY)), stretch.to);
      const dayOf = (coin: string, t: number): string => `${coin} ${Math.floor(t / DAY)}`;
      const isDaily = new Map(rows.map((f) => [dayOf(f.delta.coin, f.time), f.delta.nSamples != null]));
      const listed = new Set(rows.map(fundingKey));
      const ours =
        await tx`SELECT coin, time_ms, samples FROM funding WHERE address = ${address} AND time_ms >= ${stretch.from} AND time_ms < ${to}`;
      const lacking = ours.flatMap((row) => {
        const key = `${row.coin} ${Number(row.time_ms)}`;
        return listed.has(key)
          ? []
          : [{ key, isOther: isDaily.get(dayOf(String(row.coin), Number(row.time_ms))) === (row.samples === null) }];
      });
      const other = lacking.flatMap(({ key, isOther }) => (isOther ? [key] : []));
      if (other.length > 0) await tx`DELETE FROM funding WHERE address = ${address} AND (coin || ' ' || time_ms::text) = ANY(${other})`;
      const gone = lacking.flatMap(({ key, isOther }) => (isOther ? [] : [key]));
      if (apartMs !== null && gone.length > 0) {
        await tx`UPDATE funding SET set_aside = true WHERE address = ${address} AND unlisted_since <= now() - make_interval(secs => ${apartMs / 1_000})
          AND (coin || ' ' || time_ms::text) = ANY(${gone})`;
        await tx`UPDATE funding SET unlisted_since = COALESCE(unlisted_since, now()) WHERE address = ${address}
          AND (coin || ' ' || time_ms::text) = ANY(${gone})`;
      }
      const all = once(rows, fundingKey).map((f) => fundingRow(address, f));
      for (const some of chunks(all))
        await tx`INSERT INTO funding ${tx(some)} ON CONFLICT (address, coin, time_ms) DO UPDATE SET amount = EXCLUDED.amount,
          position = EXCLUDED.position, rate = EXCLUDED.rate, samples = EXCLUDED.samples, unlisted_since = NULL, set_aside = false`;
    },
  });
}

export async function readNewLedger(
  db: Sql,
  { venue, address, until, reach: { overlap, apartMs } }: { venue: Reader; address: string; until: number; reach: Reach },
): Promise<void> {
  const from = Math.max(0, (await progress(db, address, 'ledger')) - overlap);
  await readOn<VenueLedgerUpdate>(db, {
    address,
    source: 'ledger',
    from,
    until,
    page: async (startTime) => readLedger(await venue.info({ type: 'userNonFundingLedgerUpdates', user: address, startTime })),
    store: async (tx, listed, stretch) => {
      const rows = ledgerRows(address, listed);
      if (apartMs !== null) {
        const keys = rows.map((row) => `${row.time_ms} ${row.entry}`);
        await tx`UPDATE ledger_updates SET set_aside = true WHERE address = ${address} AND time_ms >= ${stretch.from} AND time_ms < ${stretch.to}
          AND unlisted_since <= now() - make_interval(secs => ${apartMs / 1_000}) AND (time_ms::text || ' ' || entry) <> ALL(${keys})`;
        await tx`UPDATE ledger_updates SET unlisted_since = COALESCE(unlisted_since, now()) WHERE address = ${address}
          AND time_ms >= ${stretch.from} AND time_ms < ${stretch.to} AND (time_ms::text || ' ' || entry) <> ALL(${keys})`;
      }
      for (const some of chunks(rows))
        await tx`INSERT INTO ledger_updates ${tx(
          some.map((row) => ({ ...row, delta: jsonOf(tx, row.delta) })),
        )} ON CONFLICT (address, time_ms, entry) DO UPDATE SET unlisted_since = NULL, set_aside = false`;
    },
  });
}

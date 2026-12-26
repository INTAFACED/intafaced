import type { App } from '../app.js';
import type { Sql } from '../store/db.js';
import { ON, type Reach } from '../venue/read.js';
import type { InfoRequest } from '../venue/client.js';
import { RATE_DAYS } from '../venue/proofs.js';
import type { Size } from './pace.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** What we hold of an address, as far as it says what the next reads cost. */
export interface Held {
  readonly ledger: readonly number[];
  readonly funding: readonly number[];
  /** The oldest payment that is not merged into a day yet: from there on funding is read again. */
  readonly hourlyFrom: number;
  readonly fills: readonly number[];
  readonly twaps: readonly number[];
  readonly coins: number;
  readonly rates: number;
  readonly transfers: number;
}

const most = (list: readonly number[]): number => list.reduce((max, t) => Math.max(max, t), 0);

export async function heldOf({ sql, prices }: Pick<App, 'sql' | 'prices'>, address: string): Promise<Held> {
  const trades = await sql`SELECT coin, time_ms, twap_id FROM fills WHERE address = ${address}`;
  const paid = await sql`SELECT coin, time_ms, samples FROM funding WHERE address = ${address}`;
  const moves = await sql`SELECT hash, time_ms, type FROM ledger_updates WHERE address = ${address}`;
  const times = (rows: readonly Record<string, unknown>[]): number[] => rows.map((row) => Number(row.time_ms));
  const newest = Math.max(most(times(trades)), most(times(paid)), most(times(moves)));

  let coins = 0;
  for (const coin of new Set([...trades, ...paid].map((row) => String(row.coin)))) {
    const known = await prices.get(coin);
    if (known === undefined || known.to < Math.floor(newest / DAY) - 1) coins++;
  }
  const looked = await sql`SELECT hash FROM counterparts WHERE looked_up_for = ${address}`;
  const known = new Set(looked.map((row) => String(row.hash)));
  const others = moves.flatMap((row) =>
    row.type === 'deposit' || row.type === 'withdraw' || known.has(String(row.hash)) ? [] : [String(row.hash)],
  );
  return {
    ledger: times(moves),
    funding: times(paid),
    hourlyFrom: paid.reduce((min, row) => (row.samples === null ? Math.min(min, Number(row.time_ms)) : min), Infinity),
    fills: times(trades.filter((row) => row.twap_id === null)),
    twaps: times(trades.filter((row) => row.twap_id !== null)),
    coins,
    rates: await ratesFor(sql, paid),
    transfers: new Set(others).size,
  };
}

/** How many answers the rates of these days need. One has 20 days, from the first that is wanted. */
async function ratesFor(sql: Sql, paid: readonly Record<string, unknown>[]): Promise<number> {
  const days = new Map<string, Set<number>>();
  for (const row of paid) {
    const coin = String(row.coin);
    const mine = days.get(coin) ?? new Set();
    days.set(coin, mine.add(Math.floor(Number(row.time_ms) / DAY)));
  }
  let answers = 0;
  for (const [coin, wanted] of days) {
    const stored = await sql`SELECT day FROM funding_rates WHERE coin = ${coin}`;
    for (const row of stored) wanted.delete(Number(row.day));
    let covered = -1;
    for (const day of [...wanted].sort((a, b) => a - b))
      if (day > covered) {
        answers++;
        covered = day + RATE_DAYS - 1;
      }
  }
  return answers;
}

/** From where on each list is read again. */
const startsOf = (held: Held, overlap: number) => {
  const from = (list: readonly number[]): number => Math.max(0, most(list) - overlap);
  return {
    ledger: from(held.ledger),
    funding: Math.floor(Math.min(from(held.funding), held.hourlyFrom) / DAY) * DAY,
    fills: from(held.fills),
    twaps: from(held.twaps),
  };
};
const since = (list: readonly number[], from: number): number => list.filter((t) => t >= from).length;

/** How many rows a look reads that reaches back so far. */
export function sizeOf(held: Held, { overlap }: Reach): Size {
  const from = startsOf(held, overlap);
  return {
    ledger: since(held.ledger, from.ledger),
    funding: since(held.funding, from.funding),
    fills: since(held.fills, from.fills),
    twaps: since(held.twaps, from.twaps),
    coins: held.coins,
    rates: held.rates,
    transfers: held.transfers,
  };
}

const TYPES = {
  ledger: 'userNonFundingLedgerUpdates',
  funding: 'userFunding',
  fills: 'userFillsByTime',
  twaps: 'userTwapSliceFillsByTime',
} as const;
/**
 * How long each list will be, for a process that has not seen them. They were read to their end before it began, so what we hold says it.
 * Without this every one of them is taken for a full page, and with a small share a minute is spent waiting for each.
 */
export function knownLengths(held: Held, address: string, learn: (request: InfoRequest, rows: number) => void): void {
  for (const overlap of [Infinity, 26 * HOUR, ON.overlap]) {
    const from = startsOf(held, overlap);
    for (const name of ['ledger', 'funding', 'fills', 'twaps'] as const)
      learn({ type: TYPES[name], user: address, startTime: from[name] }, since(held[name], from[name]));
  }
}

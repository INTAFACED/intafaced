import { z } from 'zod';
import { ticks } from '../clock.js';
import type { Staked } from '../domain/evidence.js';
import { formatAmount, parseAmount } from '../money.js';
import type { Beginnings, ListOfTrades, Reach } from '../venue/read.js';
import { jsonOf, type Db, type Sql } from './db.js';

/** What a reading has done and seen that stands in no other table. */
export interface Reading {
  /** So many of the lists are read to their end: deposits and transfers, funding, trades. */
  readonly lists: number;
  readonly begins: Beginnings;
  /** The answers about staking, each row with the moment since when others lack it. */
  readonly stakes: readonly Seen[];
  /** Null: the lists are not all read yet. */
  readonly look: Look | null;
}
export interface Seen {
  readonly row: Staked;
  /** By our clock that only goes forward. Null: every answer since has it. */
  readonly lacked: number | null;
}
/** Where a look begins: everything the ones before it have left behind. */
export interface Look {
  readonly look: number;
  readonly looks: number;
  readonly restarts: number;
  readonly wasOpen: boolean;
  readonly reach: Reach;
  /** What a record rests on that one answer alone cannot show: the first of the two it needs. */
  readonly first: { readonly at: number; readonly coins: string | null; readonly begins: Beginnings } | null;
  readonly last: { readonly key: string; readonly rows: number } | null;
  /** It does not begin before this moment. */
  readonly notBefore: number;
  /** The first of two answers is there, and the second begins with where the lists of trades begin now. */
  readonly isSecond: boolean;
}

/** After so long the exchange has gone on so far that what was seen is of no use. Then it begins anew, with the rows that are stored. */
const KEPT_MS = 6 * 3_600_000;
/** And after so long it may list fewer trades than before. */
const ONE_TIME_MS = 10 * 60_000;

const moment = z.number().finite();
const list = z.object({ at: moment.nullable(), keys: z.array(z.string()) });
const beginnings = z.object({ fills: list.optional(), twaps: list.optional() });
const stored = z.object({
  lists: z.number().int(),
  begins: beginnings,
  stakes: z.array(z.object({ t: moment, amount: z.string(), into: z.boolean(), lackedFor: moment.nullable() })),
  look: z
    .object({
      look: z.number().int(),
      looks: z.number().int(),
      restarts: z.number().int(),
      wasOpen: z.boolean(),
      reach: z.object({ overlap: moment.nullable(), apartMs: moment.nullable() }),
      first: z.object({ ago: moment, coins: z.string().nullable(), begins: beginnings }).nullable(),
      last: z.object({ key: z.string(), rows: z.number().int() }).nullable(),
      waits: moment,
      isSecond: z.boolean(),
    })
    .nullable(),
});
type Stored = z.infer<typeof stored>;

/** A list that was never read begins at minus infinity, and a reach can be infinite. JSON knows neither, so both are null there. */
const finite = (value: number): number | null => (Number.isFinite(value) ? value : null);
const LISTS = ['fills', 'twaps'] as const satisfies readonly ListOfTrades[];
const packBegins = (begins: Beginnings): Stored['begins'] =>
  Object.fromEntries(
    LISTS.flatMap((name) => (begins[name] ? [[name, { at: finite(begins[name].at), keys: [...begins[name].keys] }]] : [])),
  );
const unpackBegins = (begins: Stored['begins']): Beginnings =>
  Object.fromEntries(
    LISTS.flatMap((name) => (begins[name] ? [[name, { at: begins[name].at ?? -Infinity, keys: new Set(begins[name].keys) }]] : [])),
  );

interface Whose {
  readonly address: string;
  readonly askedFrom: number | null;
}
/**
 * Moments go in as how long ago they were, because the clock that only goes forward begins anew with every process. What passes until somebody
 * takes it up again is counted by the database.
 */
export async function saveReading(db: Sql, { address, askedFrom }: Whose, { lists, begins, stakes, look }: Reading): Promise<void> {
  const now = ticks();
  const state: Stored = {
    lists,
    begins: packBegins(begins),
    stakes: stakes.map(({ row, lacked }) => ({
      t: row.t,
      amount: formatAmount(row.amount),
      into: row.into,
      lackedFor: lacked === null ? null : now - lacked,
    })),
    look: look && {
      look: look.look,
      looks: look.looks,
      restarts: look.restarts,
      wasOpen: look.wasOpen,
      reach: { overlap: finite(look.reach.overlap), apartMs: look.reach.apartMs },
      first: look.first && { ago: now - look.first.at, coins: look.first.coins, begins: packBegins(look.first.begins) },
      last: look.last,
      waits: Math.max(0, look.notBefore - now),
      isSecond: look.isSecond,
    },
  };
  await db`INSERT INTO readings (address, asked_from_ms, saved_at, state) VALUES (${address}, ${askedFrom ?? -1}, now(), ${jsonOf(db, state)})
    ON CONFLICT (address, asked_from_ms) DO UPDATE SET saved_at = EXCLUDED.saved_at, state = EXCLUDED.state`;
}

/** Null: nothing was begun, or too long ago. `isOld`: where the lists begin has to be asked again. */
export async function savedReading(db: Sql, { address, askedFrom }: Whose): Promise<(Reading & { readonly isOld: boolean }) | null> {
  const [row] =
    await db`SELECT state, saved_at, now() AS now FROM readings WHERE address = ${address} AND asked_from_ms = ${askedFrom ?? -1}`;
  if (row === undefined) return null;
  // Should the clock of the database have gone back, no time has passed: then we only wait longer.
  const since = Math.max(0, Number(row.now) - Number(row.saved_at));
  if (since > KEPT_MS) return null;
  const state = stored.parse(row.state);
  const savedAt = ticks() - since;
  const { look } = state;
  return {
    isOld: since > ONE_TIME_MS,
    lists: state.lists,
    begins: unpackBegins(state.begins),
    stakes: state.stakes.map(({ t, amount, into, lackedFor }) => ({
      row: { t, amount: parseAmount(amount), into },
      lacked: lackedFor === null ? null : savedAt - lackedFor,
    })),
    look: look && {
      look: look.look,
      looks: look.looks,
      restarts: look.restarts,
      wasOpen: look.wasOpen,
      reach: { overlap: look.reach.overlap ?? Infinity, apartMs: look.reach.apartMs },
      first: look.first && { at: savedAt - look.first.ago, coins: look.first.coins, begins: unpackBegins(look.first.begins) },
      last: look.last,
      notBefore: savedAt + look.waits,
      isSecond: look.isSecond,
    },
  };
}

export async function forgetReading(db: Db, { address, askedFrom }: Whose): Promise<void> {
  await db`DELETE FROM readings WHERE address = ${address} AND asked_from_ms = ${askedFrom ?? -1}`;
  await db`DELETE FROM reading_answers WHERE address = ${address} AND asked_from_ms = ${askedFrom ?? -1}`;
}

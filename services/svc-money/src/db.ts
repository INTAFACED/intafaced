import { hexOf } from '@intafaced/feature-kit';
import { toAmount, toInstant, toSeconds, toUnits, type Room, type Terms } from '@intafaced/money-contract';
import type { Kept } from '@intafaced/money-contract/rules';
import postgres from 'postgres';
import type { Address, Hex } from 'viem';
import type { Payment } from './network.js';

export type Sql = postgres.Sql<{ bigint: bigint }>;
/** The pool or a transaction on it. */
export type Db = postgres.ISql<{ bigint: bigint }>;
/** In a transaction, where a part of it can be taken back by itself. */
export type Tx = postgres.TransactionSql<{ bigint: bigint }>;

export const openDatabase = (url: string, max: number): Sql =>
  postgres(url, {
    max,
    onnotice: () => undefined,
    connection: { search_path: 'money', application_name: 'svc-money', statement_timeout: 10_000 },
    types: { bigint: postgres.BigInt },
  });

export interface PromiseRow {
  readonly id: bigint;
  readonly room: Room;
  readonly key: string;
  readonly user_id: string;
  readonly wallet: Address;
  readonly units: string;
  /** What of it comes out of savings in the same transaction. Null: nothing does. */
  readonly beside: string | null;
  /** Who signed it, where that isn't the wallet: whoever holds a card of its owner. */
  readonly by: Address | null;
  readonly signed: readonly string[];
  readonly pay_to: Address;
  readonly to_user: string | null;
  readonly nonce: Hex;
  readonly valid_from: bigint | null;
  readonly dies_at: bigint;
  readonly kind: Terms['what']['kind'];
  readonly title: string;
  readonly payee: string | null;
  readonly refunds: string | null;
  readonly taken_at: Date;
  readonly seen: 'moved' | 'stopped' | null;
  readonly seen_tx: Hex | null;
  readonly seen_log: number | null;
  readonly seen_units: string | null;
  readonly seen_block: bigint | null;
  readonly seen_block_hash: Hex | null;
  readonly seen_at: bigint | null;
  readonly other_to: Address | null;
  readonly other_units: string | null;
  readonly other_at: bigint | null;
  readonly ended: Kept['end'];
  readonly let_go_at: Date | null;
  /** Of `withBack`. */
  readonly back?:
    readonly { readonly tx: Hex; readonly log: number; readonly units: string; readonly at: number; readonly sure: boolean }[] | null;
}
/** And what came back of each, as a column of its own beside the others. */
export const withBack = (db: Db) => db`(
  SELECT json_agg(json_build_object('tx', b.tx, 'log', b.log, 'units', b.units::text, 'at', b.at, 'sure', b.sure) ORDER BY b.at, b.log)
  FROM came_back b WHERE b.room = promises.room AND b.key = promises.key) AS back`;

export const paymentOf = (row: PromiseRow): Payment => ({
  room: row.room,
  wallet: row.wallet,
  by: row.by,
  nonce: row.nonce,
  to: row.pay_to,
});

/** As the rules read it. */
export function keptOf(row: PromiseRow, chainId: number): Kept {
  const { seen, seen_tx: tx, seen_log: log, seen_block: block, seen_at: at, seen_units: units } = row;
  return {
    room: row.room,
    userId: row.user_id,
    wallet: row.wallet,
    terms: {
      key: row.key,
      amount: toAmount(BigInt(row.units)),
      to: row.pay_to,
      toUser: row.to_user,
      nonce: row.nonce,
      validFrom: row.valid_from === null ? null : toInstant(row.valid_from),
      diesAt: toInstant(row.dies_at),
      what: { kind: row.kind, title: row.title, payee: row.payee },
      refunds: row.refunds,
      ...(row.beside !== null && { beside: toAmount(BigInt(row.beside)) }),
      ...(row.by !== null && { by: row.by }),
    },
    signed: row.signed.map(BigInt),
    end: row.ended,
    letGo: row.let_go_at !== null,
    fact:
      seen === 'moved' && tx !== null && log !== null && block !== null && at !== null && units !== null
        ? { id: `${chainId}:${tx}:${log}`, at, block, units: BigInt(units) }
        : null,
    instead:
      seen === 'stopped' && row.other_to !== null && row.other_units !== null && row.other_at !== null
        ? { to: row.other_to, units: BigInt(row.other_units), at: row.other_at }
        : null,
    takenAt: row.taken_at.toISOString(),
    ...(row.back && {
      back: row.back.map((one) => ({
        id: `${chainId}:${one.tx}:${one.log}`,
        at: BigInt(one.at),
        units: BigInt(one.units),
        sure: one.sure,
      })),
    }),
  };
}

interface Fresh {
  readonly room: Room;
  readonly userId: string;
  readonly wallet: string;
  readonly terms: Terms;
  /** When it was signed, for one that was signed before promises were kept here. */
  readonly signedAt?: string;
}
/** False: something stands there already. */
export async function write(db: Db, { room, userId, wallet, terms, signedAt }: Fresh): Promise<boolean> {
  const { key, amount, to, toUser, nonce, validFrom, diesAt, what, refunds, beside, by } = terms;
  const units = toUnits(amount).toString();
  const made = await db`
    INSERT INTO promises (room, key, user_id, wallet, units, beside, by, signed, pay_to, to_user, nonce, valid_from, dies_at, kind, title, payee, refunds, carried, taken_at)
    VALUES (${room}, ${key}, ${userId}, ${wallet}, ${units}, ${beside === undefined ? null : toUnits(beside).toString()}, ${by ?? null}, ARRAY[${units}::numeric], ${to}, ${toUser}, ${hexOf(nonce)},
      ${validFrom === null ? null : toSeconds(validFrom)}, ${toSeconds(diesAt)}, ${what.kind}, ${what.title}, ${what.payee}, ${refunds},
      ${signedAt !== undefined}, ${signedAt === undefined ? db`now()` : signedAt})
    ON CONFLICT DO NOTHING RETURNING id`;
  return made.length === 1;
}
/** The same business for another amount. Each signature stays good at the token, so the highest is what counts against the wallet. */
export const alsoFor = (db: Db, { room, terms }: Pick<Fresh, 'room' | 'terms'>) => {
  const units = toUnits(terms.amount).toString();
  return db`
    UPDATE promises SET units = LEAST(units, ${units}::numeric), signed = array_append(signed, ${units}::numeric)
    WHERE room = ${room} AND key = ${terms.key} AND ended IS NULL AND NOT ${units}::numeric = ANY (signed)`;
};

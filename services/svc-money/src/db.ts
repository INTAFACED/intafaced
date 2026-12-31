import { hexOf } from '@intafaced/feature-kit';
import { toAmount, toInstant, toSeconds, toUnits, type Room, type Terms } from '@intafaced/money-contract';
import type { Kept } from '@intafaced/money-contract/rules';
import postgres from 'postgres';
import type { Address, Hex } from 'viem';
import type { Payment } from './network.js';

export type Sql = postgres.Sql<{ bigint: bigint }>;
/** The pool or a transaction on it. */
export type Db = postgres.ISql<{ bigint: bigint }>;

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
  readonly ended: Kept['end'];
}

export const paymentOf = (row: PromiseRow): Payment => ({
  room: row.room,
  wallet: row.wallet,
  nonce: row.nonce,
  to: row.pay_to,
  units: row.signed.map(BigInt),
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
    },
    signed: row.signed.map(BigInt),
    end: row.ended,
    fact:
      seen === 'moved' && tx !== null && log !== null && block !== null && at !== null && units !== null
        ? { id: `${chainId}:${tx}:${log}`, at, block, units: BigInt(units) }
        : null,
    takenAt: row.taken_at.toISOString(),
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
  const { key, amount, to, toUser, nonce, validFrom, diesAt, what, refunds } = terms;
  const units = toUnits(amount).toString();
  // What was let go because nobody had signed it was never anything.
  await db`DELETE FROM promises WHERE room = ${room} AND key = ${key} AND ended = 'never_signed'`;
  const made = await db`
    INSERT INTO promises (room, key, user_id, wallet, units, signed, pay_to, to_user, nonce, valid_from, dies_at, kind, title, payee, refunds, carried, taken_at)
    VALUES (${room}, ${key}, ${userId}, ${wallet}, ${units}, ARRAY[${units}::numeric], ${to}, ${toUser}, ${hexOf(nonce)},
      ${validFrom === null ? null : toSeconds(validFrom)}, ${toSeconds(diesAt)}, ${what.kind}, ${what.title}, ${what.payee}, ${refunds},
      ${signedAt !== undefined}, ${signedAt === undefined ? db`now()` : signedAt})
    ON CONFLICT DO NOTHING RETURNING id`;
  return made.length === 1;
}
/** The same business for less. The first signature stays good, so what counts against the wallet stays as it was. */
export const lower = (db: Db, { room, terms }: Pick<Fresh, 'room' | 'terms'>) => {
  const units = toUnits(terms.amount).toString();
  return db`
    UPDATE promises SET units = ${units}, signed = array_append(signed, ${units}::numeric)
    WHERE room = ${room} AND key = ${terms.key} AND ended IS NULL AND units > ${units}`;
};

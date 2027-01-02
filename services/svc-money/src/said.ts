import { NOTHING_SAID, type Said } from '@intafaced/money-contract/rules';
import type { Db } from './db.js';

/**
 * One person, one thing at a time: whoever takes a promise, counts a day or turns everything off waits for the one before. So once "off" is answered,
 * nothing that began before it can still be agreed to. It is always taken before a wallet's own lock.
 */
export const onePerson = (tx: Db, userId: string) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`money:payer:${userId}`}, 0))`;

export interface PayerRow {
  readonly off_since: Date | null;
  readonly on_since: Date | null;
  readonly day_units: string | null;
  readonly next_units: string | null;
  readonly next_from: Date | null;
  /** Null: from before this was written down, and then it was a day before `next_from`. */
  readonly next_asked: Date | null;
  /** Since when its owner has been told of it. Null: not yet. */
  readonly next_told: Date | null;
  /** It has its second day already. */
  readonly next_second: boolean;
}
const units = (text: string | null): bigint | null => (text === null ? null : BigInt(text));
export const saidOf = (row: PayerRow | undefined): Said =>
  row === undefined
    ? NOTHING_SAID
    : {
        offSince: row.off_since?.toISOString() ?? null,
        day: units(row.day_units),
        next:
          row.next_from === null
            ? null
            : {
                day: units(row.next_units),
                from: row.next_from.toISOString(),
                ...(row.next_asked !== null && { asked: row.next_asked.toISOString() }),
              },
      };

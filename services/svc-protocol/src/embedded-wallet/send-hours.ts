import type { Sql } from 'postgres';
import { SENDS_AN_HOUR } from '../keeper/hand-in.js';

/** Like `handInLimit`, and kept: neither a restart nor a second one of our services begins the hour anew. */
export const postgresHandInLimit =
  (sql: Sql, most = SENDS_AN_HOUR) =>
  async (userId: string, what: string): Promise<boolean> => {
    const said = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`protocol.wallet_send_hours:${userId}`}))`;
      await tx`DELETE FROM protocol.wallet_send_hours WHERE user_id = ${userId} AND at <= clock_timestamp() - interval '1 hour'`;
      const all = await tx<{ what: string }[]>`SELECT what FROM protocol.wallet_send_hours WHERE user_id = ${userId}`;
      const isKnown = all.some((one) => one.what === what);
      if (!isKnown && all.length >= most) return () => false;
      if (!isKnown) await tx`INSERT INTO protocol.wallet_send_hours (user_id, what, at) VALUES (${userId}, ${what}, clock_timestamp())`;
      return () => true;
    });
    return said();
  };

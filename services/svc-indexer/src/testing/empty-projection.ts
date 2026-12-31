import type { Sql } from 'postgres';

/**
 * Empties the projection between two tests, and every explorer table that hangs off `blocks` by its foreign keys.
 *
 * DELETE and not TRUNCATE: TRUNCATE makes new files for every table and index, which took most of each test, and a
 * test leaves a handful of rows. No table here has a sequence to restart.
 */
export async function emptyProjection(sql: Sql, ...also: ReadonlyArray<'explorer_tx_seen' | 'explorer_tokens'>): Promise<void> {
  const tables = ['positions', 'fills', 'book_levels', 'blocks', ...also];
  await sql.unsafe(tables.map((table) => `DELETE FROM ${table}`).join('; '));
}

import type { Sql } from 'postgres';
import { z } from 'zod';
import type { BuilderModeAlert, BuilderModeAlertStore } from './builder-mode.js';

/**
 * The builder-mode alerts (`trade.builder_mode_alerts`, drizzle/20261120161629_builder_mode_alerts.sql): one open alert per
 * venue and builder address, held by its partial unique index, so a retry or a concurrent check opens nothing twice.
 */

const AlertRow = z.object({
  id: z.string(),
  venue_id: z.string(),
  builder: z.string(),
  mode_seen: z.string(),
  required_mode: z.string(),
  contact: z.string(),
  opened_at: z.date(),
  cleared_at: z.date().nullable(),
  cleared_mode: z.string().nullable(),
});
type AlertRow = z.infer<typeof AlertRow>;

const alertOf = (r: AlertRow): BuilderModeAlert => ({
  id: r.id,
  venueId: r.venue_id,
  builder: r.builder,
  modeSeen: r.mode_seen,
  requiredMode: r.required_mode,
  contact: r.contact,
  openedAt: r.opened_at,
  clearedAt: r.cleared_at,
  clearedMode: r.cleared_mode,
});
const firstAlert = (rows: unknown): BuilderModeAlert | null => {
  const [row] = AlertRow.array().parse(rows);
  return row ? alertOf(row) : null;
};

export class SqlBuilderModeAlertStore implements BuilderModeAlertStore {
  constructor(private readonly sql: Sql) {}

  async open(a: Parameters<BuilderModeAlertStore['open']>[0]): Promise<BuilderModeAlert | null> {
    await this.sql`
      UPDATE trade.builder_mode_alerts
         SET cleared_at = ${a.at}, cleared_mode = ${a.modeSeen}, updated_at = now()
       WHERE venue_id = ${a.venueId} AND builder = ${a.builder} AND cleared_at IS NULL`;
    const rows = await this.sql`
      INSERT INTO trade.builder_mode_alerts (venue_id, builder, mode_seen, required_mode, contact, opened_at)
      VALUES (${a.venueId}, ${a.builder}, ${a.modeSeen}, ${a.requiredMode}, ${a.contact}, ${a.at})
      ON CONFLICT (venue_id, builder) WHERE cleared_at IS NULL DO NOTHING
      RETURNING id::text, venue_id, builder, mode_seen, required_mode, contact, opened_at, cleared_at, cleared_mode`;
    return firstAlert(rows);
  }

  async clear(a: Parameters<BuilderModeAlertStore['clear']>[0]): Promise<BuilderModeAlert | null> {
    const rows = await this.sql`
      UPDATE trade.builder_mode_alerts
         SET cleared_at = ${a.at}, cleared_mode = ${a.mode}, updated_at = now()
       WHERE venue_id = ${a.venueId} AND builder = ${a.builder} AND cleared_at IS NULL
      RETURNING id::text, venue_id, builder, mode_seen, required_mode, contact, opened_at, cleared_at, cleared_mode`;
    return firstAlert(rows);
  }

  async recent(limit: number): Promise<readonly BuilderModeAlert[]> {
    const rows = await this.sql`
      SELECT id::text, venue_id, builder, mode_seen, required_mode, contact, opened_at, cleared_at, cleared_mode
        FROM trade.builder_mode_alerts
       ORDER BY opened_at DESC, id DESC
       LIMIT ${limit}`;
    return AlertRow.array().parse(rows).map(alertOf);
  }
}

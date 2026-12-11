import type { Sql } from 'postgres';

const NAV_METRIC_KINDS = ['search_miss'] as const;
export type NavMetricKind = (typeof NAV_METRIC_KINDS)[number];

export interface NavMetricDay {
  day: string;
  count: number;
}

export interface NavMetricStore {
  count(kind: NavMetricKind, at: Date): Promise<void>;
  read(kind: NavMetricKind, from: string, to: string): Promise<NavMetricDay[]>;
}

const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

export function windowDays(now: Date, days: number): { from: string; to: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)));
  return { from: utcDay(start), to: utcDay(now) };
}

export class SqlNavMetricStore implements NavMetricStore {
  constructor(private readonly sql: Sql) {}

  async count(kind: NavMetricKind, at: Date): Promise<void> {
    await this.sql`
      INSERT INTO notify.nav_metric_counts (kind, day, count) VALUES (${kind}, ${utcDay(at)}::date, 1)
      ON CONFLICT (kind, day) DO UPDATE SET count = notify.nav_metric_counts.count + 1
    `;
  }

  async read(kind: NavMetricKind, from: string, to: string): Promise<NavMetricDay[]> {
    const rows = await this.sql<{ day: string; count: string }[]>`
      SELECT to_char(day, 'YYYY-MM-DD') AS day, count::text AS count FROM notify.nav_metric_counts
       WHERE kind = ${kind} AND day BETWEEN ${from}::date AND ${to}::date
       ORDER BY day
    `;
    return rows.map((row) => ({ day: row.day, count: Number(row.count) }));
  }
}

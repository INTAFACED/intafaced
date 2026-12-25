import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { AsOf, MaybeKnown, UserVenueAccount, UserVenueAccountSummary } from '@intafaced/venue-contracts';

const MARGIN_HISTORY_MAX = 200;
const LAST_WRITTEN_MAX = 5_000;

interface InFlightWrite {
  count: number;
  latestSeq: number;
  overlapped: boolean;
}

export interface VenueMarginSample {
  readonly asOf: Date;
  readonly asset: string;
  readonly equity: bigint;
  readonly maintenanceMargin: bigint;
  readonly marginRatio: MaybeKnown<bigint>;
  readonly crossState: 'healthy' | 'margin_call' | null;
}

export function sampleOf(read: AsOf<UserVenueAccountSummary>): VenueMarginSample | null {
  const s = read.value;
  const c = s.cross ?? null;
  // When whole account equity is not known (e.g. portfolio margin), s.equity is only a partial slice.
  if (!c && s.whole?.known === false) return null;
  return {
    asOf: read.asOf,
    asset: s.asset,
    equity: c ? c.equity : s.equity,
    maintenanceMargin: c ? c.maintenanceMargin : s.maintenanceMargin,
    marginRatio: c ? c.marginRatio : s.marginRatio,
    crossState: c ? c.state : null,
  };
}

export interface MarginSampleStore {
  record(account: UserVenueAccount, read: AsOf<UserVenueAccountSummary>): Promise<void>;
  history(account: UserVenueAccount): Promise<VenueMarginSample[]>;
}

const SampleRow = z.object({
  as_of: z.date(),
  asset: z.string(),
  equity: z.string(),
  maintenance_margin: z.string(),
  margin_ratio: z.string().nullable(),
  cross_state: z.enum(['healthy', 'margin_call']).nullable(),
});

export class VenueMarginSamples implements MarginSampleStore {
  private readonly lastWritten = new Map<string, string>();
  private readonly inFlight = new Map<string, InFlightWrite>();
  private nextSeq = 0;

  constructor(
    private readonly sql: Sql,
    private readonly onError: (error: unknown) => void = () => undefined,
    private readonly lastWrittenMax: number = LAST_WRITTEN_MAX,
  ) {}

  private remember(key: string, fingerprint: string): void {
    if (this.lastWrittenMax <= 0) return;
    this.lastWritten.delete(key);
    this.lastWritten.set(key, fingerprint);
    while (this.lastWritten.size > this.lastWrittenMax) {
      const oldest = this.lastWritten.keys().next().value;
      if (oldest === undefined) break;
      this.lastWritten.delete(oldest);
    }
  }

  async keep(account: UserVenueAccount, read: AsOf<UserVenueAccountSummary>): Promise<void> {
    await this.record(account, read).catch(this.onError);
  }

  async record(account: UserVenueAccount, read: AsOf<UserVenueAccountSummary>): Promise<void> {
    const s = sampleOf(read);
    if (s === null) return;
    const owner = account.owner.toLowerCase();
    const sub = account.subAccount ?? '';
    const equity = formatAmount(s.equity);
    const maintenance = formatAmount(s.maintenanceMargin);
    const ratio = s.marginRatio.known ? formatAmount(s.marginRatio.value) : null;
    const key = `${account.venueId}\u0000${owner}\u0000${sub}`;
    const fingerprint = `${s.asset}\u0000${equity}\u0000${maintenance}\u0000${ratio ?? ''}\u0000${s.crossState ?? ''}`;

    if (!this.inFlight.has(key) && this.lastWritten.get(key) === fingerprint) {
      this.remember(key, fingerprint);
      return;
    }

    const seq = ++this.nextSeq;
    const active = this.inFlight.get(key);
    if (active) {
      active.count += 1;
      active.latestSeq = seq;
      active.overlapped = true;
    } else {
      this.inFlight.set(key, { count: 1, latestSeq: seq, overlapped: false });
    }
    this.lastWritten.delete(key);

    let confirmedLatest = false;
    try {
      const sql = this.sql;
      // A successful statement can also be a timestamp conflict or a historical backfill.
      // Only skip the next read if this value matches the latest row or became the latest.
      const confirmed = await sql`
        WITH latest AS (
          SELECT as_of, asset, equity, maintenance_margin, margin_ratio, cross_state
            FROM trade.venue_margin_samples
           WHERE venue_id = ${account.venueId} AND owner = ${owner} AND sub_account = ${sub}
           ORDER BY as_of DESC LIMIT 1
        ), unchanged AS (
          SELECT 1 FROM latest
           WHERE asset = ${s.asset} AND equity = ${equity}::numeric
             AND maintenance_margin = ${maintenance}::numeric
             AND margin_ratio IS NOT DISTINCT FROM ${ratio}::numeric
             AND cross_state IS NOT DISTINCT FROM ${s.crossState}
        ), inserted AS (
          INSERT INTO trade.venue_margin_samples
            (venue_id, owner, sub_account, as_of, asset, equity, maintenance_margin, margin_ratio, cross_state)
          SELECT ${account.venueId}, ${owner}, ${sub}, ${s.asOf}, ${s.asset}, ${equity}, ${maintenance},
                 ${ratio}, ${s.crossState}
           WHERE NOT EXISTS (SELECT 1 FROM unchanged)
          ON CONFLICT DO NOTHING
          RETURNING as_of
        )
        SELECT 1 AS confirmed FROM unchanged
        UNION ALL
        SELECT 1 FROM inserted WHERE NOT EXISTS (SELECT 1 FROM latest WHERE latest.as_of >= inserted.as_of)
      `;
      confirmedLatest = confirmed.length === 1;
    } finally {
      const cur = this.inFlight.get(key);
      if (cur) {
        cur.count -= 1;
        if (cur.count === 0) {
          this.inFlight.delete(key);
          if (confirmedLatest && cur.latestSeq === seq && !cur.overlapped) {
            this.remember(key, fingerprint);
          } else {
            this.lastWritten.delete(key);
          }
        } else {
          this.lastWritten.delete(key);
        }
      }
    }
  }

  async history(account: UserVenueAccount): Promise<VenueMarginSample[]> {
    const rows = SampleRow.array().parse(
      await this.sql`
      SELECT as_of, asset, equity::text AS equity, maintenance_margin::text AS maintenance_margin,
             margin_ratio::text AS margin_ratio, cross_state
        FROM trade.venue_margin_samples
       WHERE venue_id = ${account.venueId} AND owner = ${account.owner.toLowerCase()} AND sub_account = ${account.subAccount ?? ''}
       ORDER BY as_of DESC
       LIMIT ${MARGIN_HISTORY_MAX}
    `,
    );
    return rows.map((r) => ({
      asOf: r.as_of,
      asset: r.asset,
      equity: parseAmount(r.equity),
      maintenanceMargin: parseAmount(r.maintenance_margin),
      marginRatio: r.margin_ratio === null ? { known: false } : { known: true, value: parseAmount(r.margin_ratio) },
      crossState: r.cross_state,
    }));
  }
}

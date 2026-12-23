import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { AsOf, MaybeKnown, UserVenueAccount, UserVenueAccountSummary } from '@intafaced/venue-contracts';

const MARGIN_HISTORY_MAX = 200;

export interface VenueMarginSample {
  readonly asOf: Date;
  readonly asset: string;
  readonly equity: bigint;
  readonly maintenanceMargin: bigint;
  readonly marginRatio: MaybeKnown<bigint>;
  readonly crossState: 'healthy' | 'margin_call' | null;
}

export function sampleOf(read: AsOf<UserVenueAccountSummary>): VenueMarginSample {
  const s = read.value;
  const c = s.cross ?? null;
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

const MARGIN_CACHE_MAX = 4096;
const MARGIN_CACHE_TTL_MS = 30_000;

interface CachedMarginFingerprint {
  readonly fp: string;
  readonly checkedAt: number;
}

export interface VenueMarginSamplesOptions {
  readonly ttlMs?: number;
  readonly nowMs?: () => number;
}

interface LatestMarginRow {
  as_of: Date;
  asset: string;
  equity: string;
  maintenance_margin: string;
  margin_ratio: string | null;
  cross_state: 'healthy' | 'margin_call' | null;
}

function marginFingerprint(fields: {
  readonly asset: string;
  readonly equity: string;
  readonly maintenance: string;
  readonly ratio: string | null;
  readonly crossState: 'healthy' | 'margin_call' | null;
}): string {
  return `${fields.asset}\u0000${fields.equity}\u0000${fields.maintenance}\u0000${fields.ratio ?? ''}\u0000${fields.crossState ?? ''}`;
}

export class VenueMarginSamples implements MarginSampleStore {
  private readonly lastKept = new Map<string, CachedMarginFingerprint>();
  private readonly ttlMs: number;
  private readonly nowMs: () => number;

  constructor(
    private readonly sql: Sql,
    private readonly onError: (error: unknown) => void = () => undefined,
    options?: VenueMarginSamplesOptions,
  ) {
    this.ttlMs = options?.ttlMs ?? MARGIN_CACHE_TTL_MS;
    this.nowMs = options?.nowMs ?? Date.now;
  }

  async keep(account: UserVenueAccount, read: AsOf<UserVenueAccountSummary>): Promise<void> {
    await this.record(account, read).catch(this.onError);
  }

  private remember(key: string, fp: string, checkedAt: number): void {
    if (this.lastKept.has(key)) this.lastKept.delete(key);
    else if (this.lastKept.size >= MARGIN_CACHE_MAX) {
      const oldest = this.lastKept.keys().next().value;
      if (oldest !== undefined) this.lastKept.delete(oldest);
    }
    this.lastKept.set(key, { fp, checkedAt });
  }

  async record(account: UserVenueAccount, read: AsOf<UserVenueAccountSummary>): Promise<void> {
    const s = sampleOf(read);
    const owner = account.owner.toLowerCase();
    const sub = account.subAccount ?? '';
    const equity = formatAmount(s.equity);
    const maintenance = formatAmount(s.maintenanceMargin);
    const ratio = s.marginRatio.known ? formatAmount(s.marginRatio.value) : null;
    const key = `${account.venueId}\u0000${owner}\u0000${sub}`;
    const fp = marginFingerprint({ asset: s.asset, equity, maintenance, ratio, crossState: s.crossState });
    const now = this.nowMs();
    const prev = this.lastKept.get(key);
    if (this.ttlMs > 0 && prev && prev.fp === fp && now - prev.checkedAt < this.ttlMs) return;

    const [latest] = await this.sql<LatestMarginRow[]>`
      WITH latest AS (
        SELECT as_of, asset, equity, maintenance_margin, margin_ratio, cross_state
          FROM trade.venue_margin_samples
         WHERE venue_id = ${account.venueId} AND owner = ${owner} AND sub_account = ${sub}
         ORDER BY as_of DESC LIMIT 1
      ),
      ins AS (
        INSERT INTO trade.venue_margin_samples
          (venue_id, owner, sub_account, as_of, asset, equity, maintenance_margin, margin_ratio, cross_state)
        SELECT ${account.venueId}, ${owner}, ${sub}, ${s.asOf}, ${s.asset}, ${equity}, ${maintenance},
               ${ratio}, ${s.crossState}
         WHERE NOT EXISTS (
           SELECT 1 FROM latest
            WHERE latest.asset = ${s.asset} AND latest.equity = ${equity}::numeric
              AND latest.maintenance_margin = ${maintenance}::numeric
              AND latest.margin_ratio IS NOT DISTINCT FROM ${ratio}::numeric
              AND latest.cross_state IS NOT DISTINCT FROM ${s.crossState}
         )
        ON CONFLICT DO NOTHING
        RETURNING as_of, asset, equity::text AS equity, maintenance_margin::text AS maintenance_margin,
                  margin_ratio::text AS margin_ratio, cross_state
      )
      SELECT as_of, asset, equity, maintenance_margin, margin_ratio, cross_state FROM ins
      UNION ALL
      SELECT as_of, asset, equity::text AS equity, maintenance_margin::text AS maintenance_margin,
             margin_ratio::text AS margin_ratio, cross_state FROM latest
      ORDER BY as_of DESC
      LIMIT 1
    `;
    if (latest && this.ttlMs > 0) {
      this.remember(
        key,
        marginFingerprint({
          asset: latest.asset,
          equity: formatAmount(parseAmount(latest.equity)),
          maintenance: formatAmount(parseAmount(latest.maintenance_margin)),
          ratio: latest.margin_ratio === null ? null : formatAmount(parseAmount(latest.margin_ratio)),
          crossState: latest.cross_state,
        }),
        now,
      );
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

import type { Sql } from 'postgres';
import { randomUUID } from 'node:crypto';
import { formatAmount, parseAmount, SCALE, type Amount } from '@intafaced/ledger-client';

export interface PriceRangeSettings {
  readonly max: Amount;
  readonly trigger: Amount;
  readonly cadenceSeconds: number;
}

export type BandReason =
  | 'price_range_unset'
  | 'not_worked_yet'
  | 'limits_changed'
  | 'stale'
  | 'unreadable'
  | 'inputs_missing'
  | 'within_trigger'
  | 'widened'
  | 'capped';

export function readPriceRangeSettings(
  row: {
    readonly priceRangeMax: string | null;
    readonly priceRangeTrigger: string | null;
    readonly priceRangeCadenceSeconds: string | null;
  } | null,
): PriceRangeSettings | null {
  if (row?.priceRangeMax == null || row.priceRangeTrigger == null || row.priceRangeCadenceSeconds == null) return null;
  let max: Amount;
  let trigger: Amount;
  try {
    max = parseAmount(row.priceRangeMax);
    trigger = parseAmount(row.priceRangeTrigger);
  } catch {
    return null;
  }
  const cadenceSeconds = /^\d+$/.test(row.priceRangeCadenceSeconds) ? Number(row.priceRangeCadenceSeconds) : NaN;
  if (max <= 0n || max >= SCALE || trigger < 0n || trigger >= SCALE) return null;
  if (!Number.isSafeInteger(cadenceSeconds) || cadenceSeconds < 1 || cadenceSeconds > 86_400) return null;
  return { max, trigger, cadenceSeconds };
}

function widestBand(staticBand: Amount, settings: PriceRangeSettings | null): Amount {
  return settings && settings.max > staticBand ? settings.max : staticBand;
}

export interface BandWorking {
  readonly band: Amount;
  readonly premium: Amount | null;
  readonly reason: Extract<BandReason, 'inputs_missing' | 'within_trigger' | 'widened' | 'capped'>;
}

function workBand(input: {
  readonly staticBand: Amount;
  readonly settings: PriceRangeSettings;
  readonly mark: Amount | null;
  readonly bookMid: Amount | null;
}): BandWorking {
  const { staticBand, settings, mark, bookMid } = input;
  if (mark == null || bookMid == null || mark <= 0n || bookMid <= 0n) {
    return { band: staticBand, premium: null, reason: 'inputs_missing' };
  }
  const gap = bookMid > mark ? bookMid - mark : mark - bookMid;
  const premium = (gap * SCALE) / mark;
  if (premium <= settings.trigger) return { band: staticBand, premium, reason: 'within_trigger' };
  const widest = widestBand(staticBand, settings);
  const widened = staticBand + premium;
  return widened >= widest ? { band: widest, premium, reason: 'capped' } : { band: widened, premium, reason: 'widened' };
}

export interface PriceBandRecord {
  readonly marketId: string;
  readonly band: Amount;
  readonly staticBand: Amount;
  readonly premium: Amount | null;
  readonly mark: Amount | null;
  readonly bookMid: Amount | null;
  readonly reason: BandWorking['reason'];
  readonly riskVersion: string;
  readonly checkedAt: Date;
  readonly changedAt: Date;
}

export interface BandInForce {
  readonly fraction: Amount;
  readonly staticFraction: Amount;
  readonly source: 'static' | 'dynamic';
  readonly reason: BandReason;
  readonly max: Amount | null;
  readonly premium: Amount | null;
  readonly checkedAt: Date | null;
  readonly changedAt: Date | null;
}

export function staticBandInForce(staticBand: Amount, reason: BandReason, max: Amount | null = null): BandInForce {
  return {
    fraction: staticBand,
    staticFraction: staticBand,
    source: 'static',
    reason,
    max,
    premium: null,
    checkedAt: null,
    changedAt: null,
  };
}

function staleAfterMs(settings: PriceRangeSettings, jobIntervalMs: number): number {
  return 2 * Math.max(settings.cadenceSeconds * 1000, jobIntervalMs);
}

export function bandInForce(input: {
  readonly staticBand: Amount;
  readonly settings: PriceRangeSettings | null;
  readonly riskVersion: string;
  readonly current: PriceBandRecord | null;
  readonly now: Date;
  readonly jobIntervalMs: number;
}): BandInForce {
  const { staticBand, settings, current } = input;
  const fallback = (reason: BandReason): BandInForce => ({
    ...staticBandInForce(staticBand, reason, settings?.max ?? null),
    premium: current?.premium ?? null,
    checkedAt: current?.checkedAt ?? null,
    changedAt: current?.changedAt ?? null,
  });
  if (!settings) return fallback('price_range_unset');
  if (!current) return fallback('not_worked_yet');
  if (current.riskVersion !== input.riskVersion || current.staticBand !== staticBand) return fallback('limits_changed');
  if (input.now.getTime() - current.checkedAt.getTime() > staleAfterMs(settings, input.jobIntervalMs)) return fallback('stale');
  const widest = widestBand(staticBand, settings);
  const band = current.band < staticBand ? staticBand : current.band > widest ? widest : current.band;
  return {
    fraction: band,
    staticFraction: staticBand,
    source: band > staticBand ? 'dynamic' : 'static',
    reason: current.reason,
    max: settings.max,
    premium: current.premium,
    checkedAt: current.checkedAt,
    changedAt: current.changedAt,
  };
}

export interface PriceBandChange {
  readonly marketId: string;
  readonly band: Amount;
  readonly previousBand: Amount | null;
  readonly staticBand: Amount;
  readonly premium: Amount | null;
  readonly reason: BandWorking['reason'];
  readonly riskVersion: string;
  readonly changedAt: Date;
}

export interface PriceBandStore {
  current(marketId: string): Promise<PriceBandRecord | null>;
  record(working: Omit<PriceBandRecord, 'changedAt'>): Promise<{ readonly recorded: boolean; readonly changed: boolean }>;
  changes(marketId: string, limit: number): Promise<PriceBandChange[]>;
}

interface CurrentRow {
  market_id: string;
  band: string;
  static_band: string;
  premium: string | null;
  mark: string | null;
  book_mid: string | null;
  reason: BandWorking['reason'];
  risk_version: string;
  checked_at: Date;
  changed_at: Date;
}

const amountOrNull = (v: string | null): Amount | null => (v == null ? null : parseAmount(v));
const textOrNull = (v: Amount | null): string | null => (v == null ? null : formatAmount(v));

function presentCurrent(row: CurrentRow): PriceBandRecord {
  return {
    marketId: row.market_id,
    band: parseAmount(row.band),
    staticBand: parseAmount(row.static_band),
    premium: amountOrNull(row.premium),
    mark: amountOrNull(row.mark),
    bookMid: amountOrNull(row.book_mid),
    reason: row.reason,
    riskVersion: row.risk_version,
    checkedAt: row.checked_at,
    changedAt: row.changed_at,
  };
}

export interface PriceBandView {
  readonly marketId: string;
  readonly current: {
    readonly band: string;
    readonly staticBand: string;
    readonly premium: string | null;
    readonly mark: string | null;
    readonly bookMid: string | null;
    readonly reason: BandWorking['reason'];
    readonly riskVersion: string;
    readonly checkedAt: string;
    readonly changedAt: string;
  } | null;
  readonly changes: readonly {
    readonly band: string;
    readonly previousBand: string | null;
    readonly staticBand: string;
    readonly premium: string | null;
    readonly reason: BandWorking['reason'];
    readonly riskVersion: string;
    readonly changedAt: string;
  }[];
}

export async function priceBandView(store: PriceBandStore, marketId: string, limit = 50): Promise<PriceBandView> {
  const [current, changes] = await Promise.all([store.current(marketId), store.changes(marketId, limit)]);
  return {
    marketId,
    current: current && {
      band: formatAmount(current.band),
      staticBand: formatAmount(current.staticBand),
      premium: textOrNull(current.premium),
      mark: textOrNull(current.mark),
      bookMid: textOrNull(current.bookMid),
      reason: current.reason,
      riskVersion: current.riskVersion,
      checkedAt: current.checkedAt.toISOString(),
      changedAt: current.changedAt.toISOString(),
    },
    changes: changes.map((c) => ({
      band: formatAmount(c.band),
      previousBand: textOrNull(c.previousBand),
      staticBand: formatAmount(c.staticBand),
      premium: textOrNull(c.premium),
      reason: c.reason,
      riskVersion: c.riskVersion,
      changedAt: c.changedAt.toISOString(),
    })),
  };
}

export function sqlPriceBandStore(sql: Sql): PriceBandStore {
  return {
    async current(marketId) {
      const [row] = await sql<CurrentRow[]>`
        SELECT market_id, band, static_band, premium, mark, book_mid, reason, risk_version::text, checked_at, changed_at
          FROM trade.futures_price_band_current WHERE market_id = ${marketId}`;
      return row ? presentCurrent(row) : null;
    },
    async record(w) {
      return sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.futures_price_band:${w.marketId}`}, 0))`;
        const [prev] = await tx<{ band: string; checked_at: Date; changed_at: Date }[]>`
          SELECT band, checked_at, changed_at FROM trade.futures_price_band_current WHERE market_id = ${w.marketId}`;
        if (prev && prev.checked_at.getTime() >= w.checkedAt.getTime()) return { recorded: false, changed: false };
        const band = formatAmount(w.band);
        const changed = !prev || prev.band !== band;
        const changedAt = changed ? w.checkedAt : prev.changed_at;
        await tx`
          INSERT INTO trade.futures_price_band_current
            (market_id, band, static_band, premium, mark, book_mid, reason, risk_version, checked_at, changed_at)
          VALUES (${w.marketId}, ${band}, ${formatAmount(w.staticBand)}, ${textOrNull(w.premium)}, ${textOrNull(w.mark)},
                  ${textOrNull(w.bookMid)}, ${w.reason}, ${w.riskVersion}::bigint, ${w.checkedAt.toISOString()},
                  ${changedAt.toISOString()})
          ON CONFLICT (market_id) DO UPDATE SET
            band = EXCLUDED.band, static_band = EXCLUDED.static_band, premium = EXCLUDED.premium, mark = EXCLUDED.mark,
            book_mid = EXCLUDED.book_mid, reason = EXCLUDED.reason, risk_version = EXCLUDED.risk_version,
            checked_at = EXCLUDED.checked_at, changed_at = EXCLUDED.changed_at`;
        if (changed) {
          await tx`
            INSERT INTO trade.futures_price_band_changes
              (id, market_id, band, previous_band, static_band, premium, mark, book_mid, reason, risk_version, changed_at)
            VALUES (${randomUUID()}, ${w.marketId}, ${band}, ${prev?.band ?? null}, ${formatAmount(w.staticBand)},
                    ${textOrNull(w.premium)}, ${textOrNull(w.mark)}, ${textOrNull(w.bookMid)}, ${w.reason},
                    ${w.riskVersion}::bigint, ${w.checkedAt.toISOString()})`;
        }
        return { recorded: true, changed };
      });
    },
    async changes(marketId, limit) {
      const rows = await sql<
        {
          market_id: string;
          band: string;
          previous_band: string | null;
          static_band: string;
          premium: string | null;
          reason: BandWorking['reason'];
          risk_version: string;
          changed_at: Date;
        }[]
      >`
        SELECT market_id, band, previous_band, static_band, premium, reason, risk_version::text, changed_at
          FROM trade.futures_price_band_changes
         WHERE market_id = ${marketId}
         ORDER BY changed_at DESC, id
         LIMIT ${limit}`;
      return rows.map((r) => ({
        marketId: r.market_id,
        band: parseAmount(r.band),
        previousBand: amountOrNull(r.previous_band),
        staticBand: parseAmount(r.static_band),
        premium: amountOrNull(r.premium),
        reason: r.reason,
        riskVersion: r.risk_version,
        changedAt: r.changed_at,
      }));
    },
  };
}

export interface PriceBandTickDeps {
  readonly staticBand: Amount | null;
  readonly markets: () => Promise<readonly { readonly id: string; readonly symbol: string }[]>;
  readonly limitsFor: (
    marketIds: readonly string[],
  ) => Promise<ReadonlyMap<string, { readonly version: string; readonly settings: PriceRangeSettings | null }>>;
  readonly mark: (marketId: string, symbol: string) => Promise<Amount | null>;
  readonly bookMid: (marketId: string, symbol: string) => Promise<Amount | null>;
  readonly store: PriceBandStore;
  readonly now: () => Date;
}

export interface PriceBandTickResult {
  readonly worked: { readonly marketId: string; readonly band: string; readonly reason: BandReason; readonly changed: boolean }[];
  readonly failed: { readonly marketId: string; readonly message: string }[];
}

export async function runPriceBandTick(deps: PriceBandTickDeps): Promise<PriceBandTickResult> {
  const worked: PriceBandTickResult['worked'][number][] = [];
  const failed: PriceBandTickResult['failed'][number][] = [];
  if (deps.staticBand == null) return { worked, failed };
  const staticBand = deps.staticBand;
  const markets = await deps.markets();
  const limitsOf = markets.length === 0 ? new Map() : await deps.limitsFor(markets.map((m) => m.id));
  for (const market of markets) {
    try {
      const limits = limitsOf.get(market.id);
      if (!limits?.settings) continue;
      const now = deps.now();
      const current = await deps.store.current(market.id);
      const due =
        !current ||
        current.riskVersion !== limits.version ||
        current.staticBand !== staticBand ||
        now.getTime() - current.checkedAt.getTime() >= limits.settings.cadenceSeconds * 1000;
      if (!due) continue;
      const [mark, bookMid] = await Promise.all([
        deps.mark(market.id, market.symbol).catch(() => null),
        deps.bookMid(market.id, market.symbol).catch(() => null),
      ]);
      const w = workBand({ staticBand, settings: limits.settings, mark, bookMid });
      const { recorded, changed } = await deps.store.record({
        marketId: market.id,
        band: w.band,
        staticBand,
        premium: w.premium,
        mark,
        bookMid,
        reason: w.reason,
        riskVersion: limits.version,
        checkedAt: now,
      });
      if (recorded) worked.push({ marketId: market.id, band: formatAmount(w.band), reason: w.reason, changed });
    } catch (err) {
      failed.push({ marketId: market.id, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return { worked, failed };
}

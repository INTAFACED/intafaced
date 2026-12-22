const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const dec = (v: unknown): v is string => typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v);
const decOrNull = (v: unknown): v is string | null => v === null || dec(v);
const uint = (v: unknown): v is string => typeof v === 'string' && /^(?:0|[1-9]\d*)$/.test(v);

export interface RiskLimitValues {
  readonly collar: string | null;
  readonly fatFinger: string | null;
  readonly slippageCap: string | null;
  readonly throttle: string | null;
  readonly circuitBreaker: string | null;
  readonly oiLimit: string | null;
  readonly oiShareBps: string | null;
  readonly priceRangeMax: string | null;
  readonly priceRangeTrigger: string | null;
  readonly priceRangeCadenceSeconds: string | null;
}

export interface RiskCurrent extends RiskLimitValues {
  readonly marketId: string;
  readonly version: string;
}

export interface RiskVersionRow extends RiskCurrent {
  readonly operatorId: string;
  readonly approverId: string;
  readonly reason: string;
  readonly approvalId: string;
  readonly createdAt: string;
}

function limitValues(v: Record<string, unknown>): RiskLimitValues | null {
  if (!decOrNull(v.collar) || !decOrNull(v.fatFinger)) return null;
  if (!(v.slippageCap === null || uint(v.slippageCap)) || !(v.throttle === null || uint(v.throttle))) return null;
  if (!(v.circuitBreaker === null || uint(v.circuitBreaker))) return null;
  const oiLimit = v.oiLimit === undefined ? null : v.oiLimit;
  const oiShareBps = v.oiShareBps === undefined ? null : v.oiShareBps;
  if (!decOrNull(oiLimit) || !(oiShareBps === null || uint(oiShareBps))) return null;
  const priceRangeMax = v.priceRangeMax === undefined ? null : v.priceRangeMax;
  const priceRangeTrigger = v.priceRangeTrigger === undefined ? null : v.priceRangeTrigger;
  const priceRangeCadenceSeconds = v.priceRangeCadenceSeconds === undefined ? null : v.priceRangeCadenceSeconds;
  if (!decOrNull(priceRangeMax) || !decOrNull(priceRangeTrigger)) return null;
  if (!(priceRangeCadenceSeconds === null || uint(priceRangeCadenceSeconds))) return null;
  return {
    collar: v.collar,
    fatFinger: v.fatFinger,
    slippageCap: v.slippageCap as string | null,
    throttle: v.throttle as string | null,
    circuitBreaker: v.circuitBreaker as string | null,
    oiLimit,
    oiShareBps: oiShareBps as string | null,
    priceRangeMax,
    priceRangeTrigger,
    priceRangeCadenceSeconds: priceRangeCadenceSeconds as string | null,
  };
}

export function parseRiskCurrent(raw: unknown): RiskCurrent | null {
  if (!rec(raw) || !str(raw.marketId) || !uint(raw.version)) return null;
  const limits = limitValues(raw);
  return limits ? { marketId: raw.marketId, version: raw.version, ...limits } : null;
}

export function parseRiskHistory(raw: unknown): readonly RiskVersionRow[] | null {
  if (!Array.isArray(raw)) return null;
  const rows: RiskVersionRow[] = [];
  for (const item of raw) {
    const current = parseRiskCurrent(item);
    if (!current || !rec(item)) return null;
    if (!str(item.operatorId) || !str(item.approverId) || !str(item.reason) || !str(item.approvalId) || !str(item.createdAt)) return null;
    rows.push({
      ...current,
      operatorId: item.operatorId,
      approverId: item.approverId,
      reason: item.reason,
      approvalId: item.approvalId,
      createdAt: item.createdAt,
    });
  }
  return rows;
}

type PriceBandReason = 'within_trigger' | 'widened' | 'capped' | 'inputs_missing';
const BAND_REASONS: readonly string[] = ['within_trigger', 'widened', 'capped', 'inputs_missing'];

export interface PriceBandChangeRow {
  readonly band: string;
  readonly previousBand: string | null;
  readonly staticBand: string;
  readonly premium: string | null;
  readonly reason: PriceBandReason;
  readonly riskVersion: string;
  readonly changedAt: string;
}

export interface PriceBandView {
  readonly marketId: string;
  readonly current: {
    readonly band: string;
    readonly staticBand: string;
    readonly premium: string | null;
    readonly mark: string | null;
    readonly bookMid: string | null;
    readonly reason: PriceBandReason;
    readonly riskVersion: string;
    readonly checkedAt: string;
    readonly changedAt: string;
  } | null;
  readonly changes: readonly PriceBandChangeRow[];
}

export interface RiskRead {
  readonly current: RiskCurrent;
  readonly history: readonly RiskVersionRow[];
  readonly band: PriceBandView | null;
  readonly bandRefusal: string | null;
}

const bandReason = (v: unknown): v is PriceBandReason => typeof v === 'string' && BAND_REASONS.includes(v);

function parseBandChange(v: unknown): PriceBandChangeRow | null {
  if (!rec(v) || !dec(v.band) || !decOrNull(v.previousBand) || !dec(v.staticBand) || !decOrNull(v.premium)) return null;
  if (!bandReason(v.reason) || !uint(v.riskVersion) || !str(v.changedAt)) return null;
  return {
    band: v.band,
    previousBand: v.previousBand,
    staticBand: v.staticBand,
    premium: v.premium,
    reason: v.reason,
    riskVersion: v.riskVersion,
    changedAt: v.changedAt,
  };
}

export function parsePriceBandView(raw: unknown): PriceBandView | null {
  if (!rec(raw) || !str(raw.marketId) || !Array.isArray(raw.changes)) return null;
  const changes = raw.changes.map(parseBandChange);
  if (!changes.every((c): c is PriceBandChangeRow => c !== null)) return null;
  if (raw.current === null) return { marketId: raw.marketId, current: null, changes };
  const c = raw.current;
  if (!rec(c) || !dec(c.band) || !dec(c.staticBand) || !decOrNull(c.premium) || !decOrNull(c.mark) || !decOrNull(c.bookMid)) return null;
  if (!bandReason(c.reason) || !uint(c.riskVersion) || !str(c.checkedAt) || !str(c.changedAt)) return null;
  return {
    marketId: raw.marketId,
    current: {
      band: c.band,
      staticBand: c.staticBand,
      premium: c.premium,
      mark: c.mark,
      bookMid: c.bookMid,
      reason: c.reason,
      riskVersion: c.riskVersion,
      checkedAt: c.checkedAt,
      changedAt: c.changedAt,
    },
    changes,
  };
}

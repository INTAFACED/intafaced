import { TIER_ORDER, type Principal } from '@intafaced/auth';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { OTC_DESK_LAW_RESIDUAL, OtcError, type OtcErrorCode } from './errors.js';
import { normalizeOtcAsset } from './mid-source.js';

export type OtcMinTier = Exclude<Principal['tier'], 'none'>;
export type OtcCounterpartyMode = 'platform' | 'maker';
export type OtcDeskLaw =
  | { readonly published: false }
  | {
      readonly published: true;
      readonly spreadBps: number;
      readonly minStake: Amount;
      readonly counterparty: OtcCounterpartyMode;
      readonly quoteTtlMs: number;
      readonly maxMidAgeSeconds: number;
      readonly settleWindowMs?: number | null;
      readonly minNotional?: Readonly<Record<string, Amount>> | null;
      readonly assets?: readonly string[] | null;
      readonly minTier?: OtcMinTier | null;
    };

export const UNPUBLISHED_OTC_DESK_LAW: OtcDeskLaw = { published: false };

function refuse(message: string, code: OtcErrorCode = 'trade.otc_desk_law_blank'): never {
  throw new OtcError(message, code, OTC_DESK_LAW_RESIDUAL);
}

function isInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function lawAmount(value: unknown, label: string): Amount {
  if (typeof value !== 'string' || !value.trim()) refuse(`${label} must be a decimal string`);
  let amount: Amount;
  try {
    amount = parseAmount(value);
  } catch {
    refuse(`${label} is not a valid amount`);
  }
  if (amount < 0n) refuse(`${label} must be non-negative`);
  return amount;
}

export function parseOtcDeskLawJson(raw: string | null | undefined): OtcDeskLaw {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return UNPUBLISHED_OTC_DESK_LAW;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    refuse('TRADE_OTC_DESK_LAW is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object') refuse('TRADE_OTC_DESK_LAW must be an object');
  const obj = parsed as Record<string, unknown>;
  if (obj.published === false) return UNPUBLISHED_OTC_DESK_LAW;
  if (obj.published !== true) refuse('TRADE_OTC_DESK_LAW.published must be true or false');
  const { spreadBps, counterparty, quoteTtlMs, maxMidAgeSeconds } = obj;
  if (!isInt(spreadBps, 0, 5000)) refuse('TRADE_OTC_DESK_LAW.spreadBps must be an integer 0..5000', 'trade.otc_bad_spread');
  const minStake = lawAmount(obj.minStake, 'TRADE_OTC_DESK_LAW.minStake');
  if (counterparty !== 'platform' && counterparty !== 'maker') refuse('TRADE_OTC_DESK_LAW.counterparty must be platform|maker');
  if (!isInt(quoteTtlMs, 1_000, 3_600_000)) {
    refuse('TRADE_OTC_DESK_LAW.quoteTtlMs must be an integer 1000..3600000 — refuse rather than invent 30000');
  }
  if (!isInt(maxMidAgeSeconds, 1, 86_400)) {
    refuse('TRADE_OTC_DESK_LAW.maxMidAgeSeconds must be an integer 1..86400 — refuse rather than invent mid freshness');
  }
  const settleWindowMs = obj.settleWindowMs ?? null;
  if (settleWindowMs !== null && !isInt(settleWindowMs, 1_000, 86_400_000)) {
    refuse('TRADE_OTC_DESK_LAW.settleWindowMs must be an integer 1000..86400000, or left out for no deferral');
  }
  const minNotional = parseMinNotional(obj.minNotional ?? null);
  const assets = parseAssets(obj.assets ?? null);
  const minTier = parseMinTier(obj.minTier ?? null);
  return { published: true, spreadBps, minStake, counterparty, quoteTtlMs, maxMidAgeSeconds, settleWindowMs, minNotional, assets, minTier };
}

function parseMinTier(raw: unknown): OtcMinTier | null {
  if (raw === null) return null;
  if (typeof raw === 'string' && raw !== 'none' && Object.hasOwn(TIER_ORDER, raw)) return raw as OtcMinTier;
  const tiers = Object.keys(TIER_ORDER).filter((tier) => tier !== 'none');
  refuse(`TRADE_OTC_DESK_LAW.minTier must be one of ${tiers.join(', ')}, or left out (got ${JSON.stringify(raw)})`);
}

function parseAssets(raw: unknown): readonly string[] | null {
  if (raw === null) return null;
  const why = (text: string) => refuse(`TRADE_OTC_DESK_LAW.assets ${text}`);
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 200) why('must be a list of 1 to 200 asset ids, or left out');
  const out: string[] = [];
  for (const item of raw as unknown[]) {
    const asset = typeof item === 'string' && item.length <= 32 ? normalizeOtcAsset(item) : null;
    if (asset == null) return why(`has an unusable asset id ${JSON.stringify(item)}`);
    if (out.includes(asset)) why(`names ${asset} twice`);
    out.push(asset);
  }
  return out;
}

function parseMinNotional(raw: unknown): Readonly<Record<string, Amount>> | null {
  if (raw === null) return null;
  const label = 'TRADE_OTC_DESK_LAW.minNotional';
  if (typeof raw !== 'object' || Array.isArray(raw)) refuse(`${label} must be an object of quote asset to decimal string, or left out`);
  const out: Record<string, Amount> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const asset = normalizeOtcAsset(key);
    if (asset == null) return refuse(`${label} has an unusable asset id ${JSON.stringify(key)}`);
    if (Object.hasOwn(out, asset)) refuse(`${label} names ${asset} twice`);
    out[asset] = lawAmount(value, `${label} .${asset}`);
  }
  return out;
}

export function otcMinNotionalFor(law: Extract<OtcDeskLaw, { published: true }>, quoteAsset: string): Amount | null {
  return law.minNotional != null && Object.hasOwn(law.minNotional, quoteAsset) ? (law.minNotional[quoteAsset] ?? null) : null;
}

export function requirePublishedOtcDeskLaw(law: OtcDeskLaw | null | undefined): Extract<OtcDeskLaw, { published: true }> {
  if (!law || law.published !== true) {
    logRefusalSpec('trade.otc_desk_law_blank');
    refuse(OTC_DESK_LAW_RESIDUAL);
  }
  return law;
}

export function otcDeskLawStatusLine(law: OtcDeskLaw): string {
  if (law.published !== true) {
    logRefusalSpec('trade.otc_desk_law_blank');
    return 'published=0 residual=otc_desk_law_unset';
  }
  const minNotional = Object.entries(law.minNotional ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([asset, amount]) => `${asset}:${formatAmount(amount)}`)
    .join(',');
  return `published=1 spreadBps=${law.spreadBps} counterparty=${law.counterparty} ttlMs=${law.quoteTtlMs} maxMidAgeSeconds=${law.maxMidAgeSeconds} settleWindowMs=${law.settleWindowMs ?? 'unset'} minStake=${formatAmount(law.minStake)} minNotional=${minNotional || 'unset'} assets=${law.assets?.join(',') || 'unset'} minTier=${law.minTier ?? 'unset'}`;
}

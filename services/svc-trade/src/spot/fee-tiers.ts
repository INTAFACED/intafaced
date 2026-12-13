import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { FeeScheduleError, REGULAR_FEE_TIER, TRADE_FEE_SCHEDULE_ENV, type FeeScheduleRow } from './fee-schedule.js';
import { RECOGNISED_PROOF_TYPES, VIP_PROOF_MAX_BYTES_CEILING, type VipApplicationRules } from './vip-applications.js';

export interface FeeTierThreshold {
  readonly tierId: string;
  readonly minVolume30d: string;
}

export interface FeeTierProgram {
  readonly thresholds: readonly FeeTierThreshold[];
  readonly volumeQuotes: readonly string[];
  readonly snapshotTimeUtc: string | null;
  readonly benefits: readonly FeeTierBenefits[] | null;
  readonly application: VipApplicationRules | null;
  readonly trial: VipTrialRules | null;
}

export interface VipTrialRules {
  readonly tierId: string;
  readonly days: number;
}

const VIP_TRIAL_MAX_DAYS = 366;

export interface FeeTierBenefits {
  readonly tierId: string;
  readonly prioritySupport: boolean | null;
  readonly vipPortal: boolean | null;
  readonly ambassador: boolean | null;
  readonly subAccountCap: number | null;
  readonly withdrawalLimit24h: { readonly asset: string; readonly amount: string } | null;
}

const BENEFIT_KEYS = ['tierId', 'prioritySupport', 'vipPortal', 'ambassador', 'subAccountCap', 'withdrawalLimit24h'] as const;

const TIER_VOLUME_DAYS = 30;

const DAY_MS = 86_400_000;
const SNAPSHOT_TIME = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;
const ASSET = /^[A-Z0-9]{2,12}$/;

const BLANK_ONLY = {
  downgradeGraceDays: 'a downgrade grace period is not applied yet: a downgrade takes effect at the next snapshot',
  subAccounts: 'sub-account volume does not count toward a main account yet',
  botsAndCopy: 'bot, algorithmic and copy trading volume does not count toward a tier yet',
} as const;

export function parseTierProgram(raw: unknown, rows: readonly FeeScheduleRow[] | undefined): FeeTierProgram | null {
  if (raw === undefined || raw === null) return null;
  const blank = (message: string) => new FeeScheduleError(`${TRADE_FEE_SCHEDULE_ENV}.tierProgram${message}`, 'trade.fee_schedule_blank');
  if (typeof raw !== 'object' || Array.isArray(raw)) throw blank(' must be an object');
  if (!rows) throw blank(' needs a rows schedule: the flat schedule has no tiers');
  const obj = raw as Record<string, unknown>;
  for (const [key, why] of Object.entries(BLANK_ONLY)) {
    if (!(key in obj)) throw blank(`.${key} must be null (never absent)`);
    if (obj[key] !== null) throw blank(`.${key}: ${why}`);
  }

  if (!Array.isArray(obj.volumeQuotes) || obj.volumeQuotes.length === 0) throw blank('.volumeQuotes must name the quote assets that count');
  const volumeQuotes = obj.volumeQuotes.map((asset, index) => {
    if (typeof asset !== 'string' || !ASSET.test(asset)) throw blank(`.volumeQuotes[${index}] must be an asset code`);
    return asset;
  });
  if (new Set(volumeQuotes).size !== volumeQuotes.length) throw blank('.volumeQuotes repeats an asset');

  if (!('snapshotTimeUtc' in obj)) throw blank('.snapshotTimeUtc must be "HH:MM" or null (never absent)');
  if (obj.snapshotTimeUtc !== null && (typeof obj.snapshotTimeUtc !== 'string' || !SNAPSHOT_TIME.test(obj.snapshotTimeUtc))) {
    throw blank('.snapshotTimeUtc must be "HH:MM" UTC or null');
  }

  if (!Array.isArray(obj.thresholds) || obj.thresholds.length === 0) throw blank('.thresholds must be a non-empty array');
  const groups = [...new Set(rows.map((row) => row.pairGroup))];
  let below = 0n;
  const thresholds = obj.thresholds.map((entry, index): FeeTierThreshold => {
    const at = `.thresholds[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw blank(`${at} must be an object`);
    const row = entry as Record<string, unknown>;
    if ('minAssets' in row) throw blank(`${at}.minAssets: an asset tier is not counted yet; publish volume thresholds only`);
    if (typeof row.tierId !== 'string' || !row.tierId.trim()) throw blank(`${at}.tierId must be a non-empty string`);
    const tierId = row.tierId.trim();
    if (tierId === REGULAR_FEE_TIER) throw blank(`${at}: '${REGULAR_FEE_TIER}' is the tier below every threshold`);
    let min: bigint;
    try {
      if (typeof row.minVolume30d !== 'string') throw new Error('not a string');
      min = parseAmount(row.minVolume30d);
    } catch {
      throw blank(`${at}.minVolume30d must be a decimal string`);
    }
    if (min <= below) throw blank(`${at}.minVolume30d must be above zero and above the threshold before it`);
    below = min;
    const unpriced = groups.filter((group) => !rows.some((r) => r.pairGroup === group && r.tierId === tierId));
    if (unpriced.length > 0) throw blank(`${at}: tier '${tierId}' has no row in pair group ${unpriced.map((g) => `'${g}'`).join(', ')}`);
    return { tierId, minVolume30d: formatAmount(min) };
  });
  if (new Set(thresholds.map((t) => t.tierId)).size !== thresholds.length) throw blank('.thresholds repeats a tier');
  const benefits = parseBenefits(obj.benefits, thresholds, blank);
  const application = parseApplication(obj.application, blank);
  const trial = parseTrial(obj.trial, thresholds, blank);
  return { thresholds, volumeQuotes, snapshotTimeUtc: obj.snapshotTimeUtc as string | null, benefits, application, trial };
}

function parseTrial(
  raw: unknown,
  thresholds: readonly FeeTierThreshold[],
  blank: (message: string) => FeeScheduleError,
): VipTrialRules | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw blank('.trial must be an object or null');
  const obj = raw as Record<string, unknown>;
  const extra = Object.keys(obj).filter((key) => key !== 'tierId' && key !== 'days');
  if (extra.length > 0) throw blank(`.trial has unknown fields: ${extra.join(', ')}`);
  const tierId = typeof obj.tierId === 'string' ? obj.tierId.trim() : '';
  if (!thresholds.some((threshold) => threshold.tierId === tierId)) throw blank('.trial.tierId must be a tier the thresholds name');
  const days = obj.days;
  if (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1 || days > VIP_TRIAL_MAX_DAYS) {
    throw blank(`.trial.days must be a whole number of days from 1 to ${VIP_TRIAL_MAX_DAYS}`);
  }
  return { tierId, days };
}

function parseApplication(raw: unknown, blank: (message: string) => FeeScheduleError): VipApplicationRules | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw blank('.application must be an object or null');
  const obj = raw as Record<string, unknown>;
  const extra = Object.keys(obj).filter((key) => key !== 'proofTypes' && key !== 'maxBytes');
  if (extra.length > 0) throw blank(`.application has unknown fields: ${extra.join(', ')}`);
  if (!Array.isArray(obj.proofTypes) || obj.proofTypes.length === 0) throw blank('.application.proofTypes must name the accepted types');
  const recognised = Object.keys(RECOGNISED_PROOF_TYPES);
  const proofTypes = obj.proofTypes.map((type, index) => {
    if (typeof type !== 'string' || !recognised.includes(type)) {
      throw blank(`.application.proofTypes[${index}] must be one of ${recognised.join(', ')}: only these are checked against the file`);
    }
    return type;
  });
  if (new Set(proofTypes).size !== proofTypes.length) throw blank('.application.proofTypes repeats a type');
  const max = obj.maxBytes;
  if (typeof max !== 'number' || !Number.isSafeInteger(max) || max < 1 || max > VIP_PROOF_MAX_BYTES_CEILING) {
    throw blank(`.application.maxBytes must be a whole number of bytes from 1 to ${VIP_PROOF_MAX_BYTES_CEILING}`);
  }
  return { proofTypes, maxBytes: max };
}

function parseBenefits(
  raw: unknown,
  thresholds: readonly FeeTierThreshold[],
  blank: (message: string) => FeeScheduleError,
): readonly FeeTierBenefits[] | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.length === 0) throw blank('.benefits must be a non-empty array or null');
  const tiers = new Set<string>([REGULAR_FEE_TIER, ...thresholds.map((t) => t.tierId)]);
  const rows = raw.map((entry, index): FeeTierBenefits => {
    const at = `.benefits[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw blank(`${at} must be an object`);
    const row = entry as Record<string, unknown>;
    const extra = Object.keys(row).filter((key) => !(BENEFIT_KEYS as readonly string[]).includes(key));
    if (extra.length > 0) throw blank(`${at} has unknown fields: ${extra.join(', ')}`);
    for (const key of BENEFIT_KEYS) if (!(key in row)) throw blank(`${at}.${key} must be set or null (never absent)`);
    const tierId = typeof row.tierId === 'string' ? row.tierId.trim() : '';
    if (!tiers.has(tierId)) throw blank(`${at}.tierId must be '${REGULAR_FEE_TIER}' or a tier of the thresholds`);
    const flag = (key: 'prioritySupport' | 'vipPortal' | 'ambassador'): boolean | null => {
      const value = row[key];
      if (value !== null && typeof value !== 'boolean') throw blank(`${at}.${key} must be true, false or null`);
      return value;
    };
    const cap = row.subAccountCap;
    if (cap !== null && (typeof cap !== 'number' || !Number.isSafeInteger(cap) || cap < 0)) {
      throw blank(`${at}.subAccountCap must be a whole number or null`);
    }
    return {
      tierId,
      prioritySupport: flag('prioritySupport'),
      vipPortal: flag('vipPortal'),
      ambassador: flag('ambassador'),
      subAccountCap: cap,
      withdrawalLimit24h: parseLimit(row.withdrawalLimit24h, `${at}.withdrawalLimit24h`, blank),
    };
  });
  if (new Set(rows.map((row) => row.tierId)).size !== rows.length) throw blank('.benefits repeats a tier');
  return rows;
}

function parseLimit(
  raw: unknown,
  at: string,
  blank: (message: string) => FeeScheduleError,
): { readonly asset: string; readonly amount: string } | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw blank(`${at} must be {asset, amount} or null`);
  const limit = raw as Record<string, unknown>;
  if (Object.keys(limit).some((key) => key !== 'asset' && key !== 'amount')) throw blank(`${at} has unknown fields`);
  if (typeof limit.asset !== 'string' || !ASSET.test(limit.asset)) throw blank(`${at}.asset must be an asset code`);
  let amount: bigint;
  try {
    if (typeof limit.amount !== 'string') throw new Error('not a string');
    amount = parseAmount(limit.amount);
  } catch {
    throw blank(`${at}.amount must be a decimal string`);
  }
  if (amount <= 0n) throw blank(`${at}.amount must be above zero`);
  return { asset: limit.asset, amount: formatAmount(amount) };
}

export function tierForVolume(program: FeeTierProgram, volume: bigint): string {
  let tier: string = REGULAR_FEE_TIER;
  for (const threshold of program.thresholds) {
    if (volume >= parseAmount(threshold.minVolume30d)) tier = threshold.tierId;
  }
  return tier;
}

export function nextThreshold(program: FeeTierProgram, volume: bigint): { tierId: string; minVolume30d: string; remaining: string } | null {
  const next = program.thresholds.find((threshold) => parseAmount(threshold.minVolume30d) > volume);
  if (!next) return null;
  return { tierId: next.tierId, minVolume30d: next.minVolume30d, remaining: formatAmount(parseAmount(next.minVolume30d) - volume) };
}

function instantOn(day: number, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  return new Date(day * DAY_MS + (hours * 60 + minutes) * 60_000);
}

export function lastSnapshotInstant(program: FeeTierProgram, since: Date | null, now: Date): Date | null {
  if (program.snapshotTimeUtc === null) return null;
  const today = Math.floor(now.getTime() / DAY_MS);
  for (const day of [today, today - 1]) {
    const instant = instantOn(day, program.snapshotTimeUtc);
    if (instant.getTime() <= now.getTime()) return since === null || instant.getTime() >= since.getTime() ? instant : null;
  }
  return null;
}

export function nextSnapshotInstant(program: FeeTierProgram, since: Date | null, now: Date): Date | null {
  if (program.snapshotTimeUtc === null) return null;
  const from = Math.max(now.getTime() + 1, since?.getTime() ?? 0);
  const day = Math.floor(from / DAY_MS);
  for (const candidate of [day, day + 1]) {
    const instant = instantOn(candidate, program.snapshotTimeUtc);
    if (instant.getTime() >= from) return instant;
  }
  return null;
}

const snapshotMinute = (instant: Date): string => `${instant.toISOString().slice(0, 16)}Z`;

export const tierSnapshotKey = (instant: Date, userId: string): string => `tier-snapshot:${snapshotMinute(instant)}:${userId}`;

export const volumeWindow = (instant: Date): { from: Date; to: Date } => ({
  from: new Date(instant.getTime() - TIER_VOLUME_DAYS * DAY_MS),
  to: instant,
});

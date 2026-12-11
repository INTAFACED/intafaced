import { parseAmount, type Amount } from '@intafaced/ledger-client';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { COPY_FEE_SHARE_RESIDUAL, COPY_JURISDICTION_RESIDUAL, COPY_LAW_RESIDUAL, CopyError } from './errors.js';

export type CopyFeeShareLaw =
  | { readonly published: false }
  | {
      readonly published: true;
      readonly leaderShareBps: number;
      readonly earningsCapPerFollower: string;
      readonly decayRoundTrips: number;
      readonly decayShareBps: number;
    };

export type CopyJurisdictionLaw =
  | { readonly published: false }
  | {
      readonly published: true;
      readonly allowedRegions: readonly string[];
    };

export const UNPUBLISHED_COPY_FEE_SHARE_LAW: CopyFeeShareLaw = { published: false };
export const UNPUBLISHED_COPY_JURISDICTION_LAW: CopyJurisdictionLaw = { published: false };

const feeLawBlank = (message: string) => new CopyError(message, 'trade.copy_fee_share_blank', COPY_FEE_SHARE_RESIDUAL);
const jurisdictionLawBlank = (message: string) => new CopyError(message, 'trade.copy_jurisdiction_blank', COPY_JURISDICTION_RESIDUAL);

function parsePublishedLaw(
  raw: string | null | undefined,
  name: string,
  blank: (message: string) => CopyError,
): Record<string, unknown> | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw blank(`${name} is not valid JSON`);
  }

  if (!parsed || typeof parsed !== 'object') throw blank(`${name} must be an object`);

  const obj = parsed as Record<string, unknown>;
  if (obj.published === false) return null;
  if (obj.published !== true) throw blank(`${name}.published must be true or false`);
  return obj;
}

export function parseCopyFeeShareLawJson(raw: string | null | undefined): CopyFeeShareLaw {
  const obj = parsePublishedLaw(raw, 'TRADE_COPY_FEE_SHARE_LAW', feeLawBlank);
  if (!obj) return UNPUBLISHED_COPY_FEE_SHARE_LAW;

  const leaderShareBps = obj.leaderShareBps;
  if (typeof leaderShareBps !== 'number' || !Number.isInteger(leaderShareBps) || leaderShareBps < 0 || leaderShareBps > 10_000) {
    throw feeLawBlank('TRADE_COPY_FEE_SHARE_LAW.leaderShareBps must be an integer 0..10000');
  }

  if (typeof obj.earningsCapPerFollower !== 'string' || !obj.earningsCapPerFollower.trim()) {
    throw feeLawBlank('TRADE_COPY_FEE_SHARE_LAW.earningsCapPerFollower must be a decimal string');
  }

  const earningsCapRaw = obj.earningsCapPerFollower.trim();
  let earningsCap: Amount;
  try {
    earningsCap = parseAmount(earningsCapRaw);
  } catch {
    throw feeLawBlank('TRADE_COPY_FEE_SHARE_LAW.earningsCapPerFollower must be a non-negative decimal string');
  }
  if (earningsCap < 0n) throw feeLawBlank('TRADE_COPY_FEE_SHARE_LAW.earningsCapPerFollower must be a non-negative decimal string');

  const decayRoundTrips = obj.decayRoundTrips ?? 0;
  if (typeof decayRoundTrips !== 'number' || !Number.isInteger(decayRoundTrips) || decayRoundTrips < 0) {
    throw feeLawBlank('TRADE_COPY_FEE_SHARE_LAW.decayRoundTrips must be a non-negative integer');
  }

  const decayShareBps = obj.decayShareBps ?? leaderShareBps;
  if (typeof decayShareBps !== 'number' || !Number.isInteger(decayShareBps) || decayShareBps < 0 || decayShareBps > 10_000) {
    throw feeLawBlank('TRADE_COPY_FEE_SHARE_LAW.decayShareBps must be an integer 0..10000');
  }

  return {
    published: true,
    leaderShareBps,
    earningsCapPerFollower: earningsCapRaw,
    decayRoundTrips,
    decayShareBps,
  };
}

export function parseCopyJurisdictionLawJson(raw: string | null | undefined): CopyJurisdictionLaw {
  const obj = parsePublishedLaw(raw, 'TRADE_COPY_JURISDICTION_LAW', jurisdictionLawBlank);
  if (!obj) return UNPUBLISHED_COPY_JURISDICTION_LAW;

  if (!Array.isArray(obj.allowedRegions)) {
    throw jurisdictionLawBlank('TRADE_COPY_JURISDICTION_LAW.allowedRegions must be an array of region codes');
  }

  const allowedRegions: string[] = [];
  for (const r of obj.allowedRegions) {
    if (typeof r !== 'string' || !r.trim()) {
      throw jurisdictionLawBlank('TRADE_COPY_JURISDICTION_LAW.allowedRegions entries must be non-empty strings');
    }
    allowedRegions.push(r.trim().toUpperCase());
  }

  return { published: true, allowedRegions };
}

export function requirePublishedCopyFeeShareLaw(law: CopyFeeShareLaw | null | undefined): Extract<CopyFeeShareLaw, { published: true }> {
  if (!law || law.published !== true) {
    logRefusalSpec('trade.copy_fee_share_blank');
    throw new CopyError(COPY_FEE_SHARE_RESIDUAL, 'trade.copy_fee_share_blank', COPY_FEE_SHARE_RESIDUAL);
  }
  return law;
}

export function requirePublishedCopyJurisdictionLaw(
  law: CopyJurisdictionLaw | null | undefined,
): Extract<CopyJurisdictionLaw, { published: true }> {
  if (!law || law.published !== true) {
    logRefusalSpec('trade.copy_jurisdiction_blank');
    throw new CopyError(COPY_JURISDICTION_RESIDUAL, 'trade.copy_jurisdiction_blank', COPY_JURISDICTION_RESIDUAL);
  }
  return law;
}

export function copyLawStatusLine(fee: CopyFeeShareLaw, jurisdiction: CopyJurisdictionLaw): string {
  if (fee.published !== true) logRefusalSpec('trade.copy_fee_share_blank');
  if (jurisdiction.published !== true) logRefusalSpec('trade.copy_jurisdiction_blank');
  const feePart = fee.published === true ? `feeShare=1 leaderShareBps=${fee.leaderShareBps}` : 'feeShare=0 residual=leader_fee_share_unset';
  const jurPart =
    jurisdiction.published === true
      ? `jurisdiction=1 regions=${jurisdiction.allowedRegions.length}`
      : 'jurisdiction=0 residual=served_regions_unset';
  return `${feePart} ${jurPart}`;
}

export function copyLawResidual(fee: CopyFeeShareLaw, jurisdiction: CopyJurisdictionLaw): string | null {
  if (fee.published !== true && jurisdiction.published !== true) return COPY_LAW_RESIDUAL;
  if (fee.published !== true) return COPY_FEE_SHARE_RESIDUAL;
  if (jurisdiction.published !== true) return COPY_JURISDICTION_RESIDUAL;
  return null;
}

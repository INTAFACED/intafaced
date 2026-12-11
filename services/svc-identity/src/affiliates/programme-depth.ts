import { DEFAULT_MAX_REFERRAL_DEPTH } from './referral-tree.js';

export const AFFILIATE_PROGRAMME_DEPTH_UNSET = 'affiliate.programme_depth_unset' as const;
const AFFILIATE_PROGRAMME_DEPTH_INVALID = 'affiliate.programme_depth_invalid' as const;

export class AffiliateProgrammeDepthUnsetError extends Error {
  readonly code = AFFILIATE_PROGRAMME_DEPTH_UNSET;
  constructor(message = 'The partner programme depth is not set; no commission is accrued or paid and no sub-tree is shown') {
    super(message);
    this.name = 'AffiliateProgrammeDepthUnsetError';
  }
}

export class AffiliateProgrammeDepthInvalidError extends Error {
  readonly code = AFFILIATE_PROGRAMME_DEPTH_INVALID;
  constructor(message = `The partner programme depth must be a whole number from 1 to ${DEFAULT_MAX_REFERRAL_DEPTH}`) {
    super(message);
    this.name = 'AffiliateProgrammeDepthInvalidError';
  }
}

export function parseProgrammeDepth(raw: string | undefined): number | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > DEFAULT_MAX_REFERRAL_DEPTH) {
    throw new Error(`IDENTITY_PARTNER_PROGRAMME_DEPTH must be a whole number from 1 to ${DEFAULT_MAX_REFERRAL_DEPTH}`);
  }
  return Number(value);
}

export function requireProgrammeDepth(depth: number | undefined): number {
  if (depth === undefined) throw new AffiliateProgrammeDepthUnsetError();
  if (!Number.isInteger(depth) || depth < 1 || depth > DEFAULT_MAX_REFERRAL_DEPTH) {
    throw new AffiliateProgrammeDepthInvalidError();
  }
  return depth;
}

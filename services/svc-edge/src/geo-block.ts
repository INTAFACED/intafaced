import {
  envScreeningList,
  isRegionResolved,
  regionFailClosedFromEnv,
  type ScreeningDeclaration,
  type ScreeningList,
} from '@intafaced/config';
import { userCopy } from './user-copy.js';

export const GEO_BLOCK_UNSET_CODE = 'edge.screening_unset' as const;
export const GEO_BLOCK_EMPTY_CODE = 'edge.screening_empty' as const;
export const GEO_BLOCK_HIT_CODE = 'edge.geo_blocked' as const;
export const GEO_BLOCK_SCREENED_CODE = 'edge.geo_screened' as const;
export const GEO_BLOCK_UNRESOLVED_CODE = 'edge.geo_region_unresolved' as const;
export const GEO_BLOCK_REGION_UNKNOWN_CODE = 'edge.geo_region_unknown' as const;

export type GeoBlockRefuseCode =
  typeof GEO_BLOCK_UNSET_CODE | typeof GEO_BLOCK_EMPTY_CODE | typeof GEO_BLOCK_HIT_CODE | typeof GEO_BLOCK_REGION_UNKNOWN_CODE;

export type GeoBlockDecision =
  | {
      readonly allowed: false;
      readonly code: typeof GEO_BLOCK_UNSET_CODE;
      readonly reason: 'screening_unset';
      readonly region: string;
      readonly screeningDeclaration: ScreeningDeclaration;
      readonly screeningConfigured: boolean;
      readonly screeningSource: string;
      readonly listHitCount: 0;
      readonly inventedBlockedList: false;
      readonly regionResolved: boolean;
    }
  | {
      readonly allowed: false;
      readonly code: typeof GEO_BLOCK_EMPTY_CODE;
      readonly reason: 'screening_empty';
      readonly region: string;
      readonly screeningDeclaration: ScreeningDeclaration;
      readonly screeningConfigured: boolean;
      readonly screeningSource: string;
      readonly listHitCount: 0;
      readonly inventedBlockedList: false;
      readonly regionResolved: boolean;
    }
  | {
      readonly allowed: false;
      readonly code: typeof GEO_BLOCK_HIT_CODE;
      readonly reason: 'region_listed';
      readonly region: string;
      readonly screeningDeclaration: 'listed';
      readonly screeningConfigured: true;
      readonly screeningSource: string;
      readonly listHitCount: number;
      readonly hitReason: string;
      readonly inventedBlockedList: false;
      readonly regionResolved: boolean;
    }
  | {
      readonly allowed: false;
      readonly code: typeof GEO_BLOCK_REGION_UNKNOWN_CODE;
      readonly reason: 'region_unknown';
      readonly region: string;
      readonly screeningDeclaration: 'listed';
      readonly screeningConfigured: true;
      readonly screeningSource: string;
      readonly listHitCount: 0;
      readonly inventedBlockedList: false;
      readonly regionResolved: false;
    }
  | {
      readonly allowed: true;
      readonly code: typeof GEO_BLOCK_UNRESOLVED_CODE;
      readonly reason: 'region_unresolved';
      readonly region: string;
      readonly screeningDeclaration: 'listed';
      readonly screeningConfigured: true;
      readonly screeningSource: string;
      readonly listHitCount: 0;
      readonly inventedBlockedList: false;
      readonly regionResolved: false;
    }
  | {
      readonly allowed: true;
      readonly code: typeof GEO_BLOCK_SCREENED_CODE;
      readonly reason: 'region_not_listed';
      readonly region: string;
      readonly screeningDeclaration: 'listed';
      readonly screeningConfigured: true;
      readonly screeningSource: string;
      readonly listHitCount: 0;
      readonly inventedBlockedList: false;
      readonly regionResolved: true;
    };

export type GeoBlockInput = {
  readonly region: string;
  readonly screening?: ScreeningList;
  readonly regionFailClosed?: boolean;
};

function normalizeRegion(region: string): string {
  return region.trim().toUpperCase().slice(0, 2);
}

export function evaluateGeoBlock(input: GeoBlockInput): GeoBlockDecision {
  const screening = input.screening ?? envScreeningList();
  const region = normalizeRegion(input.region);
  const regionResolved = isRegionResolved(region);

  if (screening.declaration === 'unset' || screening.configured === false) {
    return {
      allowed: false,
      code: GEO_BLOCK_UNSET_CODE,
      reason: 'screening_unset',
      region,
      screeningDeclaration: screening.declaration,
      screeningConfigured: false,
      screeningSource: screening.source,
      listHitCount: 0,
      inventedBlockedList: false,
      regionResolved,
    };
  }

  if (screening.declaration === 'reviewed-empty' || screening.regions.length === 0) {
    return {
      allowed: false,
      code: GEO_BLOCK_EMPTY_CODE,
      reason: 'screening_empty',
      region,
      screeningDeclaration: screening.declaration,
      screeningConfigured: screening.configured,
      screeningSource: screening.source,
      listHitCount: 0,
      inventedBlockedList: false,
      regionResolved,
    };
  }

  const hits = screening.regions.filter((row) => row.region === region);
  if (hits.length > 0) {
    return {
      allowed: false,
      code: GEO_BLOCK_HIT_CODE,
      reason: 'region_listed',
      region,
      screeningDeclaration: 'listed',
      screeningConfigured: true,
      screeningSource: screening.source,
      listHitCount: hits.length,
      hitReason: hits[0]?.reason ?? '',
      inventedBlockedList: false,
      regionResolved,
    };
  }

  if (!regionResolved) {
    const failClosed = input.regionFailClosed ?? regionFailClosedFromEnv();
    if (failClosed) {
      return {
        allowed: false,
        code: GEO_BLOCK_REGION_UNKNOWN_CODE,
        reason: 'region_unknown',
        region,
        screeningDeclaration: 'listed',
        screeningConfigured: true,
        screeningSource: screening.source,
        listHitCount: 0,
        inventedBlockedList: false,
        regionResolved: false,
      };
    }
    return {
      allowed: true,
      code: GEO_BLOCK_UNRESOLVED_CODE,
      reason: 'region_unresolved',
      region,
      screeningDeclaration: 'listed',
      screeningConfigured: true,
      screeningSource: screening.source,
      listHitCount: 0,
      inventedBlockedList: false,
      regionResolved: false,
    };
  }

  return {
    allowed: true,
    code: GEO_BLOCK_SCREENED_CODE,
    reason: 'region_not_listed',
    region,
    screeningDeclaration: 'listed',
    screeningConfigured: true,
    screeningSource: screening.source,
    listHitCount: 0,
    inventedBlockedList: false,
    regionResolved: true,
  };
}

export function looksLikeGeoClearance(result: GeoBlockDecision | Record<string, unknown>): boolean {
  const declaration = 'screeningDeclaration' in result ? result.screeningDeclaration : undefined;
  const configured = 'screeningConfigured' in result ? result.screeningConfigured : undefined;
  const emptyState = declaration === 'unset' || declaration === 'reviewed-empty' || configured === false;

  if (emptyState && 'allowed' in result && result.allowed === true) return true;
  if (emptyState && 'blocked' in result && result.blocked === false) return true;
  if (emptyState && 'status' in result && result.status === 'ok') return true;
  if (emptyState && 'code' in result && result.code === GEO_BLOCK_SCREENED_CODE) return true;
  if (emptyState && 'code' in result && typeof result.code === 'string' && result.code.startsWith('allowed')) return true;
  if ('regionResolved' in result && result.regionResolved === false && 'code' in result && result.code === GEO_BLOCK_SCREENED_CODE) {
    return true;
  }
  if (
    'regionResolved' in result &&
    result.regionResolved === false &&
    'reason' in result &&
    result.reason === 'region_not_listed' &&
    'allowed' in result &&
    result.allowed === true
  ) {
    return true;
  }
  return false;
}

export function inventedBlockedTrueList(result: GeoBlockDecision | Record<string, unknown>): boolean {
  if ('inventedBlockedList' in result && result.inventedBlockedList === true) return true;
  if (!('blocked' in result)) return false;
  const blocked = result.blocked;
  if (blocked === true) return true;
  if (!Array.isArray(blocked)) return false;
  return blocked.some((row) => row && typeof row === 'object' && 'blocked' in row && (row as { blocked: unknown }).blocked === true);
}

export function geoBlockHttpStatus(decision: GeoBlockDecision): number {
  if (decision.code === GEO_BLOCK_HIT_CODE) return 403;
  if (decision.allowed) return 200;
  return 503;
}

export function geoBlockOpsHttpStatus(decision: GeoBlockDecision): number {
  if (decision.code === GEO_BLOCK_UNSET_CODE || decision.code === GEO_BLOCK_EMPTY_CODE || decision.code === GEO_BLOCK_REGION_UNKNOWN_CODE) {
    return 409;
  }
  if (decision.code === GEO_BLOCK_HIT_CODE) return 403;
  return 200;
}

export function geoBlockPublicBody(decision: GeoBlockDecision): Record<string, unknown> {
  return {
    error: userCopy(decision.code),
    code: decision.code,
    reason: decision.reason,
    screeningDeclaration: decision.screeningDeclaration,
    screeningConfigured: decision.screeningConfigured,
    inventedBlockedList: false,
    regionResolved: decision.regionResolved,
  };
}

export function geoBlockErrorMessage(decision: GeoBlockDecision): string {
  if (decision.code === GEO_BLOCK_UNSET_CODE) {
    return 'geo-block: screening list is unset — unknown, not geo-cleared. Counsel must supply list content (Class X).';
  }
  if (decision.code === GEO_BLOCK_EMPTY_CODE) {
    return 'geo-block: screening list is empty — unknown, not a geo-clearance. Empty content cannot clear a region.';
  }
  if (decision.code === GEO_BLOCK_HIT_CODE) {
    return `geo-block: region ${decision.region} is on the configured screening list.`;
  }
  if (decision.code === GEO_BLOCK_REGION_UNKNOWN_CODE) {
    return `geo-block: caller region is unresolved (${decision.region}) — not geo-screened. Hosted access refuses under INTAFACED_REGION_FAIL_CLOSED.`;
  }
  if (decision.code === GEO_BLOCK_UNRESOLVED_CODE) {
    return `geo-block: caller region is unresolved (${decision.region}) — not a listed-miss clearance.`;
  }
  return `geo-block: region ${decision.region} screened against a listed set.`;
}

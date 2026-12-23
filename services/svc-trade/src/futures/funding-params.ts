import type { Sql } from 'postgres';
import type { IndexParams, IndexSourceConfig } from './index-construction.js';

export const FUNDING_RATE_UNSET = 'trade.funding_rate_unset';

export interface FundingParams {
  readonly baseComponent: string | null;
  readonly cap: string | null;
  readonly cadenceSeconds: number | null;
  readonly trimRatioBps: number | null;
  readonly minSamples: number | null;
  readonly periodSeconds: number | null;
  readonly periodAnchor: string | null;
}

const BLANK_FUNDING_PARAMS: FundingParams = {
  baseComponent: null,
  cap: null,
  cadenceSeconds: null,
  trimRatioBps: null,
  minSamples: null,
  periodSeconds: null,
  periodAnchor: null,
};

export function missingFundingParams(params: FundingParams): string[] {
  const out: string[] = [];
  if (params.baseComponent == null) out.push('baseComponent');
  if (params.cap == null) out.push('cap');
  if (params.cadenceSeconds == null) out.push('cadenceSeconds');
  if (params.trimRatioBps == null) out.push('trimRatioBps');
  if (params.minSamples == null) out.push('minSamples');
  return out;
}

export function missingWindowParams(params: FundingParams): string[] {
  const out: string[] = [];
  if (params.periodSeconds == null) out.push('periodSeconds');
  if (params.periodAnchor == null) out.push('periodAnchor');
  return out;
}

export interface FundingParamsVersion {
  readonly marketId: string;
  readonly version: string;
  readonly params: FundingParams;
  readonly operatorId: string | null;
  readonly approverId: string | null;
  readonly reason: string | null;
  readonly approvalId: string | null;
  readonly createdAt: string | null;
}

export interface IndexSourcesConfig {
  readonly sources: readonly IndexSourceConfig[];
  readonly params: IndexParams;
}

export interface IndexSourcesVersion {
  readonly marketId: string;
  readonly version: string;
  readonly config: IndexSourcesConfig;
  readonly operatorId: string | null;
  readonly approverId: string | null;
  readonly reason: string | null;
  readonly approvalId: string | null;
  readonly createdAt: string | null;
}

interface ParamsRow {
  market_id: string;
  version: string;
  base_component: string | null;
  cap: string | null;
  cadence_seconds: number | null;
  trim_ratio_bps: number | null;
  min_samples: number | null;
  period_seconds: number | null;
  period_anchor: Date | null;
  operator_id: string;
  approver_id: string;
  reason: string;
  approval_id: string;
  created_at: Date;
}

function presentParams(row: ParamsRow): FundingParamsVersion {
  return {
    marketId: row.market_id,
    version: row.version,
    params: {
      baseComponent: row.base_component,
      cap: row.cap,
      cadenceSeconds: row.cadence_seconds,
      trimRatioBps: row.trim_ratio_bps,
      minSamples: row.min_samples,
      periodSeconds: row.period_seconds,
      periodAnchor: row.period_anchor ? row.period_anchor.toISOString() : null,
    },
    operatorId: row.operator_id,
    approverId: row.approver_id,
    reason: row.reason,
    approvalId: row.approval_id,
    createdAt: row.created_at.toISOString(),
  };
}

function emptyParamsVersion(marketId: string): FundingParamsVersion {
  return {
    marketId,
    version: '0',
    params: BLANK_FUNDING_PARAMS,
    operatorId: null,
    approverId: null,
    reason: null,
    approvalId: null,
    createdAt: null,
  };
}

export async function currentFundingParams(sql: Sql, marketId: string): Promise<FundingParamsVersion> {
  const [row] = await sql<ParamsRow[]>`
    SELECT market_id, version::text, base_component, cap, cadence_seconds, trim_ratio_bps, min_samples,
           period_seconds, period_anchor, operator_id, approver_id, reason, approval_id, created_at
      FROM trade.funding_params
     WHERE market_id = ${marketId}
     ORDER BY funding_params.version DESC
     LIMIT 1`;
  return row ? presentParams(row) : emptyParamsVersion(marketId);
}

interface SourcesRow {
  market_id: string;
  version: string;
  sources: IndexSourceConfig[];
  min_sources: number | null;
  outlier_band_bps: number | null;
  max_age_seconds: number | null;
  operator_id: string;
  approver_id: string;
  reason: string;
  approval_id: string;
  created_at: Date;
}

function emptySourcesVersion(marketId: string): IndexSourcesVersion {
  return {
    marketId,
    version: '0',
    config: { sources: [], params: { minSources: null, outlierBandBps: null, maxAgeSeconds: null } },
    operatorId: null,
    approverId: null,
    reason: null,
    approvalId: null,
    createdAt: null,
  };
}

export async function currentIndexSources(sql: Sql, marketId: string): Promise<IndexSourcesVersion> {
  const [row] = await sql<SourcesRow[]>`
    SELECT market_id, version::text, sources, min_sources, outlier_band_bps, max_age_seconds,
           operator_id, approver_id, reason, approval_id, created_at
      FROM trade.funding_index_sources
     WHERE market_id = ${marketId}
     ORDER BY funding_index_sources.version DESC
     LIMIT 1`;
  if (!row) return emptySourcesVersion(marketId);
  return {
    marketId: row.market_id,
    version: row.version,
    config: {
      sources: row.sources,
      params: { minSources: row.min_sources, outlierBandBps: row.outlier_band_bps, maxAgeSeconds: row.max_age_seconds },
    },
    operatorId: row.operator_id,
    approverId: row.approver_id,
    reason: row.reason,
    approvalId: row.approval_id,
    createdAt: row.created_at.toISOString(),
  };
}

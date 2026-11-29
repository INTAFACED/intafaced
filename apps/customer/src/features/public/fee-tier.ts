// hand-declared-ok: svc-trade's GET /api/v1/account/fee-tier has no schema in packages/contracts; this mirrors its answer
/**
 * The signed-in person's own fee tier (`GET /api/v1/account/fee-tier`, svc-trade, SP-fees-vip-03): the tier their next
 * order is charged at, the volume counted toward the next snapshot, the owner's thresholds, and their snapshot rows.
 * Volumes are decimal strings; nothing here is a balance or a sample.
 */
import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import type { Fetcher } from '../../data/poll';
import { FEE_SCHEDULE_BLANK } from './fees';
import { snapshotSchema, benefitsSchema, passSchema, feeTierSchema } from '@intafaced/contracts/customer-public-fee-tier';
export { EXCLUSIONS, feeTierSchema } from '@intafaced/contracts/customer-public-fee-tier';

export type FeeTierPass = z.infer<typeof passSchema>;

export type FeeTier = z.infer<typeof feeTierSchema>;
export type FeeTierSnapshot = z.infer<typeof snapshotSchema>;
export type FeeTierBenefits = z.infer<typeof benefitsSchema>;

/** An unpublished schedule answers 503 with the blank code: an answer ("not set", here `null`), not an outage. */
export const feeTierFetcher =
  (api: ApiClient): Fetcher<FeeTier | null> =>
  async (signal): Promise<ApiResult<FeeTier | null>> => {
    const result = await api.rest('/account/fee-tier', feeTierSchema, { signal });
    return !result.ok && result.code === FEE_SCHEDULE_BLANK ? { ok: true, data: null } : result;
  };

/** "2026-10-24 07:00 UTC": a snapshot is taken on the minute. */
export const snapshotTime = (iso: string): string => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

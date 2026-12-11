import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import type { Fetcher } from '../../data/poll';
import { FEE_SCHEDULE_BLANK } from './fees';
import { snapshotSchema, benefitsSchema, passSchema, feeTierSchema } from '@intafaced/contracts/customer-public-fee-tier';
export { feeTierSchema } from '@intafaced/contracts/customer-public-fee-tier';

export type FeeTierPass = z.infer<typeof passSchema>;

export type FeeTier = z.infer<typeof feeTierSchema>;
export type FeeTierSnapshot = z.infer<typeof snapshotSchema>;
export type FeeTierBenefits = z.infer<typeof benefitsSchema>;

export const feeTierFetcher =
  (api: ApiClient): Fetcher<FeeTier | null> =>
  async (signal): Promise<ApiResult<FeeTier | null>> => {
    const result = await api.rest('/account/fee-tier', feeTierSchema, { signal });
    return !result.ok && result.code === FEE_SCHEDULE_BLANK ? { ok: true, data: null } : result;
  };

export const snapshotTime = (iso: string): string => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

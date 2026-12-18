import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import type { Fetcher } from '../../data/poll';
import { publicFeeRowSchema, publicFeeScheduleSchema } from '@intafaced/contracts/customer-public-fees';
export type PublicFeeSchedule = z.infer<typeof publicFeeScheduleSchema>;
export type PublicFeeRow = z.infer<typeof publicFeeRowSchema>;

export const FEE_SCHEDULE_BLANK = 'trade.fee_schedule_blank';

export const publicFeesFetcher =
  (api: ApiClient): Fetcher<PublicFeeSchedule | null> =>
  async (signal): Promise<ApiResult<PublicFeeSchedule | null>> => {
    const result = await api.rest('/fees/published', publicFeeScheduleSchema, { signal });
    return !result.ok && result.code === FEE_SCHEDULE_BLANK ? { ok: true, data: null } : result;
  };

export function scheduleCharges(schedule: PublicFeeSchedule): boolean {
  return schedule.ownBook !== false;
}

export function bpsAsPercent(bps: number): string {
  return `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, '0')}%`;
}

export function rowFor(group: PublicFeeSchedule['groups'][number], tierId: string): PublicFeeRow | null {
  return group.rows.find((row) => row.tierId === tierId) ?? null;
}

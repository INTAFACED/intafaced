import type { ApiClient, ApiResult } from '../../shared/api';
import { NOTIFY_NOTICES, NOTIFY_NOTICE, NOTIFY_NOTICE_STATUS } from '@intafaced/contracts/notify-notify-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

export type Notice = ProcedureOutput<typeof NOTIFY_NOTICES>[number];

export const NOTICE_LIST_LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isNoticeId = (value: string | null | undefined): value is string => !!value && UUID.test(value);

export const feedNotices = (rows: readonly Notice[]): Notice[] => rows.filter((row) => row.kind !== 'changelog');

export const readNotices = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<Notice[]>> =>
  api.call(NOTIFY_NOTICES, { limit: NOTICE_LIST_LIMIT }, { signal });

export const readLatestAnnouncements = (api: ApiClient, limit: number, signal?: AbortSignal): Promise<ApiResult<Notice[]>> =>
  api.call(NOTIFY_NOTICES, { kind: 'announcement', limit }, { signal });

export type MaintenancePhase = 'scheduled' | 'in_progress' | 'completed' | 'end_unset' | 'time_unset';

export function maintenancePhase(notice: Pick<Notice, 'kind' | 'startsAt' | 'endsAt'>, now: number): MaintenancePhase | null {
  if (notice.kind !== 'maintenance') return null;
  const start = notice.startsAt ? Date.parse(notice.startsAt) : NaN;
  const end = notice.endsAt ? Date.parse(notice.endsAt) : null;
  if (Number.isNaN(start) || (end !== null && Number.isNaN(end))) return 'time_unset';
  if (start > now) return 'scheduled';
  if (end === null) return 'end_unset';
  return end <= now ? 'completed' : 'in_progress';
}

const NOTICE_NOT_FOUND = 'notify.notice_not_found';

export const readNotice = async (api: ApiClient, id: string, signal?: AbortSignal): Promise<ApiResult<Notice | null>> => {
  const result = await api.call(NOTIFY_NOTICE, { id }, { signal });
  return !result.ok && result.code === NOTICE_NOT_FOUND ? { ok: true, data: null } : result;
};

export type NoticeStatus = ProcedureOutput<typeof NOTIFY_NOTICE_STATUS>;

export const readNoticeStatus = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<NoticeStatus>> =>
  api.call(NOTIFY_NOTICE_STATUS, undefined, { signal });

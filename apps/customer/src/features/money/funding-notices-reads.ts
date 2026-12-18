import type { ApiClient, ApiResult } from '../../shared/api';
import { NOTIFY_FUNDING_NOTICES } from '@intafaced/contracts/notify-notify-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

export type FundingPhase = NonNullable<FundingNotice['phase']>;
export type FundingNotice = FundingNotices['maintenance'][number];
export type FundingNotices = ProcedureOutput<typeof NOTIFY_FUNDING_NOTICES>;

const ASSET = /^[A-Z0-9]{2,20}$/;
const NETWORK = /^[a-z0-9][a-z0-9-]{1,39}$/;
export const isNoticePair = (asset: string, network: string) => ASSET.test(asset) && NETWORK.test(network);

export const readFundingNotices = (
  api: ApiClient,
  asset: string,
  network: string,
  signal?: AbortSignal,
): Promise<ApiResult<FundingNotices>> => api.call(NOTIFY_FUNDING_NOTICES, { asset, network }, { signal });

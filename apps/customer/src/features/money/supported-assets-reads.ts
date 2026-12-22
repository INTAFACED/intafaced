import type { z } from 'zod';
import {
  type BANK_SUPPORTED_ASSET_ACTIONS,
  type BANK_SUPPORTED_ASSET_STATES,
  type bankSupportedAssetSchema,
} from '@intafaced/contracts/bank-money-room';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import type { ApiClient, ApiResult } from '../../shared/api';
import { BANK_ASSETS_LIST } from '@intafaced/contracts/bank-assets-procedures';
import { BANK_ACTIVITY_LIST } from '@intafaced/contracts/bank-activity-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

export { bankSupportedAssetsSchema as supportedAssetsSchema } from '@intafaced/contracts/bank-money-room';
export type SupportedAsset = z.infer<typeof bankSupportedAssetSchema>;
export type SupportedAssetAction = (typeof BANK_SUPPORTED_ASSET_ACTIONS)[number];
export type SupportedAssetState = (typeof BANK_SUPPORTED_ASSET_STATES)[number];
export type SupportedAssets = ProcedureOutput<typeof BANK_ASSETS_LIST>;

type ActivityPage = ProcedureOutput<typeof BANK_ACTIVITY_LIST>;

type SupportedAssetReads = {
  list(signal?: AbortSignal): Promise<ApiResult<SupportedAssets>>;
  firstActivityLine(assetId: string, signal?: AbortSignal): Promise<ApiResult<ActivityPage>>;
};

function createSupportedAssetReads(api: ApiClient): SupportedAssetReads {
  return {
    list: (signal) => api.call(BANK_ASSETS_LIST, undefined, { signal }),
    firstActivityLine: (assetId, signal) => api.call(BANK_ACTIVITY_LIST, { assetId, limit: 1 }, { signal }),
  };
}

async function hasHistoryIn(reads: SupportedAssetReads, assetId: string, signal?: AbortSignal): Promise<boolean> {
  const page = await reads.firstActivityLine(assetId, signal);
  const unreadableCountsAsHistory = !page.ok;
  return unreadableCountsAsHistory || page.data.items.length > 0;
}

async function readSupportedAssets(reads: SupportedAssetReads, signal?: AbortSignal): Promise<ApiResult<SupportedAssets>> {
  const listed = await reads.list(signal);
  if (!listed.ok) return listed;
  const retired = listed.data.assets.filter((asset) => asset.state === 'retired');
  if (retired.length === 0) return listed;
  const kept = await Promise.all(retired.map(async (asset) => ((await hasHistoryIn(reads, asset.assetId, signal)) ? asset.assetId : null)));
  const shown = new Set(kept);
  return {
    ...listed,
    data: { ...listed.data, assets: listed.data.assets.filter((asset) => asset.state !== 'retired' || shown.has(asset.assetId)) },
  };
}

export function useSupportedAssets() {
  const { api, userId } = useSession();
  return useResource<SupportedAssets>(
    async (signal) => readSupportedAssets(createSupportedAssetReads(api), signal),
    `${userId}:supported-assets`,
  );
}

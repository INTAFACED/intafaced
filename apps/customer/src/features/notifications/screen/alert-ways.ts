import type { ApiClient, ApiResult } from '../../../shared/api';
import { categoryPrefs, channelStatus, mutePrefs, targets } from './notify-api';
import { channelState, OUT_OF_APP, type OutOfApp } from './prefs';
import { buildChannels } from './use-centre';

export async function alertWays(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<OutOfApp[]>> {
  const [statuses, mutes, addresses, categories] = await Promise.all([
    channelStatus(api, signal),
    mutePrefs(api, signal),
    targets(api, signal),
    categoryPrefs(api, signal),
  ]);
  if (!statuses.ok) return statuses;
  if (!mutes.ok) return mutes;
  if (!addresses.ok) return addresses;
  if (!categories.ok) return categories;
  const channels = buildChannels(statuses.data, mutes.data, addresses.data);
  const wanted = (channel: OutOfApp) =>
    categories.data.some((row) => row.category === 'price_alerts' && row.channel === channel && row.enabled);
  return {
    ok: true,
    data: OUT_OF_APP.filter((channel) => channelState(channel, channels[channel].facts) === 'on' && wanted(channel)),
  };
}

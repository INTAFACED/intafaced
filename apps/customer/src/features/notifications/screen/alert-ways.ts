import type { ApiClient, ApiResult } from '../../../shared/api';
import { buildChannels, type ChannelView } from './channels';
import { categoryPrefs, channelStatus, mutePrefs, targets } from './notify-api';
import { channelState, OUT_OF_APP, type OutOfApp } from './prefs';

/** Each way out of the app, and whether this person wants their price alerts that way. */
export type AlertWay = { readonly channel: OutOfApp; readonly facts: ChannelView['facts']; readonly wanted: boolean };

export async function everyAlertWay(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<AlertWay[]>> {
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
  return { ok: true, data: OUT_OF_APP.map((channel) => ({ channel, facts: channels[channel].facts, wanted: wanted(channel) })) };
}

/** Only the ways a price alert really goes out by. */
export async function alertWays(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<OutOfApp[]>> {
  const every = await everyAlertWay(api, signal);
  if (!every.ok) return every;
  return {
    ok: true,
    data: every.data.flatMap(({ channel, facts, wanted }) => (channelState(channel, facts) === 'on' && wanted ? [channel] : [])),
  };
}

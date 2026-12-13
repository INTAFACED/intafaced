import type { OfficialChannelList } from '@intafaced/contracts';
import { officialChannelListSchema } from '@intafaced/contracts/support-official-channels';
import { SUPPORT_OFFICIAL_CHANNELS } from '@intafaced/contracts/support-official-channels-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { supportRefusal } from './record-refusal.js';

export function officialChannelsFromEnv(raw: string | undefined): OfficialChannelList | null {
  if (raw === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error('SUPPORT_OFFICIAL_CHANNELS is not JSON', { cause });
  }
  const list = officialChannelListSchema.safeParse(parsed);
  if (!list.success) throw new Error(`SUPPORT_OFFICIAL_CHANNELS is not a valid list: ${list.error.issues[0]?.message ?? 'invalid'}`);
  return list.data;
}

export function officialChannelProcedures(list: OfficialChannelList | null) {
  return {
    officialChannels: mountRecord(
      SUPPORT_OFFICIAL_CHANNELS,
      () => (list ? { published: true as const, ...list } : { published: false as const }),
      supportRefusal,
    ),
  };
}

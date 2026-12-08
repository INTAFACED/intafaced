import { useCallback, useState } from 'react';
import { useSession } from '../../features/session/session';
import { held, useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { channelStatus, mutePrefs, setMute, targets, type MutePref, type OutOfAppChannel, type TargetRow } from './notify-api';
import { OUT_OF_APP, type ChannelFacts, type OutOfApp } from './prefs';

export interface ChannelView {
  facts: ChannelFacts;
  /** The address (or, for a phone, the fact that a device is registered) as the service holds it. */
  address: string | null;
  verifiedAt: string | null;
}

export type CentreLoad = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; channels: Record<OutOfApp, ChannelView> };

/** Join the three reads (what the platform can send, the person's pauses, the saved addresses) into one view per channel. */
export function buildChannels(
  statuses: readonly { channel: string; configured: boolean; available: boolean }[],
  prefs: readonly MutePref[],
  rows: readonly TargetRow[],
): Record<OutOfApp, ChannelView> {
  const view = (channel: OutOfApp): ChannelView => {
    const status = statuses.find((row) => row.channel === channel);
    const pref = prefs.find((row) => row.channel === channel);
    const target = rows.find((row) => row.channel === channel);
    return {
      facts: {
        ready: Boolean(status?.configured && status.available),
        muted: pref ? pref.muted : null,
        target: target ? { verified: target.verifiedAt !== null } : null,
      },
      address: target ? target.address : null,
      verifiedAt: target ? target.verifiedAt : null,
    };
  };
  return { email: view('email'), push: view('push'), sms: view('sms') };
}

export function useCentre() {
  const { api, userId } = useSession();
  const { resource, reload } = useResource<Record<OutOfApp, ChannelView>>(
    userId
      ? async (signal) => {
          const [channels, prefs, rows] = await Promise.all([channelStatus(api, signal), mutePrefs(api, signal), targets(api, signal)]);
          if (!channels.ok) return channels;
          if (!prefs.ok) return prefs;
          if (!rows.ok) return rows;
          return { ok: true, data: buildChannels(channels.data, prefs.data, rows.data) };
        }
      : held,
    `notify-centre:${keyOf(api, userId)}`,
  );
  const [load, setLoad] = useState<CentreLoad>({ status: 'loading' });
  // Each answer the read gives is shown once it lands; a pause or resume changes it in place until the next read lands. Read
  // again (`reload`, or a new session), it keeps what is on screen until then.
  const answer = resource.status === 'loading' ? null : resource;
  const [shown, setShown] = useState(answer);
  if (answer !== shown) {
    setShown(answer);
    if (answer) setLoad(answer.status === 'ready' ? { status: 'ready', channels: answer.data } : { status: 'failed' });
  }
  /** Pause or resume one way of reaching the person; the service's answer replaces what is shown. */
  const mute = useCallback(
    async (channel: OutOfAppChannel, muted: boolean) => {
      const result = await setMute(api, channel, muted);
      if (result.ok)
        setLoad((current) =>
          current.status === 'ready'
            ? {
                status: 'ready',
                channels: Object.fromEntries(
                  OUT_OF_APP.map((id) => {
                    const pref = result.data.find((row) => row.channel === id);
                    const old = current.channels[id];
                    return [id, pref ? { ...old, facts: { ...old.facts, muted: pref.muted } } : old];
                  }),
                ) as Record<OutOfApp, ChannelView>,
              }
            : current,
        );
      return result.ok;
    },
    [api],
  );
  return { load, reload, mute };
}

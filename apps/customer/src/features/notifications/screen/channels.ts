import type { MutePref, TargetRow } from './notify-api';
import type { ChannelFacts, OutOfApp } from './prefs';

export interface ChannelView {
  facts: ChannelFacts;
  address: string | null;
  verifiedAt: string | null;
}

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

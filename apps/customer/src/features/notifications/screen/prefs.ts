export const OUT_OF_APP = ['email', 'push', 'sms'] as const;
export type OutOfApp = (typeof OUT_OF_APP)[number];
export type AnyChannel = 'inapp' | OutOfApp;

export interface ChannelFacts {
  ready: boolean;
  muted: boolean | null;
  target: { verified: boolean } | null;
}

export type ChannelState = 'always' | 'platformOff' | 'noTarget' | 'unverified' | 'muted' | 'on';

export function channelState(channel: AnyChannel, facts: ChannelFacts): ChannelState {
  if (channel === 'inapp') return 'always';
  if (!facts.ready) return 'platformOff';
  if (!facts.target) return 'noTarget';
  if (!facts.target.verified) return 'unverified';
  if (facts.muted) return 'muted';
  return 'on';
}

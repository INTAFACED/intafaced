import type { ChannelId, OutOfAppChannel } from './channel.js';

export type NotifyChannelSocketId = 'socket.notify-email' | 'socket.notify-push' | 'socket.notify-sms';

const CHANNEL_TO_SOCKET = {
  email: 'socket.notify-email',
  push: 'socket.notify-push',
  sms: 'socket.notify-sms',
} as const satisfies Record<OutOfAppChannel, NotifyChannelSocketId>;

export function socketIdForChannel(channel: ChannelId): NotifyChannelSocketId | null {
  if (channel === 'inapp') return null;
  return CHANNEL_TO_SOCKET[channel];
}

import { CHANNEL_IDS, type ChannelId, OUT_OF_APP_CHANNELS } from '@intafaced/contracts/notify-call-schemas';

export type OutOfAppChannel = (typeof OUT_OF_APP_CHANNELS)[number];

export function allRefusalCodes(): readonly RefusalCode[] {
  return [
    'channel.not_configured',
    'channel.no_target',
    'channel.target_unverified',
    'channel.target_unroutable',
    'channel.disabled',
    'channel.muted',
    'channel.attempts_exhausted',
    'channel.transport_rejected',
    'channel.delivery_stuck',
    'channel.register_rate_limited',
    'channel.verify_rate_limited',
    'channel.unprobed',
    'channel.recipient_quarantined',
    'vendor.email',
  ];
}

export function refusalCodeCount(): number {
  return allRefusalCodes().length;
}

export type RefusalCode =
  | 'vendor.email'
  | 'channel.not_configured'
  | 'channel.no_target'
  | 'channel.target_unverified'
  /**
   * An address is registered and confirmed, but this channel cannot route it —
   * a phone number that is not E.164, a mailbox with no domain, a device token
   * of an impossible length.
   *
   * Terminal, and separate from `no_target` on purpose: "we have nowhere to send
   * this" and "what we hold is unusable" are different facts about the same user,
   * and only the second one is something the user can fix.
   */
  | 'channel.target_unroutable'
  | 'channel.disabled'
  | 'channel.muted'
  | 'channel.attempts_exhausted'
  | 'channel.transport_rejected'
  | 'channel.delivery_stuck'
  | 'channel.register_rate_limited'
  | 'channel.verify_rate_limited'
  | 'channel.unprobed'
  | 'channel.recipient_quarantined';

export class ChannelRefusal extends Error {
  readonly code: RefusalCode;
  readonly channel: ChannelId;

  constructor(channel: ChannelId, code: RefusalCode, detail?: string) {
    super(detail ? `${channel}: ${code} (${detail})` : `${channel}: ${code}`);
    this.name = 'ChannelRefusal';
    this.channel = channel;
    this.code = code;
  }
}

export class ChannelDeliveryError extends Error {
  readonly channel: ChannelId;
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(channel: ChannelId, message: string, opts: { retryable: boolean; status?: number }) {
    super(message);
    this.name = 'ChannelDeliveryError';
    this.channel = channel;
    this.retryable = opts.retryable;
    this.status = opts.status ?? null;
  }
}

export interface OutboundMessage {
  readonly notificationId: string;
  readonly userId: string;
  readonly channel: ChannelId;
  readonly kind: string;
  readonly severity: 'info' | 'action' | 'critical';
  readonly titleKey: string;
  readonly bodyKey: string;
  readonly title: string;
  readonly body: string;
  readonly href: string | null;
  readonly locale: string;
  readonly address: string;
  readonly idempotencyKey: string;
}

export interface DeliveryReceipt {
  readonly reference: string | null;
}

export interface NotificationChannel {
  readonly channel: ChannelId;
  readonly unavailableReason: RefusalCode | null;
  deliver(message: OutboundMessage): Promise<DeliveryReceipt>;
}
export { CHANNEL_IDS, type ChannelId, OUT_OF_APP_CHANNELS };

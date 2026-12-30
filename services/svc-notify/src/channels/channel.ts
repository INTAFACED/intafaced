import { CHANNEL_IDS, type ChannelId, OUT_OF_APP_CHANNELS } from '@intafaced/contracts/notify-call-schemas';

export type OutOfAppChannel = (typeof OUT_OF_APP_CHANNELS)[number];

export type RefusalCode =
  | 'vendor.email'
  | 'channel.not_configured'
  | 'channel.no_target'
  | 'channel.target_unverified'
  | 'channel.target_unroutable'
  | 'channel.disabled'
  | 'channel.muted'
  | 'channel.attempts_exhausted'
  | 'channel.transport_rejected'
  | 'channel.delivery_stuck'
  | 'channel.register_rate_limited'
  | 'channel.verify_rate_limited'
  | 'channel.address_not_ready'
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

/**
 * What of a protected account asks somebody to act while there is time. Left out are the four that ask
 * nobody to hurry: `claim_stopped` (the owner did it), `owner_changed` (it has happened), `unfollowed` and `left_out` (they say that the
 * warnings end).
 */
const PROTECTED_IN_TIME = [
  'payment_asked',
  'change_asked',
  'leave_asked',
  'daily_changed',
  'owner_named',
  'owner_overruled',
  'heir_waits',
  'silence',
].map((one) => `protocol.protected_account.${one}`);
/** Push only delivers verification codes, urgent closed-app trade warnings, and what threatens somebody's protected money. */
export const PUSH_ALLOWED_KINDS: ReadonlySet<string> = new Set([
  'notify.channel.verify',
  'trade.urgent.forced_close',
  'trade.urgent.no_stop',
  'trade.urgent.part_stop',
  'trade.urgent.late_stop',
  ...PROTECTED_IN_TIME,
]);

export function isPushAllowedKind(kind: string): boolean {
  return PUSH_ALLOWED_KINDS.has(kind);
}
/** Of protected accounts only somebody's own: what goes on at a friend's stands in the app. */
export function isPushAllowed({ kind, params }: { readonly kind: string; readonly params: Readonly<Record<string, unknown>> }): boolean {
  return isPushAllowedKind(kind) && (!PROTECTED_IN_TIME.includes(kind) || params.whose === 'own');
}

export interface NotificationChannel {
  readonly channel: ChannelId;
  readonly unavailableReason: RefusalCode | null;
  readonly probed?: boolean;
  probe?(): Promise<boolean>;
  deliver(message: OutboundMessage): Promise<DeliveryReceipt>;
}
export { CHANNEL_IDS, type ChannelId, OUT_OF_APP_CHANNELS };

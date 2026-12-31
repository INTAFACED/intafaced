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
  /** The same message without amounts, when it has any. A phone whose owner hides them shows this one. */
  readonly quiet?: { readonly title: string; readonly body: string };
  /** Messages with one name are one on a phone: the next replaces the last without a sound. An order that fills in parts rings once. */
  readonly tag?: string;
  readonly href: string | null;
  readonly locale: string;
  readonly address: string;
  readonly idempotencyKey: string;
}

export interface DeliveryReceipt {
  readonly reference: string | null;
}

/**
 * What a phone is told while the app is closed. `always`: a trade in danger or an account at risk, which only the switch of the device itself
 * silences. `choice`: what the person can switch off by itself (`preferences/categories.ts`). Anything else never leaves the app this way.
 * The beta's gateway keeps the same list (`tooling/beta/beta-push-gateway.mjs`), and its test compares the two.
 */
const PHONE_KINDS: Readonly<Record<string, 'always' | 'choice'>> = {
  'notify.channel.verify': 'always',
  'trade.urgent.forced_close': 'always',
  'trade.urgent.no_stop': 'always',
  'trade.urgent.part_stop': 'always',
  'trade.urgent.late_stop': 'always',
  'trade.exit_failed.stop_loss': 'always',
  'trade.exit_failed.take_profit': 'always',
  'trade.position.liquidated': 'always',
  'trade.margin_use': 'always',
  'trade.risk.margin': 'always',
  'trade.risk.margin_call': 'always',
  'trade.risk.liquidation': 'always',
  'protocol.protected_account.payment_asked': 'always',
  'protocol.protected_account.leave_asked': 'always',
  'protocol.protected_account.change_asked': 'always',
  'protocol.protected_account.daily_changed': 'always',
  'protocol.protected_account.owner_named': 'always',
  'protocol.protected_account.owner_overruled': 'always',
  'trade.fill': 'choice',
  'trade.wait.ready': 'choice',
  'trade.wait.ended': 'choice',
  'trade.strategy_run.ended': 'choice',
  'trade.strategy_run.permission_ends': 'choice',
  'alert.price.crossed': 'choice',
  'alert.funding.crossed': 'choice',
  'follow.look.answered': 'choice',
  'follow.look.failed': 'choice',
};

export const isPushAllowedKind = (kind: string): boolean => Object.hasOwn(PHONE_KINDS, kind);
export const isPushAlwaysKind = (kind: string): boolean => isPushAllowedKind(kind) && PHONE_KINDS[kind] === 'always';

export interface NotificationChannel {
  readonly channel: ChannelId;
  readonly unavailableReason: RefusalCode | null;
  readonly probed?: boolean;
  probe?(): Promise<boolean>;
  deliver(message: OutboundMessage): Promise<DeliveryReceipt>;
}
export { CHANNEL_IDS, type ChannelId, OUT_OF_APP_CHANNELS };
